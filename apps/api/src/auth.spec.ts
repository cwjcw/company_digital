import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { AuthService } from "./auth";
import { AuditLog, PasswordResetRequest, RefreshToken, User } from "./entities";

function queryBuilder(result: unknown[]) {
  return {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(result)
  };
}

describe("AuthService dynamic organization roles", () => {
  function setup(enabled = true, administratorGrant: { systemAdmin: boolean; moduleCodes: string[] } | null = null, presetGroup?: Record<string, any>) {
    const user = {
      id: "user-1", username: "member", displayName: "部门成员", enabled,
      departmentPaths: [["凯南", "营销中心", "业务部"]], division: null, mustChangePassword: false
    };
    const users = { findOneBy: jest.fn().mockResolvedValue(user) };
    const userRoles = { findBy: jest.fn().mockResolvedValue([]) };
    const roleQuery = jest.fn()
      .mockReturnValueOnce(queryBuilder(presetGroup ? [presetGroup] : []))
      .mockReturnValueOnce(queryBuilder([{ id: "role-organization", name: "营销角色" }]));
    const roles = { createQueryBuilder: roleQuery };
    const permissions = { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder(presetGroup ? [{ roleId: presetGroup.id, resource: presetGroup.permissionGroupResource, fieldKey: "*", read: true, export: false }] : [{ resource: "orders", fieldKey: "*", read: true }])) };
    const scopes = { createQueryBuilder: jest.fn().mockReturnValue(queryBuilder([])) };
    const organizationScopes = { find: jest.fn().mockResolvedValue([{ roleId: "role-organization", organizationUnitId: "marketing" }]) };
    const permissionGroupSubjects = { find: jest.fn().mockResolvedValue(presetGroup ? [{ roleId: presetGroup.id, subjectType: "USER", subjectId: "user-1" }] : []) };
    const organizationUnits = { find: jest.fn().mockResolvedValue([
      { id: "company", name: "凯南", parentId: null },
      { id: "marketing", name: "营销中心", parentId: "company" },
      { id: "sales", name: "业务部", parentId: "marketing" }
    ]) };
    const administratorGrants = { findOneBy: jest.fn().mockResolvedValue(administratorGrant) };
    const refreshTokens = { save: jest.fn().mockResolvedValue({}) };
    const jwt = {
      signAsync: jest.fn().mockResolvedValueOnce("short-access-token").mockResolvedValueOnce("refresh-token"),
      decode: jest.fn().mockReturnValue({ exp: Math.floor(Date.now() / 1000) + 3600 })
    };
    const service = new AuthService(
      users as never, userRoles as never, roles as never, permissions as never, scopes as never,
      organizationScopes as never, permissionGroupSubjects as never, organizationUnits as never,
      administratorGrants as never, refreshTokens as never, {} as never, {} as never, {} as never, jwt as never
    );
    return { service, user, jwt, refreshTokens, permissions };
  }

  it("grants a role from the user's current department without a static user-role row", async () => {
    const claims = await setup().service.claimsForEnabledUser("user-1");
    expect(claims.roles).toEqual(["营销角色"]);
    expect(claims.permissions).toContain("orders:*:read");
  });

  it('enables abnormal expense test mode only for the exact configured system administrator',async()=>{
    const oldMode=process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED,oldUsername=process.env.ADMIN_USERNAME;
    process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED='true';process.env.ADMIN_USERNAME='member';
    try{
      const admin=await setup(true,{systemAdmin:true,moduleCodes:[]}).service.claimsForEnabledUser('user-1');
      expect(admin.abnormalExpenseTestMode).toBe(true);
      process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED='false';
      const disabled=await setup(true,{systemAdmin:true,moduleCodes:[]}).service.claimsForEnabledUser('user-1');
      process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED='true';
      process.env.ADMIN_USERNAME='Member';
      const mismatch=await setup(true,{systemAdmin:true,moduleCodes:[]}).service.claimsForEnabledUser('user-1');
      expect(mismatch.abnormalExpenseTestMode).toBe(false);
      expect(disabled.abnormalExpenseTestMode).toBe(false);
      const nonAdmin=await setup(true,{systemAdmin:false,moduleCodes:['abnormal-expense']}).service.claimsForEnabledUser('user-1');
      process.env.ADMIN_USERNAME='member';
      const unprivileged=await setup(true,null).service.claimsForEnabledUser('user-1');
      expect(nonAdmin.abnormalExpenseTestMode).toBe(false);
      expect(unprivileged.abnormalExpenseTestMode).toBe(false);
    }finally{
      if(oldMode===undefined)delete process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED;else process.env.KDOS_ABNORMAL_TEST_MODE_ENABLED=oldMode;
      if(oldUsername===undefined)delete process.env.ADMIN_USERNAME;else process.env.ADMIN_USERNAME=oldUsername;
    }
  });

  it("filters legacy readonly edits without removing inherited operation grants", async () => {
    const h=setup();h.permissions.createQueryBuilder.mockReturnValue(queryBuilder([
      {roleId:'group-four',resource:'mps-base-plans',fieldKey:'*',read:true,create:false,update:true},
      {roleId:'other-role',resource:'mps-base-plans',fieldKey:'*',read:true,create:true},
      {roleId:'group-four',resource:'mps-base-plans',fieldKey:'deliveryNumber',read:true,update:true},
      {roleId:'group-four',resource:'mps-base-plans',fieldKey:'plannedQuantity',read:true,update:true}
    ]));
    const claims=await h.service.claimsForEnabledUser('user-1');
    expect(claims.permissions).toContain('mps-base-plans:*:create');
    expect(claims.permissions).toContain('mps-base-plans:*:update');
    expect(claims.permissions).toContain('mps-base-plans:deliveryNumber:read');
    expect(claims.permissions).not.toContain('mps-base-plans:deliveryNumber:update');
    expect(claims.permissions).toContain('mps-base-plans:plannedQuantity:update');
  });

  it("derives read-only BOM report export for existing VIEW_ALL preset groups", async () => {
    const group = { id: "bom-view-all", permissionGroupResource: "rd-order-bom-report", permissionGroupType: "VIEW_ALL", permissionGroupScope: "ALL", permissionGroupConditionMatch: "ALL", permissionGroupDataRules: [] };
    const claims = await setup(true, null, group).service.claimsForEnabledUser("user-1");
    expect(claims.permissions).toContain("rd-order-bom-report:*:read");
    expect(claims.permissions).toContain("rd-order-bom-report:*:export");
    expect(claims.permissions).not.toContain("rd-order-bom-report:*:update");
    expect(claims.tableDataScopes).toEqual(expect.arrayContaining([expect.objectContaining({ resource: "rd-order-bom-report", scope: "ALL", actions: expect.arrayContaining(["read", "export"]) })]));
  });

  it("grants the existing RD module administrator the report update action without changing ordinary groups", async () => {
    const claims = await setup(true, { systemAdmin: false, moduleCodes: ["rd"] }).service.claimsForEnabledUser("user-1");
    expect(claims.moduleAdminCodes).toContain("rd");
    expect(claims.permissions).toContain("rd-order-bom-report:*:update");
    expect(claims.tableDataScopes).toEqual(expect.arrayContaining([expect.objectContaining({ resource: "rd-order-bom-report", scope: "ALL", actions: expect.arrayContaining(["update"]) })]));
  });

  it("rejects a departed or disabled user before reusing token claims", async () => {
    await expect(setup(false).service.claimsForEnabledUser("user-1")).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("does not revive retired planning resources for an old module grant", async () => {
    const claims = await setup(true, { systemAdmin: false, moduleCodes: ["planning"] }).service.claimsForEnabledUser("user-1");
    expect(claims.isSystemAdmin).toBe(false);
    expect(claims.moduleAdminCodes).toEqual(["planning"]);
    expect(claims.permissions).not.toContain("monthly-plan:*:update");
    expect(claims.permissions).not.toContain("planning.admin.manage");
    expect(claims.permissions).not.toContain("business-customer-mapping:*:update");
    expect(claims.permissions).not.toContain("*");
  });
  it('preserves workflow administration on migrated basics without granting the new abnormal workflow or history',async()=>{
    const claims=await setup(true,{systemAdmin:false,moduleCodes:['workflow']}).service.claimsForEnabledUser('user-1');
    for(const resource of ['incident-severity-levels','abnormal-expense-categories','abnormal-cost-orders','abnormal-cost-bearing-rules']){expect(claims.permissions).toContain(`${resource}:*:read`);expect(claims.tableDataScopes).toEqual(expect.arrayContaining([expect.objectContaining({resource,scope:'ALL',groupId:'module-admin:workflow'})]));}
    for(const resource of ['extra-logistics-expenses','abnormal-department-responsibility-rules','abnormal-responsibility-history'])expect(claims.permissions).not.toContain(`${resource}:*:read`);
  });
  it('projects a retained category-name field grant onto the same stable major-category code field',async()=>{
    const {service,permissions}=setup();permissions.createQueryBuilder.mockReturnValue(queryBuilder([{resource:'abnormal-expense-categories',fieldKey:'major_category',read:true,update:true}]));
    const claims=await service.claimsForEnabledUser('user-1');expect(claims.permissions).toEqual(expect.arrayContaining(['abnormal-expense-categories:major_category_code:read','abnormal-expense-categories:major_category_code:update']));
    expect(claims.permissions).not.toContain('abnormal-expense-categories:*:read');expect(claims.permissions).not.toContain('*');
  });

  it("keeps the bearer token small and returns authorization only in the session body", async () => {
    const { service, user, jwt, refreshTokens } = setup(true, { systemAdmin: false, moduleCodes: ["planning"] });
    const result = await (service as any).issueTokens(user);
    expect(result.accessToken).toBe("short-access-token");
    expect(result.user.permissions).not.toContain("monthly-plan:*:update");
    expect(jwt.signAsync.mock.calls[0]![0]).toEqual({
      sub: "user-1", type: "access", jti: expect.any(String)
    });
    expect(jwt.signAsync.mock.calls[0]![0]).not.toHaveProperty("permissions");
    expect(jwt.signAsync.mock.calls[0]![0]).not.toHaveProperty("tableDataScopes");
    expect(refreshTokens.save).toHaveBeenCalledTimes(1);
  });
});

describe("AuthService password rules", () => {
  function setupTransactionalAuth(user: Record<string, any>, latestReset: Record<string, any> | null = null) {
    const userQuery = { setLock: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), andWhere: jest.fn().mockReturnThis(), getOne: jest.fn().mockResolvedValue(user) };
    const userRepository = { createQueryBuilder: jest.fn().mockReturnValue(userQuery) };
    const latestQuery = { where: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(), getOne: jest.fn().mockResolvedValue(latestReset) };
    const resetRepository = { createQueryBuilder: jest.fn().mockReturnValue(latestQuery), save: jest.fn(async (value) => ({ id: "reset-1", createdAt: new Date(), ...value })) };
    const refreshUpdate = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({}) };
    const refreshRepository = { createQueryBuilder: jest.fn().mockReturnValue(refreshUpdate) };
    const manager = {
      getRepository: jest.fn((entity) => entity === User ? userRepository : entity === PasswordResetRequest ? resetRepository : entity === RefreshToken ? refreshRepository : {}),
      save: jest.fn(async (_entity, value) => value)
    };
    const users = { manager: { transaction: jest.fn(async (callback: (value: typeof manager) => unknown) => callback(manager)) } };
    const mail = { sendTemporaryPassword: jest.fn().mockResolvedValue(undefined) };
    const service = new AuthService(
      users as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, {} as never, mail as never, {} as never
    );
    return { service, users, userQuery, resetRepository, refreshUpdate, manager, mail };
  }

  it("requires an account before querying users or sending mail", async () => {
    const users = { manager: { transaction: jest.fn() } };
    const mail = { sendTemporaryPassword: jest.fn() };
    const service = new AuthService(
      users as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, {} as never, mail as never, {} as never
    );
    await expect(service.requestPasswordReset("", "user@example.com", "127.0.0.1", "request-1")).rejects.toBeInstanceOf(BadRequestException);
    expect(users.manager.transaction).not.toHaveBeenCalled();
    expect(mail.sendTemporaryPassword).not.toHaveBeenCalled();
  });

  it("rejects a new password that is the same as the current password before storing anything", async () => {
    const user = { id: "user-1", username: "member", displayName: "测试用户", passwordHash: await bcrypt.hash("Current123", 4), mustChangePassword: false };
    const { service, manager } = setupTransactionalAuth(user);
    await expect(service.changePassword("user-1", "Current123", "Current123", "user@example.com")).rejects.toBeInstanceOf(BadRequestException);
    expect(manager.save).not.toHaveBeenCalled();
  });

  it("requires and stores the latest recovery email when an authenticated user changes password", async () => {
    const user = {
      id: "user-1", username: "member", displayName: "测试用户", email: "old@example.com",
      passwordHash: await bcrypt.hash("Current123", 4), mustChangePassword: true,
      passwordResetFailures: 10, passwordResetLockedAt: new Date(), version: 3
    };
    const { service, manager, refreshUpdate } = setupTransactionalAuth(user);
    jest.spyOn(service as any, "issueTokens").mockResolvedValue({ accessToken: "access", refreshToken: "refresh", user: {} });
    await expect(service.changePassword("user-1", "Current123", "NextPassword456", " NEW@example.com ")).resolves.toMatchObject({ accessToken: "access" });
    expect(user.email).toBe("new@example.com");
    expect(user.passwordResetFailures).toBe(0);
    expect(user.passwordResetLockedAt).toBeNull();
    expect(user.mustChangePassword).toBe(false);
    expect(refreshUpdate.execute).toHaveBeenCalled();
    expect(manager.save).toHaveBeenCalledWith(AuditLog, expect.objectContaining({
      action: "password.changed",
      beforeJson: { recoveryEmail: "ol***@example.com" },
      afterJson: expect.objectContaining({ recoveryEmail: "ne***@example.com", passwordResetLockCleared: true })
    }));
  });

  it("sends an exact 8-character compliant password and stores only bcrypt hashes", async () => {
    const currentPasswordHash = await bcrypt.hash("Current123", 4);
    const user = { id: "user-1", username: "member", displayName: "测试用户", enabled: true, email: "user@example.com", passwordHash: currentPasswordHash, mustChangePassword: false, passwordResetFailures: 3, passwordResetLockedAt: null, version: 2 };
    const { service, userQuery, resetRepository, manager, mail } = setupTransactionalAuth(user);
    await expect(service.requestPasswordReset(" member ", "USER@example.com", "127.0.0.1", "request-1"))
      .resolves.toMatchObject({ status: "ok", email: "us***@example.com", temporaryPasswordLength: 8, mustChangePassword: true });
    const mailedPassword = mail.sendTemporaryPassword.mock.calls[0]![2];
    expect(mailedPassword).toMatch(/^(?=.{8}$)(?=.*[A-Za-z])(?=.*\d)\S+$/);
    expect(userQuery.andWhere).toHaveBeenCalledWith("user.username = :username", { username: "member" });
    expect(await bcrypt.compare(mailedPassword, user.passwordHash)).toBe(true);
    expect(user.passwordHash).not.toBe(mailedPassword);
    expect(user.mustChangePassword).toBe(true);
    expect(user.passwordResetFailures).toBe(0);
    expect(user.passwordResetLockedAt).toBeNull();
    const resetRecord = resetRepository.save.mock.calls[0]![0];
    expect(resetRecord.codeHash).not.toBe(mailedPassword);
    expect(await bcrypt.compare(mailedPassword, resetRecord.codeHash)).toBe(true);
    expect(manager.save).toHaveBeenCalledWith(AuditLog, expect.objectContaining({
      action: "password_reset.temporary_password_sent",
      afterJson: expect.objectContaining({ temporaryPasswordLength: 8, mustChangePassword: true, refreshTokensRevoked: true })
    }));
  });

  it("counts a wrong recovery email and reports the remaining attempts", async () => {
    const user = {
      id: "user-1", username: "member", displayName: "测试用户", enabled: true, email: "correct@example.com",
      passwordHash: await bcrypt.hash("Current123", 4), passwordResetFailures: 3, passwordResetLockedAt: null, version: 1
    };
    const { service, manager, mail } = setupTransactionalAuth(user);
    await expect(service.requestPasswordReset("member", "wrong@example.com", "127.0.0.1", "request-2"))
      .rejects.toThrow("邮箱与账号不一致，还剩 6 次尝试");
    expect(user.passwordResetFailures).toBe(4);
    expect(user.passwordResetLockedAt).toBeNull();
    expect(mail.sendTemporaryPassword).not.toHaveBeenCalled();
    expect(manager.save).toHaveBeenCalledWith(AuditLog, expect.objectContaining({
      action: "password_reset.email_verification_failed",
      afterJson: expect.objectContaining({ failedAttempts: 4, remainingAttempts: 6, locked: false })
    }));
  });

  it("counts an invalid email format and reports the remaining attempts", async () => {
    const user = {
      id: "user-1", username: "member", displayName: "测试用户", enabled: true, email: "correct@example.com",
      passwordHash: await bcrypt.hash("Current123", 4), passwordResetFailures: 0, passwordResetLockedAt: null, version: 1
    };
    const { service, mail } = setupTransactionalAuth(user);
    await expect(service.requestPasswordReset("member", "not-an-email", "127.0.0.1", "request-invalid-format"))
      .rejects.toThrow("邮箱格式无效，还剩 9 次尝试");
    expect(user.passwordResetFailures).toBe(1);
    expect(mail.sendTemporaryPassword).not.toHaveBeenCalled();
  });

  it("locks password reset on the tenth wrong email and keeps the lock for later attempts", async () => {
    const user = {
      id: "user-1", username: "member", displayName: "测试用户", enabled: true, email: "correct@example.com",
      passwordHash: await bcrypt.hash("Current123", 4), passwordResetFailures: 9, passwordResetLockedAt: null, version: 1
    };
    const { service, mail } = setupTransactionalAuth(user);
    await expect(service.requestPasswordReset("member", "wrong@example.com", "127.0.0.1", "request-3"))
      .rejects.toThrow("邮箱验证已连续错误 10 次");
    expect(user.passwordResetFailures).toBe(10);
    expect(user.passwordResetLockedAt).toBeInstanceOf(Date);
    await expect(service.requestPasswordReset("member", "correct@example.com", "127.0.0.1", "request-4"))
      .rejects.toThrow("该账号找回密码功能已锁定");
    expect(mail.sendTemporaryPassword).not.toHaveBeenCalled();
  });
});

