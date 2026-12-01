import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Nullable manual R&D date on the allocation-scoped BOM tracking row. */
export class RdExpectedBomDate1722920140000 implements MigrationInterface {
  name = 'RdExpectedBomDate1722920140000';
  async up(r: QueryRunner): Promise<void> {
    await r.query('ALTER TABLE rd_allocation_bom_state ADD COLUMN rd_expected_date date');
  }
  async down(r: QueryRunner): Promise<void> {
    const [state] = await r.query('SELECT EXISTS(SELECT 1 FROM rd_allocation_bom_state WHERE rd_expected_date IS NOT NULL) has_values');
    if (state?.has_values) throw new Error('Migration 1722920140000 is non-reversible after研发预计日期 has been saved');
    await r.query('ALTER TABLE rd_allocation_bom_state DROP COLUMN rd_expected_date');
  }
}
