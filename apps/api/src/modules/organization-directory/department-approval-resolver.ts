import type { EntityManager } from 'typeorm';

/** Resolve only when creating a new assignment. Never reinterpret an existing task. */
export async function resolveDepartmentApprover(m: EntityManager, tenant: string, departmentId: string | null) {
  if (!departmentId) return null;
  const [member] = await m.query(`SELECT u.id, d.id AS department_id, d.version AS department_version
    FROM organization_units d JOIN users u ON u.id=d.approval_user_id AND u.tenant_id=$1 AND u.enabled
    WHERE d.id=$2::uuid AND d.enabled FOR SHARE OF d,u`, [tenant, departmentId]);
  return member as {id:string;department_id:string;department_version:number} | undefined ?? null;
}
