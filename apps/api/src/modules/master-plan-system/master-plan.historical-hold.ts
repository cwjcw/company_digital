import { createHash } from "node:crypto";
import { frozen } from "./master-plan.historical-register";

export function heldDemand(tenant: string, order: string, item: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  const key = [tenant, (order??"").trim()].join(String.fromCharCode(31));
  return frozen.has(digest(key)) || frozen.has(digest(key + String.fromCharCode(31) + (item??"").trim()));
}

// Only the fixed, validated digests are SQL literals. Generated aliases are internal.
const literals = [...frozen].map(x => `'${x}'`).join(",");
function writableKey(tenant: string, order: string, item: string) {
  const key = `${tenant} || chr(31) || btrim(${order})`;
  const digest = (expr: string) => `encode(sha256(convert_to(${expr}, 'UTF8')), 'hex')`;
  return `(${tenant} <> 'KAINAN' OR (
    ${digest(key)} NOT IN (${literals}) AND
    ${digest(key + " || chr(31) || btrim(" + item + ")")} NOT IN (${literals})))`;
}
export function writableDemand(alias: "m" | "b" | "base" | "w" | "weekly" | "a" | "t" | "mps_erp_order_lines") {
  return writableKey(`${alias}.tenant_id`, `${alias}.order_number`, `${alias}.item_code`);
}
// sales_orders is shared. Apply the register only at MPS ingestion, in its tenant context.
export function writableErpSource(alias: "o" | "s") {
  return writableKey("$1::varchar", `${alias}.order_number`, `${alias}.item_number`);
}
// Group-only masks prevent inbound rollups from changing the nine held orders.
export function writableGroup(alias:"g") {
  return `(${alias}.tenant_id <> 'KAINAN' OR encode(sha256(convert_to(
    ${alias}.tenant_id || chr(31) || btrim(${alias}.order_number),'UTF8')), 'hex') NOT IN (${literals}))`;
}

// Guard both ends of a pre-existing mismatched link. NULL foreign keys do not
// disqualify other rows, and legacy records without a source remain eligible.
export function writableBase(alias:"base"|"b") {
  return `(${writableDemand(alias)} AND ${alias}.id NOT IN (
      SELECT w.base_plan_id FROM mps_weekly_plans w
      WHERE w.tenant_id=$1 AND w.base_plan_id IS NOT NULL AND NOT ${writableDemand("w")}
    ))`;
}
