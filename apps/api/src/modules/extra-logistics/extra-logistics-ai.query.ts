import { aiAuthorizationFingerprint } from './extra-logistics-ai.authorization';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { extraLogisticsFields, type LogisticsAiEvidence, type ResponsibilitySubject } from '@kdos/contracts';
import { AiCallError } from '../../integrations/ai/ai-model.client';
import { ResponsibilityHistoryQuery } from '../abnormal-responsibility/responsibility-history.query';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { expenseBasicDefinition, expenseBasicFields, expenseBasicScope, expenseCan, expenseField, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
import { logisticsCrop, logisticsField } from './extra-logistics.policy';
import { actualDay, ExtraLogisticsSalesQuery } from './extra-logistics-sales.query';

export type LogisticsAiCapture={authorization:{userId:string;fingerprint:string};input:LogisticsAiEvidence;policyReferences:Array<{resource:string;id:string;version:number}>};
const ruleResources=['abnormal-cost-bearing-rules','abnormal-department-responsibility-rules','abnormal-personnel-responsibility-rules','abnormal-judgment-factors'];
/** Captures business, policy, evidence and both history metrics in one MVCC
 * snapshot using an explicitly authorized actor. The model never receives SQL,
 * provider credentials, directory dumps or unfiltered rows. */
@Injectable()
export class ExtraLogisticsAiQuery {
  constructor(private readonly db:DataSource,private readonly app:ExtraLogisticsApplication,private readonly history:ResponsibilityHistoryQuery,private readonly sales:ExtraLogisticsSalesQuery=new ExtraLogisticsSalesQuery()){}
  async capture(id:string,contentVersion:number,actor:ExpenseActor):Promise<LogisticsAiCapture>{
    if(!['description','actual_amount','departments','personnel'].every(key=>logisticsField(actor,key)))throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    return this.db.transaction('REPEATABLE READ',async m=>{
      await m.query('SET TRANSACTION READ ONLY');
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);await m.query("SET LOCAL statement_timeout='12s'");
      const raw=await this.app.graphIn(m,await this.app.rowIn(m,id,actor));
      if(raw.content_version!==contentVersion||raw.status!=='AI_PENDING')throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
      const row=logisticsCrop(actor,raw),subjects:LogisticsAiEvidence['subjects']=[],historySubjects:ResponsibilitySubject[]=[];
      const add=(subject:LogisticsAiEvidence['subjects'][number])=>{const found=subjects.find(s=>s.type===subject.type&&s.id===subject.id);if(!found)subjects.push(subject);else if(subject.type==='PERSONNEL'){found.position=[...new Set([found.position,subject.position].filter(Boolean))].join('；');found.duties=[...new Set([found.duties,subject.duties].filter(Boolean))].join('；');}};
      for(const department of row.departments){
        if(department.primary_department_id){add({type:'DEPARTMENT',id:department.primary_department_id});historySubjects.push({type:'PRIMARY_DEPARTMENT',id:department.primary_department_id});}
        if(department.secondary_department_id){add({type:'DEPARTMENT',id:department.secondary_department_id});historySubjects.push({type:'SECONDARY_DEPARTMENT',id:department.secondary_department_id});}
      }
      for(const person of row.personnel)if(person.user_id){add({type:'PERSONNEL',id:person.user_id,position:person.position??'',duties:person.duties??''});historySubjects.push({type:'PERSONNEL',id:person.user_id});}
      if(row.supplier_name)add({type:'THIRD_PARTY',id:`THIRD_PARTY:${id}`});
      const uniqueHistory=[...new Map(historySubjects.map(subject=>[`${subject.type}:${subject.id}`,subject])).values()];
      const snapshot=await this.history.captureIn(m,{categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:id,subjects:uniqueHistory},actor,1000);
      const evidence:LogisticsAiEvidence['evidence']=[];
      for(const field of ['product_files','evidence_files','sop_files'].filter(key=>logisticsField(actor,key))){
        const ids=(raw[field] as ExpenseRow[]).map(file=>file.id);
        if(!ids.length)continue;
        const files:ExpenseRow[]=await m.query('SELECT id,extraction_status,extracted_text,extraction_error FROM extra_logistics_attachments WHERE tenant_id=$1 AND expense_id=$2::uuid AND id=ANY($3::uuid[])',[actor.tenantId,id,ids]);
        if(files.some(file=>file.extraction_status==='PENDING'||file.extraction_status==='FAILED'))throw new AiCallError('AI_EVIDENCE_UNAVAILABLE',files.some(file=>file.extraction_status==='PENDING'));
        for(const fileId of ids){const file=files.find(f=>f.id===fileId);const read=file?.extraction_status==='READ'&&typeof file.extracted_text==='string'&&file.extracted_text.trim().length>0;
          evidence.push({id:fileId,status:read?'READ':file?.extraction_status==='FAILED'?'FAILED':'UNAVAILABLE',text:read?file.extracted_text.slice(0,20000):null,...(read&&file.extracted_text.length<=20000?{}:{reason:read?'正文超过单附件读取上限，当前为部分文本':file?.extraction_error??'尚未成功读取附件正文，不能视为已核实证据'})});
        }
      }
      const rules:LogisticsAiEvidence['rules']=[],policyReferences:LogisticsAiCapture['policyReferences']=[];
      for(const resource of ruleResources){
        if(!expenseCan(actor,resource))continue;
        const fields=expenseBasicFields(resource).filter(field=>expenseField(actor,resource,field.key));
        const params:unknown[]=[actor.tenantId],scope=expenseBasicScope(actor,resource,params);
        const values:ExpenseRow[]=await m.query(`SELECT record.* FROM ${expenseBasicDefinition(resource).table} record WHERE record.tenant_id=$1 AND record.is_enabled AND (${scope}) ORDER BY record.id`,params);
        for(const value of values){
          const visible=Object.fromEntries(fields.map(field=>[field.label,value[field.key]]));
          if(!Object.keys(visible).length)continue;
          rules.push({reference:`${resource}:${value.id}`,version:String(value.policy_version??value.rule_version??value.version),text:JSON.stringify(visible)});policyReferences.push({resource,id:value.id,version:value.version});
        }
      }
      const incident:ExpenseRow={};for(const field of extraLogisticsFields.filter(f=>!f.key.endsWith('_responsibility_count')&&!['product_files','evidence_files','sop_files'].includes(f.key)))if(Object.hasOwn(row,field.key))incident[field.key]=row[field.key];
      if(Object.hasOwn(incident,'shipping_on'))incident.shipping_on=actualDay(incident.shipping_on);
      incident.majorCategory={code:'EXTRA_LOGISTICS',name:'额外运杂费'};
      if(Object.hasOwn(row,'subcategory_id')&&raw.subcategory_id){const [subcategory]=await m.query('SELECT id,major_category_code,sub_category name FROM abnormal_expense_categories WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,raw.subcategory_id]);incident.subcategory=subcategory??{id:raw.subcategory_id,status:'UNAVAILABLE'};}
      if(Object.hasOwn(row,'stage_ids'))incident.occurrenceStages=raw.stage_ids.length?await m.query('SELECT id,stage_code code,stage_name name FROM abnormal_occurrence_stages WHERE tenant_id=$1 AND id=ANY($2::uuid[]) ORDER BY sort_order,id',[actor.tenantId,raw.stage_ids]):[];
      if(Object.hasOwn(row,'severity_level_id')&&raw.severity_level_id){const [severity]=await m.query('SELECT id,severity_name name,amount_min,amount_max,include_min,include_max FROM incident_severity_levels WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,raw.severity_level_id]);incident.severity=severity??{id:raw.severity_level_id,status:'UNAVAILABLE'};}
      if(row.supplier_name)incident.externalParty={subjectId:`THIRD_PARTY:${id}`,name:row.supplier_name,identityScope:'仅本单涉事外部主体，非已核实ERP供应商主数据编码，最终须人工确认'};
      let salesStatus='本单未选择销货，不代表尚未发货';
      if(logisticsField(actor,'sales_delivery_id')&&raw.sales_delivery_id){
        try{
          const current=await this.sales.currentIn(m,raw.sales_delivery_id,raw,actor,true,false);
          if(!logisticsField(actor,'shipping_on')||current.shippingPermission==='DENIED')delete (current as ExpenseRow).shippingOn;
          incident.salesDelivery={status:'VERIFIED_REFERENCE',current,originalReference:Object.fromEntries(Object.entries({...raw.sales_delivery_snapshot,shippingOn:actualDay(raw.sales_delivery_snapshot?.shippingOn)}).filter(([key])=>Object.hasOwn(current,key)))};
          if(logisticsField(actor,'shipping_on'))incident.shippingDateEvidence={claimed:actualDay(row.shipping_on),erpActual:current.shippingOn??null,origin:current.shippingOn&&String(row.shipping_on).slice(0,10)===current.shippingOn?'ERP_ACTUAL':'INITIATOR_ASSERTION_OR_UNKNOWN'};
          salesStatus='已通过受控Query读取当前获权销货事实，引用快照为原选择时点，发货日期仅采用实际来源';
        }catch{incident.salesDelivery={status:'UNAVAILABLE',reason:'关联失效、正在更新、核验过期或无权限，不能据此认定已发货'};salesStatus='当前销货事实不可核实，禁止以空值或原快照冒充有效现状';}
      }
      incident.evidenceAvailability={orderSource:'KDOS订单分配中的真实关联；尚未接入的生产事实不得假称已读取',salesDelivery:salesStatus,unreadAttachmentFields:['product_files','evidence_files','sop_files'].filter(key=>!logisticsField(actor,key)),policyCatalog:rules.length?'当前获权启用制度规则':'当前无获权制度规则资料，不得假称已读取配置'};
      return {authorization:{userId:actor.userId!,fingerprint:aiAuthorizationFingerprint(actor)},input:{schemaVersion:1,documentId:id,contentVersion,queriedAt:snapshot.summary.queriedAt,actualAmount:raw.actual_amount,incident,subjects,evidence,rules,history:snapshot.summary,
        historicalRecords:snapshot.records.map(record=>({id:record.id,values:{...record.values,responsibilityFacts:snapshot.facts.filter(fact=>fact.documentId===record.id).map(fact=>({subject:fact.subject,...fact.values}))}})),
        historyDetails:{permission:snapshot.detailPermission,truncated:snapshot.truncated,note:snapshot.detailPermission==='DENIED'?'无历史明细权限，无法确认同原因重复责任':snapshot.truncated?'历史明细达到读取上限，不能视为完整同因事实':'仅含获权历史单据及主体事实，未知、缺失和部分字段不补造'}},policyReferences};
    });
  }
}
