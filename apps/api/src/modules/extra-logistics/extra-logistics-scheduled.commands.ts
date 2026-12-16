import type { ClassifiedApplication } from './classified.application';
import { v7 as uuidv7 } from 'uuid';
import { createHash } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import { systemJobIdentity } from '../../common/system-job-identity';
import { modificationContext } from '../../modification-audit';
import { NotificationService } from '../notifications/notification.service';
import { EXTRA_LOGISTICS_RUNTIME_FAILURE_EVENT, EXTRA_LOGISTICS_RUNTIME_RECOVERED_EVENT } from '../notifications/notification-event.registry';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { ExtraLogisticsApprovalApplication } from './extra-logistics-approval.application';
import type { ExpenseActor } from './abnormal-expense.policy';

const resource='extra-logistics-runtime';
const started='extra_logistics.timeout_started',completed='extra_logistics.timeout_completed',failed='extra_logistics.timeout_failed';
const incidentFailed='extra_logistics.incident_failed',incidentSummary='extra_logistics.incident_summary_sent',incidentRecovered='extra_logistics.incident_recovered';
/** No HTTP route or application timer. n8n invokes the bounded CLI; the same
 * business commands, row locks, audit and notification outbox remain authoritative. */
export class ExtraLogisticsScheduledCommands {
  constructor(private readonly db:DataSource,private readonly approval:ExtraLogisticsApprovalApplication,private readonly audit:AbnormalExpenseBasicsApplication,private readonly notifications:NotificationService,private readonly classified?:ClassifiedApplication){}
  private async transaction<T>(actor:ExpenseActor,work:(m:EntityManager)=>Promise<T>){
    return this.db.transaction(async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      await systemJobIdentity(m,actor.tenantId);
      return work(m);
    });
  }
  private errorFacts(error:unknown,phase:string){
    const candidate=error&&typeof error==='object'?error as {name?:unknown;code?:unknown;table?:unknown;column?:unknown;message?:unknown;driverError?:unknown}:{};
    const driver=candidate.driverError&&typeof candidate.driverError==='object'?candidate.driverError as {code?:unknown;table?:unknown;column?:unknown;message?:unknown}:{};
    const rawCode=candidate.code??driver.code;
    const code=typeof rawCode==='string'&&/^[0-9A-Z_]{2,32}$/.test(rawCode)?rawCode:'UNKNOWN';
    const safeName=typeof candidate.name==='string'&&/^[A-Za-z]{1,40}(?:Error|Exception)$/.test(candidate.name)?candidate.name:'Error';
    const knownRelations=new Set(['abnormal_expense_test_batches','classified_expenses','classified_tasks','audit_logs','notification_outbox']);
    const knownColumns=new Set(['test_batch_id','test_deadline','test_mode','tenant_id','status','due_at']);
    const rawRelation=candidate.table??driver.table;
    const relation=typeof rawRelation==='string'&&knownRelations.has(rawRelation)?rawRelation:null;
    const message=typeof driver.message==='string'?driver.message:typeof candidate.message==='string'?candidate.message:'';
    const missingRelation=relation??(/relation "([a-z_]+)" does not exist/i.exec(message)?.[1]??null);
    const knownMissing=missingRelation&&knownRelations.has(missingRelation)?missingRelation:null;
    const rawColumn=candidate.column??driver.column;
    const column=typeof rawColumn==='string'&&knownColumns.has(rawColumn)?rawColumn:(/column "([a-z_]+)" does not exist/i.exec(message)?.[1]??null);
    const knownMissingColumn=column&&knownColumns.has(column)?column:null;
    const rootCause=code==='42P01'&&knownMissing?`DATABASE_SCHEMA_MISSING:${knownMissing}`:code==='42703'&&knownMissingColumn?`DATABASE_COLUMN_MISSING:${knownMissingColumn}`:`${phase}:${safeName}:${code}`;
    const errorCode=(code==='42P01'&&knownMissing)||(code==='42703'&&knownMissingColumn)?'DATABASE_SCHEMA_MISMATCH':code==='UNKNOWN'?'EXTRA_LOGISTICS_TIMEOUT_FAILED':code;
    return {errorCode,rootCause,failureKey:`KdosAbnormalTimeoutV1:${phase}:${rootCause}`,phase};
  }
  private displayTime(value:string){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(value));}
  private async failure(actor:ExpenseActor,runId:string,errorCode:string,executionId:string|null,phase:string,rootCause:string){
    return this.transaction(actor,async m=>{
      // Each run has exactly one terminal record and notification intent.
      const terminal=await m.query('SELECT id FROM audit_logs WHERE tenant_id=$1 AND resource=$2 AND record_id=$3 AND action=ANY($4::text[]) LIMIT 1',[actor.tenantId,resource,runId,[completed,failed]]);
      if(terminal.length)return;
      const failedAt=new Date().toISOString();
      await this.audit.auditIn(m,actor,resource,runId,failed,null,{runId,executionId,jobId:'KdosAbnormalTimeoutV1',failedAt,errorCode,phase,rootCause},'system');
      await this.recordIncidentFailure(m,actor,{runId,executionId,jobId:'KdosAbnormalTimeoutV1',failedAt,errorCode,phase,rootCause,failureKey:`KdosAbnormalTimeoutV1:${phase}:${rootCause}`});
    });
  }
  private alertLink(){
    const root=(process.env.PUBLIC_WEB_URL??process.env.WEB_BASE_URL??'https://knplan.cuixiaoyuan.cn').replace(/\/$/,'');
    return `${root}/abnormal-expense/extra-logistics`;
  }
  private async recordIncidentFailure(m:EntityManager,actor:ExpenseActor,incident:{runId:string;executionId:string|null;jobId:string;failedAt:string;errorCode:string;phase:string;rootCause:string;failureKey:string}){
    const lockKey=`extra-logistics-incident:${actor.tenantId}:${incident.jobId}`;
    await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[lockKey]);
    const [latest]=await m.query(`SELECT action,after_json FROM audit_logs WHERE tenant_id=$1 AND resource=$2
      AND action=ANY($3::text[]) AND after_json->>'jobId'=$4 AND after_json->>'failureKey'=$5
      ORDER BY created_at DESC,id DESC LIMIT 1`,[actor.tenantId,resource,[incidentFailed,incidentSummary,incidentRecovered],incident.jobId,incident.failureKey]);
    const active=latest&&latest.action!==incidentRecovered;
    const incidentId=active?String(latest.after_json.incidentId):uuidv7();
    const failureCount=active?Number(latest.after_json.failureCount??0)+1:1;
    const priorSummaryAt=active?Date.parse(String(latest.after_json.lastSummaryAt??'')):NaN;
    const send= !active || (Number.isFinite(priorSummaryAt)&&Date.parse(incident.failedAt)-priorSummaryAt>=60*60*1000);
    const firstFailedAt=active?String(latest.after_json.firstFailedAt):incident.failedAt;
    const lastSummaryAt=send?incident.failedAt:(active?String(latest.after_json.lastSummaryAt??''): '');
    const auditAction=send&&active?incidentSummary:incidentFailed;
    const after={...incident,incidentId,firstFailedAt,lastFailedAt:incident.failedAt,failureCount,lastSummaryAt,alertType:!active?'FIRST_FAILURE':send?'CONTINUED_FAILURE_SUMMARY':'SUPPRESSED_REPEAT'};
    await this.audit.auditIn(m,actor,resource,incidentId,auditAction,active?latest.after_json:null,after,'system');
    if(send){
      const title=!active?'KDOS额外运杂费运行故障':'KDOS额外运杂费运行故障持续汇总';
      await this.notifications.enqueueEvent(actor.tenantId,{eventType:EXTRA_LOGISTICS_RUNTIME_FAILURE_EVENT,channel:'WECHAT_WORK',dedupKey:`extra-timeout-incident:${incidentId}:${after.alertType}:${failureCount}`,createdBy:actor.userId,payload:{jobName:'五自然日审批超时协调',alertTitle:title,firstFailedAt:this.displayTime(firstFailedAt),failedAt:this.displayTime(incident.failedAt),failureCount,failedPhase:incident.phase,errorCode:incident.errorCode,rootCause:incident.rootCause,runId:incident.runId,link:this.alertLink()},},m);
    }
  }
  private async recoverIncidents(actor:ExpenseActor,runId:string,executionId:string|null,runStartedAt:string,result:{expired?:number;reviews?:number}){
    return this.transaction(actor,async m=>{
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`extra-logistics-incident:${actor.tenantId}:KdosAbnormalTimeoutV1`]);
      const rows:Array<{action:string;after_json:any;record_id:string}>=await m.query(`SELECT DISTINCT ON (after_json->>'failureKey') action,after_json,record_id
        FROM audit_logs WHERE tenant_id=$1 AND resource=$2 AND action=ANY($3::text[]) AND after_json->>'jobId'='KdosAbnormalTimeoutV1'
        ORDER BY after_json->>'failureKey',created_at DESC,id DESC`,[actor.tenantId,resource,[incidentFailed,incidentSummary,incidentRecovered]]);
      const open=rows.filter(row=>row.action!==incidentRecovered);
      const [lastLegacyRecovery]=await m.query(`SELECT created_at FROM audit_logs WHERE tenant_id=$1 AND resource=$2 AND action=$3
        AND after_json->>'failureKey'=$4 AND created_at<$5::timestamptz ORDER BY created_at DESC,id DESC LIMIT 1`,
        [actor.tenantId,resource,incidentRecovered,'KdosAbnormalTimeoutV1:LEGACY:EXTRA_LOGISTICS_TIMEOUT_FAILED',runStartedAt]);
      const legacyFailures:Array<{record_id:string;after_json:any;created_at:string}>=await m.query(`SELECT record_id,after_json,created_at FROM audit_logs
        WHERE tenant_id=$1 AND resource=$2 AND action=$3 AND created_at<$4::timestamptz
          AND ($5::timestamptz IS NULL OR created_at>$5::timestamptz) AND NOT(after_json ? 'jobId')
        ORDER BY created_at,id`,[actor.tenantId,resource,failed,runStartedAt,lastLegacyRecovery?.created_at??null]);
      if(!open.length&&!legacyFailures.length)return {recovered:false};
      const recoveredAt=new Date().toISOString(),incidentIds=open.map(row=>String(row.after_json.incidentId));
      if(legacyFailures.length)incidentIds.push(`legacy:${legacyFailures.at(-1)!.record_id}`);
      const failureCount=open.reduce((sum,row)=>sum+Number(row.after_json.failureCount??0),0)+legacyFailures.length;
      const firstFailedAt=[...open.map(row=>String(row.after_json.firstFailedAt)),...(legacyFailures.length?[new Date(legacyFailures[0]!.created_at).toISOString()]:[])].sort()[0]!;
      const recoveryId=uuidv7();
      for(const row of open)await this.audit.auditIn(m,actor,resource,String(row.after_json.incidentId),incidentRecovered,row.after_json,{...row.after_json,recoveredAt,recoveryRunId:runId,recoveryExecutionId:executionId},'system');
      if(legacyFailures.length){
        const legacy=legacyFailures.at(-1)!,failureKey='KdosAbnormalTimeoutV1:LEGACY:EXTRA_LOGISTICS_TIMEOUT_FAILED';
        await this.audit.auditIn(m,actor,resource,legacy.record_id,incidentRecovered,legacy.after_json,{jobId:'KdosAbnormalTimeoutV1',incidentId:`legacy:${legacy.record_id}`,failureKey,runId:legacy.after_json.runId??legacy.record_id,executionId:null,firstFailedAt:new Date(legacyFailures[0]!.created_at).toISOString(),lastFailedAt:new Date(legacy.created_at).toISOString(),failureCount:legacyFailures.length,rootCause:'LEGACY_UNCLASSIFIED_TIMEOUT_FAILURE',recoveredAt,recoveryRunId:runId,recoveryExecutionId:executionId},'system');
      }
      await this.audit.auditIn(m,actor,resource,recoveryId,'extra_logistics.recovery_notice_sent',null,{jobId:'KdosAbnormalTimeoutV1',runId,executionId,recoveredAt,firstFailedAt,failureCount,incidentIds,result},'system');
      const incidentHash=createHash('sha256').update(incidentIds.sort().join(':')).digest('hex');
      await this.notifications.enqueueEvent(actor.tenantId,{eventType:EXTRA_LOGISTICS_RUNTIME_RECOVERED_EVENT,channel:'WECHAT_WORK',dedupKey:`extra-timeout-recovered:${incidentHash}`,createdBy:actor.userId,payload:{jobName:'五自然日审批超时协调',firstFailedAt:this.displayTime(firstFailedAt),recoveredAt:this.displayTime(recoveredAt),failureCount,runId,processedCount:Number(result.expired??0)+Number(result.reviews??0),link:this.alertLink()},},m);
      return {recovered:true,failureCount};
    });
  }
  /** Error Trigger only: identifiers are validated, no remote error text or
   * business payload is accepted. Persist once even if n8n retries delivery. */
  async reportSchedulerFailure(tenantId:string,jobId:string,executionId:string){
    if(!['KdosAbnormalTimeoutV1','KdosSalesDeliveriesDailyV1'].includes(jobId)||!/^\d{1,20}$/.test(executionId))throw Error('EXTRA_LOGISTICS_TIMEOUT_COMMAND_INVALID');
    const identity=await systemJobIdentity(this.db,tenantId),requestId=`n8n:${jobId}:${executionId}`,actor:ExpenseActor={...identity,requestId,permissions:[]};
    return this.transaction(actor,async m=>{
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[requestId]);
      if((await m.query('SELECT id FROM audit_logs WHERE tenant_id=$1 AND resource=$2 AND request_id=$3 LIMIT 1',[tenantId,resource,requestId])).length)return {reported:true,changed:false};
      const runId=uuidv7(),failedAt=new Date().toISOString();
      const [appFailure]=jobId==='KdosAbnormalTimeoutV1'?await m.query(`SELECT action,after_json FROM audit_logs WHERE tenant_id=$1 AND resource=$2 AND action=ANY($3::text[]) AND after_json->>'executionId'=$4 ORDER BY created_at DESC LIMIT 1`,[tenantId,resource,[failed,started,completed],executionId]):[];
      const correlated=Boolean(appFailure);
      await this.audit.auditIn(m,actor,resource,runId,'extra_logistics.scheduler_failed',null,{runId,jobId,executionId,failedAt,errorCode:'N8N_SCHEDULED_COMMAND_FAILED',correlated,applicationAction:appFailure?.action??null},'system');
      if(jobId==='KdosAbnormalTimeoutV1'&&!correlated){
        const facts={runId,executionId,jobId,failedAt,errorCode:'N8N_SCHEDULED_COMMAND_FAILED',phase:'N8N_EXECUTION',rootCause:'N8N_SCHEDULED_COMMAND_FAILED',failureKey:`${jobId}:N8N_EXECUTION:N8N_SCHEDULED_COMMAND_FAILED`};
        await this.recordIncidentFailure(m,actor,facts);
      } else if(jobId==='KdosSalesDeliveriesDailyV1') {
        await this.notifications.enqueueEvent(tenantId,{eventType:EXTRA_LOGISTICS_RUNTIME_FAILURE_EVENT,channel:'WECHAT_WORK',dedupKey:requestId,createdBy:actor.userId,payload:{jobName:'三ERP统一销货每日同步',failedAt,runId,errorCode:'N8N_SCHEDULED_COMMAND_FAILED',link:this.alertLink()}},m);
      }
      return {reported:true,changed:true};
    });
  }
  async run(tenantId:string,mode:'DUE'|'REPORT_INTERRUPTED'='DUE',executionId:string|null=null){
    if(!['DUE','REPORT_INTERRUPTED'].includes(mode))throw Error('EXTRA_LOGISTICS_TIMEOUT_COMMAND_INVALID');
    if(executionId!==null&&!/^\d{1,20}$/.test(executionId))throw Error('EXTRA_LOGISTICS_TIMEOUT_COMMAND_INVALID');
    const identity=await systemJobIdentity(this.db,tenantId),runId=uuidv7(),actor:ExpenseActor={...identity,requestId:runId,permissions:['extra-logistics-workflow:timeout']};
    const runner=this.db.createQueryRunner(),key=`extra-logistics-timeout:${tenantId}`;let acquired=false;
    await runner.connect();
    try{
      const [lock]=await runner.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) acquired',[key]);
      if(!lock.acquired)throw Error('EXTRA_LOGISTICS_TIMEOUT_ALREADY_RUNNING');
      acquired=true;
      return await modificationContext.run({actor:identity.displayName,actorId:actor.userId,requestId:runId,source:'system'},async()=>{
        // A process that still owns the session lock cannot be marked failed.
        // Repairing an orphan never replays an already committed approval.
        const orphans:Array<{record_id:string;after_json:any}>=await this.transaction(actor,m=>m.query(`SELECT start.record_id,start.after_json FROM audit_logs start WHERE start.tenant_id=$1 AND start.resource=$2 AND start.action=$3 AND NOT EXISTS(SELECT 1 FROM audit_logs terminal WHERE terminal.tenant_id=start.tenant_id AND terminal.resource=start.resource AND terminal.record_id=start.record_id AND terminal.action=ANY($4::text[])) ORDER BY start.id LIMIT 100`,[tenantId,resource,started,[completed,failed]]));
        for(const orphan of orphans)await this.failure({...actor,requestId:orphan.record_id},orphan.record_id,'EXTRA_LOGISTICS_TIMEOUT_INTERRUPTED',orphan.after_json.executionId??null,'INTERRUPTED','EXTRA_LOGISTICS_TIMEOUT_INTERRUPTED');
        if(mode==='REPORT_INTERRUPTED')return {interrupted:orphans.length};
        const startedAt=new Date().toISOString(),startedMs=Date.now();
        await this.transaction(actor,m=>this.audit.auditIn(m,actor,resource,runId,started,null,{runId,executionId,jobId:'KdosAbnormalTimeoutV1',startedAt},'system'));
        let phase='TIMEOUT_APPROVAL';
        try{
          const result=await this.approval.timeoutDueSystem(this.db,tenantId,runId);
          phase='CLASSIFIED_ADVANCE';
          const reviews=this.classified?await this.transaction(actor,m=>this.classified!.advance(m,actor)):0;
          const outcome={runId,...result,reviews,interrupted:orphans.length};
          await this.transaction(actor,m=>this.audit.auditIn(m,actor,resource,runId,completed,null,{...outcome,executionId,jobId:'KdosAbnormalTimeoutV1',startedAt,finishedAt:new Date().toISOString(),durationMs:Date.now()-startedMs},'system'));
          try{await this.recoverIncidents(actor,runId,executionId,startedAt,{expired:result.expired,reviews});}catch(error){
            const diagnostic=this.errorFacts(error,'RECOVERY_NOTICE');
            console.warn(JSON.stringify({event:'extra_logistics_recovery_notice_retryable_failure',errorCode:diagnostic.errorCode,rootCause:diagnostic.rootCause}));
          }
          return outcome;
        }catch(error){
          // Raw exceptions may contain financial SQL parameters. Persist and
          // report only a fixed diagnostic code; a failed outbox rolls back the
          // terminal audit and remains repairable by the next locked invocation.
          const facts=this.errorFacts(error,phase);
          await this.failure(actor,runId,facts.errorCode,executionId,facts.phase,facts.rootCause);
          throw Error('EXTRA_LOGISTICS_TIMEOUT_FAILED');
        }
      });
    }finally{
      try{if(acquired)await runner.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[key]);}
      finally{await runner.release();}
    }
  }
}
