import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import {combinedLegacyReview} from './approval-merge';
import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import { allocateCents } from '../abnormal-cost/abnormal-cost-p0-calculation';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { expenseText } from './abnormal-expense-basics.domain';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';
import { fourPartyAmounts, type ExpenseParty } from './extra-logistics.domain';
import { LOGISTICS } from './extra-logistics.policy';
type Distribution={ready:false;reason:string}|{ready:true;reason:null;decisions:ExpenseRow[];pools:Record<ExpenseParty,string|null>;amounts:Record<string,string>};
type ArchiveReady={ready:false;reason:string}|(Extract<Distribution,{ready:true}>&{proof:ExpenseRow;instance:ExpenseRow});

@Injectable()
export class ExtraLogisticsResponsibility {
  constructor(private readonly commands:AbnormalExpenseBasicsApplication){}
  /** Must be called under the expense/instance row locks. A timeout cannot
   * produce this human proof, and an AI suggestion cannot produce confirmed facts. */
  async readyIn(m:EntityManager,row:ExpenseRow):Promise<ArchiveReady>{
    if(row.requires_manual_review)return {ready:false,reason:row.manual_review_reason??'个人经济责任新增/加重或重大变更尚需专门人工复核'};
    if(row.status!=='APPROVING'||!row.workflow_instance_id)return {ready:false,reason:'当前没有可归档的正式审批实例'};
    if(!['LIU_LIQIU','LIU_YIXIANG'].includes(row.current_stage))return {ready:false,reason:'尚未完成后端规定的最终审批阶段'};
    const params=[row.tenant_id,row.id,row.workflow_instance_id,row.content_version];
    const [proof]=await m.query(`SELECT event.id,event.actor_id,event.created_at FROM extra_logistics_approval_events event
      JOIN extra_logistics_approval_tasks task ON task.tenant_id=event.tenant_id AND task.id=event.task_id
      WHERE event.tenant_id=$1 AND event.expense_id=$2::uuid AND event.workflow_instance_id=$3::uuid AND event.content_version=$4 AND event.event_type='APPROVED'
        AND task.status='APPROVED' AND task.review_round=(SELECT review_round FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$3::uuid) AND task.content_version=$4 AND event.after_json->>'financialConfirmed'='true' ORDER BY event.created_at DESC,event.id DESC LIMIT 1`,params);
    if(!proof)return {ready:false,reason:'当前内容版本缺少有效人工经济责任复核；超时流转不等于同意'};
    const [instance]=await m.query('SELECT * FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$3::uuid AND business_id=$2::uuid AND content_version=$4 AND status=\'ACTIVE\'',[...params]);
    if(!instance)return {ready:false,reason:'流程实例与当前内容版本不一致'};
    const tasks:ExpenseRow[]=await m.query('SELECT stage_key,status,content_version,assignee_id FROM extra_logistics_approval_tasks WHERE tenant_id=$1 AND workflow_instance_id=$3::uuid AND expense_id=$2::uuid AND review_round=(SELECT review_round FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$3::uuid) AND status<>\'CANCELLED\'',params.slice(0,3));
    if(row.current_stage==='LIU_LIQIU'&&new Decimal(row.actual_amount??-1).gt(5000)&&!combinedLegacyReview(row,tasks))
      return {ready:false,reason:'超过阈值且加签尚未完成'};
    for(const stage of ['DEPARTMENT','MARKETING_FINANCE','ZHU_YONGYUAN','LIU_LIQIU',...(row.current_stage==='LIU_YIXIANG'?['LIU_YIXIANG']:[])])if(!tasks.some(task=>task.stage_key===stage)||tasks.some(task=>task.stage_key===stage&&!['APPROVED','TIMED_OUT'].includes(task.status))||stage===row.current_stage&&tasks.some(task=>task.stage_key===stage&&task.status==='APPROVED'&&task.content_version!==row.content_version))return {ready:false,reason:'规定的审批阶段尚未合法完成或当前确认已过期'};
    const [unresolved]=await m.query("SELECT id FROM extra_logistics_responsibility_decisions WHERE tenant_id=$1 AND expense_id=$2::uuid AND input_content_version=$3 AND (confirmation_status='SUGGESTED' OR confirmation_status='EXCLUDED' AND (confirmed_by IS NULL OR confirmed_content_version IS DISTINCT FROM $4)) LIMIT 1",[row.tenant_id,row.id,instance.initial_content_version,row.content_version]);
    if(unresolved)return {ready:false,reason:'尚有责任建议未由人工明确确认或排除，不能静默遗漏正式责任事实'};
    const distribution=await this.distributionIn(m,row,instance.initial_content_version);if(!distribution.ready)return distribution;
    if(new Decimal(distribution.pools.personnel!).gt(0)){
      const [finalHuman]=await m.query("SELECT event.id FROM extra_logistics_approval_events event JOIN extra_logistics_approval_tasks task ON task.tenant_id=event.tenant_id AND task.id=event.task_id WHERE event.tenant_id=$1 AND event.expense_id=$2::uuid AND event.workflow_instance_id=$3::uuid AND event.content_version=$4 AND event.event_type='APPROVED' AND task.stage_key=$5 AND task.status='APPROVED' AND task.review_round=(SELECT review_round FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$3::uuid) AND task.content_version=$4 AND event.after_json->>'financialConfirmed'='true' LIMIT 1",[...params,row.current_stage]);
      if(!finalHuman)return {ready:false,reason:'个人经济责任尚缺终审节点当前版本的有效人工经济复核，超时不能代为确认'};
    }
    return {...distribution,proof,instance};
  }
  async distributionIn(m:EntityManager,row:ExpenseRow,initialContentVersion:number):Promise<Distribution>{
    let pools:Record<ExpenseParty,string|null>;
    try{pools=fourPartyAmounts(row.actual_amount,{company:row.company_ratio,department:row.department_ratio,personnel:row.personnel_ratio,third_party:row.third_party_ratio},true);}catch(error){return {ready:false,reason:(error as Error).message};}
    const decisions:ExpenseRow[]=await m.query("SELECT * FROM extra_logistics_responsibility_decisions WHERE tenant_id=$1 AND expense_id=$2::uuid AND input_content_version=$3 AND confirmation_status='CONFIRMED' ORDER BY id",[row.tenant_id,row.id,initialContentVersion]);
    const personnel:ExpenseRow[]=await m.query('SELECT user_id FROM extra_logistics_personnel WHERE tenant_id=$1 AND expense_id=$2::uuid',[row.tenant_id,row.id]);
    const departments:ExpenseRow[]=await m.query('SELECT primary_department_id,secondary_department_id FROM extra_logistics_departments WHERE tenant_id=$1 AND expense_id=$2::uuid',[row.tenant_id,row.id]);
    for(const decision of decisions){
      if(!decision.confirmed_by||!decision.confirmed_at||decision.confirmed_content_version!==row.content_version||!decision.facts.trim()||!decision.causality.trim())return {ready:false,reason:'责任事实必须在当前内容版本经过人工确认'};
      if(decision.subject_type==='PERSONNEL'&&!personnel.some(p=>p.user_id===decision.subject_id))return {ready:false,reason:'责任人员必须为本单明确的真实人员'};
      if(decision.subject_type==='DEPARTMENT'&&!departments.some(d=>d.primary_department_id===decision.subject_id||d.secondary_department_id===decision.subject_id))return {ready:false,reason:'责任部门必须有本单历史部门身份'};
      if(decision.subject_type==='THIRD_PARTY'&&!row.supplier_name)return {ready:false,reason:'第三方经济责任必须明确实际外部主体及依据'};
    }
    const amounts:Record<string,string>={};
    for(const [party,type] of [['department','DEPARTMENT'],['personnel','PERSONNEL'],['third_party','THIRD_PARTY']] as const){
      const group=decisions.filter(decision=>decision.subject_type===type),pool=pools[party]!;
      if(new Decimal(pool).gt(0)&&!group.length)return {ready:false,reason:`${party==='department'?'部门':party==='personnel'?'个人':'第三方'}承担金额尚缺正式确认主体`};
      if(new Decimal(pool).isZero()){for(const decision of group)amounts[decision.id]='0.00';}
      else try{if(group.some(decision=>decision.ratio==null))throw new Error();Object.assign(amounts,allocateCents(pool,group.map(decision=>({id:decision.id,ratio:decision.ratio}))));}catch{return {ready:false,reason:'主体比例必须明确并与对应承担池合计一致'};}
    }
    return {ready:true,reason:null,decisions,pools,amounts};
  }
  async recomputeAmountsIn(m:EntityManager,row:ExpenseRow,initialVersion:number){
    const decisions:ExpenseRow[]=await m.query('SELECT id,subject_type,ratio,confirmation_status FROM extra_logistics_responsibility_decisions WHERE tenant_id=$1 AND expense_id=$2::uuid AND input_content_version=$3 ORDER BY id',[row.tenant_id,row.id,initialVersion]),amounts:Record<string,string|null>=Object.fromEntries(decisions.map(decision=>[decision.id,null]));
    for(const [party,type] of [['department','DEPARTMENT'],['personnel','PERSONNEL'],['third_party','THIRD_PARTY']] as const){
      const pool=row[party+'_amount'],group=decisions.filter(decision=>decision.subject_type===type&&decision.confirmation_status!=='EXCLUDED');
      if(pool==null)continue;
      if(new Decimal(pool).isZero())for(const decision of group)amounts[decision.id]='0.00';
      else if(group.length&&group.every(decision=>decision.ratio!=null))try{Object.assign(amounts,allocateCents(pool,group.map(decision=>({id:decision.id,ratio:decision.ratio}))));}catch{/* Unresolved draft splits stay null and cannot pass final validation. */}
    }
    if(decisions.length)await m.query('UPDATE extra_logistics_responsibility_decisions decision SET amount=value.amount,updated_at=now(),version=version+1 FROM jsonb_to_recordset($3::jsonb) AS value(id uuid,amount numeric) WHERE decision.tenant_id=$1 AND decision.expense_id=$2::uuid AND decision.id=value.id AND decision.amount IS DISTINCT FROM value.amount',[row.tenant_id,row.id,JSON.stringify(decisions.map(decision=>({id:decision.id,amount:amounts[decision.id]})))]);
  }
  async archiveIn(m:EntityManager,row:ExpenseRow,actor:ExpenseActor){
    const result=await this.readyIn(m,row);if(!result.ready)return result;
    const {proof,decisions,pools,amounts}=result;
    const [category]=await m.query('SELECT name FROM abnormal_major_categories WHERE tenant_id=$1 AND code=$2',[row.tenant_id,row.category_code]);
    const [subcategory]=await m.query('SELECT sub_category FROM abnormal_expense_categories WHERE tenant_id=$1 AND id=$2::uuid',[row.tenant_id,row.subcategory_id]);
    const [source]=await m.query("SELECT document_id FROM abnormal_responsibility_sources WHERE tenant_id=$1 AND source_system='KDOS_EXTRA_LOGISTICS' AND source_document_id=$2",[row.tenant_id,row.id]);
    const [previous]=source?await m.query('SELECT * FROM abnormal_responsibility_documents WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[row.tenant_id,source.document_id]):[];
    if(source&&(!previous||previous.status!=='PENDING_REVIEW'||previous.document_no!==row.document_no||previous.category_code!==row.category_code))throw new ConflictException('本单已有正式历史映射，必须先完成合法改判申请，不能重复归档');
    const confirmation={kind:'HUMAN_WORKFLOW',workflowInstanceId:row.workflow_instance_id,contentVersion:row.content_version,approvalEventId:proof.id,confirmedBy:proof.actor_id,confirmedAt:proof.created_at,aiRunId:row.latest_ai_run_id};
    const documentResult=previous?await m.query(`UPDATE abnormal_responsibility_documents SET current_revision=current_revision+1,category_name=$3,subcategory_names=$4::jsonb,initiated_on=$5,confirmed_at=now(),status='CONFIRMED',primary_department_id=$6::uuid,reason=$7,bearing_amount=$8,confirmation_evidence=$9::jsonb,updated_by=$10::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid RETURNING id,current_revision`,[row.tenant_id,previous.id,category.name,JSON.stringify(subcategory?[subcategory.sub_category]:[]),row.initiated_on,decisions.find(d=>d.subject_type==='DEPARTMENT')?.primary_department_id??null,expenseText(row.description,'异常事实',4000),row.actual_amount,JSON.stringify(confirmation),actor.userId]):await m.query(`INSERT INTO abnormal_responsibility_documents(tenant_id,document_no,category_code,category_name,subcategory_names,initiated_on,confirmed_at,status,primary_department_id,reason,bearing_amount,confirmation_evidence,created_by,updated_by,test_batch_id)
      VALUES($1,$2,$3,$4,$5::jsonb,$6,now(),'CONFIRMED',$7::uuid,$8,$9,$10::jsonb,$11::uuid,$12::text,$13::uuid) RETURNING id,current_revision`,
      [row.tenant_id,row.document_no,row.category_code,category.name,JSON.stringify(subcategory?[subcategory.sub_category]:[]),row.initiated_on,decisions.find(d=>d.subject_type==='DEPARTMENT')?.primary_department_id??null,expenseText(row.description,'异常事实',4000),row.actual_amount,JSON.stringify(confirmation),row.created_by,actor.userId,row.test_batch_id??null]);
    const [document]=Array.isArray(documentResult[0])?documentResult[0]:documentResult;
    if(!document?.id)throw new ConflictException('正式责任历史版本写入失败');
    if(!previous)await m.query("INSERT INTO abnormal_responsibility_sources(tenant_id,source_system,source_document_id,document_id) VALUES($1,'KDOS_EXTRA_LOGISTICS',$2,$3::uuid)",[row.tenant_id,row.id,document.id]);
    for(const decision of decisions){
      await m.query('UPDATE extra_logistics_responsibility_decisions SET amount=$3,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid',[row.tenant_id,decision.id,amounts[decision.id]]);
      if(decision.subject_type==='THIRD_PARTY')continue;
      await m.query(`INSERT INTO abnormal_responsibility_facts(tenant_id,document_id,subject_type,subject_id,subject_name,primary_department_id,secondary_department_id,primary_department_name,secondary_department_name,position_snapshot,confirmation_status,responsibility_nature,responsibility_facts,cause,corrective_action,rule_evidence,bearing_ratio,bearing_amount,confirmed_by,confirmed_at,department_snapshots,responsibility_revision)
        VALUES($1,$2::uuid,$3,$4::uuid,$5,$6::uuid,$7::uuid,$8,$9,$10,'CONFIRMED',$11,$12,$13,$14,$15::jsonb,$16,$17,$18::uuid,$19,$20::jsonb,$21)`,
        [row.tenant_id,document.id,decision.subject_type,decision.subject_id,decision.subject_name,decision.primary_department_id,decision.secondary_department_id,decision.primary_department_name,decision.secondary_department_name,decision.position_snapshot,decision.responsibility_nature,decision.facts,decision.causality,row.corrective_action,JSON.stringify({rules:decision.rule_references,evidenceIds:decision.evidence_ids,approvalEventId:proof.id}),decision.ratio,amounts[decision.id],decision.confirmed_by,decision.confirmed_at,JSON.stringify(decision.department_snapshots??[]),document.current_revision]);
    }
    await m.query("UPDATE extra_logistics_expenses SET status='ARCHIVED',archived_at=now(),current_stage=NULL,company_amount=$3,department_amount=$4,personnel_amount=$5,third_party_amount=$6,updated_by=$7::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.id,pools.company,pools.department,pools.personnel,pools.third_party,actor.userId]);
    await m.query("UPDATE abnormal_workflow_instances SET status='ARCHIVED',current_stage=NULL,completed_at=now(),updated_by=$3::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[row.tenant_id,row.workflow_instance_id,actor.userId]);
    await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.archived',previous?{expense:row,previousHistoryDocument:previous}:row,{historyRevision:document.current_revision,status:'ARCHIVED',historyDocumentId:document.id,confirmation,confirmedSubjectCount:decisions.length},'workflow');return {...result,historyDocumentId:document.id};
  }
  /** Compensation keeps the original confirmed facts and snapshots traceable.
   * Its caller must authorize withdrawal/void and lock the formal expense. */
  async retractIn(m:EntityManager,row:ExpenseRow,status:'WITHDRAWN'|'VOID'|'PENDING_REVIEW',reason:unknown,actor:ExpenseActor){
    const explanation=expenseText(reason,'撤销/作废原因',4000,true);
    const documents:ExpenseRow[]=await m.query("SELECT document.* FROM abnormal_responsibility_sources source JOIN abnormal_responsibility_documents document ON document.tenant_id=source.tenant_id AND document.id=source.document_id WHERE source.tenant_id=$1 AND source.source_system='KDOS_EXTRA_LOGISTICS' AND source.source_document_id=$2 FOR UPDATE OF document",[row.tenant_id,row.id]);
    if(documents.length>1)throw new BadRequestException('本单存在异常的多重正式映射，须人工核验');
    for(const document of documents){await m.query('UPDATE abnormal_responsibility_documents SET status=$3,updated_by=$4::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid',[row.tenant_id,document.id,status,actor.userId]);await this.commands.auditIn(m,actor,'abnormal-responsibility-history-details',document.id,'extra_logistics.history_retracted',document,{status,reason:explanation,sourceExpenseId:row.id},'workflow');}
  }
}
