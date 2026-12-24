import { createHash, randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { KDOS_SYSTEM_TASK_USER_ID as actor } from './common/system-job-identity';
import { verifyFirstLinkBom } from './migration-support/mps-first-link-bom';
import { linkExistingDemandRecord } from './modules/master-plan-system/master-plan.demand-links';
import { heldDemand } from './modules/master-plan-system/master-plan.historical-hold';
import { allocationDemandCtesSql } from './modules/master-plan-system/master-plan.allocation-source';

// Private one-order operation. No controller, scheduler, retry or plan creation.
const tenant = 'KAINAN';
const orderPin = '3d1236219c4e765965121d49f00132d745a92b2fba0a14356e560498c27ccf17';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const digest = /^[a-f0-9]{64}$/;
type Options = {order: string; scope: string; preview?: string};
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(reason);
}

const scopeSql = `select count(*) n, count(distinct w.id) weeks, count(*) filter(where w.planned_quantity=b.planned_quantity) same_qty,count(*) filter(where s.initial_capture_eligible and s.allocation_date is not null and s.first_eligible_at is not null and not s.pending and s.last_error is null) bom,
encode(sha256(convert_to(string_agg(jsonb_build_array(a.tenant_id,a.order_number,a.item_code,a.division_id,a.customer_code,a.id,m.id,b.id,w.id,a.allocated_quantity,b.delivery_number)::text,chr(10) order by a.id),'UTF8')),'hex') scope
from mps_order_allocations a join mps_monthly_plans m on m.tenant_id=a.tenant_id and m.allocation_id=a.id join mps_base_plans b on b.tenant_id=m.tenant_id and b.monthly_plan_id=m.id join mps_weekly_plans w on w.tenant_id=b.tenant_id and w.base_plan_id=b.id join rd_allocation_bom_state s on s.allocation_id=a.id and s.tenant_id=a.tenant_id where a.tenant_id=$1 and a.order_number=$2`;
const identity = `a.tenant_id=$1 AND a.order_number=$2`;
const sources = allocationDemandCtesSql.replace('WHERE a.tenant_id=$1 AND a.archived_at',
  'WHERE a.tenant_id=$1 AND a.order_number=$2 AND a.archived_at');

