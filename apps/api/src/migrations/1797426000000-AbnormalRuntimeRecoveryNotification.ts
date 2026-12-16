import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Copy the currently configured failure route for recovery messages. This
 * never invents recipients or overwrites a route edited after it is seeded. */
export class AbnormalRuntimeRecoveryNotification1797426000000 implements MigrationInterface {
  name='AbnormalRuntimeRecoveryNotification1797426000000';
  async up(r:QueryRunner):Promise<void>{
    await r.query(`WITH inserted AS (
      INSERT INTO notification_rules(tenant_id,rule_key,name,event_type,channel,resource,recipient_rule,module_code,enabled,config)
      SELECT tenant_id,'abnormal.expense.runtime_recovered.operations','额外运杂费运行恢复通知','abnormal.expense.runtime_recovered','WECHAT_WORK','extra-logistics-expenses','FIXED_USERS','abnormal-expense',enabled,
        jsonb_build_object('recipientTargets',config->'recipientTargets','runtimeSeedSourceRuleId',id)
      FROM notification_rules WHERE rule_key='abnormal.expense.runtime_failed.operations' AND event_type='abnormal.expense.runtime_failed' AND channel='WECHAT_WORK' AND recipient_rule='FIXED_USERS'
        AND jsonb_typeof(config->'recipientTargets')='array' AND config->'recipientTargets'<>'[]'::jsonb
      ON CONFLICT(tenant_id,rule_key) DO NOTHING RETURNING id,tenant_id,config
    ) INSERT INTO audit_logs(tenant_id,resource,record_id,action,after_json,request_id,source)
      SELECT tenant_id,'notification-rules',id::text,'abnormal.runtime.recovery_rule_seeded',jsonb_build_object('ruleKey','abnormal.expense.runtime_recovered.operations','sourceRuleId',config->'runtimeSeedSourceRuleId','executionSource','system'),'migration:1797426000000','api' FROM inserted`);
  }
  async down(r:QueryRunner):Promise<void>{
    await r.query("DELETE FROM notification_rules WHERE rule_key='abnormal.expense.runtime_recovered.operations' AND version=1 AND config ? 'runtimeSeedSourceRuleId'");
  }
}
