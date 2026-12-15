#!/usr/bin/env node
/** One bounded daily retry owner. Each failed attempt remains in the finance run tables. */
const path=require('node:path');
const root=process.env.FINANCE_API_ROOT||path.resolve(__dirname,'../../apps/api');
const load=n=>require(path.join(root,'dist',n));
const ds=load('data-source').default;
const {FinanceRepository}=load('modules/finance/finance.repository');
const {FinanceOrderReader}=load('integrations/e10/finance-order.reader');
const {FinanceMovementReader}=load('integrations/e10/finance-movement.reader');
const {FinanceOrdersApplicationService}=load('modules/finance/finance-orders.application.service');
const {FinanceMovementsApplicationService}=load('modules/finance/finance-movements.application.service');
const {FinanceMonthlyNotificationService}=load('modules/finance/finance-monthly-notification.service');
const {NotificationService}=load('modules/notifications/notification.service');
const policy=load('modules/finance/finance-daily-retry.policy');
const processStartedAt=new Date();
const requestedMode=process.argv[2]||'INCREMENTAL';
if(!['FULL','INCREMENTAL'].includes(requestedMode)){console.log(JSON.stringify({status:'FAILED',code:'FINANCE_SYNC_MODE_INVALID',retryable:false}));process.exitCode=1;}
const maxAttempts=Number(process.env.FINANCE_DAILY_MAX_ATTEMPTS||policy.FINANCE_DAILY_MAX_ATTEMPTS);
const retryDelaySeconds=Number(process.env.FINANCE_DAILY_RETRY_DELAY_SECONDS||policy.FINANCE_DAILY_RETRY_DELAY_SECONDS);
if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>4||!Number.isInteger(retryDelaySeconds)||retryDelaySeconds<1||retryDelaySeconds>3600){
 console.log(JSON.stringify({status:'FAILED',code:'FINANCE_RETRY_CONFIGURATION_INVALID',retryable:false,published:false,watermarkAdvanced:false}));process.exitCode=1;
}else if(['FULL','INCREMENTAL'].includes(requestedMode)) (async()=>{
 await ds.initialize();
 const tenant=process.env.KDOS_DEFAULT_TENANT_CODE||'KAINAN',repo=new FinanceRepository(ds);
 const [principal]=await repo.query(`SELECT u.id,u.display_name,g.system_admin,g.module_codes FROM administrator_grants g JOIN users u ON u.id=g.user_id AND u.tenant_id=g.tenant_id
  WHERE g.tenant_id=$1 AND u.enabled AND (g.system_admin OR g.module_codes ? 'finance') ORDER BY g.system_admin,u.id LIMIT 1`,[tenant]);
 if(!principal)throw Object.assign(new Error('No enabled authorized finance administrator; scheduled run denied'),{code:'FINANCE_PRINCIPAL_UNAVAILABLE'});
 const baseActor={tenantId:tenant,userId:principal.id,username:'财务台账自动同步',permissions:[],isSystemAdmin:principal.system_admin,moduleAdminCodes:principal.module_codes,source:'api'};
 const orders=new FinanceOrdersApplicationService(repo,new FinanceOrderReader());
 const movements=new FinanceMovementsApplicationService(repo,new FinanceMovementReader(),orders);
 const notifications=new NotificationService(ds);
 const financeNotifications=new FinanceMonthlyNotificationService(repo,notifications);
 const startedAt=new Date(),businessDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(startedAt),dailyPrefix=`finance-daily-${businessDate}-`;
 // SSH may lose its response after the remote command completed. Reconcile the
 // existing audit/run records first so transport retries cannot exceed the one
 // daily four-attempt budget or repeat an already completed E10 pipeline.
 const [priorComplete]=await repo.query(`SELECT r.id,r.changed_count AS "changedCount",r.completed_at AS "completedAt",r.source_summary AS "sourceSummary"
  FROM finance_e10_movement_runs r JOIN audit_logs a ON a.tenant_id=r.tenant_id AND a.record_id=r.id AND a.resource='finance-e10-changes' AND a.action='finance.movements.started'
  WHERE r.tenant_id=$1 AND r.status='SUCCESS' AND a.request_id LIKE $2 ORDER BY a.created_at DESC LIMIT 1`,[tenant,`${dailyPrefix}%`]);
 if(priorComplete){console.log(JSON.stringify({taskName:'KDOSFinanceMonthlySummaryV1',businessDate,runId:`finance-daily-${businessDate}`,status:'SUCCESS',alreadyCompleted:true,attempts:Number(priorComplete.sourceSummary?.dailyAttempt??1),maxAttempts,retryDelaySeconds,rawOrderRunId:priorComplete.sourceSummary?.balanceRunId,movementRunId:priorComplete.id,changedCount:priorComplete.changedCount??0,completedAt:priorComplete.completedAt,lastSuccessfulSyncAt:priorComplete.completedAt}));return;}
 const [priorAttempts]=await repo.query(`SELECT count(DISTINCT request_id)::integer count FROM audit_logs WHERE tenant_id=$1 AND resource='finance-e10-lines' AND action='finance.e10.refresh.started' AND request_id LIKE $2`,[tenant,`${dailyPrefix}%`]);
 const attemptOffset=Number(priorAttempts?.count??0);
 const [priorBalance]=attemptOffset?await repo.query(`SELECT r.id FROM finance_e10_runs r JOIN audit_logs a ON a.tenant_id=r.tenant_id AND a.record_id=r.id AND a.resource='finance-e10-lines' AND a.action='finance.e10.refresh.started'
  WHERE r.tenant_id=$1 AND r.status='SUCCESS' AND a.request_id LIKE $2 ORDER BY a.created_at DESC LIMIT 1`,[tenant,`${dailyPrefix}%`]):[undefined];
 let attempts=attemptOffset,balanceRunId=priorBalance?.id??null,movementRunId=null,lastFailure=null;
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const pollRun=async(table,id,limit=policy.FINANCE_DAILY_STAGE_TIMEOUT_SECONDS*5)=>{
  for(let i=0;i<limit;i++){
   const [row]=await repo.query(`SELECT status,changed_count AS "changedCount",error_summary AS "errorSummary",source_summary AS "sourceSummary",page_count AS "pageCount",line_count AS "lineCount",started_at AS "startedAt",completed_at AS "completedAt" FROM ${table} WHERE tenant_id=$1 AND id=$2`,[tenant,id]);
   if(!row)throw Object.assign(new Error('Finance run record missing'),{code:'FINANCE_RUN_RECORD_MISSING'});
   if(row.status!=='RUNNING')return row;
   await wait(200);
  }
  throw Object.assign(new Error('Finance synchronization stage exceeded its bounded wait'),{code:'FINANCE_STAGE_TIMEOUT'});
 };
 if(attemptOffset>=maxAttempts){
  const [last]=await repo.query("SELECT completed_at AS value FROM finance_e10_movement_runs WHERE tenant_id=$1 AND status='SUCCESS' ORDER BY completed_at DESC LIMIT 1",[tenant]);
  const failure={status:'FAILED',taskName:'KDOSFinanceMonthlySummaryV1',runId:`finance-daily-${businessDate}`,businessDate,stage:'ATTEMPT_BUDGET_EXHAUSTED',code:'FINANCE_DAILY_ATTEMPTS_EXHAUSTED',retryable:false,attempts:attemptOffset,maxAttempts,retryDelaySeconds,startedAt:startedAt.toISOString(),completedAt:new Date().toISOString(),lastSuccessfulSyncAt:last?.value??null,publishedBalance:false,publishedLedger:false,watermarkAdvanced:false,coverage:[]};
  let alert={status:'FAILED',reason:'ALERT_ENQUEUE_FAILED'};try{alert=await financeNotifications.recordDailySyncFailure({...baseActor,requestId:`finance-daily-failure-${businessDate}`},failure);}catch{}
  console.log(JSON.stringify({...failure,alert}));process.exitCode=1;return;
 }
 const dailyResult=await policy.executeFinanceDailyAttempts({maxAttempts:Math.max(1,maxAttempts-attemptOffset),retryDelayMs:retryDelaySeconds*1000,mode:requestedMode,
  refreshBalance:async(attempt,mode)=>{
   attempts=attemptOffset+attempt;const [last]=await repo.query("SELECT id FROM finance_e10_runs WHERE tenant_id=$1 AND status='SUCCESS' ORDER BY completed_at DESC LIMIT 1",[tenant]);
   const balanceMode=mode==='FULL'?'FULL':last?'INCREMENTAL':'FULL',requestId=`finance-daily-${businessDate}-${attemptOffset+attempt}`;
   const run=await orders.refresh({...baseActor,requestId},{mode:balanceMode});balanceRunId=run.id;
   const result=await pollRun('finance_e10_runs',balanceRunId);
   return result.status==='SUCCESS'?{id:balanceRunId,status:'SUCCESS'}:{id:balanceRunId,status:'FAILED',details:policy.parseFinanceFailureSummary(result.errorSummary)};
  },
  refreshLedger:async(balanceId,attempt,mode)=>{
   attempts=attemptOffset+attempt;const requestId=`finance-daily-${businessDate}-${attemptOffset+attempt}`;
   const run=await movements.refreshAfterSuccessfulBalance({...baseActor,requestId},balanceId,mode);movementRunId=run.id;
   const result=await pollRun('finance_e10_movement_runs',movementRunId);
   return result.status==='SUCCESS'?{id:movementRunId,status:'SUCCESS'}:{id:movementRunId,status:'FAILED',details:policy.parseFinanceFailureSummary(result.errorSummary)};
  },
  onFailure:async(failure,attempt,finalAttempt)=>{
   attempts=attemptOffset+attempt;const table=failure.stage==='BALANCE_REFRESH'?'finance_e10_runs':'finance_e10_movement_runs';
   const row=failure.runId?await pollRun(table,failure.runId):undefined;
   const original=failure.details??{};
   const details={...original,stage:failure.stage,dailyAttempt:attempt,maxAttempts,retryDelaySeconds,finalAttempt};
   if(row&&failure.runId){
    if(table==='finance_e10_runs'){
     // Keep the varchar(500) summary valid JSON; richer bounded run metadata lives
     // in the existing jsonb source_summary instead of being silently truncated.
     const compact={code:details.code??'FINANCE_STAGE_FAILED',stage:failure.stage,retryable:failure.retryable,published:false,watermarkAdvanced:false,
      dailyAttempt:attemptOffset+attempt,maxAttempts,retryDelaySeconds,finalAttempt,runId:failure.runId};
     await repo.query(`UPDATE ${table} SET error_summary=$3,source_summary=COALESCE(source_summary,'{}'::jsonb)||$4::jsonb WHERE tenant_id=$1 AND id=$2`,
      [tenant,failure.runId,JSON.stringify(compact),JSON.stringify({dailyAttempt:attemptOffset+attempt,maxAttempts,retryDelaySeconds,finalAttempt,stage:failure.stage})]);
    }else await repo.query(`UPDATE ${table} SET error_summary=$3,source_summary=COALESCE(source_summary,'{}'::jsonb)||$4::jsonb WHERE tenant_id=$1 AND id=$2`,
      [tenant,failure.runId,JSON.stringify(details),JSON.stringify({dailyAttempt:attemptOffset+attempt,maxAttempts,retryDelaySeconds,finalAttempt,stage:failure.stage})]);
   }
   lastFailure={...failure,details,row,code:details.code??'FINANCE_STAGE_FAILED',watermarkAdvanced:details.watermarkAdvanced===true};
  },
  wait
 });
  attempts=attemptOffset+dailyResult.attempts;balanceRunId=dailyResult.balanceRunId??balanceRunId;movementRunId=dailyResult.movementRunId??movementRunId;
 if(dailyResult.status==='SUCCESS'){
  const [result]=await repo.query('SELECT changed_count AS "changedCount",completed_at AS "completedAt" FROM finance_e10_movement_runs WHERE tenant_id=$1 AND id=$2',[tenant,movementRunId]);
  console.log(JSON.stringify({taskName:'KDOSFinanceMonthlySummaryV1',businessDate,runId:`finance-daily-${businessDate}`,status:'SUCCESS',attempts,maxAttempts,retryDelaySeconds,rawOrderRunId:balanceRunId,movementRunId,changedCount:result?.changedCount??0,startedAt:startedAt.toISOString(),completedAt:result?.completedAt,elapsedSeconds:result?.completedAt?Math.max(0,Math.round((new Date(result.completedAt)-startedAt)/1000)):null,lastSuccessfulSyncAt:result?.completedAt}));
 }else{
  const [lastSuccess]=await repo.query("SELECT completed_at AS value FROM finance_e10_movement_runs WHERE tenant_id=$1 AND status='SUCCESS' ORDER BY completed_at DESC LIMIT 1",[tenant]);
  const completedAt=new Date();const failure={taskName:'KDOSFinanceMonthlySummaryV1',runId:`finance-daily-${businessDate}`,status:'FAILED',code:lastFailure?.code??'FINANCE_DAILY_SYNC_FAILED',stage:lastFailure?.stage??'ORCHESTRATION',retryable:false,attempts,maxAttempts,retryDelaySeconds,
   businessDate,startedAt:startedAt.toISOString(),completedAt:completedAt.toISOString(),elapsedSeconds:Math.max(0,Math.round((completedAt-startedAt)/1000)),
   lastSuccessfulSyncAt:lastSuccess?.value??null,rawOrderRunId:balanceRunId,movementRunId:lastFailure?.stage==='MOVEMENT_REFRESH'?lastFailure.runId:null,
   pageCount:lastFailure?.row?.pageCount??lastFailure?.details?.pageCount??null,lineCount:lastFailure?.row?.lineCount??lastFailure?.details?.actualLineCount??null,
   coverage:lastFailure?.details?.coverage??lastFailure?.row?.sourceSummary?.coverage?.map(row=>({year:row.year,expectedLines:row.lines}))??[],
   publishedBalance:lastFailure?.details?.publishedBalance===true,publishedLedger:lastFailure?.details?.publishedLedger===true,watermarkAdvanced:lastFailure?.watermarkAdvanced===true,
   message:'财务每日同步在有限重试后失败；未完成阶段未发布。请查看相应运行记录。'};
  let alert={status:'NOT_ENQUEUED',reason:'NOT_ATTEMPTED'};
  try{alert=await financeNotifications.recordDailySyncFailure({...baseActor,requestId:`finance-daily-failure-${failure.businessDate}`},failure);}catch{alert={status:'FAILED',reason:'ALERT_ENQUEUE_FAILED'};}
  console.log(JSON.stringify({...failure,alert}));process.exitCode=1;
 }
})().catch(async error=>{
 const startedAt=processStartedAt,businessDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(startedAt);
 let alert={status:'FAILED',reason:'ORCHESTRATION_EXCEPTION'},publishedBalance=false,publishedLedger=false,rawOrderRunId=null,movementRunId=null,lastSuccessfulSyncAt=null;
 try{
  if(ds.isInitialized){const tenant=process.env.KDOS_DEFAULT_TENANT_CODE||'KAINAN',repo=new FinanceRepository(ds);
   const [balance]=await repo.query("SELECT id,status,completed_at FROM finance_e10_runs WHERE tenant_id=$1 AND started_at >= $2 ORDER BY started_at DESC LIMIT 1",[tenant,startedAt]);
   if(balance){rawOrderRunId=balance.id;publishedBalance=balance.status==='SUCCESS';const [movement]=await repo.query("SELECT id,status,completed_at FROM finance_e10_movement_runs WHERE tenant_id=$1 AND source_summary->>'balanceRunId'=$2 ORDER BY started_at DESC LIMIT 1",[tenant,balance.id]);
    if(movement){movementRunId=movement.id;publishedLedger=movement.status==='SUCCESS';if(publishedLedger)lastSuccessfulSyncAt=movement.completed_at;}}
   const [last]=await repo.query("SELECT completed_at AS value FROM finance_e10_movement_runs WHERE tenant_id=$1 AND status='SUCCESS' ORDER BY completed_at DESC LIMIT 1",[tenant]);lastSuccessfulSyncAt=lastSuccessfulSyncAt??last?.value??null;
   const [principal]=await repo.query(`SELECT u.id,u.display_name,g.system_admin,g.module_codes FROM administrator_grants g JOIN users u ON u.id=g.user_id AND u.tenant_id=g.tenant_id WHERE g.tenant_id=$1 AND u.enabled AND (g.system_admin OR g.module_codes ? 'finance') ORDER BY g.system_admin,u.id LIMIT 1`,[tenant]);
   if(principal&&!publishedLedger){const actor={tenantId:tenant,userId:principal.id,username:'财务台账自动同步',permissions:[],isSystemAdmin:principal.system_admin,moduleAdminCodes:principal.module_codes,source:'api',requestId:`finance-daily-failure-${businessDate}`};const app=new FinanceMonthlyNotificationService(repo,new NotificationService(ds));
    alert=await app.recordDailySyncFailure(actor,{businessDate,stage:'ORCHESTRATION',code:error.code??'FINANCE_ORCHESTRATION_FAILED',attempts:1,maxAttempts:4,publishedBalance,publishedLedger:false,watermarkAdvanced:publishedBalance,rawOrderRunId,movementRunId,lastSuccessfulSyncAt,coverage:[]});}
  }
 }catch{alert={status:'FAILED',reason:'ALERT_ENQUEUE_FAILED'};}
 const status=publishedLedger?'SUCCESS':'FAILED',completedAt=new Date();
 console.log(JSON.stringify({taskName:'KDOSFinanceMonthlySummaryV1',runId:`finance-daily-${businessDate}`,businessDate,status,code:status==='SUCCESS'?undefined:error.code??'FINANCE_ORCHESTRATION_FAILED',stage:'ORCHESTRATION',retryable:false,attempts:1,maxAttempts:4,rawOrderRunId,movementRunId,lastSuccessfulSyncAt,startedAt:startedAt.toISOString(),completedAt:completedAt.toISOString(),elapsedSeconds:Math.max(0,Math.round((completedAt-startedAt)/1000)),publishedBalance,publishedLedger,watermarkAdvanced:publishedBalance,message:'财务每日同步编排异常；请查看任务运行记录。',alert}));if(status!=='SUCCESS')process.exitCode=1;
}).finally(async()=>{if(ds.isInitialized)await ds.destroy();});
