import { BadRequestException, ForbiddenException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { extraLogisticsArchiveFields, extraLogisticsArchiveResource } from '@kdos/contracts';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import { TableFilterRegistry } from '../../common/filtering/table-filter.registry';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { expenseUuid } from './abnormal-expense-basics.domain';
import { expenseAdmin, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
export const ARCHIVE=extraLogisticsArchiveResource;
const grant=(actor:ExpenseActor,action='read')=>expenseAdmin(actor)||actor.permissions.includes(`${ARCHIVE}:*:${action}`);
export const archiveField=(actor:ExpenseActor,key:string)=>expenseAdmin(actor)||actor.permissions.includes(`${ARCHIVE}:${key}:read`)||Boolean(actor.userId)&&!grant(actor)&&extraLogisticsArchiveFields.some(field=>field.key===key);
function assert(actor:ExpenseActor,action='read'){if(!actor.userId||!actor.tenantId||action!=='read'&&!grant(actor,action))throw new ForbiddenException('无归档抄送操作权限');}
const columns=Object.fromEntries(extraLogisticsArchiveFields.map(field=>[field.key,field.key]));
export function archiveScope(actor:ExpenseActor,params:unknown[],action='read'){
  if(expenseAdmin(actor))return 'true';
  if(!grant(actor,action)){params.push(JSON.stringify([actor.userId]));return `record.recipient_ids @> $${params.length}::jsonb`;}
  return buildDataScopeClause({resource:ARCHIVE,action,actor:{...actor,moduleAdminCodes:[]},columns:{...columns,id:'id',createdBy:'created_by'},params,numericFields:extraLogisticsArchiveFields.filter(field=>field.type==='number').map(field=>field.key)});
}
/** The sole subject of this projection is an immutable, actually archived
 * workflow copy. Involvement, approval assignment and current CC config grant
 * no access; only the recipients frozen for that completed instance do. */
export const archiveCopySource=`(SELECT instance.id,1::integer version,instance.tenant_id,instance.business_id expense_id,instance.created_by,instance.archived_snapshot AS business_snapshot,COALESCE(instance.definition_snapshot->'ccUserIds','[]'::jsonb) recipient_ids,
  ${extraLogisticsArchiveFields.map(field=>{
    if(field.key==='current_expense_status')return 'expense.status AS current_expense_status';
    if(field.key==='archive_valid')return "(expense.workflow_instance_id=instance.id AND expense.status='ARCHIVED') AS archive_valid";
    if(field.key.endsWith('_responsibility_count')||['ai_feedback','ai_record','opinion','responsibility_decisions','approval_history'].includes(field.key))return `NULL::${field.type==='number'?'integer':field.type==='structured'?'jsonb':'text'} AS ${field.key}`;
    if(['initiator_id','initiator_department_id','receiving_department_id','severity_level_id','subcategory_id','stage_ids','sales_delivery_id'].includes(field.key))return `instance.archived_snapshot->'_labels'->>'${field.key}' AS ${field.key}`;
    if(field.key==='category_code')return "'额外运杂费'::text AS category_code";
    if(field.key==='departments')return `(SELECT jsonb_agg(jsonb_build_object('一级责任部门',value->>'primary_department_name','二级责任部门',value->>'secondary_department_name','责任部门负责人',value->>'leader_name')) FROM jsonb_array_elements(instance.archived_snapshot->'departments') value) AS departments`;
    if(field.key==='personnel')return `(SELECT jsonb_agg(jsonb_build_object('责任人员',value->>'user_name','责任人员岗位',value->>'position','职责',value->>'duties')) FROM jsonb_array_elements(instance.archived_snapshot->'personnel') value) AS personnel`;
    const text=`instance.archived_snapshot->>'${field.key}'`;
    return `${field.multiple||['structured','attachment'].includes(field.type)?`instance.archived_snapshot->'${field.key}'`:field.type==='number'?`NULLIF(${text},'')::numeric`:field.type==='date'?`NULLIF(${text},'')::date`:field.type==='datetime'?`NULLIF(${text},'')::timestamptz`:field.type==='boolean'?`NULLIF(${text},'')::boolean`:text} AS ${field.key}`;
  }).join(',')}
  FROM abnormal_workflow_instances instance JOIN extra_logistics_expenses expense ON expense.tenant_id=instance.tenant_id AND expense.id=instance.business_id WHERE instance.resource_code='extra-logistics-expenses' AND instance.archived_snapshot IS NOT NULL)`;
@Injectable()
export class ExtraLogisticsArchiveQuery implements OnModuleInit {
  constructor(private readonly db:DataSource,private readonly registry:TableFilterRegistry,private readonly app:ExtraLogisticsApplication,private readonly commands:AbnormalExpenseBasicsApplication){}
  onModuleInit(){this.registry.register({code:ARCHIVE,table:archiveCopySource,columns:{...columns,id:'id',version:'version'},expressions:Object.fromEntries(Object.keys(columns).map(key=>[key,`record.${key}`])),fields:extraLogisticsArchiveFields,defaultSort:{field:'archived_at',order:'desc',stableColumns:['id']},exportFilename:()=> 'extra_logistics_archive_copies.xlsx',exportExactNumbers:true,exportNullAsBlank:true,
    // Full nested facts/opinions and historical model snapshots are available
    // only in the independently cropped detail, not generic list/export SQL.
    authorize:actor=>assert(actor),canReadResource:actor=>Boolean(actor.userId),fieldReadPermission:(actor,key)=>archiveField(actor,key),buildScope:(actor,params,action)=>{if(action&&action!=='read')assert(actor,action);return archiveScope(actor,params,action);},buildContext:context=>{if(Object.keys(context).length)throw new BadRequestException('归档抄送上下文无效');return 'true';},
    exportDisplayValue:(field,value)=>['departments','personnel'].includes(field.key)?Array.isArray(value)?value.map(row=>Object.entries(row as ExpenseRow).map(([key,v])=>`${key}：${v??'—'}`).join('；')).join('\n'):'':field.type==='attachment'?Array.isArray(value)?value.map(file=>String((file as ExpenseRow).name??'附件')).join('；'):'':field.multiple?Array.isArray(value)?value.map(String).join('；'):'':undefined,
    recordExport:(summary,actor)=>this.commands.transaction(actor,m=>this.commands.auditIn(m,actor,ARCHIVE,null,'extra_logistics.archive_exported',null,summary,'api')),
    runQuery:(sql,params)=>this.db.transaction(async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[params[0]]);return m.query(sql,params);})
  });}
  async recordIn(m:EntityManager,id:string,actor:ExpenseActor){assert(actor);const params:unknown[]=[actor.tenantId,expenseUuid(id,'归档抄送')],where=archiveScope(actor,params);const [row]=await m.query(`SELECT record.* FROM ${archiveCopySource} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${where})`,params);if(!row)throw new NotFoundException('归档抄送不存在或无权查看');return row as ExpenseRow;}
  async detail(id:string,actor:ExpenseActor){return this.app.transaction(actor,async m=>{
    const row=await this.recordIn(m,id,actor),result:ExpenseRow={id:row.id,version:1,expenseId:row.expense_id,labels:{}};for(const field of extraLogisticsArchiveFields)if(archiveField(actor,field.key))result[field.key]=row[field.key];
    for(const [key,label] of Object.entries(row.business_snapshot._labels??{}))if(archiveField(actor,key))result.labels[key]=label;
    for(const key of ['departments','personnel'])if(archiveField(actor,key))result[key]=row.business_snapshot[key]??[];
    if(archiveField(actor,'responsibility_decisions'))result.responsibility_decisions=(row.business_snapshot.responsibility_decisions??[]).map((decision:ExpenseRow)=>this.decision(actor,decision));
    if(archiveField(actor,'approval_history'))result.approval_history=(row.business_snapshot.approval_history??[]).map((event:ExpenseRow)=>({id:event.id,stage_key:event.stage_key,event_type:event.event_type,content_version:event.content_version,created_at:event.created_at,actor_name:event.actor_name,...(archiveField(actor,'opinion')?{opinion:event.opinion}:{}),...(archiveField(actor,'reasoning')?{change_reason:event.change_reason}:{})}));
    return result;
  });}
  private decision(actor:ExpenseActor,value:ExpenseRow){const row:ExpenseRow={};for(const key of ['subject_type','subject_name','confirmation_status','confirmed_at','primary_department_name','secondary_department_name','position_snapshot','facts','causality','responsibility_nature'])row[key]=value[key];const party=value.subject_type==='PERSONNEL'?'personnel':value.subject_type==='THIRD_PARTY'?'third_party':'department';for(const key of ['ratio','amount'])if(archiveField(actor,`${party}_${key}`))row[key]=value[key];return row;}
}
