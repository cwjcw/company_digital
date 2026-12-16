import { ExtraLogisticsArchiveQuery, archiveField } from './extra-logistics-archive.query';
import { ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { responsibilityHistoryFactColumns, type LogisticsAiEvidence } from '@kdos/contracts';
import { HISTORY, HISTORY_DETAILS, HISTORY_FACTS, historyAdmin, historyCan, historyColumns, historyField } from '../abnormal-responsibility/responsibility-history.policy';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { ExtraLogisticsApprovalQuery } from './extra-logistics-approval.query';
import { logisticsField } from './extra-logistics.policy';
import { approvalField } from './extra-logistics-approval.policy';
import { expenseUuid } from './abnormal-expense-basics.domain';
import { expenseAdmin, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
import { salesDeliveryCan, salesDeliveryField, salesDeliveryScope } from '../sales-deliveries/sales-delivery.policy';
const technicalMessages:Record<string,string>={AI_CONFIG_UNAVAILABLE:'AI读取主体或模型配置尚未就绪，请联系配置管理员。',AI_AUTHORIZATION_CHANGED:'AI读取授权发生变化，本次建议未应用，请核查授权后重新提交。',AI_EVIDENCE_UNAVAILABLE:'获权业务资料或证据读取尚未就绪，请核查后重新提交。',AI_WORKFLOW_UNAVAILABLE:'AI结果尚未完成流程写入，系统按技术故障处理，不作为业务退回。',AI_RATE_LIMITED:'AI服务限流，正在按任务规则处理重试。',AI_TIMEOUT:'AI服务超时，请按任务状态检查重试结果。'};
const fullScope=(actor:ExpenseActor,resource:string)=>historyAdmin(actor)||Boolean(actor.tableDataScopes?.some(scope=>scope.resource===resource&&scope.scope==='ALL'&&(!scope.actions||scope.actions.includes('read'))));
const fullFields=(actor:ExpenseActor,resource:string,keys:string[])=>historyCan(actor,resource)&&fullScope(actor,resource)&&keys.every(key=>historyField(actor,resource,key));
/** Exposes selected, independently authorized views of a frozen model run.
 * It never returns the complete provider request or grants history access. */
@Injectable()
export class ExtraLogisticsAiResultQuery {
  constructor(private readonly app:ExtraLogisticsApplication,private readonly tasks:ExtraLogisticsApprovalQuery,@Optional() private readonly copies?:ExtraLogisticsArchiveQuery){}
  private async salesAllowedIn(m:EntityManager,input:LogisticsAiEvidence|undefined,actor:ExpenseActor,read:(key:string)=>boolean){
    const evidence=input?.incident.salesDelivery as ExpenseRow|undefined,current=evidence?.current;
    if(evidence?.status!=='VERIFIED_REFERENCE'||!current)return true;
    if(!['sales_delivery_id','customer_code','order_number','item_codes'].every(read)||current.shippingOn&&!read('shipping_on'))return false;
    const fields:Record<string,string>={sourceKey:'sourceAccount',documentNo:'documentNo',lineNumber:'lineNumber',itemCode:'itemCode',orderNumber:'orderNumber',documentOn:'documentOn',shippingOn:'shippingOn',quantity:'quantity',nativeQuantity:'nativeQuantity',customerName:'customerName'};
    const required=Object.entries(fields).filter(([key])=>current[key]!=null).map(([,field])=>field);
    if(!salesDeliveryCan(actor))return !['quantity','nativeQuantity','customerName'].some(key=>Object.hasOwn(current,key));
    if(required.some(key=>!salesDeliveryField(actor,key)))return false;
    const params:unknown[]=[actor.tenantId,current.id],scope=salesDeliveryScope(actor,params);
    const [record]=await m.query(`SELECT record.id FROM sales_delivery_read_model record WHERE record.tenant_id=$1 AND record.id=$2::uuid AND (${scope})`,params);
    return Boolean(record);
  }
  private async historyAllowedIn(m:EntityManager,input:LogisticsAiEvidence|undefined,actor:ExpenseActor){
    if(!input||!fullFields(actor,HISTORY,['subject_type','subject_id','total_responsibility_count','category_responsibility_count'])||!fullFields(actor,HISTORY_DETAILS,Object.keys(historyColumns).filter(key=>key!=='id'))||!fullFields(actor,HISTORY_FACTS,Object.keys(responsibilityHistoryFactColumns)))return false;
    if(historyAdmin(actor))return true;
    const ids=input.historicalRecords.map(record=>record.id);if(!ids.length)return true;
    const [{count}]=await m.query("SELECT count(*)::integer count FROM abnormal_responsibility_documents WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND status='CONFIRMED' AND test_batch_id IS NULL",[actor.tenantId,ids]);return count===new Set(ids).size;
  }
  private statistics(input:LogisticsAiEvidence|undefined,actor:ExpenseActor,read:(key:string)=>boolean){
    if(!input?.history||!fullFields(actor,HISTORY,['subject_type','subject_id']))return {available:false,reason:'当时统计快照涉及未授权的历史范围'};
    const summary=input.history;
    return {available:true,queriedAt:summary.queriedAt,categoryCode:summary.categoryCode,coverage:summary.coverage,scope:'全部年份；仅正式确认的有效责任单号；排除当前异常单；按主体及责任单号去重',subjects:summary.subjects.flatMap(subject=>{
      const prefix=subject.type==='PERSONNEL'?'personnel':subject.type==='PRIMARY_DEPARTMENT'?'primary_department':'secondary_department';
      if(!read(subject.type==='PERSONNEL'?'personnel':'departments'))return [];
      const values:ExpenseRow={type:subject.type,id:subject.id};
      for(const metric of ['total','category'] as const)if(read(`${prefix}_${metric}_responsibility_count`)&&historyField(actor,HISTORY,`${metric}_responsibility_count`)){
        const key=metric==='total'?'totalResponsibilityCount':'categoryResponsibilityCount',verified=metric==='total'?'verifiedTotalCount':'verifiedCategoryCount';values[key]=subject[key];values[verified]=subject[verified];
      }
      if(Object.keys(values).length===2)return [];
      if(subject.type==='PERSONNEL')values.name=(input.incident.personnel as ExpenseRow[]|undefined)?.find(person=>person.user_id===subject.id)?.user_name??'历史责任人员';
      else{const department=(input.incident.departments as ExpenseRow[]|undefined)?.find(row=>row[prefix+'_id']===subject.id);values.name=department?.[prefix+'_name']??'历史责任部门';}
      return [values];
    })};
  }
  async result(id:string,actor:ExpenseActor,taskId?:string,archiveCopyId?:string){
    expenseUuid(id,'异常单');
    return this.app.transaction(actor,async m=>{
      let source:ExpenseRow,read:(key:string)=>boolean;
      if(archiveCopyId){if(!this.copies)throw new NotFoundException('归档抄送未配置');const copy=await this.copies.recordIn(m,archiveCopyId,actor);if(copy.expense_id!==id)throw new NotFoundException('抄送与异常单不匹配');source=copy.business_snapshot;read=key=>archiveField(actor,key);}
      else if(taskId){const task=await this.tasks.recordIn(m,taskId,actor);if(task.expense_id!==id)throw new NotFoundException('任务与异常单不匹配');source=task.business_snapshot;read=key=>approvalField(actor,key);}
      else{source=await this.app.rowIn(m,id,actor);read=key=>logisticsField(actor,key);}
      if(!read('ai_feedback')&&!read('ai_record'))throw new ForbiddenException('无AI反馈或判责记录字段读取权限');
      const [run]=source.latest_ai_run_id?await m.query('SELECT * FROM extra_logistics_ai_runs WHERE tenant_id=$1 AND expense_id=$2::uuid AND id=$3::uuid',[actor.tenantId,id,source.latest_ai_run_id]):[];
      const [job]=!run?await m.query('SELECT status,last_error_code,created_at FROM extra_logistics_ai_jobs WHERE tenant_id=$1 AND expense_id=$2::uuid AND content_version=$3',[actor.tenantId,id,source.content_version]):[];
      const output=run?.status==='SUCCESS'?run.analysis?.output:undefined,input:LogisticsAiEvidence|undefined=run?.input_snapshot??undefined;
      const result:ExpenseRow={};
      const state=run?.status??job?.status??'NOT_STARTED';
      const historyAllowed=await this.historyAllowedIn(m,input,actor);
      if(read('ai_feedback')){
        const maySeeFacts=['description','actual_amount','departments','personnel'].every(read)&&await this.salesAllowedIn(m,input,actor,read);
        result.feedback={state,message:run?.status==='FAILED'||job?.status==='FAILED'?technicalMessages[run?.error_code??job?.last_error_code]??'AI服务出现技术故障，请核查运行记录；本次未形成有效判责。':job?.status==='RETRY'?'AI任务正在等待技术重试，尚未形成有效业务结果。':!run?'AI判责任务尚未完成。':undefined};
        if(output&&maySeeFacts){result.feedback.outcome=output.outcome;result.feedback.questions=output.questions;result.feedback.verifiedFacts=output.verified_facts;if(read('sop_situation'))result.feedback.basicSkill=output.basic_skill;result.feedback.historyAnalysis=historyAllowed?{available:true,...output.history_analysis}:{available:false,reason:'历史分析需对应统计、明细及责任事实权限，不通过AI结果扩大范围'};}
        else if(output)result.feedback.restricted=true;
      }
      if(read('ai_record')){
        result.record=run?{state,inputVersion:run.content_version,currentVersion:source.content_version,queriedAt:input?.queriedAt??null,finishedAt:run.finished_at,statistics:this.statistics(input,actor,read),references:historyAllowed?run.analysis?.citedHistoricalRecords??[]:[],referencesAvailable:historyAllowed}:null;
        if(result.record&&expenseAdmin(actor))result.record.technical={modelAlias:run.model_alias,modelId:run.model_id,provider:run.provider,errorCode:run.error_code,skillSha256:run.analysis?.skillSha256??null,schemaSha256:run.analysis?.schemaSha256??null,inputTokens:run.input_tokens,outputTokens:run.output_tokens,costAmount:run.cost_amount,costCurrency:run.cost_currency,priceVersion:run.price_version};
      }
      return result;
    });
  }
}