describe("AuthService portal module preferences", () => {
  function setup() {
    const user = { id: "user-1", username: "member", displayName: "测试用户", enabled: true, portalModuleOrder: ["planning"], version: 2 };
    const users: any = { findOneBy: jest.fn().mockResolvedValue(user), save: jest.fn(async (value: unknown) => value) };
    const audits = { save: jest.fn().mockResolvedValue({}) };
    const service = new AuthService(
      users as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, audits as never, {} as never, {} as never
    );
    return { service, user, users, audits };
  }

  it("stores a normalized order for only the current user and audits the preference change", async () => {
    const { service, user, users, audits } = setup();
    await expect(service.updatePortalModuleOrder("user-1", ["profile", "planning", "profile"], "request-1"))
      .resolves.toMatchObject({ order: ["profile", "planning", "cockpit", "project-task", "data", "finance", "marketing", "hr", "workflow", "abnormal-expense", "rd", "knowledge", "system"] });
    expect(user.portalModuleOrder.slice(0, 2)).toEqual(["profile", "planning"]);
    expect(users.save).toHaveBeenCalledWith(user);
    expect(audits.save).toHaveBeenCalledWith(expect.objectContaining({ actorId: "user-1", action: "portal.module_order.updated", requestId: "request-1" }));
  });

  it("accepts existing RD/Knowledge and new Finance module IDs", async () => {
    const { service } = setup();
    const result = await service.updatePortalModuleOrder("user-1", ["knowledge", "rd", "finance"], "knowledge-order");
    expect(result.order.slice(0, 3)).toEqual(["knowledge", "rd", "finance"]);
    expect(new Set(result.order).size).toBe(result.order.length);
  });

  it("rejects unknown module identifiers", async () => {
    await expect(setup().service.updatePortalModuleOrder("user-1", ["planning", "unknown"], "request-2")).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe("AuthService table preferences", () => {
  function setup(tenantId = process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN") {
    const user = { id: "user-1", username: "member", displayName: "测试用户", enabled: true, tenantId, tablePreferences: {}, version: 1 };
    const users: any = { findOneBy: jest.fn().mockResolvedValue(user), save: jest.fn(async (value: unknown) => value) };
    const audits = { save: jest.fn().mockResolvedValue({}) };
    const query = { setLock: jest.fn(), where: jest.fn(), andWhere: jest.fn(), getOne: jest.fn().mockResolvedValue(user) };
    query.setLock.mockReturnValue(query); query.where.mockReturnValue(query); query.andWhere.mockReturnValue(query);
    const manager: any = { getRepository: jest.fn(() => ({ createQueryBuilder: jest.fn(() => query) })), save: jest.fn(async (_entity: unknown, value: unknown) => value) };
    users.manager = { transaction: jest.fn(async (run: (transactionManager: any) => unknown) => run(manager)) };
    const service = new AuthService(
      users as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, audits as never, {} as never, {} as never
    );
    return { service, user, users, audits, manager };
  }

  it("persists independent resource/view/type configurations on the authenticated user's tenant record", async () => {
    const { service, user, users, audits, manager } = setup();
    const display = { version: 1, visibleFieldKeys: ["orderNo"], orderedFieldKeys: ["orderNo"], columnWidths: { orderNo: 160 }, pinnedFieldKeys: [] };
    const print = { version: 1, columnKeys: ["orderNo"], widths: { orderNo: 30 }, paperSize: "A4", orientation: "portrait", widthMode: "fit" };
    await expect(service.saveTablePreference("user-1", "mps-weekly-plans", "PENDING", "DISPLAY", display, "req-display"))
      .resolves.toMatchObject({ config: display, reset: false });
    await service.saveTablePreference("user-1", "mps-weekly-plans", "PENDING", "PRINT", print, "req-print");
    await service.saveTablePreference("user-1", "mps-weekly-plans", "ACTUAL", "DISPLAY", { version: 1, visibleFieldKeys: ["itemCode"], orderedFieldKeys: ["itemCode"], columnWidths: {}, pinnedFieldKeys: [] }, "req-actual");
    await expect(service.saveTablePreference("user-1", "mps-weekly-plans", "PENDING", "DISPLAY", { version: 1, visibleFieldKeys: [], orderedFieldKeys: [], columnWidths: {}, pinnedFieldKeys: [] }, "req-migrate", true))
      .resolves.toMatchObject({ config: display, migrated: false });
    await expect(service.getTablePreference("user-1", "mps-weekly-plans", "PENDING", "DISPLAY"))
      .resolves.toEqual({ config: display });
    await expect(service.getTablePreference("user-1", "mps-weekly-plans", "PENDING", "PRINT"))
      .resolves.toEqual({ config: print });
    expect(Object.keys(user.tablePreferences!)).toHaveLength(3);
    expect(users.manager.transaction).toHaveBeenCalledTimes(4);
    expect(manager.save).toHaveBeenCalledTimes(6);
    expect(manager.save).toHaveBeenCalledWith(AuditLog, expect.objectContaining({ tenantId: user.tenantId, actorId: user.id, action: "table.preference.saved" }));
    expect(audits.save).not.toHaveBeenCalled();
  });

  it("removes only the requested preference on reset and rejects invalid resource/type/size or tenant", async () => {
    const { service, user, manager } = setup();
    user.tablePreferences = { [JSON.stringify(["mps-weekly-plans", "", "DISPLAY"])]: { version: 1, visibleFieldKeys: ["orderNo"], orderedFieldKeys: ["orderNo"], columnWidths: {}, pinnedFieldKeys: [] } };
    await expect(service.saveTablePreference("user-1", "mps-weekly-plans", undefined, "DISPLAY", null, "req-reset"))
      .resolves.toMatchObject({ config: null, reset: true });
    expect(user.tablePreferences).toEqual({});
    await expect(service.getTablePreference("user-1", "not-a-resource", undefined, "DISPLAY")).rejects.toThrow(/资源/);
    await expect(service.getTablePreference("user-1", "mps-weekly-plans", undefined, "LOCAL")).rejects.toThrow(/类型/);
    await expect(service.saveTablePreference("user-1", "mps-weekly-plans", undefined, "DISPLAY", { data: "x".repeat(65 * 1024) }, "req-large"))
      .rejects.toThrow(/过大/);
    await expect(setup("OTHER_TENANT").service.getTablePreference("user-1", "mps-weekly-plans", undefined, "DISPLAY"))
      .rejects.toThrow(/租户/);
    expect(manager.save).toHaveBeenCalledTimes(2);
  });
});
