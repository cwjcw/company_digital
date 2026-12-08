import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import db from './data-source';
import { SalesDeliveryReader } from './integrations/sales-deliveries/sales-delivery.reader';
import { salesDeliverySources,type SalesDeliverySource } from './integrations/sales-deliveries/sales-delivery.facts';
import { SalesDeliverySyncApplication } from './data-operations/order-sync/sales-delivery-sync.application';
import { SalesDeliverySyncRepository } from './data-operations/order-sync/sales-delivery-sync.repository';
import { OrderSyncApplicationService } from './data-operations/order-sync/order-sync.application.service';
import { OrderSyncRepository } from './data-operations/order-sync/order-sync.repository';
import { FormalProjectionRepository } from './data-operations/order-sync/formal-projection.repository';
import { NotificationService } from './modules/notifications/notification.service';
import { systemJobIdentity } from './common/system-job-identity';
import { modificationContext } from './modification-audit';

async function main(){
  const tenant=process.env.KDOS_SALES_DELIVERY_TENANT_ID;
  if(!tenant||tenant!==(process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN'))throw Error('SALES_DELIVERY_TENANT_REQUIRED');
  const mode=process.argv[2]??'REFRESH',source=process.argv[3]??'ALL',since=process.argv[4]??'2026-01-01';
  if(!['REFRESH','PROJECT','REPORT_INTERRUPTED'].includes(mode)||source!=='ALL'&&!Object.hasOwn(salesDeliverySources,source))throw Error('SALES_DELIVERY_COMMAND_INVALID');
  await db.initialize();
  try{
    const identity=await systemJobIdentity(db,tenant),actor={userId:identity.userId,displayName:identity.displayName,requestId:'sales-delivery:'+randomUUID(),source:'SYSTEM' as const};
    const notices=new NotificationService(db),repository=new OrderSyncRepository(db),gate=new SalesDeliverySyncRepository(db),sync=new OrderSyncApplicationService(repository,new FormalProjectionRepository(db),notices);
    const application=new SalesDeliverySyncApplication(new SalesDeliveryReader(),gate,sync,repository);
    const results:unknown[]=[];let failed=false;
    for(const key of (source==='ALL'?Object.keys(salesDeliverySources):[source]) as SalesDeliverySource[]){
      try{
        const result=await modificationContext.run({actor:actor.displayName,actorId:actor.userId,requestId:actor.requestId,source:'system'},async()=>{
          if(mode==='REFRESH')return application.refresh(key,actor,since);
          if(mode==='REPORT_INTERRUPTED')return gate.withSourceGate(key,async()=>{const run=await repository.latestRunningRun('sales-delivery-'+key);if(run)await sync.fail(run.id,'sales-delivery-'+key,'SALES_DELIVERY_INTERRUPTED_CAPTURE',0,actor);return {source:key,interrupted:Boolean(run)};});
          let projected=0;
          for(let batch=0;batch<250;batch++){const page=await sync.projectFormalBatch(`sales-deliveries-${key}-v1`,actor);projected+=page.processed;if(!page.processed)return {source:key,projected,projectionDrained:true};}
          throw Error('SALES_DELIVERY_PROJECTION_BACKLOG');
        });
        results.push(result);
      }catch(error){
        failed=true;const code=error instanceof Error&&/^SALES_DELIVERY_[A-Z_]+$/.test(error.message)?error.message:'SALES_DELIVERY_COMMAND_FAILED';results.push({source:key,status:'FAILED',code});
        // Producer failures already have the existing persistent ERP run alert.
        // A completed producer with a failed projection needs its own deduped
        // failure notice. No business rows or exception details are delivered.
        const state=await repository.state('sales-delivery-'+key);
        if(state?.status==='ACTIVE'&&code!=='SALES_DELIVERY_ALREADY_RUNNING')try{await notices.enqueueEvent(tenant,{eventType:'erp.sync.failed',channel:'WECHAT_WORK',dedupKey:`sales-delivery-projection:${key}:${new Date(state.last_sync_at).toISOString()}`,
          payload:{sourceName:salesDeliverySources[key].label+'销货',syncTask:'统一销货投影',failedAt:new Date().toISOString(),failedPhase:'投影或受控命令',errorReason:code,lastSuccessfulAt:state.last_sync_at,runId:actor.requestId},createdBy:actor.userId});}catch{process.stderr.write('SALES_DELIVERY_FAILURE_NOTICE_NOT_QUEUED\n');}
      }
    }
    process.stdout.write(JSON.stringify({mode,results,failed})+'\n');if(failed)process.exitCode=1;
  }finally{await db.destroy();}
}
if(require.main===module)main().catch(error=>{process.stderr.write(error instanceof Error&&/^(SALES_DELIVERY|SYSTEM_JOB)_[A-Z_]+$/.test(error.message)?error.message+'\n':'SALES_DELIVERY_COMMAND_FAILED\n');process.exitCode=1;});
