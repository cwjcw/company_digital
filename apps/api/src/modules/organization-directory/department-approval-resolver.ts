import type { EntityManager } from 'typeorm';

/** Resolve only when creating a new assignment. Never reinterpret an existing task. */
export async function resolveDepartmentApprover(m: EntityManager, tenant: string, departmentId: string | null) {
  if (!departmentId) return null;
  const [member] = await m.query(`SELECT u.id, d.id AS department_id, d.version AS department_version
    FROM organization_units d JOIN users u ON u.id=d.approval_user_id AND u.tenant_id=$1 AND u.enabled
    WHERE d.id=$2::uuid AND d.enabled FOR SHARE OF d,u`, [tenant, departmentId]);
  return member as {id:string;department_id:string;department_version:number} | undefined ?? null;
}

type Leader = {id:string; display_name:string};

/** Functional review follows the reporting line, preserving the originating unit. */
export async function resolveFunctionalLeader(
  m: EntityManager, tenant: string, departmentId: string | null, exclude?: string
) {
  const seen = new Set<string>();
  const path: {id:string; name:string; version:number}[] = [];
  let current = departmentId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const [unit] = await m.query(`
      SELECT id, name, parent_id, version, leader_user_ids FROM organization_units
      WHERE id=$1::uuid AND enabled FOR SHARE`, [current]);
    if (!unit) return null;
    path.push({id:unit.id, name:unit.name, version:unit.version});
    const leaders: Leader[] = await m.query(`
      SELECT id, display_name FROM users
      WHERE tenant_id=$1 AND enabled AND id::text=ANY($2::text[]) FOR SHARE`,
      [tenant,unit.leader_user_ids]);
    // Ambiguous leadership needs an explicit resolution, not a higher-level substitution.
    if (leaders.length > 1) return null;
    const leader = leaders[0];
    if (leader && leader.id !== exclude) {
      return {
        id:leader.id, display_name:leader.display_name, department_id:unit.id,
        department_version:unit.version, sourceDepartmentId:departmentId,
        departmentName:unit.name, levelsUp:path.length-1, path
      };
    }
    current = unit.parent_id;
  }
  return null;
}
