import { createHash } from 'node:crypto';
import type { MigrationInterface, QueryRunner } from 'typeorm';

// The original body is pinned to the reviewed migration 138 and the live catalog.
// Never import SQL from a changed function. Retain the trigger OID, ACL and invoker rights.
const originalDigest = '67efa4cfa05f9a1e5bb5f70922f99ff56faa14fb0840f435b33b6b2afdc5d116';
const marker = "        IF TG_OP='INSERT' THEN";
const firstLink = `        -- Migration 1798096200000. Only the link column can change in this step.
        -- The application updates version under its normal role in this transaction.
        IF TG_OP='UPDATE' AND current_user='mps_demand_link_service'
          AND TG_RELID='public.mps_order_allocations'::regclass AND TG_WHEN='AFTER'
          AND OLD.monthly_plan_id IS NULL AND NEW.monthly_plan_id IS NOT NULL
          AND (to_jsonb(NEW)-'monthly_plan_id') = (to_jsonb(OLD)-'monthly_plan_id') THEN
          RETURN NEW;
        END IF;
`;

export async function verifyFirstLinkBom(q: QueryRunner, installed: boolean): Promise<string> {
  const [found] = await q.query(`SELECT f.prosrc AS body FROM pg_catalog.pg_proc f
    JOIN pg_catalog.pg_trigger hook ON hook.tgfoid=f.oid
    WHERE f.oid=to_regprocedure('public.rd_allocation_bom_event()')
      AND f.prorettype='trigger'::regtype AND NOT f.prosecdef AND f.proconfig IS NULL
      AND f.prolang=(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql')
      AND hook.tgrelid='public.mps_order_allocations'::regclass
      AND hook.tgname='rd_allocation_bom_event' AND hook.tgenabled='O' AND hook.tgtype=21
      AND EXISTS(SELECT 1 FROM pg_catalog.pg_trigger guard
        WHERE guard.tgrelid=hook.tgrelid AND guard.tgname='ab_mps_demand_link'
          AND guard.tgenabled IN ('O','A') AND guard.tgfoid=to_regprocedure('public.mps_guard_demand_link()')
          AND (guard.tgtype::int & 19)=19)
      AND EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname='mps_demand_link_service'
        AND NOT r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolbypassrls AND NOT r.rolinherit
        AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication
        AND has_column_privilege(r.oid,hook.tgrelid,'monthly_plan_id','UPDATE')
        AND NOT has_any_column_privilege(r.oid,'public.rd_allocation_bom_state','UPDATE'))
      AND EXISTS(SELECT 1 FROM pg_catalog.pg_class WHERE oid='public.rd_allocation_bom_state'::regclass
        AND relrowsecurity AND relforcerowsecurity)`);
  const source: string = found?.body ?? '';
  const original = installed ? source.replace(firstLink + marker, marker) : source;
  if ((installed && original === source) || !original.includes(marker) ||
      createHash('sha256').update(original).digest('hex') !== originalDigest) {
    throw new Error('首次关联或 BOM 保护与审核基线不一致，停止迁移');
  }
  return original;
}

export class MpsFirstLinkBom1798096200000 implements MigrationInterface {
  name = 'MpsFirstLinkBom1798096200000';
  async up(q: QueryRunner) { await this.replace(q, true); }
  async down(q: QueryRunner) { await this.replace(q, false); }
  private async replace(q: QueryRunner, install: boolean) {
    if (!q.isTransactionActive) throw new Error('BOM 首次关联迁移必须在事务内执行');
    const original = await verifyFirstLinkBom(q, !install);
    const body = install ? original.replace(marker,firstLink+marker) : original;
    await q.query(`CREATE OR REPLACE FUNCTION public.rd_allocation_bom_event()
      RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $first_link$${body}$first_link$`);
    await verifyFirstLinkBom(q, install);
  }
}
