import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Additive V5.1 foundation. No inference of responsibility from legacy participants. */
export class AbnormalResponsibilityHistory1796622000000 implements MigrationInterface {
  name = 'AbnormalResponsibilityHistory1796622000000';
  async up(r: QueryRunner) {
    await r.query(`
      CREATE TABLE abnormal_major_categories (
        id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id varchar(64) NOT NULL,
        code varchar(80) NOT NULL CHECK(code ~ '^[A-Z][A-Z0-9_]{1,79}$'), name varchar(100) NOT NULL,
        UNIQUE(tenant_id,id), UNIQUE(tenant_id,code)
      );
      CREATE TABLE abnormal_responsibility_documents (
        id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id varchar(64) NOT NULL,
        document_no varchar(100) NOT NULL CHECK(btrim(document_no)<>'' AND document_no=btrim(document_no)), category_code varchar(80) NOT NULL,
        category_name varchar(100) NOT NULL, subcategory_names jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(subcategory_names)='array'),
        current_revision integer NOT NULL DEFAULT 1 CHECK(current_revision>0),initiated_on date, confirmed_at timestamptz,
        status varchar(20) NOT NULL CHECK(status IN('CONFIRMED','WITHDRAWN','VOID','PENDING_REVIEW')),
        primary_department_id uuid REFERENCES organization_units(id),
        reason varchar(4000), bearing_amount numeric(18,2) CHECK(bearing_amount>=0),
        confirmation_evidence jsonb NOT NULL,
        created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
        updated_by varchar NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), version integer NOT NULL DEFAULT 1 CHECK(version>0),
        UNIQUE(tenant_id,id), UNIQUE(tenant_id,document_no), FOREIGN KEY(tenant_id,category_code) REFERENCES abnormal_major_categories(tenant_id,code),
        CHECK(status<>'CONFIRMED' OR confirmed_at IS NOT NULL)
      );
      CREATE TABLE abnormal_responsibility_sources (
        id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id varchar(64) NOT NULL,
        source_system varchar(80) NOT NULL, source_document_id varchar(200) NOT NULL,
        document_id uuid NOT NULL, UNIQUE(tenant_id,source_system,source_document_id),
        FOREIGN KEY(tenant_id,document_id) REFERENCES abnormal_responsibility_documents(tenant_id,id)
      );
      CREATE TABLE abnormal_responsibility_facts (
        id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id varchar(64) NOT NULL, document_id uuid NOT NULL,
        responsibility_revision integer NOT NULL DEFAULT 1 CHECK(responsibility_revision>0),subject_type varchar(24) NOT NULL CHECK(subject_type IN('DEPARTMENT','PERSONNEL')),
        subject_id uuid NOT NULL, subject_name varchar(500) NOT NULL,
        primary_department_id uuid REFERENCES organization_units(id), secondary_department_id uuid REFERENCES organization_units(id),
        primary_department_name varchar(500), secondary_department_name varchar(500), position_snapshot varchar(200),department_snapshots jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(department_snapshots)='array'),
        confirmation_status varchar(20) NOT NULL CHECK(confirmation_status IN('CONFIRMED','EXCLUDED','SUGGESTED')),
        responsibility_nature varchar(200) NOT NULL, responsibility_facts varchar(4000) NOT NULL,
        cause varchar(4000), corrective_action varchar(4000), corrective_followup varchar(4000),
        rule_evidence jsonb NOT NULL DEFAULT '[]', bearing_ratio numeric(4,1) CHECK(bearing_ratio BETWEEN 0 AND 100),
        bearing_amount numeric(18,2) CHECK(bearing_amount>=0),
        confirmed_by uuid REFERENCES users(id), confirmed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), version integer NOT NULL DEFAULT 1,
        UNIQUE(tenant_id,id), FOREIGN KEY(tenant_id,document_id) REFERENCES abnormal_responsibility_documents(tenant_id,id),
        CHECK(confirmation_status<>'CONFIRMED' OR (confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)),
        CHECK(subject_type<>'DEPARTMENT' OR COALESCE(subject_id=primary_department_id,false) OR COALESCE(subject_id=secondary_department_id,false))
      );
      CREATE INDEX ix_abnormal_responsibility_subject ON abnormal_responsibility_facts(tenant_id,subject_type,subject_id,document_id) WHERE confirmation_status='CONFIRMED';
      CREATE INDEX ix_abnormal_responsibility_primary ON abnormal_responsibility_facts(tenant_id,primary_department_id,document_id) WHERE confirmation_status='CONFIRMED' AND subject_type='DEPARTMENT';
      CREATE INDEX ix_abnormal_responsibility_document ON abnormal_responsibility_facts(tenant_id,document_id);
      CREATE INDEX ix_abnormal_responsibility_category ON abnormal_responsibility_documents(tenant_id,category_code,id) WHERE status='CONFIRMED';
      CREATE TABLE abnormal_responsibility_coverage (
        tenant_id varchar(64) PRIMARY KEY, status varchar(12) NOT NULL CHECK(status IN('COMPLETE','PARTIAL','UNKNOWN')),
        sources jsonb NOT NULL DEFAULT '[]', verified_from date, verified_through timestamptz,
        unresolved_records integer CHECK(unresolved_records>=0), note varchar(4000) NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    for (const table of ['abnormal_major_categories','abnormal_responsibility_documents','abnormal_responsibility_sources','abnormal_responsibility_facts','abnormal_responsibility_coverage']) {
      await r.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
        CREATE POLICY tenant_isolation ON ${table} USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true))`);
    }
    // Catalog identity is explicit initialization, never a runtime name-matching rule.
    const categories = [['PROCESS_REPLENISHMENT','内部制程不良补料'],['OBSOLETE_MATERIAL','呆滞物料报废'],['POWDER_SCRAP','粉末报废'],['ABNORMAL_LABOR','异常工时'],['DESIGN_CHANGE','设变费用'],['EXTRA_LOGISTICS','额外运杂费']];
    const tenants: Array<{tenant_id:string}> = await r.query("SELECT DISTINCT tenant_id FROM users WHERE tenant_id IS NOT NULL AND btrim(tenant_id)<>''");
    for (const {tenant_id} of tenants) {
      await r.query("SELECT set_config('app.tenant_id',$1,true)",[tenant_id]);
      for (const [code,name] of categories) await r.query('INSERT INTO abnormal_major_categories(tenant_id,code,name) VALUES($1,$2,$3) ON CONFLICT(tenant_id,code) DO NOTHING',[tenant_id,code,name]);
      await r.query("INSERT INTO abnormal_responsibility_coverage(tenant_id,status,note) VALUES($1,'UNKNOWN','旧版责任事实、人员ID及历史部门归属尚未完整核验；不表示没有历史责任。') ON CONFLICT DO NOTHING",[tenant_id]);
    }
  }
  async down() { throw new Error('责任历史是保留业务事实；回退应用时保留结构、来源映射和审计。'); }
}
