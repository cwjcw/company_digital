import { BadRequestException, ForbiddenException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { auditPermissionFields, extraLogisticsApprovalFields } from '@kdos/contracts';
import { TableFilterRegistry, registeredOrderBy, type TablePrintRowQuery } from '../../common/filtering/table-filter.registry';
import { SqlFilterCompiler } from '../../common/filtering/sql-filter.compiler';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { expenseUuid } from './abnormal-expense-basics.domain';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';
import { APPROVAL, approvalAssert, approvalCan, approvalColumns, approvalField, approvalScope } from './extra-logistics-approval.policy';
import { approvalRecordSource } from './extra-logistics-approval.source';

const fields=[...extraLogisticsApprovalFields,...auditPermissionFields];
const expressions=Object.fromEntries(Object.entries(approvalColumns).map(([key,column])=>[key,`record.${column}`]));
const noAggregateSort=(key:string)=>key.endsWith('_responsibility_count');
@Injectable()
export class ExtraLogisticsApprovalQuery implements OnModuleInit {
  constructor(private readonly db:DataSource,private readonly registry:TableFilterRegistry,private readonly app:ExtraLogisticsApplication,private readonly commands:AbnormalExpenseBasicsApplication){}
  onModuleInit(){this.registry.register({code:APPROVAL,table:approvalRecordSource,columns:approvalColumns,expressions,fields,rowCapabilityKeys:['canUpdate'],defaultSort:{field:'due_at',order:'asc',stableColumns:['id']},exportFilename:()=> 'extra_logistics_approval_tasks.xlsx',exportExactNumbers:true,exportNullAsBlank:true,
    exportDisplayValue:(field,value)=>field.type==='structured'?Array.isArray(value)?value.map(row=>typeof row==='object'?Object.entries(row as ExpenseRow).filter(([key])=>!/(?:^id$|_id$|^key$)/.test(key)).map(([key,v])=>`${key}：${v??'—'}`).join('；'):String(row)).join('\n'):'':undefined,
    authorize:actor=>approvalAssert(actor),canReadResource:actor=>approvalCan(actor),fieldReadPermission:(actor,key)=>approvalField(actor,key),buildScope:(actor,params,action)=>approvalScope(actor,params,action),buildContext:context=>{if(Object.keys(context).length)throw new BadRequestException('审批查询上下文无效');return 'true';},listRows:query=>this.page(query),printRows:query=>this.page(query),
    recordExport:(summary,actor)=>this.commands.transaction(actor,m=>this.commands.auditIn(m,actor,APPROVAL,null,'extra_logistics.approval_exported',null,summary,'api')),
    runQuery:(sql,params)=>this.db.transaction(async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[params[0]]);return m.query(sql,params);})
  });}
  async recordIn(m:EntityManager,id:string,actor:ExpenseActor){
    approvalAssert(actor);const params:unknown[]=[actor.tenantId,expenseUuid(id,'审批任务')],scope=approvalScope(actor,params);
    const [row]=await m.query(`SELECT record.* FROM ${approvalRecordSource} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})`,params);
    if(!row)throw new NotFoundException('审批任务不存在或无权查看');return row as ExpenseRow;
  }
  private decision(actor:ExpenseActor,row:ExpenseRow){
    const economic=row.subject_type==='PERSONNEL'?'personnel':row.subject_type==='THIRD_PARTY'?'third_party':'department';
    const result:ExpenseRow={...row};if(!approvalField(actor,economic+'_ratio'))delete result.ratio;if(!approvalField(actor,economic+'_amount'))delete result.amount;
    // Persistence identifiers and model references never grant access to AI or history endpoints.
    for(const key of ['tenant_id','created_by','updated_by'])delete result[key];return result;
  }
  private differences(actor:ExpenseActor,value:ExpenseRow|null){
    if(!value)return null;const result:ExpenseRow={};
    for(const key of ['contentVersion',...(approvalField(actor,'financial_confirmation')?['financialConfirmed']:[])])if(Object.hasOwn(value,key))result[key]=value[key];
    if(value.financial)result.financial=Object.fromEntries(Object.entries(value.financial).filter(([key])=>approvalField(actor,key)));
    if(Array.isArray(value.decisions)&&approvalField(actor,'responsibility_decisions'))result.decisions=value.decisions.map((decision:ExpenseRow)=>this.decision(actor,decision));
    if(value.reason&&approvalField(actor,'reasoning'))result.reason=value.reason;
    return result;
  }
  async detail(id:string,actor:ExpenseActor){
    return this.app.transaction(actor,async m=>{
      const row=await this.recordIn(m,id,actor),result:ExpenseRow={id:row.id,version:row.version,expenseId:row.expense_id,expenseVersion:row.expense_version,contentVersion:row.content_version,initialContentVersion:row.initial_content_version};
      for(const field of fields)if(approvalField(actor,field.key))result[field.key]=row[approvalColumns[field.key]];
      if(approvalField(actor,'responsibility_decisions'))result.responsibility_decisions=(await m.query('SELECT * FROM extra_logistics_responsibility_decisions WHERE tenant_id=$1 AND expense_id=$2::uuid AND input_content_version=$3 ORDER BY id',[actor.tenantId,row.expense_id,row.initial_content_version])).map((decision:ExpenseRow)=>this.decision(actor,decision));
      if(approvalField(actor,'approval_history')){
        const events:ExpenseRow[]=await m.query("SELECT event.id,event.task_id,event.stage_key,event.event_type,event.content_version,event.opinion,event.change_reason,event.before_json,event.after_json,event.created_at,COALESCE(NULLIF(person.display_name,''),person.username) actor_name FROM extra_logistics_approval_events event LEFT JOIN users person ON person.tenant_id=event.tenant_id AND person.id=event.actor_id WHERE event.tenant_id=$1 AND event.expense_id=$2::uuid AND event.workflow_instance_id=$3::uuid ORDER BY event.created_at,event.id",[actor.tenantId,row.expense_id,row.workflow_instance_id]);
        result.approval_history=events.map(event=>({...event,opinion:approvalField(actor,'opinion')?event.opinion:undefined,change_reason:approvalField(actor,'reasoning')?event.change_reason:undefined,before_json:this.differences(actor,event.before_json),after_json:this.differences(actor,event.after_json)}));
      }
      result.editableFields=extraLogisticsApprovalFields.filter(field=>field.editable&&approvalField(actor,field.key)&&approvalField(actor,field.key,'update')).map(field=>field.key);
      result.labels={};for(const [key,property] of [['initiator_id','initiator_name'],['initiator_department_id','initiator_department_name'],['receiving_department_id','receiving_department_name']])if(approvalField(actor,key))result.labels[key]=row.business_snapshot[property]??'—';
      if(approvalField(actor,'assignee_id')){const [person]=await m.query("SELECT COALESCE(NULLIF(display_name,''),username) name FROM users WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,row.assignee_id]);result.labels.assignee_id=person?.name??'历史审批人员';}
      for(const [key,table,label] of [['subcategory_id','abnormal_expense_categories','sub_category'],['severity_level_id','incident_severity_levels','severity_name']])if(approvalField(actor,key)){const [choice]=await m.query(`SELECT ${label} label FROM ${table} WHERE tenant_id=$1 AND id=$2::uuid`,[actor.tenantId,row[key]]);result.labels[key]=choice?.label??'—';}
      if(approvalField(actor,'stage_ids'))result.labels.stage_ids=(await m.query('SELECT stage_name FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND id=ANY($2::uuid[]) ORDER BY sort_order,id',[actor.tenantId,row.stage_ids??[]])).map((choice:ExpenseRow)=>choice.stage_name).join('、');
      const assignments=row.workflow_snapshot?.assignments??{},eligible=[...(assignments.MARKETING_FINANCE??[]).filter((assignment:ExpenseRow)=>assignment.roles.includes('FINANCE')),...(assignments[row.current_stage]??[])].some((assignment:ExpenseRow)=>assignment.userId===actor.userId);
      result.canReopenReview=eligible&&row.current_expense_status==='PENDING_REVIEW'&&row.workflow_instance_id===row.current_workflow_instance_id&&result.editableFields.includes('financial_confirmation');
      result.canUpdate=false;
      if(approvalCan(actor,'update')){const params:unknown[]=[actor.tenantId,id,actor.userId],scope=approvalScope(actor,params,'update');const [allowed]=await m.query(`SELECT record.id FROM ${approvalRecordSource} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope}) AND record.assignee_id=$3::uuid AND record.status='PENDING' AND record.review_round=record.instance_review_round AND record.due_at>clock_timestamp() AND record.workflow_instance_id=record.current_workflow_instance_id AND record.current_stage=record.stage_key AND record.current_expense_status='APPROVING' AND record.content_version=record.instance_content_version`,params);result.canUpdate=Boolean(allowed);}
      return result;
    });
  }
  async page(query:TablePrintRowQuery){
    const actor=query.actor,action=query.action??'read';approvalAssert(actor);approvalAssert(actor,action);
    if(!['read','export'].includes(action)||Object.keys(query.context).length||!Number.isInteger(query.page)||query.page<1||!Number.isInteger(query.pageSize)||query.pageSize<1||query.pageSize>80000)throw new BadRequestException('审批任务查询无效');
    const source=this.registry.get(APPROVAL),params:unknown[]=[actor.tenantId],readable=(key:string)=>approvalField(actor,key),clauses=['record.tenant_id=$1',approvalScope(actor,params),approvalScope(actor,params,action),new SqlFilterCompiler(fields,expressions,readable,column=>column).compile(query.filterGroup,params)];
    if(query.search){if(query.search.length>500)throw new BadRequestException('搜索条件过长');params.push(`%${query.search.replace(/[\\%_]/g,'\\$&')}%`);const terms=fields.filter(field=>readable(field.key)&&['text','number','dictionary','date','datetime'].includes(field.type)&&!noAggregateSort(field.key)).map(field=>`${expressions[field.key]}::text ILIKE $${params.length}`);for(const field of fields.filter(field=>readable(field.key)&&field.type==='dictionary')){const matches=field.options?.filter(option=>option.label.includes(query.search)).map(option=>option.value)??[];if(matches.length){params.push(matches);terms.push(`${expressions[field.key]}::text=ANY($${params.length}::text[])`);}}clauses.push(terms.length?`(${terms.join(' OR ')})`:'false');}
    if(query.ids){if(query.ids.length>80000)throw new BadRequestException('记录过多');params.push(query.ids.map(id=>expenseUuid(id)));clauses.push(`record.id=ANY($${params.length}::uuid[])`);}
    const selected=query.fieldKeys.filter(key=>fields.some(field=>field.key===key)&&readable(key));if(!selected.length)throw new ForbiddenException('无审批字段读取权限');
    const sort=query.sortField?String(query.sortField):undefined;if(sort&&(!expressions[sort]||!readable(sort)||noAggregateSort(sort)))throw new ForbiddenException('无排序字段权限');
    const order=registeredOrderBy(source,sort?expressions[sort]:undefined,query.sortOrder,readable)??'record.id ASC',countParams=[...params];
    const capability=action==='read'&&approvalCan(actor,'update')?`(${approvalScope(actor,params,'update')}) AND record.assignee_id=$${params.push(actor.userId)}::uuid AND record.status='PENDING' AND record.review_round=record.instance_review_round AND record.due_at>clock_timestamp() AND record.workflow_instance_id=record.current_workflow_instance_id AND record.stage_key=record.current_stage AND record.current_expense_status='APPROVING' AND record.content_version=record.instance_content_version`:'false';
    return this.db.transaction('REPEATABLE READ',async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);const where=clauses.join(' AND '),[{total}]=await m.query(`SELECT count(*)::integer total FROM ${approvalRecordSource} record WHERE ${where}`,countParams),values=[...params,query.pageSize,(query.page-1)*query.pageSize];
      const rows=await m.query(`SELECT record.id,record.version,${selected.map(key=>`${expressions[key]} AS "${key}"`).join(',')},(${capability}) "canUpdate" FROM ${approvalRecordSource} record WHERE ${where} ORDER BY ${order} LIMIT $${values.length-1} OFFSET $${values.length}`,values);return {rows,total:Number(total)};});
  }
}