async function inspect(m: EntityManager, p: string[], lock: boolean) {
  const [shape] = await m.query(`SELECT
    (SELECT count(*) FROM mps_order_allocations a WHERE ${identity})=75
    AND (SELECT count(*) FROM mps_monthly_plans a WHERE ${identity})=75
    AND (SELECT count(*) FROM mps_base_plans a WHERE ${identity})=75
    AND (SELECT count(*) FROM mps_weekly_plans a WHERE ${identity})=75
    AND (SELECT count(*)=1 AND sum(required_quantity)=2517 FROM mps_group_plans a WHERE ${identity})
    AND (SELECT sum(allocated_quantity)=2517 AND count(DISTINCT item_code)=75
      AND count(DISTINCT division_id)=1 AND count(DISTINCT customer_code)=1
      FROM mps_order_allocations a WHERE ${identity}) ok`, p);
  check(shape?.ok, '计划或分配数量变化');
  const rows = await m.query(`SELECT a.*, mp.id AS parent_id,
      encode(sha256(convert_to(jsonb_build_array(
        to_jsonb(a)-ARRAY['version','updated_at','updated_by','monthly_plan_id'],
        mp,b,w,g,to_jsonb(s)-ARRAY['pending','updated_at'])::text,'UTF8')),'hex') AS immutable,
      encode(sha256(convert_to(jsonb_build_array(a,s)::text,'UTF8')),'hex') AS current_hash,
      s.pending AS bom_pending
    FROM mps_order_allocations a
    JOIN mps_monthly_plans mp ON mp.tenant_id=a.tenant_id AND mp.allocation_id=a.id
    JOIN mps_base_plans b ON b.tenant_id=a.tenant_id AND b.monthly_plan_id=mp.id
    JOIN mps_weekly_plans w ON w.tenant_id=a.tenant_id AND w.base_plan_id=b.id
    JOIN mps_group_plans g ON g.tenant_id=a.tenant_id AND g.order_number=a.order_number
    JOIN rd_allocation_bom_state s ON s.tenant_id=a.tenant_id AND s.allocation_id=a.id
    JOIN organization_units d ON d.id=a.division_id AND d.enabled
    WHERE ${identity} AND a.archived_at IS NULL AND a.manually_maintained AND a.allocated_quantity>0
      AND a.order_status='已审核' AND a.unit='PCS' AND btrim(a.customer_code)<>'' AND btrim(a.item_code)<>''
      AND mp.lifecycle_status='ACTIVE' AND b.lifecycle_status='ACTIVE' AND w.lifecycle_status='ACTIVE'
      AND mp.required_quantity=a.allocated_quantity AND b.planned_quantity=mp.required_quantity
      AND w.planned_quantity=b.planned_quantity
      AND (a.order_number,a.item_code,a.customer_code,a.division_id)=(mp.order_number,mp.item_code,mp.customer_code,mp.division_id)
      AND (a.order_number,a.item_code,a.customer_code,a.division_id)=(b.order_number,b.item_code,b.customer_code,b.division_id)
      AND (a.order_number,a.item_code,a.customer_code,a.division_id)=(w.order_number,w.item_code,w.customer_code,w.division_id)
      AND NOT EXISTS (SELECT 1 FROM mps_order_allocations other
        WHERE other.tenant_id=a.tenant_id AND other.monthly_plan_id=mp.id AND other.id<>a.id)
      AND NOT EXISTS (SELECT 1 FROM mps_data_exceptions e WHERE e.tenant_id=a.tenant_id AND e.active AND e.record_id=a.id)
    ORDER BY a.id ${lock ? 'FOR UPDATE OF a,s NOWAIT FOR SHARE OF mp,b,w,g,d NOWAIT' : ''}`, p);
  check(rows.length===75 && new Set(rows.map((r:{id:string})=>r.id)).size===75, '来源、状态或归属冲突');
  for (const row of rows) {
    check(!heldDemand(tenant, row.order_number, row.item_code), '命中历史保护');
    check(row.monthly_plan_id===null || row.monthly_plan_id===row.parent_id, '禁止改绑');
  }
  const [source] = await m.query(`WITH ${sources} SELECT count(*)=75 AND
    bool_and(skip_reason IS NULL AND NOT coalesce(recover_archived_source,false)
    AND group_source_safe AND existing_id IS NOT NULL AND allocation_count=1) ok FROM candidates WHERE order_number=$2`,p);
  check(source?.ok, '候选来源不可验证');
  const [scope] = await m.query(scopeSql,p);
  const linked = rows.filter((r:{monthly_plan_id:string|null})=>r.monthly_plan_id!==null).length;
  check(linked===0 || linked===75,'已部分关联，必须重新核查');
  type Row = Record<string,any>;
  return {rows: rows as Row[], linked, scope:scope.scope as string, ready:Number(scope.bom)===75,
    stable:hash(rows.map((r:Row)=>r.immutable).join('')),
    preview:hash(rows.map((r:Row)=>r.immutable+r.current_hash).join(''))};
}

async function idle(m: EntityManager, order: string, lock: boolean) {
  const jobs = ['mps-consistency-scan','mps-monthly-base','mps-allocation-projection','mps-existing-monthly-inbound'];
  for (const job of lock ? jobs : []) {
    const [lock] = await m.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) ok',[tenant+':'+job]);
    check(lock.ok, '同步正在执行');
  }
  const [busy] = await m.query(`SELECT EXISTS(
      SELECT 1 FROM mps_sync_configs WHERE tenant_id=$1 AND (status='RUNNING' OR lease_expires_at>clock_timestamp())
    ) OR EXISTS(
      SELECT 1 FROM mps_reconciliation_outbox o WHERE tenant_id=$1 AND sync_key='plan-projections'
      AND superseded_by IS NULL AND (status='RUNNING' OR (status IN ('FAILED','PENDING') AND attempts<10 AND isfinite(next_attempt_at)))
      AND (scope_json#>>'{allocationKey,orderNumber}'=$2 OR scope_json#>>'{allocation,orderNumber}'=$2
        OR record_id IN (SELECT id FROM mps_order_allocations WHERE tenant_id=$1 AND order_number=$2))
    ) busy`,[tenant,order]);
  check(!busy.busy,'存在在途或仍可领取的任务');
}

