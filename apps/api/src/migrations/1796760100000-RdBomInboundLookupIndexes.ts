import { MigrationInterface, QueryRunner } from 'typeorm';
import { rdBomInboundLineIdentityIndexSql, rdBomOrderLineIdentityIndexSql } from '../migrations-support/rd-bom-inbound-lookup-indexes.sql';

/** Selective lookup indexes for the BOM report's exact order/item completion facts. */
export class RdBomInboundLookupIndexes1796760100000 implements MigrationInterface {
  name = 'RdBomInboundLookupIndexes1796760100000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const [state] = await queryRunner.query(`SELECT to_regclass('erp_staging_raw_records') IS NOT NULL AS exists`);
    if (!state?.exists) throw new Error('ERP staging table is absent');
    await queryRunner.query(rdBomOrderLineIdentityIndexSql());
    await queryRunner.query(rdBomInboundLineIdentityIndexSql());
  }

  async down(): Promise<void> {
    throw new Error('Forward-only migration; retain lookup indexes required for report response time');
  }
}
