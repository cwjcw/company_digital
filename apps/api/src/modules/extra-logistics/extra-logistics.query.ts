import { BadRequestException, ForbiddenException, Injectable, type OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { auditPermissionFields, extraLogisticsFields, type TablePermissionFieldDefinition } from '@kdos/contracts';
import { TableFilterRegistry, registeredOrderBy, type TablePrintRowQuery } from '../../common/filtering/table-filter.registry';
import { SqlFilterCompiler } from '../../common/filtering/sql-filter.compiler';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { expenseCan, expenseField, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
import { LOGISTICS, logisticsAssert, logisticsCan, logisticsColumns, logisticsField, logisticsScope } from './extra-logistics.policy';
import { ExtraLogisticsSalesQuery } from './extra-logistics-sales.query';

export const logisticsExpressions:Record<string,string>={...Object.fromEntries(Object.entries(logisticsColumns).map(([key,column])=>[key,`record.${column}`])),
  departments:`(SELECT COALESCE(jsonb_agg(jsonb_build_object('一级责任部门',d.primary_department_name,'二级责任部门',d.secondary_department_name,'责任部门负责人',d.leader_name) ORDER BY d.sort_order,d.id),'[]'::jsonb) FROM extra_logistics_departments d WHERE d.tenant_id=record.tenant_id AND d.expense_id=record.id)`,
  personnel:`(SELECT COALESCE(jsonb_agg(jsonb_build_object('责任人员',p.user_name,'责任人员岗位',p.position,'职责',p.duties) ORDER BY p.sort_order,p.id),'[]'::jsonb) FROM extra_logistics_personnel p WHERE p.tenant_id=record.tenant_id AND p.expense_id=record.id)`,
  stage_ids:`(SELECT string_agg(s.stage_name,'、' ORDER BY s.sort_order,s.id) FROM extra_logistics_expense_stages link JOIN abnormal_occurrence_stages s ON s.tenant_id=link.tenant_id AND s.id=link.stage_id WHERE link.tenant_id=record.tenant_id AND link.expense_id=record.id)`,
  severity_level_id:`(SELECT severity_name FROM incident_severity_levels s WHERE s.tenant_id=record.tenant_id AND s.id=record.severity_level_id)`,
  subcategory_id:`(SELECT sub_category FROM abnormal_expense_categories c WHERE c.tenant_id=record.tenant_id AND c.id=record.subcategory_id)`,
  ai_feedback:'NULL::jsonb',ai_record:'NULL::jsonb',sales_delivery_id:'record.sales_delivery_label',category_code:"'额外运杂费'::text"
};
const expressions=logisticsExpressions;
const metricKeys=new Set(extraLogisticsFields.filter(f=>f.key.endsWith('_responsibility_count')).map(f=>f.key));
for(const key of metricKeys)expressions[key]='NULL::integer';
const structuredDisplay=(field:TablePermissionFieldDefinition,value:unknown)=>{
  if(['departments','personnel'].includes(field.key))return Array.isArray(value)?value.map(row=>Object.entries(row as ExpenseRow).map(([key,v])=>`${key}：${v??'—'}`).join('；')).join('\n'):'';
  if(field.type==='attachment')return Array.isArray(value)?value.map(row=>String((row as ExpenseRow).name??'附件')).join('；'):'';
  if(field.key==='item_codes')return Array.isArray(value)?value.map(String).join('|'):'';
  return undefined;
};
/** Queries expose only the fields needed for selection/display; this service
 * does not read ERP databases or mutate source projections. */
@Injectable()
export class ExtraLogisticsQuery implements OnModuleInit {
  constructor(private readonly db:DataSource,private readonly registry:TableFilterRegistry,private readonly app:ExtraLogisticsApplication,private readonly commands:AbnormalExpenseBasicsApplication,private readonly sales:ExtraLogisticsSalesQuery=new ExtraLogisticsSalesQuery()){}
  async salesOptions(query:ExpenseRow,actor:ExpenseActor){return this.app.transaction(actor,m=>this.sales.optionsIn(m,query,actor));}
  onModuleInit(){this.registry.register({code:LOGISTICS,table:'extra_logistics_expenses',columns:logisticsColumns,expressions,fields:[...extraLogisticsFields,...auditPermissionFields],rowCapabilityKeys:['canUpdate','canDelete'],defaultSort:{field:'createdAt',order:'desc',stableColumns:['id']},exportFilename:()=> 'extra_logistics_expenses.xlsx',exportExactNumbers:true,exportNullAsBlank:true,exportDisplayValue:structuredDisplay,
    authorize:actor=>logisticsAssert(actor),canReadResource:actor=>logisticsCan(actor),fieldReadPermission:(actor,key)=>logisticsField(actor,key),buildScope:(actor,params,action)=>logisticsScope(actor,params,action),buildContext:context=>{if(Object.keys(context).length)throw new BadRequestException('异常单查询上下文无效');return 'true';},listRows:query=>this.page(query),printRows:query=>this.page(query),
    recordExport:(summary,actor)=>this.commands.transaction(actor,m=>this.commands.auditIn(m,actor,LOGISTICS,null,'extra_logistics.exported',null,summary,'api')),
    runQuery:(sql,params)=>this.db.transaction(async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[params[0]]);return m.query(sql,params);})
  });}
  private mayReference(actor:ExpenseActor,key:string){return ['read','create','update'].some(action=>logisticsCan(actor,action))&&(logisticsField(actor,key)||logisticsCan(actor,'create')&&!logisticsCan(actor)||logisticsCan(actor,'update')&&logisticsField(actor,key,'update'));}
  async configurationOptions(actor:ExpenseActor){
    const code='abnormal-workflow-roles';if(!['read','create','update'].some(action=>expenseCan(actor,code,action)))throw new ForbiddenException('无流程角色配置权限');
    const mayField=(field:string)=>expenseField(actor,code,field)||expenseField(actor,code,field,'update')||expenseCan(actor,code,'create')&&!expenseCan(actor,code);
    return this.app.transaction(actor,async m=>({departments:mayField('department_id')?await this.app.organizationIn(m):[],users:mayField('user_ids')?await m.query("SELECT id,COALESCE(NULLIF(display_name,''),username) name,username,enabled FROM users WHERE tenant_id=$1 ORDER BY display_name,username",[actor.tenantId]):[]}));
  }
  async options(actor:ExpenseActor){
    if(!['read','create','update'].some(action=>logisticsCan(actor,action)))throw new ForbiddenException('无额外运杂费访问权限');
    return this.app.transaction(actor,async m=>{
      const units=await this.app.organizationIn(m),byPath=new Map<string,ExpenseRow[]>();for(const unit of units){const key=JSON.stringify(unit.path);byPath.set(key,[...(byPath.get(key)??[]),unit]);}
      const people=this.mayReference(actor,'departments')||this.mayReference(actor,'personnel');
      const users:ExpenseRow[]=people?await m.query("SELECT id,COALESCE(NULLIF(display_name,''),username) name,username,position,enabled,department_paths FROM users WHERE tenant_id=$1 ORDER BY display_name,username",[actor.tenantId]):[];
      const mappedUsers=users.map(user=>({id:user.id,name:user.name,username:user.username,position:user.position,enabled:user.enabled,department_ids:(user.department_paths??[]).flatMap((path:unknown)=>{const matches=byPath.get(JSON.stringify(path))??[];return matches.length===1?[matches[0].id]:[];})}));
      const [current]=await m.query("SELECT id,COALESCE(NULLIF(display_name,''),username) name,department_paths FROM users WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,actor.userId]);
      const own=(current?.department_paths??[]).flatMap((path:unknown)=>{const matches=byPath.get(JSON.stringify(path))??[];return matches.length===1&&matches[0].enabled?[matches[0].id]:[];});
      const receiving=this.mayReference(actor,'receiving_department_id')?await m.query("SELECT role_code,department_id FROM abnormal_workflow_roles WHERE tenant_id=$1 AND role_code IN('RECEIVING_DIVISION_1','RECEIVING_DIVISION_2','RECEIVING_DIVISION_3','RECEIVING_DIVISION_4','RECEIVING_PURCHASING') AND is_enabled AND deleted_at IS NULL ORDER BY role_code",[actor.tenantId]):[];
      return {users:mappedUsers,departments:['departments','initiator_department_id','receiving_department_id'].some(key=>this.mayReference(actor,key))?units:[],receivingDepartmentIds:receiving.map((r:ExpenseRow)=>r.department_id),
        initiator:logisticsField(actor,'initiator_id')||logisticsCan(actor,'create')?{id:actor.userId,name:current.name,departmentIds:own,defaultDepartmentId:own.length===1?own[0]:null}:null,
        subcategories:this.mayReference(actor,'subcategory_id')?await m.query("SELECT id,sub_category name,is_enabled FROM abnormal_expense_categories WHERE tenant_id=$1 AND major_category_code='EXTRA_LOGISTICS' AND deleted_at IS NULL ORDER BY sub_category",[actor.tenantId]):[],
        stages:this.mayReference(actor,'stage_ids')?await m.query('SELECT id,stage_name name,is_enabled FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND deleted_at IS NULL ORDER BY sort_order,id',[actor.tenantId]):[],
        severities:this.mayReference(actor,'actual_amount')||this.mayReference(actor,'severity_level_id')?await m.query('SELECT id,severity_name name,amount_min,amount_max,include_min,include_max,is_enabled FROM incident_severity_levels WHERE tenant_id=$1 AND deleted_at IS NULL ORDER BY amount_min',[actor.tenantId]):[]};
    });
  }
  async orderOptions(query:ExpenseRow,actor:ExpenseActor){
    const kind=query.kind;if(!['customers','orders','items'].includes(kind))throw new BadRequestException('订单候选类型无效');
    const key=kind==='customers'?'customer_code':kind==='orders'?'order_number':'item_codes';if(!this.mayReference(actor,key))throw new ForbiddenException('无订单候选字段权限');
    const term=query.search??'',page=Number(query.page??1);if(typeof term!=='string'||term.length>100||!Number.isInteger(page)||page<1||page>10000)throw new BadRequestException('订单候选查询无效');
    if(kind!=='customers'&&(typeof query.customerCode!=='string'||!query.customerCode||query.customerCode.length>128)||kind==='items'&&(typeof query.orderNumber!=='string'||!query.orderNumber||query.orderNumber.length>128))throw new BadRequestException('请先选择客户及真实订单');
    return this.app.transaction(actor,async m=>{
      const field=kind==='customers'?'customer_code':kind==='orders'?'order_number':'item_code',params:unknown[]=[actor.tenantId,`%${term.replace(/[\\%_]/g,'\\$&')}%`],clauses=['tenant_id=$1',`${field} ILIKE $2`];
      if(kind!=='customers'){params.push(query.customerCode);clauses.push(`customer_code=$${params.length}`);}if(kind==='items'){params.push(query.orderNumber);clauses.push(`order_number=$${params.length}`);}params.push((page-1)*50);
      const rows=await m.query(`SELECT DISTINCT ${field} value FROM mps_order_allocations WHERE ${clauses.join(' AND ')} ORDER BY ${field} LIMIT 51 OFFSET $${params.length}`,params);
      return {options:rows.slice(0,50).map((r:ExpenseRow)=>({value:r.value,label:r.value})),hasMore:rows.length>50,page};
    });
  }
  async page(query:TablePrintRowQuery){
    const actor=query.actor,action=query.action??'read';logisticsAssert(actor);logisticsAssert(actor,action);
    if(!['read','export'].includes(action)||Object.keys(query.context).length||!Number.isInteger(query.page)||query.page<1||!Number.isInteger(query.pageSize)||query.pageSize<1||query.pageSize>80000)throw new BadRequestException('异常单查询无效');
    const source=this.registry.get(LOGISTICS),params:unknown[]=[actor.tenantId],readable=(key:string)=>logisticsField(actor,key);
    const clauses=['record.tenant_id=$1',logisticsScope(actor,params),logisticsScope(actor,params,action),new SqlFilterCompiler(source.fields,expressions,readable,column=>column).compile(query.filterGroup,params)];
    if(query.search){if(query.search.length>500)throw new BadRequestException('搜索条件过长');params.push(`%${query.search.replace(/[\\%_]/g,'\\$&')}%`);const terms=source.fields.filter(f=>readable(f.key)&&['text','number','dictionary','date','datetime'].includes(f.type)&&!metricKeys.has(f.key)).map(f=>`${expressions[f.key]}::text ILIKE $${params.length}`);for(const field of extraLogisticsFields.filter(f=>f.type==='dictionary'&&readable(f.key))){const matches=field.options?.filter(option=>option.label.includes(query.search)).map(option=>option.value)??[];if(matches.length){params.push(matches);terms.push(`${expressions[field.key]}::text=ANY($${params.length}::text[])`);}}clauses.push(terms.length?`(${terms.join(' OR ')})`:'false');}
    if(query.ids){if(query.ids.length>80000||query.ids.some(id=>!/^[0-9a-f-]{36}$/i.test(id)))throw new BadRequestException('记录ID无效');params.push(query.ids);clauses.push(`record.id=ANY($${params.length}::uuid[])`);}
    const selected=query.fieldKeys.filter(key=>source.fields.some(f=>f.key===key)&&readable(key));if(!selected.length)throw new ForbiddenException('无异常单字段读取权限');
    const sort=query.sortField?String(query.sortField):undefined;if(sort&&(!expressions[sort]||!readable(sort)||metricKeys.has(sort)))throw new ForbiddenException('无排序字段权限');
    const order=registeredOrderBy(source,sort?expressions[sort]:undefined,query.sortOrder,readable)??'record.id ASC',countParams=[...params];
    const update=action==='read'&&logisticsCan(actor,'update')&&extraLogisticsFields.some(f=>f.editable&&logisticsField(actor,f.key)&&logisticsField(actor,f.key,'update'))?`(${logisticsScope(actor,params,'update')}) AND record.initiator_id=$${params.push(actor.userId)}::uuid AND record.status IN('DRAFT','AI_RETURNED','AI_FAILED','RETURNED')`:'false';
    const remove=action==='read'&&logisticsCan(actor,'delete')?`(${logisticsScope(actor,params,'delete')}) AND record.status='DRAFT'`:'false';
    return this.db.transaction('REPEATABLE READ',async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);await m.query("SET LOCAL statement_timeout='8s'");
      const where=clauses.join(' AND '),[{total}]=await m.query(`SELECT count(*)::integer total FROM extra_logistics_expenses record WHERE ${where}`,countParams),values=[...params,query.pageSize,(query.page-1)*query.pageSize];
      const rows=await m.query(`SELECT record.id,record.version,${selected.map(key=>`${expressions[key]}${extraLogisticsFields.find(field=>field.key===key)?.type==='date'?'::text':''} AS "${key}"`).join(',')},(${update}) "canUpdate",(${remove}) "canDelete" FROM extra_logistics_expenses record WHERE ${where} ORDER BY ${order} LIMIT $${values.length-1} OFFSET $${values.length}`,values);return {rows,total:Number(total)};
    });
  }
}
