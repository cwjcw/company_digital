import type { EntityManager } from "typeorm";
import { reconcileMonthlyBasePlans } from "./master-plan.monthly-base";
import { writableDemand } from "./master-plan.historical-hold";
import type { SyncOutcome } from "./master-plan.sync-runner";

const size = 250;
type Boundary = {order_number:string; item_code:string};
type State = {after: Boundary; through: Boundary; count:number; metrics:Record<string,number>};
type Page = Boundary & { ids: string[] };
const key = ({order_number,item_code}:Boundary) => ({order_number,item_code});
const valid = (b:Boundary) => typeof b?.order_number==="string" && typeof b?.item_code==="string";

// Called inside a fenced runner transaction. Commit the cursor with the effects,
// never in advance. New/changed keys behind the cursor are seen on the next pass.
export async function monthlySyncPage(manager:EntityManager,tenant:string,actor:string,name:string,
  notify: Parameters<typeof reconcileMonthlyBasePlans>[9]): Promise<{more:boolean; outcome:SyncOutcome}> {
  // Migration 121 supports single-transaction sync before optional cursor migration 123.
  // Access through JSON so PostgreSQL can parse the query on both schema versions.
  const [row] = await manager.query(`SELECT to_jsonb(c)->'maintenance_state'->'monthlyBaseV1' AS progress,
      NOT (to_jsonb(c) ? 'maintenance_state') AS legacy
    FROM mps_sync_configs c WHERE tenant_id=$1 AND sync_key='shipping-to-base' AND status='RUNNING' FOR UPDATE`,[tenant]);
  if (!row) throw new Error("月度转基础计划任务租约无效");
  if (row.legacy) {
    const [ledger] = await manager.query(`SELECT
      EXISTS(SELECT 1 FROM migrations WHERE name='MpsDemandLinks1722920121000') AND
      NOT EXISTS(SELECT 1 FROM migrations WHERE timestamp=1722920123000) AS before_checkpoint`);
    if (!ledger?.before_checkpoint) throw new Error("同步进度与迁移台账不匹配");
  }
  const previous:State|null = row.progress;
  if (previous !== null && (!valid(previous.after) || !valid(previous.through) ||
      !Number.isSafeInteger(previous.count) || previous.count < 0 || !previous.metrics ||
      !Object.values(previous.metrics).every(n=>Number.isSafeInteger(n) && n>=0))) {
    throw new Error("月度转基础计划进度无效，停止以避免跳过未完成记录");
  }
  await manager.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`${tenant}:mps-monthly-base`]);
  const source = `FROM mps_monthly_plans m JOIN organization_units o ON o.id=m.division_id AND o.enabled=true
      WHERE m.tenant_id=$1 AND m.required_quantity>0 AND btrim(m.order_number)<>'' AND btrim(m.item_code)<>''
        AND ${writableDemand("m")}`;
  const through:Boundary|undefined = previous?.through ?? (await manager.query(
    `SELECT m.order_number,m.item_code ${source} ORDER BY m.order_number DESC,m.item_code DESC LIMIT 1`,[tenant]))[0];
  const groups: Page[] = through ? await manager.query(
    `SELECT m.order_number,m.item_code,array_agg(m.id ORDER BY m.id) ids ${source}
      AND ($2::text IS NULL OR (m.order_number,m.item_code)>($2::text,$3::text))
      AND (m.order_number,m.item_code)<=($4::text,$5::text)
      GROUP BY m.order_number,m.item_code ORDER BY m.order_number,m.item_code LIMIT ${size+1}`,
    [tenant,previous?.after.order_number??null,previous?.after.item_code??null,through.order_number,through.item_code]) : [];
  if (row.legacy && groups.length>size) throw new Error("多页同步必须先完成进度迁移");
  const batch=groups.slice(0,size);
  const byId = new Map(batch.flatMap(g=>g.ids.map(id=>[id,key(g)] as const)));
  const part = byId.size ? await reconcileMonthlyBasePlans(manager,tenant,actor,name,[...byId.keys()],[],true,true,undefined,notify,byId) : null;
  const count = (previous?.count??0) + (part?.count??0);
  const metrics:Record<string,number> = {...previous?.metrics};
  for(const [k,n] of Object.entries(part?.metrics??{})) metrics[k]=(metrics[k]??0)+Number(n);
  metrics.committed_pages=(metrics.committed_pages??0)+1;
  const next = through && groups.length>size ? {after:key(batch[size-1]!),through,count,metrics} : null;
  if (row.legacy) return {more:false,outcome:{count,metrics}};
  const written=await manager.query(`UPDATE mps_sync_configs SET maintenance_state=
      CASE WHEN $2::jsonb IS NULL THEN maintenance_state-'monthlyBaseV1'
           ELSE jsonb_set(maintenance_state,'{monthlyBaseV1}',$2::jsonb) END
    WHERE tenant_id=$1 AND sync_key='shipping-to-base' AND status='RUNNING' RETURNING id`,
    [tenant,next?JSON.stringify(next):null]);
  if (written[0]?.length!==1) throw new Error("月度转基础计划进度保存失败");
  return {more:next!==null,outcome:{count,metrics}};
}
