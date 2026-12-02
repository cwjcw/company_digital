import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Date-only concurrency and short-lived preview state for the controlled BOM update adapter. */
export class RdExpectedBomBulkMaintenance1796180752904 implements MigrationInterface {
  name = 'RdExpectedBomBulkMaintenance1796180752904';

  async up(r: QueryRunner): Promise<void> {
    await r.query(`ALTER TABLE rd_allocation_bom_state
      ADD COLUMN rd_expected_date_version integer NOT NULL DEFAULT 1,
      ADD CONSTRAINT ck_rd_expected_date_version CHECK(rd_expected_date_version > 0)`);
    await r.query(`CREATE TABLE rd_bom_expected_date_import_previews(
      id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id varchar(64) NOT NULL,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      record_kind text NOT NULL DEFAULT 'IMPORT' CHECK(record_kind IN('TEMPLATE','IMPORT')),
      payload_json jsonb NOT NULL, request_hash varchar(64),
      expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
      confirmation_result jsonb, confirmed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT ck_rd_bom_expected_date_preview_expiry CHECK(expires_at > created_at)
    );
    CREATE INDEX idx_rd_bom_expected_date_preview_owner
      ON rd_bom_expected_date_import_previews(tenant_id,user_id,expires_at);
    ALTER TABLE rd_bom_expected_date_import_previews ENABLE ROW LEVEL SECURITY;
    ALTER TABLE rd_bom_expected_date_import_previews FORCE ROW LEVEL SECURITY;
    CREATE POLICY rd_bom_expected_date_preview_tenant ON rd_bom_expected_date_import_previews
      USING(tenant_id=NULLIF(current_setting('app.tenant_id',true),''))
      WITH CHECK(tenant_id=NULLIF(current_setting('app.tenant_id',true),''))`);
  }

  async down(r: QueryRunner): Promise<void> {
    const [state] = await r.query(`SELECT EXISTS(SELECT 1 FROM rd_allocation_bom_state
      WHERE rd_expected_date IS NOT NULL OR rd_expected_date_version<>1) AS has_changes`);
    if (state?.has_changes) throw new Error('Forward-only: preserve saved研发预计日期 and date-version history; roll back application only.');
    await r.query('DROP TABLE IF EXISTS rd_bom_expected_date_import_previews');
    await r.query('ALTER TABLE rd_allocation_bom_state DROP CONSTRAINT ck_rd_expected_date_version, DROP COLUMN rd_expected_date_version');
  }
}
