import { monthlyBaseValues } from "./master-plan.monthly-base";
import { MasterPlanSyncService } from "./master-plan.sync.service";
import { MASTER_PLAN_RESOURCE_MAP, weeklyAdmissionSql } from "./master-plan.config";
import { ConflictException } from "@nestjs/common";

describe("MasterPlanSyncService execution matrix", () => {
  const activeDefaults = ["cutting", "machining", "bending", "spotWelding", "welding", "woodworking", "grinding", "blank", "surfaceTreatment", "packaging"]
    .map((process_code, index) => ({ process_code, cycle_days: index + 1, default_enabled: true, sequence: index + 1 }));
  const weekly = (manufacturingMethod: string) => ({
    id: "11111111-1111-4111-8111-111111111111", division_id: "22222222-2222-4222-8222-222222222222",
    order_number: "SO-1", item_code: "ITEM-1", item_name: "品项", delivery_number: 1,
    latest_review_due_date: "2026-09-30", planned_quantity: "10", manufacturing_method: manufacturingMethod,
    technical_days: 1, cutting_days: 1, machining_days: 1, bending_days: 1, spot_welding_days: 1,
    welding_days: 1, woodworking_days: 1, grinding_days: 1, surface_treatment_days: 1, packaging_days: 1
  });

  it.each([
    ["自制", true, false], ["中心外购", false, true], ["外协", false, true], ["自制+外协", true, true]
  ])("maps %s to internal route=%s outsourcing=%s without deleting history", async (method, processExpected, outsourcingExpected) => {
    const manager = { query: jest.fn(async (sql: string) => sql.includes("FROM mps_division_process_configs") ? activeDefaults : []) }; const service = new MasterPlanSyncService({} as never);
    await (service as any).ensureExecutionRows(manager, weekly(method), "KAINAN", "33333333-3333-4333-8333-333333333333", "tester", true);
    const sql = manager.query.mock.calls.map(([statement]) => String(statement));
    const processWrites = manager.query.mock.calls.filter(([statement]) => String(statement).startsWith("INSERT INTO mps_weekly_process_plans"));
    expect(processWrites).toHaveLength(processExpected ? 10 : 0);
    expect(sql.some((statement) => statement.startsWith("INSERT INTO mps_outsourcing_reports"))).toBe(outsourcingExpected);
    expect(sql.some((statement) => statement.includes("INSERT INTO mps_process_reports"))).toBe(false);
    expect(sql.some((statement) => /DELETE FROM mps_(weekly_process_plans|outsourcing_reports)/.test(statement))).toBe(false);
    if (!outsourcingExpected) expect(sql.some((statement) => statement.startsWith("UPDATE mps_outsourcing_reports SET execution_enabled=false"))).toBe(true);
  });

  it("does not create internal tasks for center purchased items", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) }; const service = new MasterPlanSyncService({} as never);
    await (service as any).ensureExecutionRows(manager, { ...weekly("中心外购"), latest_review_due_date: null, packaging_days: null }, "KAINAN", "33333333-3333-4333-8333-333333333333", "tester", true);
    const processWrites = manager.query.mock.calls.filter(([statement]) => String(statement).startsWith("INSERT INTO mps_weekly_process_plans"));
    expect(processWrites).toHaveLength(0);
  });

  it("uses the active division defaults even when an item-specific route exists", async () => {
    const manager = { query: jest.fn(async (sql: string) => {
      if (sql.includes("FROM mps_division_process_configs")) return [
        { process_code: "cutting", cycle_days: 5, default_enabled: true, sequence: 7 },
        { process_code: "packaging", cycle_days: 2, default_enabled: false, sequence: 9 }
      ];
      if (sql.includes("FROM mps_item_process_routes")) return [
        { process_code: "packaging", sequence: 1 }, { process_code: "cutting", sequence: 2 }
      ];
      return [];
    }) };
    const service = new MasterPlanSyncService({} as never);
    await expect((service as any).processDefinitions(manager, weekly("自制"), "KAINAN")).resolves.toEqual([
      { code: "cutting", name: "下料", sequence: 7, cycleDays: 5 }
    ]);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).includes("FROM mps_item_process_routes"))).toBe(false);
    await expect((service as any).processDefinitions(manager, weekly("外协"), "KAINAN")).resolves.toEqual([]);
  });

  it("does not initialize an internal route when the division has no enabled defaults", async () => {
    const manager = { query: jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_weekly_plans")) return [weekly("自制")];
      if (sql.startsWith("SELECT\n      EXISTS")) return [{ has_tasks: false, has_reports: false, has_execution: false, was_initialized: false }];
      return [];
    }) };
    const result = await (new MasterPlanSyncService({} as never) as any).ensureExecutionRows(manager, weekly("自制"), "KAINAN", null, "tester", false);
    expect(result).toMatchObject({ initialized: false, taskCount: 0, blocked: true });
    expect(manager.query.mock.calls.some(([sql]) => String(sql).startsWith("INSERT INTO mps_weekly_process_plans"))).toBe(false);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).includes("DIVISION_DEFAULT_PROCESS_CONFIG_MISSING"))).toBe(true);
  });

  it("does not rewrite the process snapshot during refresh", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) }; const service = new MasterPlanSyncService({} as never);
    await (service as any).ensureExecutionRows(manager, weekly("自制"), "KAINAN", "33333333-3333-4333-8333-333333333333", "tester", false);
    const processWrites = manager.query.mock.calls.filter(([statement]) => String(statement).startsWith("INSERT INTO mps_weekly_process_plans"));
    expect(processWrites).toHaveLength(0);
    expect(manager.query.mock.calls.some(([statement]) => String(statement).includes("UPDATE mps_weekly_process_plans SET execution_enabled=false"))).toBe(false);
  });

  it.each(["自制", "自制+外协"])("initializes a never-created empty internal snapshot for %s", async method => {
    const target = weekly(method);
    const manager = { query: jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_weekly_plans")) return [target];
      if (sql.startsWith("SELECT\n      EXISTS")) return [{ has_tasks: false, has_reports: false, was_initialized: false }];
      if (sql.includes("FROM mps_division_process_configs")) return activeDefaults;
      return [];
    }) };
    const service = new MasterPlanSyncService({} as never);
    expect(await (service as any).ensureExecutionRows(manager, target, "KAINAN", null, "tester", false)).toEqual({ initialized: true, taskCount: 10, blocked:false });
    const sql = manager.query.mock.calls.map(([query]) => query);
    expect(sql.filter(query => query.startsWith("INSERT INTO mps_weekly_process_plans"))).toHaveLength(10);
    expect(sql.some(query => query.includes("FOR UPDATE"))).toBe(true);
    expect(sql.some(query => query.includes("process_config_confirmed"))).toBe(true);
    expect(sql.some(query => query.includes("INSERT INTO mps_process_reports"))).toBe(false);
  });

  it.each(["has_tasks", "has_reports", "was_initialized"])("never fills an empty-looking snapshot guarded by %s", async flag => {
    const target = weekly("自制");
    const manager = { query: jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_weekly_plans")) return [target];
      if (sql.startsWith("SELECT\n      EXISTS")) return [{ has_tasks: false, has_reports: false, was_initialized: false, [flag]: true }];
      return [];
    }) };
    const service = new MasterPlanSyncService({} as never);
    expect(await (service as any).ensureExecutionRows(manager, target, "KAINAN", null, "tester", false)).toEqual({ initialized: false, taskCount: 0, blocked:false });
    expect(manager.query.mock.calls.some(([sql]) => sql.startsWith("INSERT INTO mps_weekly_process_plans"))).toBe(false);
  });

  it("blocks only an uninitialized execution snapshot with protected production facts",async()=>{
    const query=jest.fn().mockResolvedValue([]),manager={query};
    const service=new MasterPlanSyncService({} as never);
    const result=await (service as any).ensureExecutionRows(manager,{...weekly("自制"),has_process_snapshot:false,has_process_execution:true,has_execution:true},"KAINAN",null,"tester",true);
    expect(result).toEqual({initialized:false,taskCount:0,blocked:true,protected:true});
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0]![0])).toContain("PROCESS_SNAPSHOT_PROTECTED");
    expect(query.mock.calls.some(([sql])=>String(sql).startsWith("INSERT INTO mps_weekly_process_plans"))).toBe(false);
    expect(query.mock.calls.some(([sql])=>String(sql).startsWith("INSERT INTO mps_process_reports"))).toBe(false);
  });

  it("initializes a missing internal process snapshot when inbound is the only protected fact", async () => {
    const target = { ...weekly("自制+外协"), lifecycle_status: "LEGACY_RETAINED", has_process_snapshot: false, has_execution: true, has_process_execution: false };
    const manager = { query: jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_weekly_plans")) return [target];
      if (sql.startsWith("SELECT\n      EXISTS")) return [{ has_tasks: false, has_reports: false, has_process_execution: false, was_initialized: false }];
      if (sql.includes("FROM mps_division_process_configs")) return activeDefaults;
      return [];
    }) };
    const service = new MasterPlanSyncService({} as never);
    const result = await (service as any).ensureExecutionRows(manager, {
      ...target
    }, "KAINAN", null, "tester", false);
    expect(result).toEqual({ initialized: true, taskCount: 10, blocked: false });
    expect(manager.query.mock.calls.filter(([sql]) => String(sql).startsWith("INSERT INTO mps_weekly_process_plans"))).toHaveLength(10);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).includes("PROCESS_SNAPSHOT_PROTECTED"))).toBe(false);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).startsWith("INSERT INTO mps_process_reports"))).toBe(false);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).includes("FOR UPDATE"))).toBe(true);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).includes("FROM mps_weekly_plans AS mps_weekly_plans"))).toBe(true);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).includes("AS was_initialized\n      FROM mps_weekly_plans AS mps_weekly_plans"))).toBe(true);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).includes("set_config('app.mps_inbound_only_snapshot_init','1',true)"))).toBe(true);
  });

  it("keeps the durable report lock even when no tasks or reports remain", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) };
    await (new MasterPlanSyncService({} as never) as any).ensureExecutionRows(manager,
      { ...weekly("自制"), process_config_locked_at: "2026-11-01" }, "KAINAN", null, "tester", false);
    expect(manager.query.mock.calls.some(([sql]) => String(sql).startsWith("INSERT INTO mps_weekly_process_plans"))).toBe(false);
  });

  it("recalculates only snapshot due dates from the latest review date, including locked plans", async () => {
    const manager = { query: jest.fn(async (sql: string, _params?: unknown[]) => {
      void _params;
      return String(sql).startsWith("SELECT id,process_code,process_name,sequence,cycle_days,due_date") ? [
      { id: "task-1", process_code: "cutting", process_name: "下料", sequence: 1, cycle_days: 2, due_date: "2026-09-26" },
      { id: "task-2", process_code: "packaging", process_name: "包装", sequence: 2, cycle_days: 1, due_date: "2026-09-30" }
      ] : [];
    }) };
    const service = new MasterPlanSyncService({} as never);
    await (service as any).recalculateSnapshotDueDates(manager, { ...weekly("自制"), latest_review_due_date: "2026-10-01" }, "KAINAN", "tester");
    const calls = manager.query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params }));
    expect(calls.map((call) => call.sql).filter((sql) => sql.startsWith("UPDATE mps_weekly_process_plans"))).toHaveLength(2);
    expect(calls.find((call) => call.sql.startsWith("UPDATE mps_weekly_process_plans"))?.params?.[2]).toBe("2026-09-30");
    expect(calls.some((call) => call.sql.includes("set_config('app.mps_process_config_write_mode','RECALCULATE_DATES'"))).toBe(true);
    expect(calls.filter((call) => call.sql.startsWith("UPDATE mps_weekly_process_plans")).every((call) => call.sql.includes("SET due_date=") && !/cycle_days=|sequence=|process_code=/.test(call.sql))).toBe(true);
  });

  it("summarizes batch preview update/skip counts and main process differences", async () => {
    const service = new MasterPlanSyncService({} as never);
    const actor = {} as never;
    jest.spyOn(service as any, "assertProcessConfigAccess").mockReturnValue(undefined);
    const readyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"; const lockedId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    jest.spyOn(service, "previewWeeklyProcessConfig").mockImplementation(async (weeklyPlanId: string) => weeklyPlanId === lockedId
      ? { weeklyPlanId, canConfirm: false, locked: true, changes: { added: [], removed: [], changed: [] } } as never
      : { weeklyPlanId, expectedVersion: 1, previewHash: "a".repeat(64), canConfirm: true, locked: false,
          changes: { added: [{ processCode: "cutting", processName: "下料" }], removed: [], changed: [] } } as never);
    const result = await service.previewWeeklyProcessConfigBatch([readyId, lockedId], actor);
    expect(result).toMatchObject({ total: 2, updateCount: 1, skipCount: 1, skipReasons: { locked: 1 }, mainDifferences: [{ processCode: "cutting", processName: "下料", added: 1, removed: 0, changed: 0 }] });
  });

  it("recalculates completion from the latest weekly quantity and selected tasks only", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) };
    const service = new MasterPlanSyncService({} as never);
    await (service as any).rollupWeeklyProcesses(manager, "11111111-1111-4111-8111-111111111111", "KAINAN", "tester");
    const sql = String(manager.query.mock.calls[0]![0]);
    expect(sql).toContain("sum(r.production_quantity)");
    expect(sql).toContain("cumulative_reported>=planned_quantity");
    expect(sql).toContain("p.execution_enabled=true");
    expect(sql).toContain("w.manufacturing_method IN ('自制','自制+外协')");
  });

  it("refreshes only the requested weekly-plan id through the public execution entrypoint", async () => {
    const target = weekly("自制+外协");
    const query = jest.fn(async (statement: string, params?: unknown[]) => String(statement).includes("SELECT w.*,c.")
      ? String(params?.[1]) === target.id ? [target] : []
      : []);
    const manager = { query };
    const service = new MasterPlanSyncService({} as never);

    await expect(service.refreshWeeklyExecution(manager as never, target.id, "KAINAN", "33333333-3333-4333-8333-333333333333", "tester")).resolves.toBe(true);
    await expect(service.refreshWeeklyExecution(manager as never, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "KAINAN", "33333333-3333-4333-8333-333333333333", "tester")).resolves.toBe(false);
    const processWrites = query.mock.calls.filter(([statement]) => String(statement).startsWith("INSERT INTO mps_weekly_process_plans"));
    expect(processWrites).toHaveLength(0);
  });

  it("creates and updates weekly rows only by stable base-plan identity and admission", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) };
    const dataSource = { transaction: jest.fn(async (work: (value: typeof manager) => Promise<unknown>) => work(manager)) };
    const service = new MasterPlanSyncService(dataSource as never);
    await (service as any).baseToWeekly("KAINAN", "33333333-3333-4333-8333-333333333333", "tester");
    const statements = manager.query.mock.calls.map(([statement]) => String(statement));
    expect(statements[0]).toContain("set_config('app.tenant_id'");
    const sql = statements.filter(statement => !statement.includes("set_config('app.tenant_id'") && !statement.includes("lifecycle_rows") && !statement.includes('FROM pg_attribute'));
    const upsert=sql.find(statement=>statement.includes("INSERT INTO mps_weekly_plans"))!;
    expect(upsert).toContain("ON CONFLICT ON CONSTRAINT uq_mps_weekly_base");
    expect(upsert).not.toContain("division_id=excluded.division_id");
    expect(upsert).toContain("mps_weekly_plans.division_id IS NOT DISTINCT FROM excluded.division_id");
    expect(upsert).toContain("order_number=excluded.order_number");
    expect(upsert).toContain("item_code=excluded.item_code");
    expect(upsert).toContain("delivery_number=excluded.delivery_number");
    expect(sql[0]).toContain(weeklyAdmissionSql(MASTER_PLAN_RESOURCE_MAP.get("mps-base-plans")!, "base"));
    expect(sql.join(" ")).not.toContain("SET base_plan_id=NULL");
    expect(sql.join(" ")).not.toContain("ON CONFLICT(tenant_id,order_number,item_code,delivery_number)");
    expect(sql.some((statement) => statement.includes("DELETE FROM mps_weekly_plans"))).toBe(false);
  });

  it("KN-MPS-SYNC-001：执行副作用范围共用业务准入，并按 tenant+base_plan_id 关联 base", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) };
    const dataSource = { transaction: jest.fn(async (work: (value: typeof manager) => Promise<unknown>) => work(manager)) };
    const service = new MasterPlanSyncService(dataSource as never);
    await (service as any).baseToWeekly("KAINAN", "33333333-3333-4333-8333-333333333333", "tester");
    const statements = manager.query.mock.calls.map(([statement]) => String(statement));
    const upsert = statements.find((statement) => statement.includes("INSERT INTO mps_weekly_plans"))!;
    const scope = statements.find((statement) => statement.includes("SELECT w.*,c."))!;
    const admission = weeklyAdmissionSql(MASTER_PLAN_RESOURCE_MAP.get("mps-base-plans")!, "base");

    /* 唯一权威业务准入：保留真实暂停/取消、数量、重复身份和路线保护；来源状态及月度关联不作前提。 */
    expect(upsert).toContain(admission);
    expect(scope).toContain(admission);
    for (const statement of [upsert,scope]) {
      expect(statement).toContain("WITH blocked_monthly AS MATERIALIZED");
      expect(statement).toContain("FROM blocked_monthly");
      expect(statement).toContain("WHERE tenant_id=$1");
    }
    expect(scope).toContain("'ON_HOLD' THEN '基础计划已暂停'");
    expect(scope).toContain("'CANCELLED' THEN '基础计划已取消'");
    expect(scope).toContain("base.planned_quantity<0");
    expect(scope).toContain("route.default_enabled=true");
    expect(scope).not.toContain("lifecycle_month");
    expect(scope).not.toContain("月度来源历史状态待核实");
    /* 工序任务始终按稳定周计划ID关联；业务订单键仅用于识别真实重复计划或对应需求的暂停/取消。 */
    expect(scope).toContain("JOIN mps_base_plans base ON base.tenant_id=w.tenant_id AND base.id=w.base_plan_id");
    const scopeWhere = scope.slice(scope.indexOf("WHERE w.tenant_id=$1 AND ($2::uuid[] IS NULL OR base.id=ANY($2::uuid[]))"));
    expect(scopeWhere).toContain("base.order_number,base.item_code,COALESCE(base.division_id::text,'')");
    expect(scopeWhere).toContain("SELECT order_number,item_code,COALESCE(division_id::text,'') FROM blocked_monthly");
    expect(scopeWhere).toContain("IN (SELECT id::text FROM blocked_monthly)");
    expect(scopeWhere).not.toContain("monthly_plan_id IS NULL");
    /* 越界反模式：不得再出现「只按 tenant 全表扫描周计划」（缺 base 关联/admission 的旧查询）。 */
    expect(scope).not.toMatch(/FROM mps_weekly_plans w LEFT JOIN mps_process_cycles/);
    expect(scope).not.toMatch(/WHERE w\.tenant_id=\$1$/);
  });

  it("KN-MPS-SYNC-001：执行范围不依赖 INSERT ... RETURNING，工序周期变化时 admitted weekly 仍被重算", async () => {
    const admitted = { ...weekly("自制"), id: "aaaaaaaa-1111-4111-8111-111111111111" };
    /* 主投影 upsert 返回空（weekly 业务主字段无变化 → RETURNING=0），但 scope 查询独立返回 admitted weekly。 */
    const query = jest.fn(async (statement: string) => (String(statement).includes("SELECT w.*,c.") ? [admitted] : []));
    const dataSource = { transaction: async (work: (value: { query: typeof query }) => unknown) => work({ query }) };
    const service = new MasterPlanSyncService(dataSource as never);

    await (service as any).baseToWeekly("KAINAN", "33333333-3333-4333-8333-333333333333", "tester");
    const calls = query.mock.calls.map(([statement]) => String(statement));
    /* 存量周计划不再由同步改写工艺快照；只有技术周期继续自动刷新。 */
    expect(calls.some((statement) => statement.startsWith("INSERT INTO mps_weekly_process_plans"))).toBe(false);
    expect(calls.some((statement) => statement.startsWith("UPDATE mps_weekly_plans SET technical_cycle_days="))).toBe(true);
  });

  it("KN-MPS-SYNC-001：历史未准入 weekly 不在执行范围内时零写入（不得刷新工序/占位/报工）", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const dataSource = { transaction: async (work: (value: { query: typeof query }) => unknown) => work({ query }) };
    const service = new MasterPlanSyncService(dataSource as never);

    await (service as any).baseToWeekly("KAINAN", "33333333-3333-4333-8333-333333333333", "tester");
    const calls = query.mock.calls.map(([statement]) => String(statement));
    expect(calls.some((statement) => statement.startsWith("INSERT INTO mps_weekly_process_plans"))).toBe(false);
    expect(calls.some((statement) => statement.startsWith("UPDATE mps_weekly_process_plans SET execution_enabled=false"))).toBe(false);
    expect(calls.some((statement) => statement.startsWith("INSERT INTO mps_technical_reports"))).toBe(false);
    expect(calls.some((statement) => statement.startsWith("INSERT INTO mps_material_reports"))).toBe(false);
    expect(calls.some((statement) => statement.startsWith("INSERT INTO mps_outsourcing_reports"))).toBe(false);
    expect(calls.some((statement) => statement.startsWith("UPDATE mps_outsourcing_reports SET execution_enabled=false"))).toBe(false);
    expect(calls.some((statement) => statement.startsWith("UPDATE mps_process_reports"))).toBe(false);
    expect(calls.some((statement) => statement.includes("DELETE FROM mps_"))).toBe(false);
  });

  it("KN-MPS-INIT-001：base-to-weekly 只处理满足准入的基础计划，缺评审交期的历史 base 永不进入生成/更新集合", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) };
    const dataSource = { transaction: jest.fn(async (work: (value: typeof manager) => Promise<unknown>) => work(manager)) };
    const service = new MasterPlanSyncService(dataSource as never);
    await (service as any).baseToWeekly("KAINAN", "33333333-3333-4333-8333-333333333333", "tester");
    const insert = manager.query.mock.calls.map(([statement]) => String(statement)).find((statement) => statement.includes("INSERT INTO mps_weekly_plans"))!;
    const protectedRows = manager.query.mock.calls.map(([statement]) => String(statement)).find((statement) => statement.includes("SELECT base.id AS base_plan_id,weekly.id AS weekly_plan_id"))!;

    /* 准入谓词继续强制要求评审交期（历史初始化 base 为 NULL → 永远不满足）。 */
    expect(insert).toContain("NULLIF(btrim(base.latest_review_due_date::text),'') IS NOT NULL");
    expect(insert).toContain("NULLIF(btrim(base.product_attribute::text),'') IS NOT NULL");
    expect(insert).toContain("NULLIF(btrim(base.surface_nature::text),'') IS NOT NULL");
    expect(insert).toContain("NULLIF(btrim(base.manufacturing_method::text),'') IS NOT NULL");
    /* 即使发生冲突，也必须“确有差异”才更新，避免无意义重写历史行。 */
    expect(insert).toContain("ON CONFLICT ON CONSTRAINT uq_mps_weekly_base DO UPDATE SET");
    expect(insert).toContain("IS DISTINCT FROM");
    /* 仍然按 base_plan_id 一对一，不会新增第二条 weekly（唯一约束保证 1:1）。 */
    expect(insert).toContain("LEFT JOIN mps_weekly_plans weekly ON weekly.tenant_id=base.tenant_id AND weekly.base_plan_id=base.id");
    expect(protectedRows).toContain("mps_weekly_has_execution(weekly.tenant_id,weekly.id)");
    expect(protectedRows).toContain("mps_process_reports r WHERE r.tenant_id=weekly.tenant_id AND r.weekly_plan_id=weekly.id");
    expect(protectedRows).toContain("IS DISTINCT FROM (base.division_id,base.order_number,base.item_code,base.delivery_number,");
  });

  it("never copies an illegal dictionary value from the base plan into the weekly plan", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) };
    const dataSource = { transaction: jest.fn(async (work: (value: typeof manager) => Promise<unknown>) => work(manager)) };
    const service = new MasterPlanSyncService(dataSource as never);
    await (service as any).baseToWeekly("KAINAN", "33333333-3333-4333-8333-333333333333", "tester");
    const insert = manager.query.mock.calls.map(([statement]) => String(statement)).find((statement) => statement.includes("INSERT INTO mps_weekly_plans"))!;

    expect(insert).toContain("WHEN base.product_attribute::text IN ('五金','木作','亚克力','五金+木作','其他','五金+亚克力','塑料') THEN base.product_attribute::text ELSE weekly.product_attribute END");
    expect(insert).toContain("WHEN base.surface_nature::text IN ('烤漆','电镀','热转印','毛坯','其他') THEN base.surface_nature::text ELSE weekly.surface_nature END");
    expect(insert).toContain("WHEN base.manufacturing_method::text IN ('自制','中心外购','外协','自制+外协') THEN base.manufacturing_method::text ELSE weekly.manufacturing_method END");
    expect(insert).toContain("LEFT JOIN mps_weekly_plans weekly ON weekly.tenant_id=base.tenant_id AND weekly.base_plan_id=base.id");
    expect(insert).toContain("ON CONFLICT ON CONSTRAINT uq_mps_weekly_base DO UPDATE");
    expect(insert).toContain("WHERE base.tenant_id=$1");
  });

  it("never copies an illegal dictionary value from the monthly plan into the base plan", () => {
    const values = monthlyBaseValues({ required_quantity: "10", product_attribute: "错误属性", surface_nature: "错误表面", manufacturing_method: "错误方式", model_age: "错误新旧款" });
    expect(values).not.toHaveProperty("product_attribute");
    expect(values).not.toHaveProperty("surface_nature");
    expect(values).not.toHaveProperty("manufacturing_method");
    expect(values).not.toHaveProperty("model_age");
  });

  it("uses weekly-plan identity for every generated child and keeps manual execution fields", async () => {
    const manager = { query: jest.fn(async (sql: string) => sql.includes("FROM mps_division_process_configs") ? activeDefaults : []) }; const service = new MasterPlanSyncService({} as never);
    await (service as any).ensureExecutionRows(manager, weekly("自制+外协"), "KAINAN", "33333333-3333-4333-8333-333333333333", "tester", true);
    const statements = manager.query.mock.calls.map(([statement]) => String(statement));
    const process = statements.find((sql) => sql.startsWith("INSERT INTO mps_weekly_process_plans"))!;
    const technical = statements.find((sql) => sql.startsWith("INSERT INTO mps_technical_reports"))!;
    const materials = statements.filter((sql) => sql.startsWith("INSERT INTO mps_material_reports"));
    const outsourcing = statements.find((sql) => sql.startsWith("INSERT INTO mps_outsourcing_reports"))!;
    expect(process).toContain("ON CONFLICT(tenant_id,weekly_plan_id,process_code)");
    expect(technical).toContain("ON CONFLICT(tenant_id,weekly_plan_id)");
    expect(materials).toHaveLength(2);
    expect(materials.every((sql) => sql.includes("ON CONFLICT(tenant_id,weekly_plan_id,material_name)"))).toBe(true);
    expect(outsourcing).toContain("ON CONFLICT(tenant_id,weekly_plan_id)");
    expect(process).toContain("ON CONFLICT(tenant_id,weekly_plan_id,process_code) DO NOTHING");
    expect(technical.split("DO UPDATE SET")[1]).not.toMatch(/drawing_due_date=|status=|exception_text=|responsible_user_id=|drawing_refs=/);
    expect(materials.every((sql) => !/received=|actual_inbound_date=|exception_text=/.test(sql.split("DO UPDATE SET")[1]!))).toBe(true);
    expect(outsourcing.split("DO UPDATE SET")[1]).not.toMatch(/purchase_order_number=|supplier_id=|outsourcing_method=|actual_inbound_date=|status=|exception_text=/);
  });

  it("never updates existing report context or audit metadata and never creates fake reports", async () => {
    const manager = { query: jest.fn().mockResolvedValue([]) }; const service = new MasterPlanSyncService({} as never);
    await (service as any).ensureExecutionRows(manager, weekly("自制"), "KAINAN", "33333333-3333-4333-8333-333333333333", "tester");
    const sql = manager.query.mock.calls.map(([statement]) => String(statement));
    expect(sql.some((statement) => statement.startsWith("UPDATE mps_process_reports"))).toBe(false);
    expect(sql.some((statement) => statement.includes("INSERT INTO mps_process_reports"))).toBe(false);
  });

  it("keeps the existing outbox entrypoint and delegates tenant-scoped consumption to the shared runner", async () => {
    const service = new MasterPlanSyncService({} as never);
    const process = jest.spyOn((service as any).runner, "processAvailableTenants").mockResolvedValue(3);
    expect(await service.processOutbox()).toBe(3);
    expect(process).toHaveBeenCalledWith();
  });
});

