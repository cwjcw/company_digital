import type { MigrationInterface, QueryRunner } from "typeorm";

export class OrganizationGovernance1797292800000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(`
      ALTER TABLE organization_units
        ADD COLUMN additional_approval_user_ids uuid[] NOT NULL DEFAULT '{}',
        ADD COLUMN wecom_synced_at timestamptz,
        ADD COLUMN direct_active_count integer CHECK (direct_active_count >= 0),
        ADD COLUMN subtree_active_count integer CHECK (subtree_active_count >= 0);

      CREATE TABLE wecom_department_memberships (
        department_id uuid NOT NULL REFERENCES organization_units(id),
        wechat_user_id varchar NOT NULL REFERENCES contacts(wechat_user_id),
        employed boolean NOT NULL,
        PRIMARY KEY (department_id, wechat_user_id)
      );

      CREATE TABLE wecom_organization_sync_runs (
        id uuid PRIMARY KEY DEFAULT uuidv7(),
        tenant_id varchar(64) NOT NULL,
        trigger varchar NOT NULL CHECK (trigger IN ('AUTOMATIC', 'MANUAL')),
        actor_id uuid REFERENCES users(id),
        started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        finished_at timestamptz,
        status varchar NOT NULL CHECK (status IN ('RUNNING', 'SUCCEEDED', 'SUCCEEDED_WITH_WARNINGS', 'FAILED', 'SKIPPED')),
        metrics jsonb,
        error_message text
      );
      CREATE INDEX ON wecom_organization_sync_runs (tenant_id, started_at DESC, id);
      CREATE INDEX ON wecom_organization_sync_runs (tenant_id, finished_at DESC) WHERE status IN ('SUCCEEDED', 'SUCCEEDED_WITH_WARNINGS');

      CREATE VIEW organization_governance AS
      WITH RECURSIVE tree AS (
        SELECT id, name::text AS path_label, 0::integer AS business_level, ARRAY[id] AS lineage
        FROM organization_units WHERE wechat_department_id = '1' AND parent_id IS NULL
        UNION ALL
        SELECT child.id, tree.path_label || ' / ' || child.name, tree.business_level + 1, tree.lineage || child.id
        FROM organization_units child JOIN tree ON tree.id = child.parent_id
        WHERE NOT child.id = ANY(tree.lineage)
      )
      SELECT unit.*, tree.business_level, tree.path_label, parent.name AS parent_name
      FROM organization_units unit LEFT JOIN tree ON tree.id = unit.id
      LEFT JOIN organization_units parent ON parent.id = unit.parent_id;
    `);
    await r.query(`
      WITH inserted AS (
        INSERT INTO notification_rules(tenant_id,rule_key,name,event_type,channel,resource,recipient_rule,module_code,enabled,config)
        SELECT tenant_id,'wecom.organization.sync_issue.operations','组织架构同步异常','wecom.organization.sync_issue',
          'WECHAT_WORK','organization','FIXED_USERS','system',enabled,
          jsonb_build_object('recipientTargets',config->'recipientTargets','organizationSeedSourceRuleId',id)
        FROM notification_rules WHERE rule_key='abnormal.expense.runtime_failed.operations' AND recipient_rule='FIXED_USERS'
          AND channel='WECHAT_WORK' AND jsonb_typeof(config->'recipientTargets')='array' AND config->'recipientTargets'<>'[]'::jsonb
        ON CONFLICT(tenant_id,rule_key) DO NOTHING RETURNING id,tenant_id,config
      )
      INSERT INTO audit_logs(tenant_id,resource,record_id,action,after_json,request_id,source)
        SELECT tenant_id,'notification-rules',id::text,'wecom.organization.alert_rule_seeded',
          jsonb_build_object('sourceRuleId',config->'organizationSeedSourceRuleId'),'migration:1797292800000','api' FROM inserted
    `);
  }

  async down(r: QueryRunner) {
    await r.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM organization_units WHERE cardinality(additional_approval_user_ids)>0)
          OR EXISTS (SELECT 1 FROM wecom_organization_sync_runs) THEN
          RAISE EXCEPTION 'Revert application code with the schema retained to preserve approvers and synchronization history';
        END IF;
      END $$;
      DELETE FROM notification_rules WHERE rule_key='wecom.organization.sync_issue.operations' AND version=1
        AND config ? 'organizationSeedSourceRuleId';
      DROP VIEW organization_governance;
      DROP TABLE wecom_organization_sync_runs, wecom_department_memberships;
      ALTER TABLE organization_units DROP COLUMN additional_approval_user_ids, DROP COLUMN wecom_synced_at,
        DROP COLUMN direct_active_count, DROP COLUMN subtree_active_count;
    `);
  }
}