export async function restoreExistingLinks(db: DataSource, options: Options) {
  const {order,scope,preview} = options;
  check(hash(tenant+'\x1f'+order)===orderPin && digest.test(scope),'未批准的范围');
  const apply = preview!==undefined;
  check(!apply || digest.test(preview), '缺少预检凭据');
  const params = [tenant,order];
  return db.transaction('REPEATABLE READ',async m=>{
    if (!apply) await m.query('SET TRANSACTION READ ONLY');
    await m.query(`SELECT set_config('app.tenant_id',$1,true), set_config('TimeZone','UTC',true),
      set_config('lock_timeout','750ms',true),set_config('statement_timeout','6s',true),
      set_config('idle_in_transaction_session_timeout','8s',true),set_config('transaction_timeout','30s',true)`,[tenant]);
    const [top] = await m.query('SELECT name FROM public.migrations ORDER BY timestamp DESC LIMIT 1');
    const installed = top?.name==='MpsFirstLinkBom1798096200000';
    check(installed || (!apply && top?.name==='E10CloseLookup1798079900000'), '迁移台账不符');
    await verifyFirstLinkBom(m.queryRunner!,installed);
    await idle(m,order,apply);
    const before = await inspect(m,params,apply);
    check(scope===before.scope,'品项清单改变');
    if (before.linked===75) return {status:'ALREADY_LINKED',changed:0};
    check(before.ready && before.rows.every(r=>r.version===2), '版本变化或 BOM 未就绪');
    if (!apply) return {status:'CHECKED',installed,changed:0,missing:75,preview:before.preview};
    check(before.preview===preview,'预检后数据已改变');
    const request = 'mps-first-link:'+randomUUID();
    for (const row of before.rows) {
      const allocation = {...row};
      for (const field of ['parent_id','immutable','current_hash','bom_pending']) delete allocation[field];
      const saved=await linkExistingDemandRecord(m,'mps-order-allocations',allocation,row.parent_id,
        actor,'KDOS定向首次关联',request,true);
      check(saved.id===row.id && saved.version===row.version+1 && saved.monthly_plan_id===row.parent_id,'首次关联未生效');
    }
    const after = await inspect(m,params,false);
    check(after.linked===75 && after.scope===scope && after.stable===before.stable &&
      after.rows.every(r=>r.version===3 && r.bom_pending && r.updated_by===actor),'关联后复核失败');
    const [audit] = await m.query(`SELECT count(*)=150 AND count(DISTINCT record_id)=75
      AND count(DISTINCT record_id) FILTER(WHERE action='demand.link_authorized')=75
      AND count(DISTINCT record_id) FILTER(WHERE action='demand.first_link_confirmed')=75 ok
      FROM audit_logs WHERE tenant_id=$1 AND actor_id=$2 AND request_id=$3
      AND resource='mps-order-allocations' AND record_id=ANY($4::text[])`,
      [tenant,actor,request,before.rows.map(r=>r.id)]);
    check(audit?.ok,'首次关联审计不完整');
    return {status:'LINKED',changed:75,request};
  });
}

// Allow no arbitrary tenant, list of IDs, database flag, or application route.
// Use a digest from a separately reviewed manifest. CHECK never writes data.
async function run() {
  const mode=process.argv[2];
  const env=process.env;
  const write=mode==='APPLY';
  check(process.argv.length===3 && (mode==='CHECK'||write),'指定 CHECK 或 APPLY');
  const preview=env.KDOS_MPS_LINK_PREVIEW;
  if (write) {
    check(env.KDOS_MPS_LINK_REPAIR_ENABLED==='true' && !!preview && digest.test(preview) &&
      /^[a-f0-9]{40}$/.test(env.KDOS_BUILD_SHA??'') && env.KDOS_BUILD_SHA===env.KDOS_MPS_LINK_BUILD,
      '没有启用定向关联或版本不符');
  }
  const {default:source}=await import('./data-source');
  const base=source.options as PostgresConnectionOptions;
  const db=new DataSource({...base,installExtensions:false,synchronize:false,dropSchema:false,migrationsRun:false,
    extra:{...base.extra,connectionTimeoutMillis:5000,options:
      '-c transaction_timeout=30s -c statement_timeout=6s -c lock_timeout=750ms'+(write?'':' -c default_transaction_read_only=on')}});
  await db.initialize();
  try {
    const result=await restoreExistingLinks(db,{order:env.KDOS_MPS_LINK_ORDER??'',scope:env.KDOS_MPS_LINK_SCOPE??'',
      preview:write?preview:undefined});
    console.log(JSON.stringify(result));
  } finally {await db.destroy();}
}
if (require.main===module) run().catch((error:unknown)=>{
  const code=(error as {code?:string})?.code;
  console.error('定向关联未确认完成，请只读核对关联和审计，禁止自动重试',code&&/^[A-Z0-9]{5}$/.test(code)?code:'');
  process.exitCode=1;
});
