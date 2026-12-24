import type { MigrationInterface, QueryRunner } from 'typeorm';
// The directory loader constructs every exported function, including async helpers.
import { firstLink, marker, verifyFirstLinkBom } from '../migration-support/mps-first-link-bom';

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
