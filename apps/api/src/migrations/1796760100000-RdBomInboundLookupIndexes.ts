import { MigrationInterface, QueryRunner } from 'typeorm';

/** Selective lookup indexes for the BOM report's exact order/item completion facts. */
export const rdBomOrderLineIdentityIndexSql=(concurrently=false)=>`CREATE INDEX ${concurrently?'CONCURRENTLY ':''}IF NOT EXISTS idx_erp_staging_raw_order_line_identity
  ON erp_staging_raw_records(tenant_id,order_number,item_code,source_system,source_database,source_order_id)
  INCLUDE(status_code)
  WHERE record_type='ORDER_LINE' AND source_active AND COALESCE(is_cancelled,false)=false`;
export const rdBomInboundLineIdentityIndexSql=(concurrently=false)=>`CREATE INDEX ${concurrently?'CONCURRENTLY ':''}IF NOT EXISTS idx_erp_staging_raw_inbound_line_identity
  ON erp_staging_raw_records(tenant_id,source_system,source_database,source_order_id,item_code)
  INCLUDE(quantity,status_code)
  WHERE record_type='INBOUND_LINE' AND source_active AND order_link_stable AND COALESCE(is_cancelled,false)=false`;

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
