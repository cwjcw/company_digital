import type { ClassifiedApplication } from './classified.application';
import { v7 as uuidv7 } from 'uuid';
import type { DataSource, EntityManager } from 'typeorm';
import { systemJobIdentity } from '../../common/system-job-identity';
import { modificationContext } from '../../modification-audit';
import { NotificationService } from '../notifications/notification.service';
import { EXTRA_LOGISTICS_RUNTIME_FAILURE_EVENT } from '../notifications/notification-event.registry';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { ExtraLogisticsApprovalApplication } from './extra-logistics-approval.application';
import type { ExpenseActor } from './abnormal-expense.policy';

const resource='extra-logistics-runtime';
const started='extra_logistics.timeout_started',completed='extra_logistics.timeout_completed',failed='extra_logistics.timeout_failed';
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
  private async failure(actor:ExpenseActor,runId:string,errorCode:string){
    return this.transaction(actor,async m=>{
      // Each run has exactly one terminal record and notification intent.
      const terminal=await m.query('SELECT id FROM audit_logs WHERE tenant_id=$1 AND resource=$2 AND record_id=$3 AND action=ANY($4::text[]) LIMIT 1',[actor.tenantId,resource,runId,[completed,failed]]);
      if(terminal.length)return;
      const failedAt=new Date().toISOString();
      await this.audit.auditIn(m,actor,resource,runId,failed,null,{runId,failedAt,errorCode},'system');
      const root=(process.env.PUBLIC_WEB_URL??process.env.WEB_BASE_URL??'https://knplan.cuixiaoyuan.cn').replace(/\/$/,'');
      await this.notifications.enqueueEvent(actor.tenantId,{eventType:EXTRA_LOGISTICS_RUNTIME_FAILURE_EVENT,channel:'WECHAT_WORK',dedupKey:`extra-timeout-failed:${actor.tenantId}:${runId}`,createdBy:actor.userId,payload:{jobName:'五自然日审批超时协调',failedAt,runId,errorCode,link:`${root}/abnormal-expense/extra-logistics`}},m);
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
      await this.audit.auditIn(m,actor,resource,runId,'extra_logistics.scheduler_failed',null,{runId,jobId,executionId,failedAt,errorCode:'N8N_SCHEDULED_COMMAND_FAILED'},'system');
      const root=(process.env.PUBLIC_WEB_URL??process.env.WEB_BASE_URL??'https://knplan.cuixiaoyuan.cn').replace(/\/$/,'');
      await this.notifications.enqueueEvent(tenantId,{eventType:EXTRA_LOGISTICS_RUNTIME_FAILURE_EVENT,channel:'WECHAT_WORK',dedupKey:requestId,createdBy:actor.userId,payload:{jobName:jobId==='KdosAbnormalTimeoutV1'?'五自然日审批超时协调':'三ERP统一销货每日同步',failedAt,runId,errorCode:'N8N_SCHEDULED_COMMAND_FAILED',link:`${root}/abnormal-expense/extra-logistics`}},m);
      return {reported:true,changed:true};
    });
  }
  async run(tenantId:string,mode:'DUE'|'REPORT_INTERRUPTED'='DUE'){
    if(!['DUE','REPORT_INTERRUPTED'].includes(mode))throw Error('EXTRA_LOGISTICS_TIMEOUT_COMMAND_INVALID');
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
        const orphans:Array<{record_id:string}>=await this.transaction(actor,m=>m.query(`SELECT start.record_id FROM audit_logs start WHERE start.tenant_id=$1 AND start.resource=$2 AND start.action=$3 AND NOT EXISTS(SELECT 1 FROM audit_logs terminal WHERE terminal.tenant_id=start.tenant_id AND terminal.resource=start.resource AND terminal.record_id=start.record_id AND terminal.action=ANY($4::text[])) ORDER BY start.id LIMIT 100`,[tenantId,resource,started,[completed,failed]]));
        for(const orphan of orphans)await this.failure({...actor,requestId:orphan.record_id},orphan.record_id,'EXTRA_LOGISTICS_TIMEOUT_INTERRUPTED');
        if(mode==='REPORT_INTERRUPTED')return {interrupted:orphans.length};
        const startedAt=new Date().toISOString(),startedMs=Date.now();
        await this.transaction(actor,m=>this.audit.auditIn(m,actor,resource,runId,started,null,{runId,startedAt},'system'));
        try{
          const result=await this.approval.timeoutDueSystem(this.db,tenantId,runId);
          const reviews=this.classified?await this.transaction(actor,m=>this.classified!.advance(m,actor)):0;
          await this.transaction(actor,m=>this.audit.auditIn(m,actor,resource,runId,completed,null,{runId,startedAt,finishedAt:new Date().toISOString(),durationMs:Date.now()-startedMs,expired:result.expired,reviews},'system'));
          return {runId,...result,interrupted:orphans.length};
        }catch{
          // Raw exceptions may contain financial SQL parameters. Persist and
          // report only a fixed diagnostic code; a failed outbox rolls back the
          // terminal audit and remains repairable by the next locked invocation.
          await this.failure(actor,runId,'EXTRA_LOGISTICS_TIMEOUT_FAILED');
          throw Error('EXTRA_LOGISTICS_TIMEOUT_FAILED');
        }
      });
    }finally{
      try{if(acquired)await runner.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[key]);}
      finally{await runner.release();}
    }
  }
}
