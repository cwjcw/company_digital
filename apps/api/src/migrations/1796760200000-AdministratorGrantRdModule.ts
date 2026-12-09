import { MigrationInterface, QueryRunner } from "typeorm";

/** Align the persisted grant constraint with the current administrable module registry. */
export class AdministratorGrantRdModule1796760200000 implements MigrationInterface {
  name = "AdministratorGrantRdModule1796760200000";

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE administrator_grants
      DROP CONSTRAINT IF EXISTS ck_administrator_grants_modules
    `);
    await queryRunner.query(`
      ALTER TABLE administrator_grants
      ADD CONSTRAINT ck_administrator_grants_modules
      CHECK (jsonb_typeof(module_codes) = 'array' AND module_codes <@ '["cockpit","project-task","planning","data","finance","marketing","hr","workflow","abnormal-expense","rd","knowledge"]'::jsonb)
    `);
  }

  async down(): Promise<void> {
    throw new Error("Forward-only: administrator grant module codes must remain compatible with the current registry");
  }
}
