import {scaled} from '@kdos/contracts';
import type {EntityManager} from 'typeorm';
import {resolveFunctionalLeader} from '../organization-directory/department-approval-resolver';

export function qualityReviewRequired(amount: string) {
  return scaled(amount, 2) > 500000n;
}

export async function qualityDestination(m: EntityManager, tenant: string, receivingId: string) {
  const bindings = await m.query(`
    SELECT role_code FROM abnormal_workflow_roles
    WHERE tenant_id=$1 AND department_id=$2 AND is_enabled AND deleted_at IS NULL
      AND role_code IN ('RECEIVING_DIVISION_1','RECEIVING_DIVISION_2','RECEIVING_DIVISION_3','RECEIVING_DIVISION_4')
    FOR SHARE`, [tenant, receivingId]);
  const division = bindings.length === 1 ? bindings[0].role_code.slice(-1) : null;
  const number = division ? '一二三四'[Number(division) - 1] : null;
  const missing = {receivingId, division, unitId: null, name: null};
  if (!number) return missing;
  // Only the immediate children of the tenant's configured quality center are eligible.
  const names = [number + '部品管部', number + '部品管'];
  const units = await m.query(`
    SELECT q.id, q.name FROM abnormal_workflow_roles r
    JOIN organization_units c ON c.id=r.department_id AND c.enabled
    JOIN organization_units q ON q.parent_id=c.id AND q.enabled
    WHERE r.tenant_id=$1 AND r.role_code='QUALITY_CENTER' AND r.is_enabled AND r.deleted_at IS NULL
      AND q.name=ANY($2::text[]) FOR SHARE OF r,c,q`, [tenant,names]);
  const expected = process.env['KDOS_QUALITY_UNIT_' + division];
  if (units.length !== 1 || (expected && units[0].id !== expected)) return missing;
  return {receivingId, division, unitId: units[0].id as string, name: units[0].name as string};
}

export async function qualityDirector(m: EntityManager, tenant: string) {
  const [role] = await m.query(`
    SELECT department_id FROM abnormal_workflow_roles
    WHERE tenant_id=$1 AND role_code='QUALITY_CENTER' AND is_enabled AND deleted_at IS NULL FOR SHARE`, [tenant]);
  const target = await resolveFunctionalLeader(m, tenant, role?.department_id);
  return target;
}

export async function researchDestination(m:EntityManager,tenant:string){
  // The operating company is derived from its quality-center binding, never from user text.
  const rows=await m.query(`SELECT rd.id FROM organization_units rd
    JOIN organization_units q ON q.parent_id=rd.parent_id AND q.enabled
    JOIN abnormal_workflow_roles b ON b.department_id=q.id AND b.tenant_id=$1
      AND b.role_code='QUALITY_CENTER' AND b.is_enabled AND b.deleted_at IS NULL
    WHERE rd.level=2 AND rd.enabled AND rd.name='研发中心'
    FOR SHARE OF rd,q,b`,[tenant]);
  return rows.length===1?rows[0].id as string:null;
}
