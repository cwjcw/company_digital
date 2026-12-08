import type { MigrationInterface, QueryRunner } from 'typeorm';
import { initializeAbnormalExpensePolicy } from '../migrations-support/abnormal-expense-policy';

const audit=`created_by uuid REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),updated_by varchar NOT NULL DEFAULT 'abnormal-v51-initialization',updated_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1 CHECK(version>0),deleted_at timestamptz,UNIQUE(tenant_id,id)`;

/** Reuses existing severity/categories/orders/nature identities. No business deletion. */
export class AbnormalExpenseFoundation1796622060000 implements MigrationInterface {
  name='AbnormalExpenseFoundation1796622060000';
  async up(r:QueryRunner){
    await r.query(`
      ALTER TABLE incident_severity_levels ALTER COLUMN amount_max DROP NOT NULL,
        ADD COLUMN include_min boolean NOT NULL DEFAULT true,ADD COLUMN include_max boolean NOT NULL DEFAULT true,
        ADD COLUMN is_enabled boolean NOT NULL DEFAULT true,ADD COLUMN policy_reference text,
        ADD COLUMN policy_source jsonb,ADD CONSTRAINT ck_abnormal_severity_unbounded CHECK(amount_max IS NOT NULL OR include_max=false);
      ALTER TABLE abnormal_expense_categories ADD COLUMN major_category_code varchar(80),
        ADD CONSTRAINT fk_abnormal_expense_major FOREIGN KEY(tenant_id,major_category_code) REFERENCES abnormal_major_categories(tenant_id,code);
      ALTER TABLE abnormal_cost_bearing_rules ALTER COLUMN company_bearing_ratio DROP NOT NULL,
        ADD COLUMN rule_code varchar(80),ADD COLUMN conditions varchar(10000),ADD COLUMN policy_description varchar(10000),
        ADD COLUMN responsible_unit_ratio numeric(4,1) GENERATED ALWAYS AS(100.0-company_bearing_ratio) STORED,
        ADD COLUMN third_party_rule varchar(4000),ADD COLUMN policy_number varchar(100),ADD COLUMN policy_version varchar(100),
        ADD COLUMN policy_clause varchar(100),ADD COLUMN policy_source jsonb;
      CREATE UNIQUE INDEX ux_abnormal_nature_code ON abnormal_cost_bearing_rules(tenant_id,rule_code) WHERE deleted_at IS NULL AND rule_code IS NOT NULL;
      CREATE TABLE abnormal_department_responsibility_rules(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,
        rule_code varchar(80) NOT NULL,accident_type varchar(100) NOT NULL,conditions varchar(10000) NOT NULL,policy_description varchar(10000) NOT NULL,
        split_mode varchar(10) NOT NULL CHECK(split_mode IN('PERCENT','EQUAL')),shares jsonb NOT NULL CHECK(jsonb_typeof(shares)='array' AND jsonb_array_length(shares)>0),
        policy_number varchar(100) NOT NULL,policy_version varchar(100) NOT NULL,policy_clause varchar(100) NOT NULL,policy_source jsonb,
        is_enabled boolean NOT NULL DEFAULT true,${audit});
      CREATE UNIQUE INDEX ux_abnormal_department_rule ON abnormal_department_responsibility_rules(tenant_id,rule_code) WHERE deleted_at IS NULL;
      CREATE TABLE abnormal_personnel_responsibility_rules(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,
        role_code varchar(80) NOT NULL,role_name varchar(100) NOT NULL,general_ratio numeric(4,1) CHECK(general_ratio BETWEEN 0 AND 100),
        serious_ratio numeric(4,1) CHECK(serious_ratio BETWEEN 0 AND 100),major_ratio numeric(4,1) CHECK(major_ratio BETWEEN 0 AND 100),
        catastrophic_ratio numeric(4,1) CHECK(catastrophic_ratio BETWEEN 0 AND 100),adjustment_rule varchar(4000) NOT NULL,limit_rule varchar(4000) NOT NULL,
        policy_version varchar(100) NOT NULL,policy_clause varchar(100) NOT NULL,policy_source jsonb,is_enabled boolean NOT NULL DEFAULT true,${audit});
      CREATE UNIQUE INDEX ux_abnormal_personnel_rule ON abnormal_personnel_responsibility_rules(tenant_id,role_code) WHERE deleted_at IS NULL;
      CREATE TABLE abnormal_judgment_factors(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,
        rule_code varchar(80) NOT NULL,factor_name varchar(100) NOT NULL,conditions varchar(4000) NOT NULL,principle varchar(4000) NOT NULL,
        required_evidence varchar(4000) NOT NULL,origin varchar(30) NOT NULL CHECK(origin IN('POLICY','USER_CONFIRMED','POLICY_AND_USER')),
        rule_version varchar(100) NOT NULL,is_enabled boolean NOT NULL DEFAULT true,${audit});
      CREATE UNIQUE INDEX ux_abnormal_judgment_factor ON abnormal_judgment_factors(tenant_id,rule_code) WHERE deleted_at IS NULL;
      CREATE TABLE abnormal_occurrence_stages(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,
        stage_code varchar(80) NOT NULL,stage_name varchar(100) NOT NULL,is_enabled boolean NOT NULL DEFAULT true,
        sort_order integer NOT NULL DEFAULT 0 CHECK(sort_order>=0),remark varchar(4000),${audit});
      CREATE UNIQUE INDEX ux_abnormal_occurrence_stage ON abnormal_occurrence_stages(tenant_id,stage_code) WHERE deleted_at IS NULL;
      CREATE TABLE abnormal_work_calendar(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,
        calendar_date date NOT NULL,is_workday boolean NOT NULL,source varchar(4000) NOT NULL,calendar_version varchar(100) NOT NULL,
        note varchar(4000),${audit},UNIQUE(tenant_id,calendar_date));
      CREATE TABLE abnormal_workflow_roles(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,
        role_code varchar(80) NOT NULL,department_id uuid REFERENCES organization_units(id),user_ids jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(user_ids)='array'),
        is_enabled boolean NOT NULL DEFAULT true,remark varchar(4000),${audit});
      CREATE UNIQUE INDEX ux_abnormal_workflow_role ON abnormal_workflow_roles(tenant_id,role_code) WHERE deleted_at IS NULL;
    `);
    for(const table of ['abnormal_department_responsibility_rules','abnormal_personnel_responsibility_rules','abnormal_judgment_factors','abnormal_occurrence_stages','abnormal_work_calendar','abnormal_workflow_roles'])await r.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;CREATE POLICY tenant_isolation ON ${table} USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true))`);
    const tenants:Array<{tenant_id:string}>=await r.query("SELECT DISTINCT tenant_id FROM users WHERE tenant_id IS NOT NULL AND btrim(tenant_id)<>''");
    for(const row of tenants)await initializeAbnormalExpensePolicy(r,row.tenant_id);
  }
  async down(){throw Error('保留正式制度、组织配置和历史引用；回退应用，不自动删除业务结构。');}
}
