import {supportIn} from './expense-support.query';
import {actualDay} from './extra-logistics-sales.query';
import { expenseDay,followUpValues,materialFields, type MaterialSnapshot } from '@kdos/contracts';
import { expenseProductionEvidence } from '../master-plan-system/expense-production.query';
import { systemJobIdentity } from '../../common/system-job-identity';
import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { AiModelClient, AiCallError } from '../../integrations/ai/ai-model.client';
import { ResponsibilityHistoryQuery } from '../abnormal-responsibility/responsibility-history.query';
import { ClassifiedApplication } from './classified.application';
import { assessFlash,judgmentVersion,type FlashResult } from './classified.judgment';
import { approvedCases,historyProjection } from './classified.casebook';
import { aiAuthorizationFingerprint } from './extra-logistics-ai.authorization';
import { expenseBasicFields,expenseBasicScope,expenseCan,expenseField,type ExpenseActor as Actor,type ExpenseRow as Row } from './abnormal-expense.policy';
import { logisticsCan,logisticsField,LOGISTICS } from './extra-logistics.policy';

export { classifiedPrompt } from './classified.judgment';
function redact(raw:string,names:string[]){
  let value=raw.replace(/(?:postgres(?:ql)?|mssql|mysql):\/\/[^\s]+|(?:password|api[_ -]?key|authorization|密码|密钥)\s*[:=：]\s*[^\n]+/gi,'[已隐去]').replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi,'[标识]').replace(/\b\d{7,18}\b|[\w.+-]+@[\w.-]+|sk-[\w-]{10,}/gi,'[已隐去]');
  for(const [i,name] of names.entries())if(name)value=value.replaceAll(name,'成员'+(i+1));
  return value;
}
// Project the stored version, never the submitted JSON, paths, account IDs or hidden keys.
export function materialEvidence(snapshot:MaterialSnapshot|undefined,clean:(v:unknown)=>string|null){
  if(!snapshot)return undefined;
  if(snapshot.version!==1)throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
  const values=snapshot.values;
  const safe=(value:string)=>clean(value.replace(/(?:https?:\/\/|file:|[a-z]:[\\/]|\\\\|\/(?:data|home|mnt|opt)\/)\S+/gi,'[凭证路径]')
    .replace(/[\w.+-]+@[\w.-]+|(?:\+?86[- ]?)?1[3-9]\d{9}|\d{17}[\dXx]/g,'[隐去]'));
  const entries=materialFields.flatMap(f=>{
    const value=values[f.id];
    if(value==null)return [];
    if(f.id==='due')return []; // administrative follow-up date, not the event time
    const text=Array.isArray(value)?value.map(([item,,amount],i)=>[safe(item!), '凭证行'+(i+1),amount]):
      f.options||['datetime','date','money','integer','count'].includes(f.type)?value:safe(value);
    return [{key:f.id,label:f.label,value:text}];
  });
  return {version:snapshot.version,entries,unresolved:values.conflict==='是'||values.verified==='仍需核实'||
    materialFields.some(f=>f.options&&followUpValues.has(String(values[f.id]))),compliance:values.xflag==='是'};
}
@Injectable()
export class ClassifiedAiQuery {
  constructor(private readonly history:ResponsibilityHistoryQuery,private readonly app:ClassifiedApplication){}
  async capture(m:EntityManager,actor:Actor,task:Row,root:Row){
    if(!logisticsCan(actor)||!['customer_code','order_number','item_codes','sales_delivery_id','shipping_on','quantity','severity_level_id','subcategory_id','description','actual_amount','personnel','departments','product_files','evidence_files','sop_files'].every(k=>logisticsField(actor,k))||
      !actor.tableDataScopes?.some(s=>s.resource===LOGISTICS&&s.scope==='ALL'))throw new AiCallError('AI_AUTHORIZATION_CHANGED');
    const tenant=actor.tenantId,a=root.application,p=task.payload;
    const rules:Record<string,Row[]>={};
    for(const [code,table] of [['abnormal-ai-amount-rules','abnormal_ai_amount_rules'],['abnormal-cost-bearing-rules','abnormal_cost_bearing_rules'],['abnormal-judgment-factors','abnormal_judgment_factors']] as const){
      const fields=expenseBasicFields(code);
      if(!expenseCan(actor,code)||fields.some(f=>!expenseField(actor,code,f.key)))throw new AiCallError('AI_AUTHORIZATION_CHANGED');
      const params:unknown[]=[tenant],scope=expenseBasicScope(actor,code,params);
      rules[code]=await m.query(`SELECT ${fields.map(f=>'record.'+f.key).join(',')},record.version FROM ${table} record
        WHERE record.tenant_id=$1 AND record.is_enabled AND (${scope}) ORDER BY record.id`,params);
    }
    if(!rules['abnormal-cost-bearing-rules']!.length||!rules['abnormal-judgment-factors']!.length)throw new AiCallError('AI_CONFIG_UNAVAILABLE');
    const codes=new Set(rules['abnormal-ai-amount-rules']!.map(r=>r.rule_code));
    if(['NATURE','BASE','ADJUST','SKILL','HISTORY','DEPARTMENT','DIRECT','VACANT','CENTS','SPECIAL','REVIEW'].some(code=>!codes.has(code)))throw new AiCallError('AI_CONFIG_UNAVAILABLE');
    const sources:Row[]=await m.query(`SELECT d.payload,d.amount,d.ratio,s.role,s.reference,s.adjustment,s.amount AS share,s.ratio AS percentage
      FROM classified_shares s JOIN classified_tasks d ON d.tenant_id=s.tenant_id AND d.id=s.department_id WHERE s.tenant_id=$1 AND s.personal_id=$2 AND s.unit_id=$3 AND s.root_id=$4 AND d.root_id=$4 AND d.revision=$5 AND d.status='DONE' ORDER BY d.number,s.role`,[tenant,task.id,task.unit_id,root.id,root.revision]);
    if(!sources.length)throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    const ids=[...(p.sopFiles??[]),...a.product_files,...a.evidence_files,...sources.flatMap(s=>s.payload.sopFiles)].map(file=>file.id);
    const files:Row[]=await m.query('SELECT id,extraction_status,extracted_text FROM extra_logistics_attachments WHERE tenant_id=$1 AND classified_id=$2 AND id=ANY($3::uuid[]) ORDER BY id',[tenant,root.id,ids]);
    if(files.length!==new Set(ids).size||files.some(f=>f.extraction_status!=='READ'||!f.extracted_text))throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    const history=await this.history.captureIn(m,{categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:root.id,subjects:[
      {type:'PRIMARY_DEPARTMENT',id:p.primaryId},...p.members.map((member:Row)=>({type:'PERSONNEL',id:member.id}))]},actor);
    const names=[...sources.map(s=>s.payload.supplier),a.shop_name,...p.members.map((member:Row)=>member.display_name),a.initiator,a.customer_code,a.order_number,...a.item_codes];
    const clean=(v:unknown)=>typeof v==='string'?redact(v,names):null;
    const refs=['APPLICATION',...sources.map((_,i)=>'SOURCE_'+i),...files.map((_,i)=>'FILE_'+i)];
    const sales=a.sales_delivery_id?await this.app.sales.currentIn(m,a.sales_delivery_id,a,actor,true,false):null;
    const [{count:departmentCount}]=await m.query("SELECT count(*)::int AS count FROM classified_tasks WHERE tenant_id=$1 AND root_id=$2 AND revision=$3 AND kind='PERSONAL'",[tenant,root.id,root.revision]);
    const casebook=await approvedCases(m,tenant,task,history,sources);
    const multi=departmentCount>1;
    const departmentMaterials=materialEvidence(p.materials,clean);
    const facts=p.automaticFact?departmentMaterials?.entries.filter(r=>!['missing','conflict'].includes(r.key))
      .map(r=>r.label+'：'+r.value).join('。'):clean(p.departmentFact);
    const supplement=clean(p.supplement?.opinion);
    const structured=a.materials?.version===1;
    if(structured&&(!p.materials||sources.some(s=>!s.payload.materials)))throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    const support=structured&&a.evidenceVersion===2?await supportIn(m,actor,a):null;
    const evidence={...(support?{guided:true,linkedFacts:support.lines,linkNotes:support.notes,
      ...(a.historyReference?{historicalOrderUnmatched:a.historyReference.orderUnmatched,claimedShippingDate:a.historyReference.statedDay}:{} )}:{}),...(structured?{applicationMaterials:materialEvidence(a.materials,clean),departmentMaterials,
      additionalMaterials:materialEvidence(p.supplement?.materials,clean)}:{}),departmentCount,department:clean(p.unit),testCase:!!root.test_batch_id,casebook,
      contextOnly:'整单原因及附件用于背景核对，只能以本部门来源和经确认的本部门事实界定职责。',
      ...(a.intake?{incident:{stage:a.intake.stage,event:a.intake.event,impact:clean(a.intake.impact),
        ...(logisticsField(actor,'estimated_amount')?{estimatedLoss:a.estimatedLoss,actualEqualsEstimate:a.estimatedLoss===root.loss}:{}),amountVerified:a.amountVerified}}:{}),
      ...(p.duties?{jobChecks:Object.entries(p.duties.jobs??{}).map(([role,r]:[string,any])=>({
        role,action:r.action,performance:r.result,ability:r.ability,causality:r.impact,reference:clean(r.title)}))}:{}),
      supplement,loss:root.loss,severity:a.severity,reason:clean(a.reason),quantity:a.quantity,discoveredOn:a.discoveredOn,occurrence:clean(a.occurrence),
      categories:a.categories.map((c:Row)=>({category:c.sub_category,ratio:c.ratio,amount:c.amount})),amount:task.amount,
      sources:sources.map((s,i)=>({id:'SOURCE_'+i,role:s.role,category:s.payload.category,
        ...(structured?{materials:materialEvidence(s.payload.materials,clean)}:{}),rule:{policy_clause:s.payload.rule.policy_clause,version:s.payload.rule.version,
          conditions:clean(s.payload.rule.conditions),accident_type:s.payload.rule.accident_type,policy_version:s.payload.rule.policy_version},
        localFact:[facts,supplement,...(multi||a.evidenceVersion===2?[]:[clean(s.payload.sop),clean(a.reason)])].filter(Boolean).join('\n'),
        hasSopFiles:!!s.payload.sopFiles?.length,...(support?{sopReferences:s.payload.sopFiles?.map((file:Row)=>'FILE_'+files.findIndex(f=>f.id===file.id))}:{}),reference:s.reference,adjustment:clean(s.adjustment),
        amount:s.share,percentage:s.percentage,categoryAmount:s.amount,categoryRatio:s.ratio,...(s.payload.historyReview?{historyEvidence:clean(s.payload.historyReview.basis),discoveredOn:s.payload.historyReview.discoveredOn}:{}),
        sopStatus:s.payload.sopStatus,sop:clean(s.payload.sop),supplier:!!s.payload.supplier})),
      shipping:sales?{actual:expenseDay(actualDay(sales.shippingOn),a.historyDay??a.initiatedOn),checkedAt:sales.queriedAt}:'未知',production:support?support.production:await expenseProductionEvidence(m,{
        tenantId:tenant,userId:actor.userId,permissions:actor.permissions,username:actor.username??'',source:'system',
        requestId:actor.requestId??'',tableDataScopes:actor.tableDataScopes??[]
      },{customer_code:a.customer_code,order_number:a.order_number,item_codes:a.item_codes}),
      posts:p.posts.map((post:Row)=>({...post,users:post.users.map((id:string)=>{const i=p.members.findIndex((u:Row)=>u.id===id);return {person:i+1,position:root.test_batch_id?post.label:clean(p.members[i].position),...(support?{positionIsReferenceOnly:true}:{})};})})),
      history:historyProjection(history,p.members,p.posts,a.reason),
      files:files.map((f,i)=>({id:'FILE_'+i,text:clean(f.extracted_text)})),refs,rules};
    return {policy:'GL-ZJ-02 v1.0',configuration:judgmentVersion,evidence,history,refs,fingerprint:aiAuthorizationFingerprint(actor)};
  }
}
@Injectable()
export class ClassifiedAiJobs {
  constructor(private readonly db:DataSource,private readonly query:ClassifiedAiQuery,private readonly app:ClassifiedApplication,private readonly model:AiModelClient){}
  async process(tenant:string,resolve:(job:{id:string;tenant_id:string})=>Promise<Actor>){
    const tx=<T>(work:(m:EntityManager)=>Promise<T>)=>this.db.transaction(async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);return work(m);
    });
    const job=await tx(async m=>{
      const [task]=await m.query(`SELECT t.* FROM classified_tasks t JOIN classified_expenses e ON e.tenant_id=t.tenant_id AND e.id=t.root_id AND e.revision=t.revision
        WHERE t.tenant_id=$1 AND e.status='ACTIVE' AND t.kind='PERSONAL'
          AND NOT EXISTS(SELECT 1 FROM classified_tasks d WHERE d.tenant_id=t.tenant_id AND d.root_id=t.root_id AND d.revision=t.revision AND d.kind='DEPARTMENT' AND d.status<>'DONE' AND e.application->>'evidenceVersion'='2')
          AND NOT (t.payload ? 'humanDecision') AND NOT EXISTS (SELECT FROM classified_tasks f WHERE f.tenant_id=t.tenant_id AND f.parent_id=t.id AND f.kind='FINAL') AND NOT EXISTS (SELECT FROM extra_logistics_attachments file WHERE file.tenant_id=e.tenant_id AND file.classified_id=e.id AND file.extraction_status='PENDING') AND (t.status='AI_PENDING' OR (t.status='RUNNING' AND t.updated_at<now()-interval '10 minutes'))
        ORDER BY t.updated_at LIMIT 1 FOR UPDATE OF t SKIP LOCKED`,[tenant]);
      if(!task)return null;
      await m.query("UPDATE classified_ai_runs SET status='STALE',updated_at=now() WHERE tenant_id=$1 AND personal_id=$2 AND status='RUNNING'",[tenant,task.id]);
      const [run]=await m.query(`INSERT INTO classified_ai_runs(tenant_id,personal_id,revision,attempt,input,model,status)
        SELECT $1::varchar,$2::uuid,$3,COALESCE(max(attempt),0)+1,'{}','deepseek-flash','RUNNING' FROM classified_ai_runs WHERE tenant_id=$1 AND personal_id=$2 RETURNING id`,[tenant,task.id,task.revision]);
      await m.query("UPDATE classified_tasks SET status='RUNNING',updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2",[tenant,task.id]);
      return {id:run.id,tenant_id:tenant,task};
    });
    if(!job)return false;
    const {task}=job;
    let output:Row={},usage:Row|undefined,state='FAILED',result:FlashResult['allocation'];
    try{
      const reader=await resolve(job);
      const captured=await tx(async m=>{
        const [root]=await m.query("SELECT * FROM classified_expenses WHERE tenant_id=$1 AND id=$2 AND revision=$3 AND status='ACTIVE'",[tenant,task.root_id,task.revision]);
        const input=await this.query.capture(m,reader,task,root);
        await m.query("UPDATE classified_ai_runs SET input=$3::jsonb WHERE tenant_id=$1 AND id=$2 AND status='RUNNING'",[tenant,job.id,JSON.stringify(input)]);
        return input;
      });
      const evaluation=await assessFlash(task,captured.evidence,this.model,async()=>{
        if(aiAuthorizationFingerprint(await resolve(job))!==captured.fingerprint)throw new AiCallError('AI_AUTHORIZATION_CHANGED');
        const current=await tx(async m=>m.query(`SELECT 1 FROM classified_tasks t JOIN classified_expenses e
          ON e.id=t.root_id AND e.tenant_id=t.tenant_id AND e.revision=t.revision
          WHERE t.tenant_id=$1 AND t.id=$2 AND e.status='ACTIVE' AND t.status='RUNNING'
          AND t.version=$3 AND NOT(t.payload ? 'humanDecision')`,[tenant,task.id,task.version+1]));
        if(!current.length)throw new AiCallError('AI_WORKFLOW_UNAVAILABLE');
      });
      ({state,output,usage,allocation:result}=evaluation);
    }catch(error){output={error:error instanceof AiCallError?error.code:'AI_WORKFLOW_UNAVAILABLE'};}
    await tx(async m=>{
      const [root]=await m.query('SELECT * FROM classified_expenses WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[tenant,task.root_id]);
      const [current]=await m.query('SELECT * FROM classified_tasks WHERE tenant_id=$1 AND id=$2 FOR UPDATE',[tenant,task.id]);
      if(current.payload.humanDecision||current.status!=='RUNNING'||current.version!==task.version+1||root.revision!==task.revision||root.status!=='ACTIVE')state='STALE';
      await m.query("UPDATE classified_ai_runs SET status=$3,output=$4::jsonb,usage=$5::jsonb,updated_at=now() WHERE tenant_id=$1 AND id=$2 AND status='RUNNING'",
        [tenant,job.id,state,JSON.stringify(output),JSON.stringify(usage??null)]);
      if(state==='STALE')return;
      const actor:Actor={...await systemJobIdentity(m,tenant),permissions:[],requestId:job.id};
      if(state==='DONE'&&result&&root.application?.evidenceVersion===2){
        const pending=await this.app.change(m,actor,current,'PENDING',{analysis:output,runId:job.id,
          company:result.company,proposal:result,finalCount:0});
        await this.app.notify(m,actor,root,pending);
        return;
      }
      const updated=await this.app.change(m,actor,current,state,{analysis:output,runId:job.id,company:result?.company,finalCount:result?.finals.length});
      if(['FAILED','MANUAL'].includes(state))await this.app.notify(m,actor,root,updated);
      if(result&&state==='DONE'){
        for(const final of result.finals){
          await this.app.issue(m,actor,root,{kind:'FINAL',number:final.number,parentId:task.id,unitId:task.unit_id,amount:final.amount,assignee:final.userId,
            status:'PROPOSED',payload:{...final,unit:task.payload.unit,nature:output.nature,basis:output.basis,personalRatio:result.personalRatio,
              companyRatio:100-result.personalRatio,runId:job.id}});
        }
      }
    });
    return true;
  }
}
