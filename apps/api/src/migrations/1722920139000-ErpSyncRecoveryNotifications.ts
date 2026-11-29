import type { MigrationInterface, QueryRunner } from "typeorm";

/** Route detailed ERP order-sync failure and recovery events through the existing recipient and dispatcher. */
export class ErpSyncRecoveryNotifications1722920139000 implements MigrationInterface {
  name = "ErpSyncRecoveryNotifications1722920139000";

  async up(queryRunner: QueryRunner): Promise<void> {
    const existingEvents = await queryRunner.query(`SELECT rule_key FROM notification_rules
      WHERE tenant_id='KAINAN' AND event_type IN ('erp.order_sync.failed','erp.sync.recovered')`);
    if (existingEvents.length) throw new Error("ERP订单失败/恢复通知规则已存在，需先人工核对路由，Migration未覆盖现有配置");
    const rules = await queryRunner.query(`SELECT channel,resource,recipient_rule,module_code,enabled,config
      FROM notification_rules WHERE tenant_id='KAINAN' AND event_type='erp.sync.failed'
        AND rule_key='erp.sync.failed.cui-weijie'`);
    if (rules.length !== 1 || rules[0].enabled !== true || rules[0].recipient_rule !== "FIXED_USERS") {
      throw new Error("ERP恢复通知必须复用唯一启用的失败通知接收人规则");
    }
    for (const event of [
      { ruleKey: "erp.order_sync.failed.cui-weijie", eventType: "erp.order_sync.failed", name: "ERP订单同步失败通知崔玮杰" },
      { ruleKey: "erp.sync.recovered.cui-weijie", eventType: "erp.sync.recovered", name: "ERP同步恢复通知崔玮杰" },
    ]) {
      await queryRunner.query(`INSERT INTO notification_rules(
          tenant_id,rule_key,name,event_type,channel,resource,recipient_rule,module_code,enabled,config,created_by,updated_by
        ) VALUES('KAINAN',$1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,NULL,NULL)`,
        [event.ruleKey,event.name,event.eventType,rules[0].channel,rules[0].resource,
          rules[0].recipient_rule,rules[0].module_code,rules[0].enabled,JSON.stringify(rules[0].config)]);
    }
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS ux_notification_erp_order_sync_failure_rule
      ON notification_rules(tenant_id,event_type) WHERE event_type='erp.order_sync.failed'`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS ux_notification_erp_sync_recovered_rule
      ON notification_rules(tenant_id,event_type) WHERE event_type='erp.sync.recovered'`);
  }

  async down(): Promise<void> {
    throw new Error("Forward-only: preserve ERP notification routing and already-created outbox events");
  }
}
