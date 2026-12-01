import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Additive only: existing records keep their historical model and NULL amounts. */
export class AbnormalCostP01722920141000 implements MigrationInterface {
  name = 'AbnormalCostP01722920141000';

  async up(r: QueryRunner) {
    await r.query(`
      CREATE TABLE abnormal_cost_bearing_rules (
        id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id varchar(64) NOT NULL,
        rule_name varchar(100) NOT NULL CHECK (btrim(rule_name) <> ''),
        company_bearing_ratio numeric(4,1) NOT NULL CHECK (company_bearing_ratio BETWEEN 0 AND 100),
        personnel_bearing_ratio numeric(4,1) GENERATED ALWAYS AS (100.0-company_bearing_ratio) STORED,
        is_enabled boolean NOT NULL DEFAULT true, policy_reference varchar(4000) NOT NULL CHECK (btrim(policy_reference) <> ''),
        remark varchar(4000), deleted_at timestamptz,
        created_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
        updated_by varchar NOT NULL DEFAULT 'system', updated_at timestamptz NOT NULL DEFAULT now(),
        version integer NOT NULL DEFAULT 1 CHECK (version>0), UNIQUE (tenant_id,id)
      );
      CREATE UNIQUE INDEX ux_abnormal_bearing_rule_name ON abnormal_cost_bearing_rules(tenant_id,rule_name) WHERE deleted_at IS NULL;
      ALTER TABLE abnormal_cost_bearing_rules ENABLE ROW LEVEL SECURITY;
      ALTER TABLE abnormal_cost_bearing_rules FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON abnormal_cost_bearing_rules USING (tenant_id=current_setting('app.tenant_id',true)) WITH CHECK (tenant_id=current_setting('app.tenant_id',true));
      ALTER TABLE abnormal_responsibility_requests
        ADD COLUMN powder_period varchar(7),
        ADD COLUMN monthly_powder_kg numeric(18,2),
        ADD COLUMN monthly_output_area numeric(18,2),
        ADD COLUMN powder_coverage_rate numeric(18,2),
        ADD CONSTRAINT chk_abnormal_powder_period CHECK (powder_period IS NULL OR (powder_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND substring(powder_period,1,4)<>'0000')),
        ADD CONSTRAINT chk_abnormal_powder_kg CHECK (monthly_powder_kg IS NULL OR monthly_powder_kg>0),
        ADD CONSTRAINT chk_abnormal_powder_area CHECK (monthly_output_area IS NULL OR monthly_output_area>=0);
      ALTER TABLE abnormal_responsibility_judgments
        ADD COLUMN calculation_model smallint NOT NULL DEFAULT 0 CHECK (calculation_model IN (0,1)),
        ADD COLUMN loss_type varchar(16) CHECK (loss_type IN ('正常损耗','异常损耗')),
        ADD COLUMN bearing_rule_id uuid,
        ADD COLUMN bearing_rule_snapshot jsonb,
        ADD COLUMN company_bearing_ratio numeric(4,1) CHECK (company_bearing_ratio BETWEEN 0 AND 100),
        ADD COLUMN personnel_bearing_ratio numeric(4,1) CHECK (personnel_bearing_ratio BETWEEN 0 AND 100),
        ADD COLUMN judgment_loss_amount numeric(18,2),
        ADD COLUMN company_bearing_amount numeric(18,2),
        ADD COLUMN personnel_bearing_amount numeric(18,2),
        ADD COLUMN calculation_snapshot jsonb,
        ADD CONSTRAINT fk_abnormal_bearing_rule FOREIGN KEY (tenant_id,bearing_rule_id) REFERENCES abnormal_cost_bearing_rules(tenant_id,id);
    `);
    // Preserve preset-group behavior only; never expand custom permission groups.
    await r.query(`WITH inserted AS (
      INSERT INTO permissions(role_id,resource,field_key,"read","create","copy","update","delete","batch_print","batch_update","import","export",updated_by)
      SELECT p.role_id,p.resource,f.key,p."read",false,false,CASE WHEN f.key='powder_coverage_rate' THEN false ELSE p."update" END,false,false,false,false,false,'AbnormalCostP0141'
      FROM permissions p JOIN roles g ON g.id=p.role_id
      CROSS JOIN (VALUES('powder_period'),('monthly_powder_kg'),('monthly_output_area'),('powder_coverage_rate')) f(key)
      WHERE p.resource='abnormal-responsibility-requests' AND p.field_key='major_category'
        AND g.permission_group_resource=p.resource AND g.permission_group_type IN('ADD_ONLY','ADD_MANAGE_OWN','ADD_VIEW_ALL','MANAGE_ALL','VIEW_ALL')
        AND NOT EXISTS(SELECT 1 FROM permissions e WHERE e.role_id=p.role_id AND e.resource=p.resource AND e.field_key=f.key)
      RETURNING role_id,resource,field_key,"read","update"
    ) INSERT INTO audit_logs(tenant_id,actor_name,resource,record_id,action,after_json,request_id,source,updated_by)
      SELECT NULL,'系统迁移','permissions:'||resource,role_id::text,'abnormal.powder_fields.inherited',jsonb_build_object('field',field_key,'read',"read",'update',"update"),'migration:AbnormalCostP0141','api','migration' FROM inserted`);
    await r.query(`WITH inserted AS (
      INSERT INTO permissions(role_id,resource,field_key,"read","create","copy","update","delete","batch_print","batch_update","import","export",updated_by)
      SELECT p.role_id,p.resource,f.key,p."read",false,false,CASE WHEN f.editable THEN p."update" ELSE false END,false,false,false,false,false,'AbnormalCostP0141'
      FROM permissions p JOIN roles g ON g.id=p.role_id
      CROSS JOIN (VALUES('loss_type',true),('bearing_rule_id',true),('judgment_loss_amount',false),('company_bearing_ratio',false),('company_bearing_amount',false),('personnel_bearing_ratio',false),('personnel_bearing_amount',false)) f(key,editable)
      WHERE p.resource='abnormal-responsibility-judgments' AND p.field_key='responsibility_allocations'
        AND g.permission_group_resource=p.resource AND g.permission_group_type IN('ADD_ONLY','ADD_MANAGE_OWN','ADD_VIEW_ALL','MANAGE_ALL','VIEW_ALL')
        AND NOT EXISTS(SELECT 1 FROM permissions e WHERE e.role_id=p.role_id AND e.resource=p.resource AND e.field_key=f.key)
      RETURNING role_id,resource,field_key,"read","update"
    ) INSERT INTO audit_logs(tenant_id,actor_name,resource,record_id,action,after_json,request_id,source,updated_by)
      SELECT NULL,'系统迁移','permissions:'||resource,role_id::text,'abnormal.judgment_fields.inherited',jsonb_build_object('field',field_key,'read',"read",'update',"update"),'migration:AbnormalCostP0141','api','migration' FROM inserted`);
  }

  async down() { throw new Error('异常费用含业务历史，回退应用时保留新增结构和数据。'); }
}
