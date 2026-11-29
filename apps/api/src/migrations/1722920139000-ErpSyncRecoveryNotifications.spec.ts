import { ErpSyncRecoveryNotifications1722920139000 } from "./1722920139000-ErpSyncRecoveryNotifications";

describe("ErpSyncRecoveryNotifications1722920139000", () => {
  it("copies the existing enabled fixed-recipient rule for only the new order failure and recovery events", async () => {
    const query = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ channel: "WECHAT_WORK", resource: "erp-order-sync", recipient_rule: "FIXED_USERS",
      module_code: "data-operations", enabled: true, config: { recipientTargets: [{ type: "USER", userId: "user-1" }] } }]).mockResolvedValue([]);
    await new ErpSyncRecoveryNotifications1722920139000().up({ query } as never);
    const inserts = query.mock.calls.filter(([sql]) => String(sql).includes("INSERT INTO notification_rules"));
    expect(inserts).toHaveLength(2);
    expect(inserts.map(([, parameters]) => parameters)).toEqual(expect.arrayContaining([
      expect.arrayContaining(["erp.order_sync.failed.cui-weijie", "ERP订单同步失败通知崔玮杰", "erp.order_sync.failed", "WECHAT_WORK", "erp-order-sync", "FIXED_USERS", "data-operations", true,
        JSON.stringify({ recipientTargets: [{ type: "USER", userId: "user-1" }] })]),
      expect.arrayContaining(["erp.sync.recovered.cui-weijie", "ERP同步恢复通知崔玮杰", "erp.sync.recovered", "WECHAT_WORK", "erp-order-sync", "FIXED_USERS", "data-operations", true,
        JSON.stringify({ recipientTargets: [{ type: "USER", userId: "user-1" }] })]),
    ]));
    expect(query.mock.calls.some(([sql]) => String(sql).includes("CREATE UNIQUE INDEX") && String(sql).includes("erp.order_sync.failed"))).toBe(true);
  });

  it("fails closed when the existing ERP failure route is missing or not enabled", async () => {
    const missing = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await expect(new ErpSyncRecoveryNotifications1722920139000().up({ query: missing } as never)).rejects.toThrow("必须复用唯一启用");
    const disabled = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ enabled: false, recipient_rule: "FIXED_USERS" }]);
    await expect(new ErpSyncRecoveryNotifications1722920139000().up({ query: disabled } as never)).rejects.toThrow("必须复用唯一启用");
  });

  it("does not overwrite an existing route for either new event type", async () => {
    const query = jest.fn().mockResolvedValue([{ rule_key: "custom-rule" }]);
    await expect(new ErpSyncRecoveryNotifications1722920139000().up({ query } as never)).rejects.toThrow("未覆盖现有配置");
    expect(query).toHaveBeenCalledTimes(1);
  });
});
