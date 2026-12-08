import { BadRequestException, ForbiddenException, Injectable, type OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { abnormalDepartmentRoleOptions, abnormalExpenseBasicResources, abnormalExpenseConfigurationResources, auditPermissionFields } from '@kdos/contracts';
import { TableFilterRegistry, registeredOrderBy, type TablePrintRowQuery } from '../../common/filtering/table-filter.registry';
import { SqlFilterCompiler } from '../../common/filtering/sql-filter.compiler';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { expenseAssert, expenseBasicColumns, expenseBasicDefinition, expenseBasicDeletionSql, expenseBasicFields, expenseBasicScope, expenseBasicSearch, expenseCan, expenseField } from './abnormal-expense.policy';

/** Canonical editable policy resources, including the three retained physical
 * tables. The independent ERP order resource keeps its read-only source. */
export const newAbnormalBasicDefinitions=[...abnormalExpenseBasicResources.filter(r=>r.code!=='abnormal-cost-orders'),...abnormalExpenseConfigurationResources];
@Injectable()
export class AbnormalExpenseBasicsFilterSource implements OnModuleInit {
  constructor(private readonly registry:TableFilterRegistry,private readonly db:DataSource,private readonly app:AbnormalExpenseBasicsApplication){}
  onModuleInit(){for(const definition of newAbnormalBasicDefinitions){
    const code=definition.code;
    this.registry.register({code,table:definition.table,columns:expenseBasicColumns(code),fields:[...expenseBasicFields(code),...auditPermissionFields],rowCapabilityKeys:['canUpdate','canDelete'],
      defaultSort:{field:'createdAt',order:'desc',stableColumns:['id']},exportFilename:()=>`${definition.kind}.xlsx`,exportExactNumbers:true,exportNullAsBlank:true,
      authorize:actor=>expenseAssert(actor,code),canReadResource:actor=>expenseCan(actor,code),fieldReadPermission:(actor,key)=>expenseField(actor,code,key),
      buildScope:(actor,params,action)=>expenseBasicScope(actor,code,params,action),buildContext:context=>{if(Object.keys(context).length)throw new BadRequestException('基础资料上下文无效');return 'true';},
      listRows:query=>this.page(code,query),printRows:query=>this.page(code,query),
      exportDisplayValue:(field,value)=>field.key==='shares'?Array.isArray(value)?value.map(s=>`${abnormalDepartmentRoleOptions.find(role=>role.value===s.role)?.label??'未解析角色'}：${s.ratio===null?'均摊':s.ratio+'%'}`).join('；'):'':undefined,
      recordExport:(summary,actor)=>{expenseAssert(actor,code,'export');return this.app.transaction(actor,m=>this.app.auditIn(m,actor,code,null,'abnormal.basic.exported',null,summary,'api'));},
      memberCandidates:(term,size,actor)=>this.db.transaction(async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor?.tenantId]);return m.query("SELECT id value,COALESCE(NULLIF(display_name,''),username) label FROM users WHERE tenant_id=$1 AND enabled=true AND (display_name ILIKE $2 OR username ILIKE $2) ORDER BY display_name,id LIMIT $3",[actor?.tenantId,`%${term.replace(/[\\%_]/g,'\\$&')}%`,size]);}),
      runQuery:(sql,params)=>this.db.transaction('REPEATABLE READ',async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[params[0]]);await m.query("SET LOCAL statement_timeout='8s'");return m.query(sql,params);})
    });
  }}
  private async page(code:string,query:TablePrintRowQuery){
    const actor=query.actor,action=query.action??'read';expenseAssert(actor,code);expenseAssert(actor,code,action);
    if(!['read','export'].includes(action)||Object.keys(query.context).length)throw new BadRequestException('基础资料查询无效');
    if(!Number.isInteger(query.page)||query.page<1||!Number.isInteger(query.pageSize)||query.pageSize<1||query.pageSize>80000)throw new BadRequestException('分页参数无效');
    const source=this.registry.get(code),params:unknown[]=[actor.tenantId],readable=(key:string)=>expenseField(actor,code,key),expressions=Object.fromEntries(Object.entries(source.columns).map(([key,column])=>[key,`record.${column}`]));
    const clauses=['record.tenant_id=$1',expenseBasicScope(actor,code,params),expenseBasicScope(actor,code,params,action)];
    const compiler=new SqlFilterCompiler(source.fields,expressions,readable,column=>column);clauses.push(compiler.compile(query.filterGroup,params));
    if(query.search)clauses.push(expenseBasicSearch(code,query.search,actor,params));
    if(query.ids){
      if(query.ids.length>80000||query.ids.some(id=>!/^[0-9a-f-]{36}$/i.test(id)))throw new BadRequestException('所选记录无效');params.push(query.ids);clauses.push(`record.id=ANY($${params.length}::uuid[])`);
    }
    const selected=query.fieldKeys.filter(key=>source.fields.some(f=>f.key===key)&&readable(key));if(!selected.length)throw new ForbiddenException('无字段读取权限');
    const sort=query.sortField?String(query.sortField):undefined;if(sort&&(!source.fields.some(f=>f.key===sort)||!readable(sort)))throw new ForbiddenException('无排序字段读取权限');
    const order=registeredOrderBy(source,sort?expressions[sort]:undefined,query.sortOrder,readable)??'record.id ASC';
    const countParams=[...params];
    const update=action==='read'&&expenseCan(actor,code,'update')&&source.fields.some(f=>f.editable&&readable(f.key)&&expenseField(actor,code,f.key,'update'))?expenseBasicScope(actor,code,params,'update'):'false';
    const remove=action==='read'&&expenseCan(actor,code,'delete')?`(${expenseBasicScope(actor,code,params,'delete')}) AND (${expenseBasicDeletionSql(code)})`:'false';
    return this.db.transaction('REPEATABLE READ',async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);await m.query("SET LOCAL statement_timeout='8s'");
      const where=clauses.join(' AND ');
      const [{total}]=await m.query(`SELECT COUNT(*)::integer total FROM ${expenseBasicDefinition(code).table} record WHERE ${where}`,countParams);
      const pageParams=[...params,query.pageSize,(query.page-1)*query.pageSize];
      const rows=await m.query(`SELECT record.id,record.version,${selected.map(key=>`${expressions[key]} AS "${key}"`).join(',')},(${update}) AS "canUpdate",(${remove}) AS "canDelete" FROM ${source.table} record WHERE ${where} ORDER BY ${order} LIMIT $${pageParams.length-1} OFFSET $${pageParams.length}`,pageParams);
      return {rows,total:Number(total)};
    });
  }
}
