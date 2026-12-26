import { ClassifiedAiJobs } from './classified.ai';
import { aiReadActor } from './extra-logistics-ai.authorization';
import { writeFile } from 'node:fs/promises';
import { v7 as uuidv7 } from 'uuid';
import { ForbiddenException, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AuthService } from '../../auth';
import {PreviewConsumer} from './preview-relay';
import { AiCallError, AiModelClient } from '../../integrations/ai/ai-model.client';
import { ExtraLogisticsAiJobs, type LogisticsAiJob } from './extra-logistics-ai.jobs';
import { ExtraLogisticsWorkflow } from './extra-logistics.workflow';
import { expenseAdmin, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
/** One bounded transactional queue consumer in the dedicated AI worker.
 * The model receives Query projections only. It has no SQL or write tools. */
@Injectable()
export class ExtraLogisticsAiRuntime implements OnModuleInit,OnModuleDestroy {
  private readonly logger=new Logger(ExtraLogisticsAiRuntime.name);
  private timer:NodeJS.Timeout|undefined;
  private running=false;
  private readonly previews=new PreviewConsumer();
  private heartbeatRunning=false;
  private readonly workerId=uuidv7();
  private stopped=false;
  private lastTick:string|null=null;
  private lastSuccess:string|null=null;
  private lastError:string|null=null;
  constructor(private readonly db:DataSource,private readonly moduleRef:ModuleRef,private readonly jobs:ExtraLogisticsAiJobs,private readonly workflow:ExtraLogisticsWorkflow){}
  onModuleInit(){
    if(process.env.KDOS_ABNORMAL_AI_CONSUMER_ROLE==='observer')return;
    if(process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED!=='true'&&process.env.KDOS_ABNORMAL_AI_CONSUMER_ROLE!=='worker')return;
    this.stopped=false;this.timer=setInterval(()=>{void this.heartbeat();void this.tick();},5000);this.timer.unref();
    void this.heartbeat();
  }
  private async heartbeat(){
    if(this.stopped||this.heartbeatRunning||process.env.KDOS_ABNORMAL_AI_CONSUMER_ROLE!=='worker')return;
    this.heartbeatRunning=true;
    try{
      await this.db.transaction(async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[this.tenants()[0]]);await m.query('INSERT INTO extra_logistics_ai_worker_health(tenant_id,worker_id,enabled,running,heartbeat_at,last_tick,last_success,error_code) VALUES($1,$2::uuid,$3,$4,now(),$5,$6,$7) ON CONFLICT(tenant_id,worker_id) DO UPDATE SET enabled=excluded.enabled,running=excluded.running,heartbeat_at=excluded.heartbeat_at,last_tick=excluded.last_tick,last_success=excluded.last_success,error_code=excluded.error_code',[this.tenants()[0],this.workerId,process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED==='true',this.running,this.lastTick,this.lastSuccess,this.lastError]);});
      await writeFile('/tmp/kdos-abnormal-ai-worker-health',String(Date.now()),{mode:0o600});
    }catch{this.logger.error('AI_WORKER_HEALTH_UNAVAILABLE');}finally{this.heartbeatRunning=false;}
  }

  onModuleDestroy(){this.stopped=true;if(this.timer)clearInterval(this.timer);}
  // AuthService currently resolves this deployment's single configured tenant.
  private tenants(){return [process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN'];}
  async resolveActor(job:Pick<LogisticsAiJob,"id"|"tenant_id">,classified=false):Promise<ExpenseActor>{
    if(job.tenant_id!==this.tenants()[0])throw new AiCallError('AI_AUTHORIZATION_CHANGED');
    const userId=await this.db.transaction(async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[job.tenant_id]);
      const profiles:ExpenseRow[]=await m.query("SELECT role.user_ids FROM abnormal_workflow_roles role WHERE role.tenant_id=$1 AND role.role_code='AI_ANALYST' AND role.is_enabled AND role.deleted_at IS NULL",[job.tenant_id]);
      if(profiles.length!==1||profiles[0].user_ids?.length!==1)throw new AiCallError('AI_CONFIG_UNAVAILABLE');
      const id=profiles[0].user_ids[0],[valid]=await m.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2::uuid AND enabled=true',[job.tenant_id,id]);
      if(!valid)throw new AiCallError('AI_AUTHORIZATION_CHANGED');return id as string;
    });
    const claims=await this.moduleRef.get(AuthService,{strict:false}).claimsForEnabledUser(userId);
    if(claims.sub!==userId)throw new AiCallError('AI_AUTHORIZATION_CHANGED');
    const tableDataScopes=claims.tableDataScopes.flatMap(scope=>typeof scope.resource==='string'&&typeof scope.scope==='string'?[{resource:scope.resource,scope:scope.scope,match:scope.match,actions:scope.actions,rules:scope.rules.map(rule=>({fieldKey:typeof rule.fieldKey==='string'?rule.fieldKey:undefined,operator:typeof rule.operator==='string'?rule.operator:undefined,value:rule.value}))}]:[]);
    return aiReadActor({tenantId:job.tenant_id,userId,permissions:claims.permissions,isSystemAdmin:claims.isSystemAdmin,moduleAdminCodes:claims.moduleAdminCodes,tableDataScopes,displayName:claims.displayName,username:claims.username,requestId:job.id},classified);
  }
  async tick(){
    if(this.stopped||this.running||process.env.KDOS_ABNORMAL_AI_CONSUMER_ROLE==='observer'||process.env.KDOS_ABNORMAL_AI_WORKER_ENABLED!=='true')return {skipped:true};
    this.running=true;this.lastTick=new Date().toISOString();let processed=0;
    try{
      for(const tenant of this.tenants()){
        if(this.stopped)break;
        if(process.env.KDOS_ABNORMAL_AI_CONSUMER_ROLE==='worker'){
          const failed=()=>this.logger.error('AI_PREVIEW_QUEUE_UNAVAILABLE');
          void this.previews.pump(this.db,tenant,()=>this.moduleRef.get(AiModelClient,{strict:false}),failed).catch(failed);
          const classified=this.moduleRef.get(ClassifiedAiJobs,{strict:false});
          if(await classified.process(tenant,job=>this.resolveActor(job,true)))processed++;
        }
        const result=await this.jobs.processNext(tenant,job=>this.resolveActor(job),(m,row,analysis,actor)=>this.workflow.startIn(m,row,analysis,actor));
        if(result){processed++;if(result.status==='SUCCESS'){this.lastSuccess=new Date().toISOString();this.lastError=null;}else if(['FAILED','RETRY'].includes(result.status))this.lastError=result.status==='RETRY'?'AI_RETRY_PENDING':'AI_JOB_FAILED';}
      }
      return {processed};
    }catch(error){this.lastError=error instanceof AiCallError?error.code:'AI_CONSUMER_UNAVAILABLE';this.logger.error(this.lastError);return {processed,error:this.lastError};}
    finally{this.running=false;}
  }
  async status(actor:ExpenseActor){
    if(!expenseAdmin(actor)&&!actor.permissions.includes('abnormal-workflow-roles:*:update'))throw new ForbiddenException('无AI运行状态读取权限');
    const state=await this.db.transaction(async m=>{await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);const queue=await m.query('SELECT status,count(*)::integer count FROM (SELECT status FROM extra_logistics_ai_jobs WHERE tenant_id=$1 UNION ALL SELECT t.status FROM classified_tasks t JOIN classified_expenses e ON e.id=t.root_id AND e.tenant_id=t.tenant_id AND t.revision=e.revision WHERE t.tenant_id=$1 AND t.kind=\'PERSONAL\' AND e.status=\'ACTIVE\') jobs GROUP BY status ORDER BY status',[actor.tenantId]),profiles:ExpenseRow[]=await m.query("SELECT role.user_ids FROM abnormal_workflow_roles role WHERE role.tenant_id=$1 AND role.role_code='AI_ANALYST' AND role.is_enabled AND role.deleted_at IS NULL",[actor.tenantId]);const [user]=profiles.length===1&&profiles[0].user_ids?.length===1?await m.query('SELECT id FROM users WHERE tenant_id=$1 AND id=$2::uuid AND enabled',[actor.tenantId,profiles[0].user_ids[0]]):[];const [worker]=await m.query('SELECT enabled,running,heartbeat_at,last_tick,last_success,error_code FROM extra_logistics_ai_worker_health WHERE tenant_id=$1 ORDER BY heartbeat_at DESC LIMIT 1',[actor.tenantId]);return {queue,principalConfigured:Boolean(user),worker};});
    const worker=state.worker;return {queriedAt:new Date().toISOString(),principalConfigured:state.principalConfigured,enabled:worker?.enabled??false,healthy:Boolean(worker)&&Date.now()-new Date(worker.heartbeat_at).getTime()<30000,heartbeatAt:worker?.heartbeat_at??null,tenantEnabled:this.tenants().includes(actor.tenantId),running:worker?.running??false,lastTick:worker?.last_tick??null,lastSuccess:worker?.last_success??null,lastError:worker?.error_code??null,queue:state.queue};
  }
}
