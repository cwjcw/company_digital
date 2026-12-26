import {combinedLegacyReview} from './approval-merge';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';
import { systemJobIdentity } from '../../common/system-job-identity';
import Decimal from 'decimal.js';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { ExtraLogisticsWorkflow } from './extra-logistics.workflow';
import { ExtraLogisticsResponsibility } from './extra-logistics.responsibility';
import { ExtraLogisticsNotifications } from './extra-logistics.notifications';
import { approvalAssert, approvalField, approvalScope, approvalWriteFields } from './extra-logistics-approval.policy';
import { approvalRecordSource } from './extra-logistics-approval.source';
import { approvalChangeReason, assertApprovalTask, expenseMoney, expenseParties, fourPartyAmounts, nextApproval, type ApprovalTaskState, type ExpenseRatios } from './extra-logistics.domain';
import { expenseDate, expenseRatio, expenseText, expenseUuid } from './abnormal-expense-basics.domain';
import { expenseAdmin, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
import { LOGISTICS } from './extra-logistics.policy';
const reviewKeys=['actual_amount','company_ratio','department_ratio','personnel_ratio','third_party_ratio','reasoning','corrective_action','corrective_due_on'];
const monetaryKeys=['actual_amount','company_ratio','department_ratio','personnel_ratio','third_party_ratio'];
type DecisionPlan={before:ExpenseRow;after:ExpenseRow;changed:boolean;affirmExcluded:boolean};
function record(value:unknown,keys:string[],label:string):ExpenseRow{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw new BadRequestException(`${label}无效或包含只读字段`);return value as ExpenseRow;}
function taskState(row:ExpenseRow):ApprovalTaskState{return {id:row.id,assigneeId:row.assignee_id,representedRoles:[],stage:row.stage_key,contentVersion:row.content_version,status:row.status,dueAt:new Date(row.due_at).toISOString()};}
@Injectable()
export class ExtraLogisticsApprovalApplication {
  constructor(private readonly app:ExtraLogisticsApplication,private readonly commands:AbnormalExpenseBasicsApplication,private readonly workflow:ExtraLogisticsWorkflow,private readonly responsibility:ExtraLogisticsResponsibility,private readonly notices:ExtraLogisticsNotifications){}
  private async targetIn(m:EntityManager,id:string,actor:ExpenseActor){
    approvalAssert(actor,'update');approvalAssert(actor);const params:unknown[]=[actor.tenantId,expenseUuid(id,'审批任务')],scope=`(${approvalScope(actor,params,'read')}) AND (${approvalScope(actor,params,'update')})`;
    const [task]=await m.query(`SELECT record.expense_id,record.workflow_instance_id FROM ${approvalRecordSource} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})`,params);
    if(!task)throw new NotFoundException('任务不存在或无权操作');return task as ExpenseRow;
  }
  private async plansIn(m:EntityManager,row:ExpenseRow,instance:ExpenseRow,input:unknown,confirmIds:unknown,actor:ExpenseActor){
    const changes=input===undefined?[]:input;if(!Array.isArray(changes)||changes.length>200||confirmIds!==undefined&&(!Array.isArray(confirmIds)||confirmIds.length>200))throw new BadRequestException('责任主体确认数据无效');
    const confirm=(confirmIds??[]).map((id:unknown)=>expenseUuid(id,'责任结果行')) as string[];
    if(changes.length||confirm.length)approvalWriteFields(actor,{responsibility_decisions:changes});
    const before:ExpenseRow[]=await m.query('SELECT * FROM extra_logistics_responsibility_decisions WHERE tenant_id=$1 AND expense_id=$2::uuid AND input_content_version=$3 ORDER BY id FOR UPDATE',[row.tenant_id,row.id,instance.initial_content_version]),plans:DecisionPlan[]=[],seen=new Set<string>();
    if(new Set(confirm).size!==confirm.length||confirm.some(id=>!before.some(decision=>decision.id===id)))throw new BadRequestException('责任确认行重复或不属于本次判定');
    for(const raw of changes){
      const values=record(raw,['id','ratio','facts','causality','responsibility_nature','confirmation_status'],'责任结果'),id=expenseUuid(values.id,'责任结果行'),old=before.find(decision=>decision.id===id);
      if(old&&Object.hasOwn(values,'ratio')&&!approvalField(actor,(old.subject_type==='PERSONNEL'?'personnel':old.subject_type==='THIRD_PARTY'?'third_party':'department')+'_ratio'))throw new ForbiddenException('无此主体承担比例字段读取权限');
      if(!old||seen.has(id))throw new BadRequestException('责任结果行不存在、重复或不属于本次判定');seen.add(id);const after={...old};
      for(const [key,value] of Object.entries(values)){
        if(key==='id')continue;
        if(key==='ratio')after.ratio=expenseRatio(value,'主体分摊比例');
        else if(key==='confirmation_status'){if(!['SUGGESTED','EXCLUDED'].includes(String(value)))throw new BadRequestException('正式确认须通过明确的责任事实确认操作');after.confirmation_status=value;}
        else after[key]=expenseText(value,key==='facts'?'责任事实':key==='causality'?'因果关系':'责任性质',key==='responsibility_nature'?200:4000)??'';
      }
      const changed=['ratio','facts','causality','responsibility_nature','confirmation_status'].some(key=>after[key]!==old[key]);plans.push({before:old,after,changed,affirmExcluded:values.confirmation_status==='EXCLUDED'});
    }
    return {before,plans,confirm,revived:confirm.some(id=>before.find(decision=>decision.id===id)?.confirmation_status==='EXCLUDED')};
  }
  async act(id:string,raw:unknown,key:unknown,actor:ExpenseActor){
    const body=record(raw,['expectedVersion','taskVersion','action','changes','decisions','confirmDecisionIds','opinion','changeReason','confirmFinancial'],'审批操作');
    if(!['SAVE','APPROVE','RETURN'].includes(body.action)||!Number.isInteger(body.expectedVersion)||!Number.isInteger(body.taskVersion)||body.confirmFinancial!==undefined&&typeof body.confirmFinancial!=='boolean')throw new BadRequestException('审批动作、版本或确认值无效');
    return this.app.transaction(actor,async m=>{
      const target=await this.targetIn(m,id,actor);
      return this.commands.receiptIn(m,actor,key,{taskId:id,body},async()=>{
        const [row]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[actor.tenantId,target.expense_id]);
        const [instance]=await m.query('SELECT * FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[actor.tenantId,target.workflow_instance_id]);
        const [task]=await m.query('SELECT * FROM extra_logistics_approval_tasks WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[actor.tenantId,id]);
        if(!row||!instance||!task||row.workflow_instance_id!==instance.id||row.status!=='APPROVING'||instance.status!=='ACTIVE'||task.stage_key!==row.current_stage||task.review_round!==instance.review_round)throw new ConflictException('任务已结束或不属于当前有效节点');
        if(task.assignee_id!==actor.userId)throw new ForbiddenException('只能处理本人实际审批任务，管理员不能代替他人确认');
        if(row.version!==body.expectedVersion||task.version!==body.taskVersion)throw new ConflictException('单据或任务已变更，请刷新后重新确认');
        assertApprovalTask(taskState(task),actor.userId!,row.content_version,new Date());
        const changes=body.changes===undefined?{}:record(body.changes,reviewKeys,'审批变更');approvalWriteFields(actor,changes);
        if(Object.hasOwn(body,'opinion'))approvalWriteFields(actor,{opinion:body.opinion});
        const previousOpinion=(await m.query("SELECT opinion FROM extra_logistics_approval_events WHERE tenant_id=$1 AND task_id=$2::uuid AND event_type IN('DRAFT_SAVED','APPROVED','RETURNED') ORDER BY created_at DESC,id DESC LIMIT 1",[actor.tenantId,id]))[0]?.opinion??null;
        const opinion=Object.hasOwn(body,'opinion')?expenseText(body.opinion,'审批意见',4000):previousOpinion;
        const reason=expenseText(body.changeReason,'修改原因',4000);
        if(body.action==='RETURN'){
          if(!opinion)throw new BadRequestException('退回时必须填写原因');if(Object.keys(changes).length||body.decisions?.length||body.confirmDecisionIds?.length||body.confirmFinancial)throw new BadRequestException('退回操作不同时修改判定内容或确认经济责任');
          const updated=await m.query("UPDATE extra_logistics_approval_tasks SET status='RETURNED',completed_at=clock_timestamp(),updated_at=clock_timestamp(),updated_by=$3::text,version=version+1 WHERE tenant_id=$1 AND id=$2::uuid AND status='PENDING' AND due_at>clock_timestamp() RETURNING id",[actor.tenantId,id,actor.userId]);if(!this.rows(updated).length)throw new ConflictException('任务已超时或被处理');
          await m.query("UPDATE extra_logistics_approval_tasks SET status='CANCELLED',completed_at=clock_timestamp(),updated_at=clock_timestamp(),updated_by=$3::text,version=version+1 WHERE tenant_id=$1 AND workflow_instance_id=$2::uuid AND status='PENDING'",[actor.tenantId,instance.id,actor.userId]);
          await this.workflow.eventIn(m,row,'RETURNED',actor.userId,{taskId:id,opinion,before:{contentVersion:row.content_version}});
          await m.query("UPDATE extra_logistics_expenses SET status='RETURNED',current_stage=NULL,version=version+1,updated_at=now(),updated_by=$3::text WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,row.id,actor.userId]);
          await m.query("UPDATE abnormal_workflow_instances SET status='RETURNED',current_stage=NULL,completed_at=now(),updated_by=$3::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,instance.id,actor.userId]);
          await this.notices.enqueueIn(m,{...row,current_stage:null},'RETURNED',row.initiator_id,actor);await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.returned',null,{taskId:id,opinion},'workflow');return this.resultIn(m,row.id,actor);
        }
        const next:ExpenseRow={...row};
        for(const [field,value] of Object.entries(changes))next[field]=field==='actual_amount'?value==null||value===''?null:expenseMoney(value):field.endsWith('_ratio')?expenseRatio(value,label(field)):field==='corrective_due_on'?value==null||value===''?null:expenseDate(value,'整改时间'):expenseText(value,label(field),field==='reasoning'?20000:4000);
        const changedKeys=reviewKeys.filter(field=>next[field]!==row[field]),financialChanged=approvalChangeReason(row,next,reason),decision=await this.plansIn(m,row,instance,body.decisions,body.confirmDecisionIds,actor);
        if((changedKeys.length||decision.revived||decision.plans.some(plan=>plan.changed))&&!reason)throw new BadRequestException('调整责任事实、主体比例或排除责任时必须填写修改原因');
        const critical=changedKeys.length>0||decision.revived||decision.plans.some(plan=>plan.changed),version=row.content_version+(critical?1:0);
        if(body.action==='SAVE'&&!critical&&!decision.plans.some(plan=>plan.affirmExcluded&&plan.before.confirmed_content_version!==version)&&opinion===previousOpinion&&!decision.confirm.some(id=>{const old=decision.before.find(item=>item.id===id);return !old||old.confirmation_status!=='CONFIRMED'||old.confirmed_content_version!==version;})&&(!Object.hasOwn(changes,'actual_amount')||row.actual_amount_manually_changed))return this.resultIn(m,row.id,actor);
        const ratio=Object.fromEntries(expenseParties.map(party=>[party,next[party+'_ratio']])) as ExpenseRatios;
        const amounts=next.actual_amount==null?Object.fromEntries(expenseParties.map(party=>[party,null])):fourPartyAmounts(next.actual_amount,ratio,body.action==='APPROVE');
        const oldPersonal=row.personnel_amount==null?null:new Decimal(row.personnel_amount),newPersonal=amounts.personnel==null?null:new Decimal(amounts.personnel);
        const material=row.current_stage!=='DEPARTMENT'&&(newPersonal?.gt(0)&&(!oldPersonal||newPersonal.gt(oldPersonal))||decision.revived||decision.plans.some(plan=>plan.changed&&(plan.after.ratio!==plan.before.ratio||plan.after.confirmation_status!==plan.before.confirmation_status)));
        const reviewReason=material?'后序阶段存在个人经济责任新增、加重或责任主体分摊重大变化，需专门人工复核':row.manual_review_reason;
        if(critical){
          await m.query("UPDATE extra_logistics_responsibility_decisions SET confirmation_status='SUGGESTED',confirmed_by=NULL,confirmed_at=NULL,confirmed_content_version=NULL,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND expense_id=$2::uuid AND input_content_version=$3 AND confirmation_status='CONFIRMED'",[actor.tenantId,row.id,instance.initial_content_version]);
          await m.query("UPDATE extra_logistics_approval_tasks SET status='PENDING',content_version=$4,completed_at=NULL,version=version+1,updated_at=now(),updated_by=$5::text WHERE tenant_id=$1 AND workflow_instance_id=$2::uuid AND stage_key=$3 AND review_round=$6 AND status IN('PENDING','APPROVED')",[actor.tenantId,instance.id,row.current_stage,version,actor.userId,instance.review_round]);
        }
        for(const plan of decision.plans.filter(plan=>plan.changed||plan.affirmExcluded))await m.query("UPDATE extra_logistics_responsibility_decisions SET ratio=$3,facts=$4,causality=$5,responsibility_nature=$6,confirmation_status=$7::varchar,confirmed_by=CASE WHEN $7::varchar='EXCLUDED' THEN $8::uuid ELSE NULL END,confirmed_at=CASE WHEN $7::varchar='EXCLUDED' THEN clock_timestamp() ELSE NULL END,confirmed_content_version=CASE WHEN $7::varchar='EXCLUDED' THEN $9::integer ELSE NULL END,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,plan.before.id,plan.after.ratio,plan.after.facts,plan.after.causality,plan.after.responsibility_nature,plan.after.confirmation_status==='CONFIRMED'?'SUGGESTED':plan.after.confirmation_status,actor.userId,version]);
        if(decision.confirm.length){
          const rows:ExpenseRow[]=await m.query('SELECT * FROM extra_logistics_responsibility_decisions WHERE tenant_id=$1 AND expense_id=$2::uuid AND id=ANY($3::uuid[])',[actor.tenantId,row.id,decision.confirm]);
          if(rows.some(subject=>!subject.facts.trim()||!subject.causality.trim()||!subject.responsibility_nature.trim()))throw new BadRequestException('确认责任时必须明确责任性质、实际事实和因果');
          await m.query("UPDATE extra_logistics_responsibility_decisions SET confirmation_status='CONFIRMED',confirmed_by=$4::uuid,confirmed_at=clock_timestamp(),confirmed_content_version=$5,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND expense_id=$2::uuid AND id=ANY($3::uuid[]) AND (confirmation_status<>'CONFIRMED' OR confirmed_content_version IS DISTINCT FROM $5)",[actor.tenantId,row.id,decision.confirm,actor.userId,version]);
        }
        const projection={...instance.business_snapshot,...Object.fromEntries(reviewKeys.map(field=>[field,next[field]])),...Object.fromEntries(expenseParties.map(party=>[party+'_amount',amounts[party]])),content_version:version};
        const values=reviewKeys.map(field=>next[field]);
        await m.query(`UPDATE extra_logistics_expenses SET ${reviewKeys.map((field,index)=>`${field}=$${index+4}`).join(',')},company_amount=$12,department_amount=$13,personnel_amount=$14,third_party_amount=$15,content_version=$16,requires_manual_review=requires_manual_review OR $17,manual_review_reason=$18,actual_amount_manually_changed=actual_amount_manually_changed OR $19,version=version+1,updated_at=now(),updated_by=$3::text WHERE tenant_id=$1 AND id=$2::uuid`,[actor.tenantId,row.id,actor.userId,...values,amounts.company,amounts.department,amounts.personnel,amounts.third_party,version,Boolean(material),reviewReason,Object.hasOwn(changes,'actual_amount')]);
        await m.query('UPDATE abnormal_workflow_instances SET content_version=$3,business_snapshot=$4::jsonb,version=version+1,updated_at=now(),updated_by=$5::text WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,instance.id,version,JSON.stringify(projection),actor.userId]);
        const [current]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,row.id]);
        if(Object.hasOwn(changes,'actual_amount'))await this.severityIn(m,current,actor);
        await this.responsibility.recomputeAmountsIn(m,current,instance.initial_content_version);
        await m.query("UPDATE extra_logistics_approval_tasks task SET review_snapshot=instance.business_snapshot FROM abnormal_workflow_instances instance WHERE task.tenant_id=$1 AND task.workflow_instance_id=$2::uuid AND task.stage_key=$3 AND task.review_round=instance.review_round AND task.status IN('PENDING','APPROVED') AND instance.tenant_id=task.tenant_id AND instance.id=task.workflow_instance_id",[actor.tenantId,instance.id,current.current_stage]);
        if(body.confirmFinancial){
          approvalWriteFields(actor,{financial_confirmation:true});if(![...monetaryKeys,...expenseParties.map(party=>party+'_amount'),'responsibility_decisions'].every(field=>approvalField(actor,field)))throw new ForbiddenException('缺少完成经济责任复核所需的字段读取权限');
        }
        if(body.action==='APPROVE'){
          const distribution=await this.responsibility.distributionIn(m,current,instance.initial_content_version);if(!distribution.ready)throw new BadRequestException(distribution.reason);
          const updated=await m.query("UPDATE extra_logistics_approval_tasks SET status='APPROVED',completed_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp(),updated_by=$3::text WHERE tenant_id=$1 AND id=$2::uuid AND status='PENDING' AND due_at>clock_timestamp() RETURNING id",[actor.tenantId,id,actor.userId]);if(!this.rows(updated).length)throw new ConflictException('任务已超时或被处理');
        }else await m.query('UPDATE extra_logistics_approval_tasks SET version=version+1,updated_at=now(),updated_by=$3::text WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,id,actor.userId]);
        await this.assertUpdatedScopeIn(m,id,actor);
        const afterDecisions=await m.query('SELECT * FROM extra_logistics_responsibility_decisions WHERE tenant_id=$1 AND expense_id=$2::uuid AND input_content_version=$3 ORDER BY id',[actor.tenantId,row.id,instance.initial_content_version]);
        await this.workflow.eventIn(m,current,body.action==='APPROVE'?'APPROVED':'DRAFT_SAVED',actor.userId,{taskId:id,opinion,reason,before:{financial:Object.fromEntries(reviewKeys.map(field=>[field,row[field]])),decisions:decision.before,contentVersion:row.content_version},after:{financial:Object.fromEntries(reviewKeys.map(field=>[field,current[field]])),decisions:afterDecisions,financialConfirmed:body.action==='APPROVE'&&body.confirmFinancial===true,contentVersion:version}});
        if(critical){const pending:ExpenseRow[]=await m.query("SELECT id,assignee_id,due_at FROM extra_logistics_approval_tasks WHERE tenant_id=$1 AND workflow_instance_id=$2::uuid AND stage_key=$3 AND status='PENDING'",[actor.tenantId,instance.id,current.current_stage]);for(const recipient of pending)await this.notices.enqueueIn(m,current,'RECONFIRM',recipient.assignee_id,actor,{taskId:recipient.id,dueAt:recipient.due_at,message:'本阶段实际判定内容已变更，请查看差异并重新确认同一版本；原截止时间保持不变。'});}
        if(body.action==='APPROVE')await this.advanceIn(m,current,actor);
        await this.commands.auditIn(m,actor,LOGISTICS,row.id,body.action==='APPROVE'?'extra_logistics.approved':'extra_logistics.review_saved',{taskId:id,contentVersion:row.content_version},{taskId:id,contentVersion:version,changedFields:changedKeys,financialChanged,reason},'workflow');return this.resultIn(m,row.id,actor);
      });
    });
  }
  private rows(value:any):ExpenseRow[]{return Array.isArray(value?.[0])?value[0]:value??[];}
  private async resultIn(m:EntityManager,id:string,actor:ExpenseActor){const [row]=await m.query('SELECT id,version,status FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,id]);return row as ExpenseRow;}
  private async assertUpdatedScopeIn(m:EntityManager,id:string,actor:ExpenseActor){const params:unknown[]=[actor.tenantId,id],scope=`(${approvalScope(actor,params,'read')}) AND (${approvalScope(actor,params,'update')})`;const [allowed]=await m.query(`SELECT record.id FROM ${approvalRecordSource} record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})`,params);if(!allowed)throw new NotFoundException('修改后记录不属于授权数据范围');}
  private async severityIn(m:EntityManager,row:ExpenseRow,actor:ExpenseActor){
    const levels=row.actual_amount==null?[]:await m.query('SELECT id FROM incident_severity_levels WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL AND ($2::numeric>amount_min OR include_min AND $2::numeric=amount_min) AND (amount_max IS NULL OR $2::numeric<amount_max OR include_max AND $2::numeric=amount_max)',[actor.tenantId,row.actual_amount]);
    if(row.actual_amount!=null&&levels.length!==1)throw new ConflictException('事故级别配置缺失或重叠');row.severity_level_id=levels[0]?.id??null;await m.query('UPDATE extra_logistics_expenses SET severity_level_id=$3::uuid WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,row.id,row.severity_level_id]);
    await m.query("UPDATE abnormal_workflow_instances SET business_snapshot=jsonb_set(business_snapshot,'{severity_level_id}',$3::jsonb) WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,row.workflow_instance_id,JSON.stringify(row.severity_level_id)]);
  }
  async advanceIn(m:EntityManager,row:ExpenseRow,actor:ExpenseActor){
    const tasks:ExpenseRow[]=await m.query("SELECT * FROM extra_logistics_approval_tasks WHERE tenant_id=$1 AND workflow_instance_id=$2::uuid AND stage_key=$3 AND review_round=(SELECT review_round FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$2::uuid) AND status<>'CANCELLED' ORDER BY id",[actor.tenantId,row.workflow_instance_id,row.current_stage]);
    if(row.current_stage==='LIU_LIQIU'&&row.actual_amount==null)return this.pendingReviewIn(m,row,actor,'实际金额尚未明确，不能将未知值当0判断5000元分支');
    const next=nextApproval(row.current_stage,tasks.map(taskState),row.content_version,row.actual_amount,true);if(!next)return;
    const merged=next==='LIU_YIXIANG'&&combinedLegacyReview(row,tasks);
    if(!merged&&next!=='ARCHIVED'&&next!=='PENDING_REVIEW'){await this.workflow.enterStageIn(m,row,next,actor);return;}
    if(!await this.workflow.completionRecipientsReadyIn(m,row,actor))return;
    const result=await this.responsibility.archiveIn(m,row,actor);
    if(!result.ready){await this.pendingReviewIn(m,row,actor,result.reason);return;}
    const [after]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,row.id]);
    await this.workflow.eventIn(m,{...after,current_stage:row.current_stage},'ARCHIVED',actor.userId,{after:{historyDocumentId:result.historyDocumentId,...(merged?{mergedRoles:['LIU_LIQIU','LIU_YIXIANG'],signedTask:tasks[0]!.id}:{})}});
    const graph=await this.app.graphIn(m,after),decisions=await m.query('SELECT decision.* FROM extra_logistics_responsibility_decisions decision JOIN abnormal_workflow_instances instance ON instance.tenant_id=decision.tenant_id AND instance.business_id=decision.expense_id AND instance.initial_content_version=decision.input_content_version WHERE decision.tenant_id=$1 AND instance.id=$2::uuid ORDER BY decision.id',[actor.tenantId,after.workflow_instance_id]);
    const events=await m.query("SELECT event.id,event.stage_key,event.event_type,event.content_version,event.opinion,event.change_reason,event.created_at,COALESCE(NULLIF(person.display_name,''),person.username) actor_name FROM extra_logistics_approval_events event LEFT JOIN users person ON person.tenant_id=event.tenant_id AND person.id=event.actor_id WHERE event.tenant_id=$1 AND event.workflow_instance_id=$2::uuid ORDER BY event.created_at,event.id",[actor.tenantId,after.workflow_instance_id]);
    const labels:ExpenseRow={initiator_id:after.initiator_name,initiator_department_id:after.initiator_department_name,receiving_department_id:after.receiving_department_name,sales_delivery_id:after.sales_delivery_label??null};
    for(const [key,table,label] of [['subcategory_id','abnormal_expense_categories','sub_category'],['severity_level_id','incident_severity_levels','severity_name']]){const [choice]=await m.query(`SELECT ${label} label FROM ${table} WHERE tenant_id=$1 AND id=$2::uuid`,[actor.tenantId,after[key]]);labels[key]=choice?.label??null;}
    labels.stage_ids=(await m.query('SELECT stage_name FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND id=ANY($2::uuid[]) ORDER BY sort_order,id',[actor.tenantId,graph.stage_ids])).map((stage:ExpenseRow)=>stage.stage_name).join('、');
    await m.query('UPDATE abnormal_workflow_instances SET archived_snapshot=$3::jsonb WHERE tenant_id=$1 AND id=$2::uuid AND archived_snapshot IS NULL',[actor.tenantId,after.workflow_instance_id,JSON.stringify({...graph,responsibility_decisions:decisions,approval_history:events,_labels:labels})]);
    await this.notices.enqueueIn(m,after,'COMPLETED',after.initiator_id,actor);
    for(const recipientId of after.workflow_definition_snapshot.ccUserIds)await this.notices.enqueueIn(m,after,'CC',recipientId,actor,{archiveCopyId:after.workflow_instance_id});
  }
  resumeConfiguration(id:string,body:{expectedVersion:number;reason:string},key:unknown,actor:ExpenseActor){return this.workflow.resumeConfiguration(id,body,key,actor,(m,row,current)=>this.advanceIn(m,row,current));}
  private async pendingReviewIn(m:EntityManager,row:ExpenseRow,actor:ExpenseActor,reason:string){
    await m.query("UPDATE extra_logistics_expenses SET status='PENDING_REVIEW',version=version+1,updated_at=now(),updated_by=$3::text WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,row.id,actor.userId]);
    await m.query("UPDATE abnormal_workflow_instances SET status='PENDING_REVIEW',completed_at=now(),version=version+1,updated_at=now(),updated_by=$3::text WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,row.workflow_instance_id,actor.userId]);
    await this.workflow.eventIn(m,row,'PENDING_REVIEW',actor.userId,{after:{reason}});await this.notices.enqueueIn(m,row,'COMPLETED',row.initiator_id,actor,{message:'流程节点已结束，但仍需有效人工核验；本单尚未归档，也未纳入正式责任历史。'});
  }
  /** A dedicated, explicit human review cycle repeats the normal approvers.
   * Old timeouts/opinions are immutable; no administrator signs for an assignee. */
  async reopenReview(id:string,raw:unknown,key:unknown,actor:ExpenseActor){
    const body=record(raw,['expectedVersion','reason'],'人工复核发起'),reason=expenseText(body.reason,'人工复核原因',4000,true);
    approvalAssert(actor);approvalAssert(actor,'update');approvalWriteFields(actor,{financial_confirmation:true});
    return this.app.transaction(actor,async m=>{
      const params:unknown[]=[actor.tenantId,expenseUuid(id),actor.userId],scope=`(${approvalScope(actor,params,'read')}) AND (${approvalScope(actor,params,'update')})`;
      const [allowed]=await m.query(`SELECT record.id FROM ${approvalRecordSource} record WHERE record.tenant_id=$1 AND record.expense_id=$2::uuid AND record.assignee_id=$3::uuid AND record.workflow_instance_id=record.current_workflow_instance_id AND (${scope}) LIMIT 1`,params);if(!allowed)throw new NotFoundException('没有获权的人工复核单据');
      return this.commands.receiptIn(m,actor,key,{expenseId:id,body,action:'reopen_review'},async()=>{
        const [row]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid AND deleted_at IS NULL FOR UPDATE',[actor.tenantId,id]);
        if(!Number.isInteger(body.expectedVersion)||row.version!==body.expectedVersion)throw new ConflictException('单据已变更，请刷新');
        if(row.status!=='PENDING_REVIEW')throw new ConflictException('仅待人工核验的单据可发起专门复核');
        const [instance]=await m.query('SELECT * FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[actor.tenantId,row.workflow_instance_id]);
        const snapshot=row.workflow_definition_snapshot,eligible=[...(snapshot.assignments.FINANCE??[]),...(snapshot.assignments.MARKETING_FINANCE??[]).filter((assignment:ExpenseRow)=>assignment.roles.includes('FINANCE')),...(snapshot.assignments[row.current_stage]??[])].some((assignment:ExpenseRow)=>assignment.userId===actor.userId);
        if(!eligible)throw new ForbiddenException('须由本实例实际财务负责人或终审人员发起复核，管理员不能替代');
        const pending=await m.query("SELECT id FROM extra_logistics_approval_tasks WHERE tenant_id=$1 AND workflow_instance_id=$2::uuid AND status='PENDING' LIMIT 1",[actor.tenantId,instance.id]);if(pending.length)throw new ConflictException('尚有有效任务，不能另起复核延长时限');
        await m.query("UPDATE abnormal_workflow_instances SET review_round=review_round+1,status='ACTIVE',current_stage='DEPARTMENT',completed_at=NULL,updated_at=now(),updated_by=$3::text,version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,instance.id,actor.userId]);
        await m.query("UPDATE extra_logistics_expenses SET status='APPROVING',current_stage='DEPARTMENT',requires_manual_review=false,manual_review_reason=NULL,updated_at=now(),updated_by=$3::text,version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[actor.tenantId,id,actor.userId]);
        const next={...row,status:'APPROVING',current_stage:'DEPARTMENT'};
        await this.workflow.eventIn(m,next,'REVIEW_REOPENED',actor.userId,{reason,before:{reviewRound:instance.review_round,manualReviewReason:row.manual_review_reason},after:{reviewRound:instance.review_round+1}});
        await this.workflow.enterStageIn(m,next,'DEPARTMENT',actor);
        await this.commands.auditIn(m,actor,LOGISTICS,id,'extra_logistics.manual_review_reopened',{reviewRound:instance.review_round},{reviewRound:instance.review_round+1,reason},'workflow');return this.resultIn(m,id,actor);
      });
    });
  }
  async timeoutDue(actor:ExpenseActor){
    if(!expenseAdmin(actor)&&!actor.permissions.includes('extra-logistics-workflow:timeout'))throw new ForbiddenException('无正式超时协调权限');
    return this.expireDue(actor,work=>this.app.transaction(actor,work));
  }
  /** Server-only scheduler entry. The retained disabled identity never passes
   * ordinary user authentication and receives no approval/signature authority. */
  async timeoutDueSystem(db:DataSource,tenantId:string,requestId:string){
    const identity=await systemJobIdentity(db,tenantId),actor:ExpenseActor={...identity,requestId,permissions:['extra-logistics-workflow:timeout']};
    return this.expireDue(actor,work=>db.transaction(async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
      await systemJobIdentity(m,tenantId);
      return work(m);
    }));
  }
  private async expireDue(actor:ExpenseActor,transaction:<T>(work:(m:EntityManager)=>Promise<T>)=>Promise<T>){
    const candidates=await transaction(m=>m.query("SELECT DISTINCT task.expense_id FROM extra_logistics_approval_tasks task JOIN extra_logistics_expenses expense ON expense.tenant_id=task.tenant_id AND expense.id=task.expense_id AND expense.workflow_instance_id=task.workflow_instance_id AND expense.current_stage=task.stage_key WHERE task.tenant_id=$1 AND task.status='PENDING' AND task.due_at<=clock_timestamp() AND expense.status='APPROVING' AND expense.deleted_at IS NULL ORDER BY task.expense_id LIMIT 100",[actor.tenantId]));
    let expired=0;
    for(const candidate of candidates)expired+=await transaction(async m=>{
      const [row]=await m.query("SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid AND status='APPROVING' FOR UPDATE",[actor.tenantId,candidate.expense_id]);if(!row)return 0;
      await m.query('SELECT id FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[actor.tenantId,row.workflow_instance_id]);
      const updated=await m.query("UPDATE extra_logistics_approval_tasks SET status='TIMED_OUT',completed_at=due_at,version=version+1,updated_at=clock_timestamp(),updated_by='system:timeout' WHERE tenant_id=$1 AND workflow_instance_id=$2::uuid AND stage_key=$3 AND status='PENDING' AND due_at<=clock_timestamp() RETURNING *",[actor.tenantId,row.workflow_instance_id,row.current_stage]),tasks=this.rows(updated);
      if(!tasks.length)return 0;
      for(const task of tasks)await this.workflow.eventIn(m,{...row,content_version:task.content_version},'TIMED_OUT',null,{taskId:task.id,after:{dueAt:task.due_at,processedAt:new Date().toISOString(),financialConfirmed:false}});
      await this.advanceIn(m,row,actor);await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.timed_out',null,{taskIds:tasks.map(task=>task.id),stage:row.current_stage},'system');return tasks.length;
    });
    return {expired};
  }
}
function label(field:string){return ({actual_amount:'实际金额',company_ratio:'公司承担比例',department_ratio:'部门承担比例',personnel_ratio:'个人承担比例',third_party_ratio:'第三方承担比例',reasoning:'判定依据',corrective_action:'改善对策'} as Record<string,string>)[field]??field;}