describe("existing allocation plan scheduler", () => {
  it("continues other due tasks and the outbox after one scheduled failure", async () => {
    const service = new MasterPlanSyncService({} as never);
    jest.spyOn((service as any).runner,"dueConfigurations").mockResolvedValue([{sync_key:"plan-projections"},{sync_key:"execution-rollup"}]);
    const run = jest.spyOn(service as any,"runInternal").mockRejectedValueOnce(new Error("synthetic failure"))
      .mockResolvedValueOnce({syncKey:"execution-rollup",count:0,repeated:false,metrics:null,status:"SUCCESS"});
    const process = jest.spyOn(service,"processOutbox").mockResolvedValue(0);
    await service.runDue(); expect(run).toHaveBeenCalledTimes(2); expect(process).toHaveBeenCalledTimes(1);
  });
  it.each(["BLOCKED", "SKIPPED", "DISABLED"])("never exposes %s as a successful manual-sync response", async status => {
    const service = new MasterPlanSyncService({} as never);
    jest.spyOn(service,"run").mockResolvedValue({syncKey:"plan-projections",count:2,repeated:false,metrics:null,status} as never);
    await expect(service.manual("plan-projections",{tenantId:"KAINAN",userId:null,username:"tester",permissions:["*"],tableDataScopes:[],requestId:"synthetic",source:"web"}))
      .rejects.toThrow(`同步未完整完成（${status}）`);
  });
  it.each(["SCHEDULED", "EVENT", "RECONCILIATION", "MANUAL"])("delegates %s with the unchanged idempotency key and scope", async runType => {
    const service = new MasterPlanSyncService({} as never);
    const run = jest.spyOn((service as any).runner, "run").mockResolvedValue({count:2,status:"SUCCESS"});
    await expect(service.run("KAINAN","plan-projections",runType as never,null,"tester","synthetic-key")).resolves.toMatchObject({count:2,status:"SUCCESS"});
    expect(run).toHaveBeenCalledWith("KAINAN","plan-projections",runType,null,"tester","synthetic-key",null,[],false);
  });
  it("preserves the same busy conflict at the service boundary", async () => {
    const service = new MasterPlanSyncService({} as never);
    jest.spyOn((service as any).runner,"run").mockRejectedValue(new ConflictException("该同步任务正在运行"));
    await expect(service.run("KAINAN","execution-rollup","EVENT",null,"tester")).rejects.toThrow("该同步任务正在运行");
  });
});
