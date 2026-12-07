import { BadRequestException } from "@nestjs/common";
import type { EntityManager } from "typeorm";

/** Shared by preview, commit and controlled correction. Never seeds or guesses a mapping. */
export async function resolveAllocationDivisionVendor(manager: EntityManager, tenantId: string, divisionId: string, lock = false) {
  // Row locks alone do not protect against insertion of another mapping for this division.
  // Config writes use ROW EXCLUSIVE; this short SHARE lock also blocks phantom mappings.
  if (lock) await manager.query("LOCK TABLE mps_allocation_vendor_mappings IN SHARE MODE");
  const [organization] = await manager.query(`SELECT id,name,enabled FROM organization_units WHERE id=$1::uuid AND enabled=true${lock ? " FOR SHARE" : ""}`, [divisionId]);
  if (!organization) throw new BadRequestException("目标事业部不存在或已停用，请重新预览");
  const mappings = await manager.query(`SELECT id,division_id,supplier_name,enabled,version FROM mps_allocation_vendor_mappings
    WHERE tenant_id=$1 AND division_id=$2::uuid AND enabled=true ORDER BY id`, [tenantId, divisionId]);
  if (!mappings.length) throw new BadRequestException("目标事业部没有有效供应商映射，请联系PMC管理员配置后重新预览");
  if (mappings.length !== 1) throw new BadRequestException("目标事业部供应商映射存在歧义，请联系PMC管理员核实后重新预览");
  const mapping = mappings[0];
  if (!String(mapping.supplier_name ?? "").trim()) throw new BadRequestException("目标事业部供应商映射名称无效，请重新预览");
  return { organization, mapping, supplierName: String(mapping.supplier_name) };
}
