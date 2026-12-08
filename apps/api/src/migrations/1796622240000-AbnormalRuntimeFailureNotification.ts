import type { MigrationInterface, QueryRunner } from 'typeorm';
/** Reuse the configured operations recipients; never invent a new employee,
 * replace an existing rule, grant permissions, or activate a scheduler. */
export class AbnormalRuntimeFailureNotification1796622240000 implements MigrationInterface {
  name='AbnormalRuntimeFailureNotification1796622240000';
  async up(r:QueryRunner):Promise<void>{
    await r.query("CREATE INDEX IF NOT EXISTS ix_extra_logistics_runtime_ledger ON audit_logs(tenant_id,record_id,action) WHERE resource='extra-logistics-runtime'");
    await r.query(`WITH inserted AS (
      INSERT INTO notification_rules(tenant_id,rule_key,name,event_type,channel,resource,recipient_rule,module_code,enabled,config)
      SELECT tenant_id,'abnormal.expense.runtime_failed.operations','额外运杂费运行故障通知','abnormal.expense.runtime_failed','WECHAT_WORK','extra-logistics-expenses','FIXED_USERS','abnormal-expense',enabled,
        jsonb_build_object('recipientTargets',config->'recipientTargets','runtimeSeedSourceRuleId',id)
      FROM notification_rules WHERE rule_key='erp.sync.failed.cui-weijie' AND event_type='erp.sync.failed' AND channel='WECHAT_WORK' AND recipient_rule='FIXED_USERS'
        AND jsonb_typeof(config->'recipientTargets')='array' AND config->'recipientTargets'<>'[]'::jsonb
      ON CONFLICT(tenant_id,rule_key) DO NOTHING RETURNING id,tenant_id,config
    ) INSERT INTO audit_logs(tenant_id,resource,record_id,action,after_json,request_id,source)
      SELECT tenant_id,'notification-rules',id::text,'abnormal.runtime.failure_rule_seeded',jsonb_build_object('ruleKey','abnormal.expense.runtime_failed.operations','sourceRuleId',config->'runtimeSeedSourceRuleId','executionSource','system'),'migration:1796622240000','api' FROM inserted`);
  }
  async down(r:QueryRunner):Promise<void>{
    await r.query('DROP INDEX IF EXISTS ix_extra_logistics_runtime_ledger');
    await r.query("DELETE FROM notification_rules WHERE rule_key='abnormal.expense.runtime_failed.operations' AND version=1 AND config ? 'runtimeSeedSourceRuleId'");
  }
}
