import { DataSource } from 'typeorm';
import { NotificationService } from '../notifications/notification.service';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const integration=process.env.KDOS_FINANCE_DAILY_ENTRY_TEST_SOCKET?describe:describe.skip;
const repo=path.resolve(__dirname,'../../../../../');
const database='finance_daily_entry_test';
const tenant='FINANCE-DAILY-ENTRY-E2E';
const user='0199d000-0000-7000-8000-000000000203';
const priorRun='0199d000-0000-7000-8000-000000000204';
const priorMovement='0199d000-0000-7000-8000-000000000205';
const testRecipientA='0199d000-0000-7000-8000-000000000206';
const testRecipientB='0199d000-0000-7000-8000-000000000207';
const testOutbox='0199d000-0000-7000-8000-000000000208';

integration('actual daily shell/CLI/Application Services and n8n result validator on isolated PostgreSQL',()=>{
 let db:DataSource,control:DataSource,temp:string;
 const dbOptions={type:'postgres' as const,host:process.env.KDOS_FINANCE_DAILY_ENTRY_TEST_SOCKET,username:'postgres',entities:[],logging:false as const};
 beforeAll(async()=>{
  if(!String(process.env.KDOS_FINANCE_DAILY_ENTRY_TEST_SOCKET).includes('/kdos-abnormal-pg/'))throw Error('Disposable network-none PostgreSQL socket with migrated finance schema required');
  control=new DataSource({...dbOptions,database:'postgres'});await control.initialize();
  await control.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
  await control.query(`CREATE DATABASE ${database} TEMPLATE kdos_mps_integration`);
  db=new DataSource({...dbOptions,database});await db.initialize();
  await db.query(`INSERT INTO users(id,tenant_id,username,display_name,password_hash,enabled,created_by,updated_by)
   VALUES($1,$2,'finance-daily-e2e','Finance daily E2E','synthetic',true,$1,'test')`,[user,tenant]);
  await db.query(`INSERT INTO users(id,tenant_id,username,display_name,password_hash,enabled,created_by,updated_by) VALUES
   ($1,$3,'finance-daily-test-a','Finance daily test A','synthetic',true,$1,'test'),
   ($2,$3,'finance-daily-test-b','Finance daily test B','synthetic',true,$2,'test')`,[testRecipientA,testRecipientB,tenant]);
  await db.query(`INSERT INTO administrator_grants(tenant_id,user_id,system_admin,module_codes,created_by,updated_by)
   VALUES($1,$2,true,'[]'::jsonb,$2,'test')`,[tenant,user]);
  await db.query(`INSERT INTO finance_e10_runs(id,tenant_id,actor_id,status,mode,source_summary,completed_at)
   VALUES($1,$2,$3,'SUCCESS','FULL',$4::jsonb,now())`,[priorRun,tenant,user,JSON.stringify({database:'SYNTHETIC-FINANCE',observedAt:'2026-12-16T08:00:00'})]);
  await db.query(`INSERT INTO finance_e10_movement_runs(id,tenant_id,actor_id,status,mode,source_summary,completed_at)
   VALUES($1,$2,$3,'SUCCESS','FULL',$4::jsonb,now())`,[priorMovement,tenant,user,JSON.stringify({database:'SYNTHETIC-FINANCE',observedAt:'2026-12-16T08:05:00'})]);
  await db.query(`INSERT INTO notification_rules(tenant_id,rule_key,name,event_type,channel,module_code,resource,recipient_rule,enabled,config,created_by,updated_by)
   VALUES($1,'finance-monthly-daily-summary','Synthetic daily summary','finance.monthly.daily_summary','WECHAT_WORK','finance','finance-e10-monthly','FIXED_USERS',true,
    '{"messageType":"text_file","recipientTargets":[],"template":"synthetic"}'::jsonb,$2,$2)`,[tenant,user]);
  temp=fs.mkdtempSync(path.join(os.tmpdir(),'finance-daily-e2e-'));
  const shim=path.join(temp,'docker');
  fs.writeFileSync(shim,`#!/usr/bin/env bash\nset -euo pipefail\nscript=''\nmode=''\nfor arg in "$@"; do case "$arg" in /app/data-operations/e10/*.cjs) script="$(basename "$arg")";; --run|--update-only|--dispatch|--initialize|--record-failure|FULL|INCREMENTAL) mode="$arg";; esac; done\n[[ -n "$script" ]] || { echo 'unknown synthetic docker command' >&2; exit 64; }\nexec node "$FINANCE_DAILY_TEST_REPO_ROOT/data-operations/e10/$script" "${'${mode:-INCREMENTAL}'}"\n`,{mode:0o700});
 },60000);
 afterAll(async()=>{
  if(db?.isInitialized)await db.destroy();
  if(control?.isInitialized){await control.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);await control.destroy();}
  if(temp)fs.rmSync(temp,{recursive:true,force:true});
 });

 it('runs the real shell entry twice without repeating published stages, and validates its result using the workflow Code node',()=>{
  const env={...process.env,PATH:`${temp}:${process.env.PATH}`,NODE_ENV:'test',FINANCE_DAILY_TEST_MODE:'1',FINANCE_DAILY_TEST_REPO_ROOT:repo,
   FINANCE_DAILY_TEST_READER_ADAPTER:path.join(repo,'apps/api/src/modules/finance/finance-daily-entry-test-readers.cjs'),
   FINANCE_API_ROOT:path.join(repo,'apps/api'),DATABASE_HOST:String(process.env.KDOS_FINANCE_DAILY_ENTRY_TEST_SOCKET),DATABASE_PORT:'5432',
   DATABASE_USER:'postgres',DATABASE_PASSWORD:'',DATABASE_NAME:database,KDOS_DEFAULT_TENANT_CODE:tenant,
   FINANCE_DAILY_MAX_ATTEMPTS:'4',FINANCE_DAILY_RETRY_DELAY_SECONDS:'1'};
  const execute=()=>execFileSync('bash',[path.join(repo,'data-operations/e10/run-finance-daily.sh')],{cwd:repo,env,encoding:'utf8',timeout:90000}).trim().split(/\r?\n/).at(-1)!;
  const first=JSON.parse(execute());expect(first).toMatchObject({status:'SUCCESS',attempts:1,maxAttempts:4,rawOrderRunId:expect.any(String),movementRunId:expect.any(String),enqueued:1});
  const workflow=JSON.parse(fs.readFileSync(path.join(repo,'automation/finance_monthly_summary/workflow.template.json'),'utf8'));
  const validator=workflow.nodes.find((node:any)=>node.name==='校验任务结果').parameters.jsCode;
  const validate=new Function('$input','$execution',validator);
  expect(validate({first:()=>({json:{code:0,stdout:JSON.stringify(first)}})},{id:'synthetic-n8n-execution'})).toMatchObject([{json:expect.objectContaining({status:'SUCCESS',movementRunId:first.movementRunId})}]);
  const second=JSON.parse(execute());expect(second).toMatchObject({status:'SUCCESS',alreadyCompleted:true,movementRunId:first.movementRunId,enqueued:0});
  return db.transaction(async manager=>{
   await manager.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
   const [raw]=await manager.query(`SELECT count(*)::int count FROM finance_e10_runs WHERE tenant_id=$1 AND id<>$2 AND mode='INCREMENTAL' AND status='SUCCESS'`,[tenant,priorRun]);
   const [movement]=await manager.query(`SELECT count(*)::int count FROM finance_e10_movement_runs WHERE tenant_id=$1 AND status='SUCCESS' AND source_summary->>'balanceRunId'=$2`,[tenant,first.rawOrderRunId]);
   const [line]=await manager.query(`SELECT count(*)::int count FROM finance_e10_lines WHERE tenant_id=$1 AND source_database='SYNTHETIC-FINANCE' AND source_line_id='0199d000-0000-7000-8000-000000000202'`,[tenant]);
   const [outbox]=await manager.query(`SELECT count(*)::int count FROM notification_outbox WHERE tenant_id=$1 AND event_type='finance.monthly.daily_summary'`,[tenant]);
   const [running]=await manager.query(`SELECT (SELECT count(*) FROM finance_e10_runs WHERE tenant_id=$1 AND status='RUNNING')+
    (SELECT count(*) FROM finance_e10_movement_runs WHERE tenant_id=$1 AND status='RUNNING')::int count`,[tenant]);
   expect(raw.count).toBe(1);expect(movement.count).toBe(1);expect(line.count).toBe(1);expect(outbox.count).toBe(1);expect(Number(running.count)).toBe(0);
  });
 },120000);

 it('tracks two test destinations independently when they stand in for one business recipient',async()=>{
  await db.query(`INSERT INTO notification_outbox(id,tenant_id,event_type,channel,dedup_key,payload)
   VALUES($1,$2,'abnormal.expense.workflow_changed','WECHAT_WORK','test-recipient-identity','{}'::jsonb)`,[testOutbox,tenant]);
  const service=new NotificationService(db);
  const users=[testRecipientA,testRecipientB].map((userId,index)=>({userId,businessUserId:user,displayName:`Synthetic ${index}`,wechatUserId:`synthetic-wechat-${index}`,enabled:true,testMode:true}));
  const first=await db.transaction(async manager=>{
   await manager.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
   return (service as any).prepareRecipientDeliveries(manager,tenant,{id:testOutbox,attempts:1},users);
  });
  const second=await db.transaction(async manager=>{
   await manager.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
   return (service as any).prepareRecipientDeliveries(manager,tenant,{id:testOutbox,attempts:2},users);
  });
  expect(first).toHaveLength(2);expect(second.map((row:any)=>row.deliveryId).sort()).toEqual(first.map((row:any)=>row.deliveryId).sort());
  const rows=await db.query(`SELECT recipient_user_id::text,actual_recipient_user_id::text,test_mode,component,attempt,status
   FROM notification_delivery_logs WHERE tenant_id=$1 AND notification_outbox_id=$2 ORDER BY recipient_user_id`,[tenant,testOutbox]);
  expect(rows).toHaveLength(2);expect(rows.map((row:any)=>row.recipient_user_id).sort()).toEqual([testRecipientA,testRecipientB].sort());
  expect(rows.every((row:any)=>row.test_mode&&row.component==='text'&&row.attempt===1&&row.status==='PENDING')).toBe(true);
 },30000);
});
