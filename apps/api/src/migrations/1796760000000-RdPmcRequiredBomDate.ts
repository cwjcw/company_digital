import { MigrationInterface, QueryRunner } from 'typeorm';

export class RdPmcRequiredBomDate1796760000000 implements MigrationInterface {
  name = 'RdPmcRequiredBomDate1796760000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE rd_allocation_bom_state ADD COLUMN pmc_required_date date`);
    await queryRunner.query(`ALTER TABLE rd_allocation_bom_state ADD COLUMN pmc_required_date_version integer NOT NULL DEFAULT 1 CHECK (pmc_required_date_version > 0)`);
  }
  async down(): Promise<void> { throw new Error('Forward-only migration; restore from backup if rollback is required'); }
}
