import { ConflictException } from "@nestjs/common";
import Decimal from "decimal.js";
import type { EntityManager } from "typeorm";
import { heldDemand } from "./master-plan.historical-hold";
import { KDOS_SYSTEM_TASK_USER_ID as MASTER_PLAN_SYSTEM_USER_ID } from "../../common/system-job-identity";
import type { MasterPlanActor } from "./master-plan.types";

type Row = Record<string, any>;
type Change = { before: Row | null; after: Row };
type Pin = { id: string; version: number };
export type ReviewedQuantity = {
  sourceAuditId: string; source: Pin; allocations: Pin[]; monthly: Pin; base: Pin; weekly: Pin; group: Pin;
  order: string; item: string; division: string; executionDivision: string; customer: string;
  from: string; to: string; previousTotal: string; targetTotal: string; groupTotal: string; groupCurrent: string;
};
const key = (r: Row) => JSON.stringify([r.order_number, r.item_code, r.division_id]);
const qty = (n: string | number) => new Decimal(n);
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ConflictException("分配数量未同步，已取消本次修改：" + message);
}
const pinned = (r: Row, p: Pin) => r?.id === p.id && r.version === p.version;

// Called with locked database before/after images, never client-provided quantities or outbox payloads.
// Existing scheduled scans and retries have no capability to reopen historical records.
export async function syncHeldEdits(m: EntityManager, actor: MasterPlanActor, changes: Change[]) {
  const edits = new Map<string, Change[]>();
  for (const c of changes) {
    const { before: b, after: a } = c;
    if (!b || !heldDemand(actor.tenantId, a.order_number, a.item_code)
        || b.allocated_quantity === a.allocated_quantity) continue;
    check(key(a) === key(b) && b.customer_code === a.customer_code && b.unit === a.unit
      && b.monthly_plan_id === a.monthly_plan_id && b.id === a.id && b.version + 1 === a.version
      && a.tenant_id === actor.tenantId && b.tenant_id === actor.tenantId && !a.archived_at && !b.archived_at && b.allocated_quantity && a.allocated_quantity
      && qty(b.allocated_quantity).gt(0) && qty(a.allocated_quantity).gt(0),
      "受保护的需求仅支持原归属、原来源的正数调整");
    const k = key(a);
    if (!edits.has(k)) edits.set(k, []);
    edits.get(k)!.push(c);
  }
  for (const k of [...edits.keys()].sort()) {
    await project(m, actor, edits.get(k)!);
  }
  return edits;
}

// Maintenance only. No HTTP route. Require exact source edit, all versions and reviewed execution ownership.
export async function reconcileReviewedQuantity(m: EntityManager, actor: MasterPlanActor, pin: ReviewedQuantity) {
  check(m.queryRunner?.isTransactionActive && actor.isSystemAdmin && actor.userId && actor.source === "system",
    "需要已审核的维护事务");
  const [row] = await m.query(`SELECT a.* FROM mps_order_allocations a JOIN audit_logs l
    ON l.tenant_id=a.tenant_id AND l.record_id=a.id::text AND l.resource='mps-order-allocations'
    WHERE a.tenant_id=$1 AND a.id=$2 AND l.id=$3 AND l.action='mps-order-allocations.updated'
      AND (l.before_json->>'allocatedQuantity')::numeric=$4 AND (l.after_json->>'allocatedQuantity')::numeric=$5
      AND l.before_json->>'customerCode'=a.customer_code AND l.after_json->>'customerCode'=a.customer_code
      AND l.before_json->>'orderNumber'=a.order_number AND l.after_json->>'orderNumber'=a.order_number
      AND l.before_json->>'itemCode'=a.item_code AND l.after_json->>'itemCode'=a.item_code
      AND l.before_json->>'divisionId'=a.division_id::text AND l.after_json->>'divisionId'=a.division_id::text
    FOR UPDATE OF a NOWAIT`, [actor.tenantId, pin.source.id, pin.sourceAuditId, pin.from, pin.to]);
  check(pinned(row, pin.source) && row.order_number === pin.order && row.item_code === pin.item
    && row.division_id === pin.division && row.customer_code === pin.customer && qty(row.allocated_quantity).eq(pin.to)
    && heldDemand(actor.tenantId, pin.order, pin.item) && qty(pin.from).gt(0) && qty(pin.to).gt(pin.from),
    "来源审核记录或当前版本不符");
  const [done] = await m.query(`SELECT 1 FROM audit_logs WHERE tenant_id=$1 AND resource='mps-weekly-plans'
    AND record_id=$2 AND action='demand.quantity.reviewed' AND after_json->>'sourceAuditId'=$3`,
  [actor.tenantId, pin.weekly.id, pin.sourceAuditId]);
  check(!done, "已完成该次核准，请勿重复执行");
  await project(m, actor, [{ before: { ...row, allocated_quantity: pin.from }, after: row }], pin);
}

