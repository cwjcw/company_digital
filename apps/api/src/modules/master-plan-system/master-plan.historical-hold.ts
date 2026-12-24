import { createHash } from "node:crypto";
import { frozen } from "./master-plan.historical-register";

export function heldDemand(tenant: string, order: string, item: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest("hex");
  const key = [tenant, (order??"").trim()].join(String.fromCharCode(31));
  return frozen.has(digest(key)) || frozen.has(digest(key + String.fromCharCode(31) + (item??"").trim()));
}

// Only the fixed, validated digests are SQL literals. Generated aliases are internal.
const literals = [...frozen].map(x => `'${x}'`).join(",");
export function writableDemand(alias: "m" | "b" | "base" | "w" | "weekly" | "a") {
  const key = `${alias}.tenant_id || chr(31) || btrim(${alias}.order_number)`;
  const digest = (expr: string) => `encode(sha256(convert_to(${expr}, 'UTF8')), 'hex')`;
  return `(${alias}.tenant_id <> 'KAINAN' OR (
    ${digest(key)} NOT IN (${literals}) AND
    ${digest(key + " || chr(31) || btrim(" + alias + ".item_code)")} NOT IN (${literals})))`;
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
