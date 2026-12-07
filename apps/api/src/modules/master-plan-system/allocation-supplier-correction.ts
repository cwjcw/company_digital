import Decimal from "decimal.js";
import { createHash } from "node:crypto";
import { normalizeAllocationSupplierName } from "./order-allocation.domain";

/** Conservative historical evidence: no guessing from current division alone. */
export function allocationSupplierCorrectionEvidence(row: Record<string, any>, audits: Record<string, any>[], supplierName: string) {
  const normalize = normalizeAllocationSupplierName;
  if (row.archived_at != null) return { eligible: false, reason: "记录已归档" };
  if (row.order_status !== "已审核" || new Decimal(String(row.allocated_quantity ?? 0)).lte(0)) return { eligible: false, reason: "当前记录不是有效正数需求" };
  if (normalize(row.supplier_code)) return { eligible: false, reason: "供应商代码非空，需人工核实独立业务关联" };
  if (normalize(row.supplier_name) === normalize(supplierName)) return { eligible: false, reason: "供应商名称已符合映射，无需纠错" };
  const transfers = audits.filter(a => a.action === "mps-order-allocations.division_transferred");
  const transfer = transfers.at(-1);
  const before = transfer?.before_json, after = transfer?.after_json;
  if (!before || !after || !Object.hasOwn(before, "supplierName") || !Object.hasOwn(after, "supplierName")
    || !before.divisionId || before.divisionId === after.divisionId || after.divisionId !== row.division_id
    || !normalize(before.supplierName) || normalize(before.supplierName) !== normalize(after.supplierName)
    || normalize(after.supplierName) !== normalize(row.supplier_name)) return { eligible: false, reason: "缺少部门迁移未联动且旧供应商吻合的审计证据" };
  // A same-transaction/same-timestamp manual supplier edit is also a conflict.
  const conflicts = audits.filter(a => a.id !== transfer.id && new Date(a.created_at).getTime() >= new Date(transfer.created_at).getTime()
    && a.resource === "mps-order-allocations" && a.before_json && a.after_json
    && (!Object.hasOwn(a.before_json, "supplierName") || !Object.hasOwn(a.after_json, "supplierName")
      || normalize(a.before_json.supplierName) !== normalize(a.after_json.supplierName)));
  if (conflicts.length) return { eligible: false, reason: "迁移后存在供应商修改或不可核实审计" };
  return { eligible: true, reason: "审计证明部门迁移未联动供应商，当前旧值吻合且无后续冲突", evidenceId: String(transfer.id) };
}

export function allocationSupplierCorrectionFingerprint(row: Record<string, any>, vendor: unknown, audits: unknown) {
  return createHash("sha256").update(JSON.stringify({ row, vendor, audits })).digest("hex");
}