async function project(m: EntityManager, actor: MasterPlanActor, edits: Change[], pin?: ReviewedQuantity) {
  const { tenantId: tenant } = actor;
  const first = edits[0]!.after;
  const { order_number: order, item_code: item, division_id: division, customer_code: customer } = first;
  const params = [tenant, order, item, division];
  const user = actor.userId ?? MASTER_PLAN_SYSTEM_USER_ID;
  check(m.queryRunner?.isTransactionActive && customer && first.monthly_plan_id && !heldDemand(tenant, order, ""),
    "订单整体受保护或来源不完整");
  const [lock] = await m.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) ok",
    [JSON.stringify([tenant, "held-quantity", order])]);
  check(lock.ok, "该订单正在同步，请稍后重试");
  // Avoid lock inversion with the existing full projection / inbound tasks while an editor owns source rows.
  const [available] = await m.query("SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1,0)) ok",
    [tenant + ":mps-existing-monthly-inbound"]);
  check(available.ok, "入库或计划同步正在进行，请稍后重试");
  const sources: Row[] = await m.query(`SELECT * FROM mps_order_allocations WHERE tenant_id=$1 AND archived_at IS NULL
    AND allocated_quantity>0 AND ((order_number=$2 AND item_code=$3 AND division_id=$4) OR monthly_plan_id=$5)
    ORDER BY id FOR SHARE NOWAIT`, [...params, first.monthly_plan_id]);
  check(sources.length && sources.every(a => a.monthly_plan_id === first.monthly_plan_id && key(a) === key(first)
    && a.customer_code === customer && a.unit === first.unit) && edits.every(e => sources.some(a => pinned(a, e.after as Pin)
    && a.allocated_quantity === e.after.allocated_quantity)), "分配来源、客户或单位不一致");
  const total = sources.reduce((sum, r) => sum.add(r.allocated_quantity), qty(0));
  const delta = edits.reduce((sum, e) => sum.add(e.after.allocated_quantity).sub(e.before!.allocated_quantity), qty(0));
  const prior = total.sub(delta);
  const parents: Row[] = await m.query(`SELECT * FROM mps_monthly_plans WHERE tenant_id=$1 AND order_number=$2
    AND item_code=$3 AND division_id=$4 FOR UPDATE NOWAIT`, params);
  const parent = parents[0]!;
  check(parents.length === 1 && parent.id === first.monthly_plan_id && parent.customer_code === customer
    && sources.some(a => a.id === parent.allocation_id) && parent.lifecycle_status === "ACTIVE"
    && prior.eq(parent.required_quantity), "月度计划与本次修改前的分配不一致");
  const bases: Row[] = await m.query(`SELECT * FROM mps_base_plans WHERE tenant_id=$1 AND
    ((order_number=$2 AND item_code=$3 AND division_id=$4) OR monthly_plan_id=$5) FOR UPDATE NOWAIT`, [...params, parent.id]);
  const base = bases[0]!;
  check(bases.length === 1 && base.monthly_plan_id === parent.id && key(base) === key(first)
    && base.customer_code === customer && !base.shipping_plan_id && base.lifecycle_status === "ACTIVE"
    && prior.eq(base.planned_quantity), "基础计划存在拆批、停用、来源或数量冲突，请单独核实");
  const weeks: Row[] = await m.query(`SELECT w.*, mps_weekly_has_execution(w.tenant_id,w.id) AS executed
    FROM mps_weekly_plans w WHERE w.tenant_id=$1 AND (w.base_plan_id=$2 OR
    (w.order_number=$3 AND w.item_code=$4 AND w.delivery_number=$5)) FOR UPDATE NOWAIT`,
  [tenant, base.id, order, item, base.delivery_number]);
  const w = weeks[0];
  check(weeks.length <= 1 && (!w || (w.base_plan_id === base.id && w.order_number === order && w.item_code === item
    && w.customer_code === customer && w.delivery_number === base.delivery_number && w.lifecycle_status === "ACTIVE"
    && w.manufacturing_method === base.manufacturing_method && prior.eq(w.planned_quantity))), "周计划存在归属、状态或数量冲突");
  check(!delta.isNegative() || (!w?.executed && !w?.process_config_locked_at
    && qty(parent.cumulative_inbound_quantity).isZero() && qty(w?.allocated_inbound_quantity ?? 0).isZero()),
    "报工、工艺锁或入库存在时不能自动减量");
  const orgs = [...new Set([division, w?.division_id ?? division])];
  check((await m.query("SELECT id FROM organization_units WHERE enabled AND id=ANY($1::uuid[]) FOR SHARE NOWAIT",
    [orgs])).length === orgs.length, "承接组织不可用");
  const [baseline] = await m.query(`SELECT after_json->'syncValues' AS values FROM audit_logs
    WHERE tenant_id=$1 AND resource='mps-base-plans' AND record_id=$2 AND action='mps-base-plans.synchronized'
    ORDER BY created_at DESC,id DESC LIMIT 1`, [tenant, base.id]);
  check(baseline?.values?.planned_quantity && prior.eq(baseline.values.planned_quantity), "无法确认基础计划的自动同步基线");
  const manual = await m.query(`SELECT 1 FROM audit_logs WHERE tenant_id=$1 AND
    ((resource='mps-base-plans' AND record_id=$2) OR (resource='mps-weekly-plans' AND record_id=$3))
    AND (action='demand.quantity.confirmed' OR (action IN (resource||'.updated',resource||'.import_updated',resource||'.batch_item_updated')
      AND coalesce(before_json->>'plannedQuantity',before_json->>'planned_quantity')::numeric
        IS DISTINCT FROM coalesce(after_json->>'plannedQuantity',after_json->>'planned_quantity')::numeric)) LIMIT 1`,
  [tenant, base.id, w?.id ?? null]);
  check(!manual.length, "人工指定的计划数量受保护");
  if (pin) {
    check(pin.allocations.length === sources.length && sources.every(a => pin.allocations.some(p => pinned(a,p)))
      && pinned(parent,pin.monthly) && pinned(base,pin.base) && w && pinned(w,pin.weekly)
      && w.division_id === pin.executionDivision && prior.eq(pin.previousTotal) && total.eq(pin.targetTotal),
      "核准的计划清单、执行归属或数量已变化");
  } else if (w && w.division_id !== division) {
    const [approval] = await m.query(`SELECT 1 FROM audit_logs WHERE tenant_id=$1 AND resource='mps-weekly-plans'
      AND record_id=$2 AND action='demand.quantity.reviewed' AND after_json->>'division_id'=$3
      AND after_json->>'base_plan_id'=$4 AND after_json->>'sourceDivision'=$5 AND after_json->>'monthlyId'=$6 LIMIT 1`,
    [tenant, w.id, w.division_id, base.id, division, parent.id]);
    check(approval, "跨事业部执行归属尚未核准");
  }
  if (delta.isZero()) return;

  const [group] = await m.query("SELECT * FROM mps_group_plans WHERE tenant_id=$1 AND order_number=$2 FOR UPDATE NOWAIT", [tenant, order]);
  check(group && group.customer_code === customer && (!pin || pinned(group,pin.group)), "集团计划来源或版本不符");
  // Reproduce item-weighted completion only for this order. Reject unrelated drift instead of repairing it.
  await m.query("SELECT id FROM mps_monthly_plans WHERE tenant_id=$1 AND order_number=$2 ORDER BY id FOR SHARE NOWAIT", [tenant, order]);
  const [rollup] = await m.query(`WITH items AS (
    SELECT item_code, sum(required_quantity) old_qty,
      sum(required_quantity + CASE WHEN id=$3 THEN $4::numeric ELSE 0 END) new_qty,
      sum(greatest(cumulative_inbound_quantity,0)) inbound
    FROM mps_monthly_plans WHERE tenant_id=$1 AND order_number=$2 GROUP BY item_code
  ) SELECT sum(old_qty) previous, sum(least(old_qty,inbound)) previous_completed,
    round(avg(CASE WHEN old_qty>0 THEN least(inbound/old_qty,1) ELSE 0 END),4) previous_rate,
    sum(new_qty) demand, sum(least(new_qty,inbound)) completed,
    round(avg(CASE WHEN new_qty>0 THEN least(inbound/new_qty,1) ELSE 0 END),4) rate FROM items`,
  [tenant, order, parent.id, delta.toFixed(4)]);
  const current = qty(group.required_quantity);
  const grouped = current.eq(rollup.demand) && qty(group.completed_quantity).eq(rollup.completed)
    && qty(group.pending_quantity).eq(current.sub(rollup.completed)) && qty(group.completion_rate).eq(rollup.rate);
  check((grouped || (current.eq(rollup.previous) && qty(group.completed_quantity).eq(rollup.previous_completed)
      && qty(group.pending_quantity).eq(current.sub(rollup.previous_completed)) && qty(group.completion_rate).eq(rollup.previous_rate)))
    && (!pin || (qty(pin.groupTotal).eq(rollup.demand) && current.eq(pin.groupCurrent))),
    "集团汇总与原月度需求有差异");
  async function update(table: string, row: Row, set: string, values: string[], extra: Row = {}) {
    const result = await m.query(`UPDATE ${table} SET ${set}, version=version+1,updated_at=now(),updated_by=$4
      WHERE tenant_id=$1 AND id=$2 AND version=$3 RETURNING *`, [tenant, row.id, row.version, user, ...values]);
    const after = result[0]?.[0];
    check(after, "计划已被并发修改");
    const resource = table.replaceAll("_", "-");
    const action = table === "mps_base_plans" ? "mps-base-plans.synchronized"
      : pin ? "demand.quantity.reviewed" : "demand.quantity.synchronized";
    await m.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,
        request_id,source,created_by,updated_by) VALUES($1,$2::uuid,$3,$4,$5,$6,$7,$8,$9,'api',$2::uuid,$2::uuid)`,
    [tenant, user, actor.username, resource, row.id, action, JSON.stringify(row),
      JSON.stringify({ ...after, ...extra, sourceAuditId: pin?.sourceAuditId, sourceDivision: division, monthlyId: parent.id,
        allocations: edits.map(e => ({id:e.after.id, version:e.after.version})) }), actor.requestId]);
  }
  const value = total.toFixed(4);
  await update("mps_monthly_plans", parent, `required_quantity=$5::numeric,
    pending_quantity=greatest($5::numeric-cumulative_inbound_quantity,0),
    completion_rate=round(least(greatest(cumulative_inbound_quantity,0)/$5::numeric,1),4)`, [value]);
  await update("mps_base_plans", base, "planned_quantity=$5", [value],
    {syncValues:{...baseline.values, planned_quantity:value}});
  if (w) await update("mps_weekly_plans", w,
    "planned_quantity=$5::numeric,pending_quantity=greatest($5::numeric-allocated_inbound_quantity,0)", [value]);
  if (!grouped) await update("mps_group_plans", group,
    "required_quantity=$5::numeric,completed_quantity=$6::numeric,pending_quantity=$5::numeric-$6::numeric,completion_rate=$7",
    [rollup.demand,rollup.completed,rollup.rate]);
}
