import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Additive precision change; no source/identity/data rewrite or source configuration. */
export class E10InboundPrecision1796760300000 implements MigrationInterface {
  name='E10InboundPrecision1796760300000';
  async up(queryRunner:QueryRunner):Promise<void> {
    await queryRunner.query(`ALTER TABLE finished_goods_inbound
      ALTER COLUMN received_quantity TYPE numeric(28,6),
      ADD COLUMN tenant_id varchar,
      ADD COLUMN staging_record_id uuid,
      ADD CONSTRAINT fk_inbound_staging_tenant FOREIGN KEY(tenant_id,staging_record_id) REFERENCES erp_staging_raw_records(tenant_id,id),
      ADD CONSTRAINT ck_inbound_staging_pair CHECK((tenant_id IS NULL)=(staging_record_id IS NULL))`);
    await queryRunner.query('CREATE INDEX ix_inbound_staging_tenant ON finished_goods_inbound(tenant_id,staging_record_id) WHERE staging_record_id IS NOT NULL');
    // Legacy manual/Excel commands cannot overwrite an authoritative ERP fact.
    await queryRunner.query(`CREATE FUNCTION protect_e10_inbound_fact() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF (TG_OP<>'INSERT' AND OLD.staging_record_id IS NOT NULL) OR
           (TG_OP<>'DELETE' AND NEW.source_system='E10') THEN
          IF current_setting('app.erp_inbound_projection',true) IS DISTINCT FROM 'on' THEN
            RAISE EXCEPTION 'E10 inbound facts are maintained by ERP projection commands only' USING ERRCODE='42501';
          END IF;
          IF TG_OP<>'DELETE' AND (NEW.tenant_id IS DISTINCT FROM current_setting('app.tenant_id',true) OR NEW.staging_record_id IS NULL) THEN
            RAISE EXCEPTION 'E10 inbound tenant lineage is invalid' USING ERRCODE='42501';
          END IF;
        END IF;
        IF TG_OP='DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER protect_e10_inbound_fact BEFORE INSERT OR UPDATE OR DELETE ON finished_goods_inbound
        FOR EACH ROW EXECUTE FUNCTION protect_e10_inbound_fact()`);
  }
  async down():Promise<void> { throw new Error('Inbound precision is forward-only; preserve imported exact quantities'); }
}
