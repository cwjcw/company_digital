import { aiAuthorizationFingerprint } from './extra-logistics-ai.authorization';
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { v7 as uuidv7 } from 'uuid';
import { AiCallError } from '../../integrations/ai/ai-model.client';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { ExtraLogisticsAiAnalyzer, logisticsAiInstructions, type LogisticsAiAnalysis, type LogisticsAiInstructions } from './extra-logistics-ai.analyzer';
import { ExtraLogisticsAiQuery, type LogisticsAiCapture } from './extra-logistics-ai.query';
import { LOGISTICS } from './extra-logistics.policy';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';

export type LogisticsAiJob=ExpenseRow&{id:string;tenant_id:string;expense_id:string;content_version:number;requested_by:string;attempts:number;lease_token:string};
export type LogisticsAiTransition=(m:EntityManager,row:ExpenseRow,analysis:LogisticsAiAnalysis,actor:ExpenseActor)=>Promise<void>;
/** Persistent transactional consumer support. The runtime coordinator must
 * supply fresh authorization and the real workflow transition; no client can
 * submit an analysis or turn a provider response into confirmed responsibility. */
@Injectable()
export class ExtraLogisticsAiJobs {
  constructor(private readonly db:DataSource,private readonly query:ExtraLogisticsAiQuery,private readonly analyzer:ExtraLogisticsAiAnalyzer,private readonly commands:AbnormalExpenseBasicsApplication){}
  private transaction<T>(tenant:string,work:(m:EntityManager)=>Promise<T>){
    if(typeof tenant!=='string'||!tenant.trim()||tenant.length>64)throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    return this.db.transaction(async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);return work(m);});
  }
  private async actorAllowedIn(m:EntityManager,job:LogisticsAiJob,actor:ExpenseActor){
    if(actor.tenantId!==job.tenant_id||!actor.userId)return false;
    const [user]=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2::uuid AND enabled=true',[actor.tenantId,actor.userId]);if(!user)return false;
    if(actor.userId===job.requested_by)return true;
    const profiles:ExpenseRow[]=await m.query("SELECT user_ids FROM abnormal_workflow_roles WHERE tenant_id=$1 AND role_code='AI_ANALYST' AND is_enabled AND deleted_at IS NULL",[actor.tenantId]);
    return profiles.length===1&&profiles[0].user_ids?.length===1&&profiles[0].user_ids[0]===actor.userId;
  }
  async claim(tenant:string):Promise<LogisticsAiJob|null>{
    return this.transaction(tenant,async m=>{
      // An interrupted third attempt is a failure, never an invented AI return.
      const expired:ExpenseRow[]=await m.query("SELECT * FROM extra_logistics_ai_jobs WHERE tenant_id=$1 AND status='PROCESSING' AND lease_until<=now() AND attempts>=3 ORDER BY expense_id,id LIMIT 25",[tenant]);
      for(const candidate of expired){
        await m.query('SELECT id FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[tenant,candidate.expense_id]);
        const [job]=await m.query("SELECT * FROM extra_logistics_ai_jobs WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND lease_until<=now() AND attempts>=3 FOR UPDATE SKIP LOCKED",[tenant,candidate.id]);if(!job)continue;
        await m.query("INSERT INTO extra_logistics_ai_runs(tenant_id,expense_id,job_id,content_version,attempt,status,model_alias,input_snapshot,error_code,started_at,finished_at) SELECT $1,$2::uuid,$3::uuid,$4,$5,'FAILED','kdos-abnormal-judge',input_snapshot,'AI_LEASE_EXPIRED',captured_at,now() FROM extra_logistics_ai_attempt_inputs WHERE tenant_id=$1 AND job_id=$3::uuid AND attempt=$5 ON CONFLICT(tenant_id,job_id,attempt) DO NOTHING",[tenant,job.expense_id,job.id,job.content_version,job.attempts]);
        await m.query("UPDATE extra_logistics_ai_jobs SET status='FAILED',last_error_code='AI_LEASE_EXPIRED',finished_at=now(),lease_token=NULL,lease_until=NULL WHERE tenant_id=$1 AND id=$2::uuid",[tenant,job.id]);
        await m.query("UPDATE extra_logistics_expenses SET status='AI_FAILED',updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid AND content_version=$3 AND status='AI_PENDING'",[tenant,job.expense_id,job.content_version]);
        await this.commands.auditIn(m,{tenantId:tenant,userId:job.requested_by,permissions:[]},LOGISTICS,job.expense_id,'extra_logistics.ai_lease_expired',null,{jobId:job.id,attempt:job.attempts},'worker');
      }
      const [job]=await m.query("SELECT * FROM extra_logistics_ai_jobs WHERE tenant_id=$1 AND attempts<3 AND NOT EXISTS(SELECT 1 FROM extra_logistics_attachments file WHERE file.tenant_id=extra_logistics_ai_jobs.tenant_id AND file.expense_id=extra_logistics_ai_jobs.expense_id AND EXISTS(SELECT 1 FROM extra_logistics_expenses expense WHERE expense.tenant_id=file.tenant_id AND expense.id=file.expense_id AND (expense.product_files @> jsonb_build_array(jsonb_build_object('id',file.id::text)) OR expense.evidence_files @> jsonb_build_array(jsonb_build_object('id',file.id::text)) OR expense.sop_files @> jsonb_build_array(jsonb_build_object('id',file.id::text)))) AND file.extraction_status='PENDING' AND (file.created_at>now()-interval '10 minutes' OR file.extraction_lease_until>now())) AND ((status IN('QUEUED','RETRY') AND next_attempt_at<=now()) OR (status='PROCESSING' AND lease_until<=now())) ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",[tenant]);
      if(!job)return null;
      const token=uuidv7();await m.query("UPDATE extra_logistics_ai_jobs SET status='PROCESSING',attempts=attempts+1,lease_token=$3::uuid,lease_until=now()+interval '3 minutes' WHERE tenant_id=$1 AND id=$2::uuid",[tenant,job.id,token]);
      return {...job,status:'PROCESSING',attempts:job.attempts+1,lease_token:token};
    });
  }
  async recordInput(job:LogisticsAiJob,capture:LogisticsAiCapture,instructions:LogisticsAiInstructions){
    if(capture.input.documentId!==job.expense_id||capture.input.contentVersion!==job.content_version)throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    const inputHash=createHash('sha256').update(JSON.stringify(capture.input)).digest('hex');
    return this.transaction(job.tenant_id,async m=>{
      const [lease]=await m.query("SELECT id FROM extra_logistics_ai_jobs WHERE tenant_id=$1 AND id=$2::uuid AND status='PROCESSING' AND attempts=$3 AND lease_token=$4::uuid AND lease_until>now() FOR UPDATE",[job.tenant_id,job.id,job.attempts,job.lease_token]);if(!lease)return false;
      await m.query('INSERT INTO extra_logistics_ai_attempt_inputs(tenant_id,job_id,attempt,input_sha256,skill_sha256,schema_sha256,input_snapshot,policy_references,query_actor_id,authorization_sha256) VALUES($1,$2::uuid,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::uuid,$10)',[job.tenant_id,job.id,job.attempts,inputHash,instructions.skillSha256,instructions.schemaSha256,JSON.stringify(capture.input),JSON.stringify(capture.policyReferences),capture.authorization.userId,capture.authorization.fingerprint]);
      if(capture.policyReferences.length)await m.query('INSERT INTO abnormal_policy_references(tenant_id,resource,record_id,expense_id,captured_version) SELECT $1,reference.resource,reference.id::uuid,$2::uuid,reference.version FROM jsonb_to_recordset($3::jsonb) AS reference(resource text,id text,version integer) ON CONFLICT DO NOTHING',[job.tenant_id,job.expense_id,JSON.stringify(capture.policyReferences)]);
      return true;
    });
  }
  async finish(job:LogisticsAiJob,actor:ExpenseActor,analysis:LogisticsAiAnalysis|null,failure:AiCallError|null,transition:LogisticsAiTransition){
    if(actor.tenantId!==job.tenant_id)throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
    return this.transaction(job.tenant_id,async m=>{
      // All business transitions and compensation lock the parent first.
      const [row]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[job.tenant_id,job.expense_id]);
      const [current]=await m.query('SELECT *,lease_until>now() lease_valid FROM extra_logistics_ai_jobs WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[job.tenant_id,job.id]);
      const [input]=await m.query('SELECT * FROM extra_logistics_ai_attempt_inputs WHERE tenant_id=$1 AND job_id=$2::uuid AND attempt=$3',[job.tenant_id,job.id,job.attempts]);
      const owns=current?.status==='PROCESSING'&&current.lease_token===job.lease_token&&current.attempts===job.attempts&&current.lease_valid;
      const stale=!owns||!row||row.content_version!==job.content_version||row.status!=='AI_PENDING'||row.deleted_at!==null;
      if(analysis&&(!input||analysis.inputSha256!==input.input_sha256||analysis.skillSha256!==input.skill_sha256||analysis.schemaSha256!==input.schema_sha256||analysis.documentId!==job.expense_id||analysis.contentVersion!==job.content_version))throw new AiCallError('AI_EVIDENCE_UNAVAILABLE');
      if(!stale&&!await this.actorAllowedIn(m,job,actor))failure=new AiCallError('AI_AUTHORIZATION_CHANGED');
      const status=stale?'STALE':analysis&&!failure?'SUCCESS':'FAILED',error=stale?'AI_STALE_RESULT':failure?.code??(analysis?null:'AI_PROVIDER_UNAVAILABLE');
      const completed=analysis?.completion;
      const inserted:ExpenseRow[]=await m.query(`INSERT INTO extra_logistics_ai_runs(tenant_id,expense_id,job_id,content_version,attempt,status,model_alias,model_id,provider,input_snapshot,analysis,error_code,input_tokens,output_tokens,started_at,finished_at)
        VALUES($1,$2::uuid,$3::uuid,$4,$5,$6,'kdos-abnormal-judge',$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,COALESCE($14::timestamptz,now()),COALESCE($15::timestamptz,now())) ON CONFLICT(tenant_id,job_id,attempt) DO NOTHING RETURNING id`,
        [job.tenant_id,job.expense_id,job.id,job.content_version,job.attempts,status,completed?.modelId??null,completed?.provider??null,JSON.stringify(input?.input_snapshot??null),JSON.stringify(analysis),error,completed?.inputTokens??null,completed?.outputTokens??null,completed?.startedAt??null,completed?.finishedAt??null]);
      if(!inserted.length)return {status:'REPEATED'};
      if(stale){if(owns)await m.query("UPDATE extra_logistics_ai_jobs SET status='STALE',finished_at=now(),lease_token=NULL,lease_until=NULL WHERE tenant_id=$1 AND id=$2::uuid",[job.tenant_id,job.id]);return {status:'STALE'};}
      if(!analysis||failure){
        const retry=failure?.retryable===true&&job.attempts<3;
        await m.query("UPDATE extra_logistics_ai_jobs SET status=$3::varchar,last_error_code=$4,next_attempt_at=now()+interval '30 seconds',finished_at=CASE WHEN $3::text='FAILED' THEN now() ELSE NULL END,lease_token=NULL,lease_until=NULL WHERE tenant_id=$1 AND id=$2::uuid",[job.tenant_id,job.id,retry?'RETRY':'FAILED',error]);
        if(!retry)await m.query("UPDATE extra_logistics_expenses SET status='AI_FAILED',latest_ai_run_id=$3::uuid,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid",[job.tenant_id,job.expense_id,inserted[0].id]);
        await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.ai_failed',null,{jobId:job.id,attempt:job.attempts,errorCode:error,retry},'worker');return {status:retry?'RETRY':'FAILED'};
      }

      await m.query('UPDATE extra_logistics_expenses SET latest_ai_run_id=$3::uuid,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid',[job.tenant_id,job.expense_id,inserted[0].id]);
      if(analysis.output.outcome==='NEEDS_INFORMATION')await m.query("UPDATE extra_logistics_expenses SET status='AI_RETURNED' WHERE tenant_id=$1 AND id=$2::uuid",[job.tenant_id,job.expense_id]);
      // The transition also persists notification intent and creates real tasks;
      // its failure rolls back the result instead of reporting false success.
      await transition(m,row,analysis,actor);
      await m.query("UPDATE extra_logistics_ai_jobs SET status='SUCCESS',finished_at=now(),lease_token=NULL,lease_until=NULL,last_error_code=NULL WHERE tenant_id=$1 AND id=$2::uuid",[job.tenant_id,job.id]);
      await this.commands.auditIn(m,actor,LOGISTICS,row.id,'extra_logistics.ai_completed',null,{jobId:job.id,runId:inserted[0].id,contentVersion:job.content_version,outcome:analysis.output.outcome,modelId:completed?.modelId,inputTokens:completed?.inputTokens,outputTokens:completed?.outputTokens},'worker');return {status:'SUCCESS'};
    });
  }
  async processNext(tenant:string,resolveActor:(job:LogisticsAiJob)=>Promise<ExpenseActor>,transition:LogisticsAiTransition){
    const job=await this.claim(tenant);if(!job)return null;
    let actor:ExpenseActor={tenantId:job.tenant_id,userId:job.requested_by,permissions:[]};
    let analysis:LogisticsAiAnalysis|null=null;
    try{
      actor=await resolveActor(job);if(!await this.transaction(tenant,m=>this.actorAllowedIn(m,job,actor)))throw new AiCallError('AI_AUTHORIZATION_CHANGED');
      const capture=await this.query.capture(job.expense_id,job.content_version,actor),instructions=await logisticsAiInstructions();
      if(!await this.recordInput(job,capture,instructions))return {status:'STALE'};
      analysis=await this.analyzer.analyze(capture.input,instructions);
      const refreshed=await resolveActor(job);if(aiAuthorizationFingerprint(refreshed)!==capture.authorization.fingerprint)throw new AiCallError('AI_AUTHORIZATION_CHANGED');
      actor=refreshed;return await this.finish(job,actor,analysis,null,transition);
    }catch(error){
      const failure=error instanceof AiCallError?error:analysis?new AiCallError('AI_WORKFLOW_UNAVAILABLE',true):new AiCallError('AI_EVIDENCE_UNAVAILABLE');
      return this.finish(job,{...actor,tenantId:job.tenant_id},analysis,failure,transition);
    }
  }
}
