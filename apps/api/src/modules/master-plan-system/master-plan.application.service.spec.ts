import { MasterPlanApplicationService } from "./master-plan.application.service";

const actor = { tenantId: "KAINAN", userId: "11111111-1111-4111-8111-111111111111", username: "tester", permissions: ["*"], isSystemAdmin: true, moduleAdminCodes: [], tableDataScopes: [], requestId: "request-import", source: "web" as const };

describe("MasterPlanApplicationService order allocation deletion", () => {
  const id = "22222222-2222-4222-8222-222222222222";
  const allocation = { id, tenant_id: "KAINAN", version: 4, order_number: "SO-1", item_code: "ITEM-1", archived_at: null, created_by: actor.userId };
  const permittedActor = { ...actor, isSystemAdmin: false, permissions: ["mps-order-allocations:*:delete"], tableDataScopes: [{ resource: "mps-order-allocations", scope: "ALL", actions: ["delete"] }] };

  it("archives an allocation with tenant/scope/version checks, audit and durable projection reconciliation", async () => {
    const archived = { ...allocation, archived_at: new Date("2026-11-02T04:00:00.000Z"), version: 5 };
    const query = jest.fn(async (...args: [string, unknown[]?]) => {
      const [sql] = args;
      if (sql.startsWith("SELECT * FROM mps_order_allocations")) return [allocation];
      if (sql.startsWith("UPDATE mps_order_allocations SET archived_at")) return [archived];
      return [];
    });
    const manager = { query };
    const sync = { processOutbox: jest.fn().mockResolvedValue(undefined) };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager) } as never, sync as never);

    await expect(service.remove("mps-order-allocations", id, 4, permittedActor)).resolves.toEqual({
      id, deleted: true, archived: true,
      reconciliation: { status: "PENDING", message: "订单分配已保存，集团/月度计划正在生成，请稍后刷新查看。" }
    });
    expect(query.mock.calls.find(([sql]) => String(sql).startsWith("SELECT * FROM mps_order_allocations"))?.[0]).toContain("tenant_id=$1 AND id=$2::uuid AND archived_at IS NULL FOR UPDATE");
    expect(query.mock.calls.some(([sql]) => String(sql).startsWith("UPDATE mps_order_allocations SET archived_at=now()"))).toBe(true);
    expect(query.mock.calls.some(([sql]) => String(sql).startsWith("DELETE FROM mps_order_allocations"))).toBe(false);
    expect(query.mock.calls.some(([sql, params]) => String(sql).startsWith("INSERT INTO audit_logs") && (params as unknown[])[4] === "mps-order-allocations.archived")).toBe(true);
    expect(query.mock.calls.some(([sql, params]) => String(sql).includes("INSERT INTO mps_reconciliation_outbox") && (params as unknown[])[3] === "plan-projections")).toBe(true);
  });

  it("rejects users without allocation delete permission before querying the record", async () => {
    const transaction = jest.fn();
    const service = new MasterPlanApplicationService({ transaction } as never, { processOutbox: jest.fn() } as never);
    await expect(service.remove("mps-order-allocations", id, 4, { ...permittedActor, permissions: [] })).rejects.toThrow("当前权限组没有该表删除权限");
    expect(transaction).not.toHaveBeenCalled();
  });

  it("rejects allocation deletion outside the authorized data scope without archiving", async () => {
    const query = jest.fn(async (...args: [string, unknown[]?]) => args[0].startsWith("SELECT * FROM mps_order_allocations") ? [allocation] : []);
    const manager = { query };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager) } as never, { processOutbox: jest.fn() } as never);
    await expect(service.remove("mps-order-allocations", id, 4, { ...permittedActor, tableDataScopes: [] })).rejects.toThrow("当前数据范围不允许删除该记录");
    expect(query.mock.calls.some(([sql]) => String(sql).startsWith("UPDATE mps_order_allocations"))).toBe(false);
  });
});

describe("MasterPlanApplicationService allocation division guard", () => {
  const id="22222222-2222-4222-8222-222222222222";
  it("rejects an ordinary PATCH when the allocation division changes",async()=>{
    const current={id,tenant_id:actor.tenantId,version:4,division_id:"33333333-3333-4333-8333-333333333333",order_number:"SO-1",item_code:"ITEM-1",allocated_quantity:"10",order_status:"已审核",archived_at:null,created_by:actor.userId};
    const query=jest.fn(async(sql:string)=>sql.startsWith("SELECT * FROM mps_order_allocations")?[current]:[]);
    const manager={query};const service=new MasterPlanApplicationService({transaction:(work:(m:typeof manager)=>unknown)=>work(manager)} as never,{processOutbox:jest.fn()} as never);
    await expect(service.update("mps-order-allocations",id,{divisionId:"44444444-4444-4444-8444-444444444444",expectedVersion:4},actor)).rejects.toThrow("承接事业部变更必须先预览并使用专用变更操作");
    expect(query.mock.calls.some(([sql])=>String(sql).startsWith("UPDATE mps_order_allocations"))).toBe(false);
  });

  it("rejects batch transfer of allocation divisions",async()=>{
    const service=new MasterPlanApplicationService({transaction:jest.fn()} as never,{processOutbox:jest.fn()} as never);
    await expect(service.batchUpdate("mps-order-allocations",{records:[{id,expectedVersion:4}],fieldKey:"divisionId",value:"44444444-4444-4444-8444-444444444444",idempotencyKey:"55555555-5555-4555-8555-555555555555"},actor)).rejects.toThrow("承接事业部变更必须使用专用预览与确认操作");
  });
});

describe("MasterPlanApplicationService imports", () => {
  it("generates a three-digit delivery code in the backend and rejects manual PATCH", async () => {
    const inserted = { id: "22222222-2222-4222-8222-222222222222", version: 1, order_number: "SO-1", item_code: "ITEM-1", delivery_number: "001" };
    const query = jest.fn(async (sql: string) => {
      if (sql.includes("FROM mps_order_allocations") && sql.includes("allocated_quantity>0")) return [{ id: "33333333-3333-4333-8333-333333333333", division_id: "44444444-4444-4444-8444-444444444444" }];
      if (sql.includes("INSERT INTO mps_delivery_code_counters")) return [{ generated: "1" }];
      if (sql.startsWith("INSERT INTO mps_base_plans")) return [inserted];
      return [];
    });
    const manager = { query }; const dataSource = { transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query };
    const service = new MasterPlanApplicationService(dataSource as never, { processOutbox: jest.fn().mockResolvedValue(undefined) } as never);
    const values = { orderNumber: "SO-1", itemCode: "ITEM-1", latestCustomerDueDate: "2026-10-01", plannedQuantity: 1, latestReviewDueDate: "2026-09-20", productAttribute: "五金", surfaceNature: "烤漆", manufacturingMethod: "自制" };

    await expect(service.create("mps-base-plans", values, actor)).resolves.toEqual(expect.objectContaining({ delivery_number: "001" }));
    expect(query.mock.calls.some(([sql]) => String(sql).includes("FROM mps_order_allocations") && String(sql).includes("order_number=$2 AND item_code=$3"))).toBe(true);
    expect(query.mock.calls.some(([sql]) => String(sql).includes("pg_advisory_xact_lock"))).toBe(true);
    await expect(service.update("mps-base-plans", inserted.id, { deliveryNumber: "002", expectedVersion: 1 }, actor)).rejects.toThrow("字段 deliveryNumber 不允许写入");
  });

  it("allows multiple same-order/item import rows because the server assigns each code", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    const values = { orderNumber: "SO-1", itemCode: "ITEM-1", latestCustomerDueDate: "2026-10-01", plannedQuantity: 1, latestReviewDueDate: "2026-09-20", productAttribute: "五金", surfaceNature: "烤漆", manufacturingMethod: "自制" };
    await expect(service.validateImportUpdates("mps-base-plans", [
      { row: 2, id: null, expectedVersion: null, values },
      { row: 3, id: null, expectedVersion: null, values: { ...values, latestCustomerDueDate: "2026-10-02" } }
    ], actor)).resolves.toEqual([]);
  });

  it.each(["自制", "自制+外协"])("allows report only for a selected internal process route: %s", async (manufacturingMethod) => {
    const weekly = { division_id: "22222222-2222-4222-8222-222222222222", order_number: "SO-1", item_code: "ITEM-1", item_name: "品项", delivery_number: 1, planned_quantity: "10", manufacturing_method: manufacturingMethod };
    const query = jest.fn(async (sql: string) => sql.includes("FROM mps_weekly_plans") || sql.includes("FROM mps_order_allocations") ? [weekly] : [{ id: "task" }]);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    const values: Record<string, unknown> = { weeklyPlanId: "22222222-2222-4222-8222-222222222222", processCode: "cutting" };
    await expect((service as any).fillReportSource((service as any).resource("mps-process-reports"), values, actor.tenantId)).resolves.toBeUndefined();
    expect(values.processName).toBe("下料");
  });

  it.each([["外协", "cutting"], ["中心外购", "packaging"]])("rejects internal process reports for %s", async (manufacturingMethod, processCode) => {
    const weekly = { division_id: "22222222-2222-4222-8222-222222222222", order_number: "SO-1", item_code: "ITEM-1", item_name: "品项", delivery_number: 1, planned_quantity: "10", manufacturing_method: manufacturingMethod };
    const query = jest.fn().mockResolvedValue([weekly]);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    await expect((service as any).fillReportSource((service as any).resource("mps-process-reports"), {
      weeklyPlanId: "22222222-2222-4222-8222-222222222222", processCode
    }, actor.tenantId)).rejects.toThrow("当前生产方式不允许创建该工序任务或工序报工");
  });

  it("rejects reporting a process omitted from the weekly route", async () => {
    const weekly = { division_id: "22222222-2222-4222-8222-222222222222", order_number: "SO-1", item_code: "ITEM-1", item_name: "品项", delivery_number: 1, planned_quantity: "10", manufacturing_method: "自制" };
    const query = jest.fn(async (sql: string) => sql.includes("FROM mps_weekly_plans") ? [weekly] : []);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    await expect((service as any).fillReportSource((service as any).resource("mps-process-reports"), {
      weeklyPlanId: "22222222-2222-4222-8222-222222222222", processCode: "cutting"
    }, actor.tenantId)).rejects.toThrow("该工序未包含在周计划工艺路线中，不能报工");
  });

  it("rejects direct POST and Excel creation of a division weekly plan", async () => {
    const query = jest.fn().mockResolvedValue([]); const manager = { query };
    const service = new MasterPlanApplicationService({ query, manager, transaction: (work: (value: typeof manager) => unknown) => work(manager) } as never, { processOutbox: jest.fn() } as never);
    const values = {
      orderNumber: "SO-1", itemCode: "ITEM-1",
      latestCustomerDueDate: "2026-10-01", latestReviewDueDate: "2026-09-20", plannedQuantity: 1
    };

    await expect(service.create("mps-weekly-plans", values, actor)).rejects.toThrow("事业部周计划只能由事业部基础计划生成。");
    await expect(service.validateImportUpdates("mps-weekly-plans", [
      { row: 2, id: null, expectedVersion: null, values }
    ], actor)).resolves.toEqual([
      { row: 2, reason: "事业部周计划只能由事业部基础计划生成。" }
    ]);
    await expect(service.importUpdates("mps-weekly-plans", [
      { id: null, expectedVersion: null, values }
    ], "weekly-create-file", actor)).rejects.toThrow("事业部周计划只能由事业部基础计划生成。");
    expect(query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO mps_weekly_plans"))).toBe(false);
  });

  it("accepts zero business quantities but still rejects negative values and version zero", async () => {
    const weekly = { division_id: "22222222-2222-4222-8222-222222222222", order_number: "SO-1", item_code: "ITEM-1", item_name: "品项", delivery_number: 0, planned_quantity: 0, manufacturing_method: "自制" };
    const query = jest.fn(async (sql: string) => sql.includes("FROM mps_weekly_plans") || sql.includes("FROM mps_order_allocations") ? [weekly] : [{ id: "task" }]);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    await expect(service.validateImportUpdates("mps-shipping-plans", [{ row: 1, id: null, expectedVersion: null, values: { customerCode: "C1", orderNumber: "SO-1", itemCode: "ITEM-1", itemName: "品项", latestCustomerDueDate: "2026-10-01", plannedQuantity: 0, divisionId: "22222222-2222-4222-8222-222222222222" } }], actor)).resolves.toEqual([]);
    await expect(service.validateImportUpdates("mps-process-reports", [{ row: 2, id: null, expectedVersion: null, values: { weeklyPlanId: "22222222-2222-4222-8222-222222222222", processCode: "cutting", productionDate: "2026-09-15", productionQuantity: 0 } }], actor)).resolves.toEqual([]);
    await expect(service.validateImportUpdates("mps-process-reports", [{ row: 3, id: null, expectedVersion: null, values: { weeklyPlanId: "22222222-2222-4222-8222-222222222222", processCode: "cutting", productionDate: "2026-09-15", productionQuantity: -1 } }], actor)).resolves.toEqual([{ row: 3, reason: "报工数量必须为非负数字" }]);
    await expect(service.validateImportUpdates("mps-process-reports", [{ row: 4, id: "22222222-2222-4222-8222-222222222222", expectedVersion: 0, values: { productionQuantity: 0 } }], actor)).resolves.toEqual([{ row: 4, reason: "版本必须为正整数" }]);
    await expect(service.update("mps-process-cycles", "22222222-2222-4222-8222-222222222222", { itemCode: "ITEM", expectedVersion: 0 }, actor)).rejects.toThrow("expectedVersion 必须是正整数");
  });

  it.each([
    ["customerCode", "客户编码"], ["orderNumber", "订单编号"], ["itemCode", "品项编码"],
    ["latestCustomerDueDate", "最迟客户交期"], ["plannedQuantity", "计划数量"], ["divisionId", "承接事业部"]
  ])("rejects clearing required shipping field %s during import update", async (field, label) => {
    const current = { id: "22222222-2222-4222-8222-222222222222", version: 2, customer_code: "C1", order_number: "SO-1", item_code: "I1", item_name: "品项", delivery_number: 0, latest_customer_due_date: "2026-10-01", planned_quantity: 0, division_id: "33333333-3333-4333-8333-333333333333" };
    const query = jest.fn(async (sql: string) => sql.startsWith("SELECT * FROM mps_shipping_plans") ? [current] : []);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    await expect(service.validateImportUpdates("mps-shipping-plans", [{ row: 38, id: current.id, expectedVersion: 2, values: { [field]: "" } }], actor)).resolves.toEqual([{ row: 38, reason: field === "divisionId" ? "承接事业部只读，请在订单分配表办理事业部变更" : `${label}不能为空` }]);
  });

  it("detects a unique-key conflict from the complete updated record during preview", async () => {
    const current = { id: "22222222-2222-4222-8222-222222222222", version: 2, customer_code: "C1", order_number: "SO-1", item_code: "I1", item_name: "品项", delivery_number: 0, latest_customer_due_date: "2026-10-01", planned_quantity: 0, division_id: "33333333-3333-4333-8333-333333333333" };
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_shipping_plans")) return [current];
      if (sql.startsWith("SELECT id FROM mps_shipping_plans")) return [{ id: "44444444-4444-4444-8444-444444444444" }];
      return [];
    });
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    await expect(service.validateImportUpdates("mps-shipping-plans", [{ row: 51, id: current.id, expectedVersion: 2, values: { orderNumber: "SO-2" } }], actor)).resolves.toEqual([{ row: 51, reason: "修改后的业务唯一键与现有记录重复" }]);
  });

  it("applies the outsourcing received-date rule during preview", async () => {
    const current = { id: "22222222-2222-4222-8222-222222222222", version: 2, received: false, actual_inbound_date: null };
    const query = jest.fn(async (sql: string) => sql.startsWith("SELECT * FROM mps_outsourcing_reports") ? [current] : []);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    await expect(service.validateImportUpdates("mps-outsourcing-reports", [{ row: 5, id: current.id, expectedVersion: 2, values: { received: true } }], actor)).resolves.toEqual([{ row: 5, reason: "标记外协已入库时必须填写实际入库日期" }]);
  });

  it("allows a non-system administrator with explicit permissions to update system settings", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const current = { id, version: 3, value_json: "old", created_by: actor.userId };
    const updated = { ...current, version: 4, value_json: "new" };
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_system_settings")) return [current];
      if (sql.startsWith("UPDATE mps_system_settings")) return [[updated], 1];
      return [];
    });
    const manager = { query }; const dataSource = { transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query };
    const service = new MasterPlanApplicationService(dataSource as never, { processOutbox: jest.fn().mockResolvedValue(undefined) } as never);
    const permitted = { ...actor, isSystemAdmin: false, permissions: ["mps-system-settings:*:update", "mps-system-settings:valueJson:update"], tableDataScopes: [{ resource: "mps-system-settings", scope: "ALL" as const, actions: ["update"] }] };
    await expect(service.update("mps-system-settings", id, { valueJson: "new", expectedVersion: 3 }, permitted)).resolves.toEqual({ id, version: 4, values: { valueJson: "new" } });
    await expect(service.update("mps-system-settings", id, { valueJson: "new", expectedVersion: 3 }, { ...permitted, permissions: [] })).rejects.toThrow("当前权限组没有该表修改权限");
  });

  it.each([
    ["23505", "相同业务唯一键"], ["23503", "关联的上游记录"], ["23514", "业务约束"], ["23502", "不能为空"],
    ["22003", "数值超出"], ["22001", "文本内容超过"], ["22P02", "字段类型或日期格式"], ["22007", "字段类型或日期格式"]
  ])("translates PostgreSQL error %s into a business message", async (code, expected) => {
    const service = new MasterPlanApplicationService({} as never, {} as never) as any;
    await expect(service.translateDatabaseError(async () => { throw { code, column: "planned_quantity" }; })).rejects.toThrow(expected);
  });
  it("enforces base-plan required fields and dictionary values on the backend", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    const common = { orderNumber: "SO-1", itemCode: "ITEM-1", latestCustomerDueDate: "2026-10-01", plannedQuantity: 1 };

    await expect(service.create("mps-base-plans", common, actor)).rejects.toThrow("最迟评审交期不能为空");
    await expect(service.create("mps-base-plans", {
      ...common, latestReviewDueDate: "2026-09-20", productAttribute: "玻璃", modelAge: "新", surfaceNature: "烤漆", manufacturingMethod: "自制"
    }, actor)).rejects.toThrow("产品属性只能选择：五金、木作、亚克力、五金+木作、其他、五金+亚克力、塑料");
  });

  it("rejects new base plans without an exact active allocation in both API and Excel confirm paths", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const manager = { query };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager), query, manager } as never, { processOutbox: jest.fn() } as never);
    const values = { orderNumber: "SO-1", itemCode: "ITEM-1", latestCustomerDueDate: "2026-10-01", plannedQuantity: 1, latestReviewDueDate: "2026-09-20", productAttribute: "五金", surfaceNature: "烤漆", manufacturingMethod: "自制" };

    await expect(service.create("mps-base-plans", values, actor)).rejects.toThrow("基础计划必须关联同租户、同订单号和品项编码的有效订单分配");
    await expect(service.importUpdates("mps-base-plans", [{ row: 2, id: null, expectedVersion: null, values }], "a".repeat(64), actor)).rejects.toThrow("基础计划必须关联同租户、同订单号和品项编码的有效订单分配");
    expect(query.mock.calls.some(([sql]) => /INSERT INTO mps_base_plans/.test(String(sql)))).toBe(false);
  });

  it("rejects ambiguous allocation divisions and rejects a selected division with no exact allocation", async () => {
    const values = { orderNumber: "SO-1", itemCode: "ITEM-1", latestCustomerDueDate: "2026-10-01", plannedQuantity: 1, latestReviewDueDate: "2026-09-20", productAttribute: "五金", surfaceNature: "烤漆", manufacturingMethod: "自制" };
    const makeService = (allocations: unknown[]) => {
      const query = jest.fn(async (sql: string) => sql.includes("FROM mps_order_allocations") ? allocations : []);
      const manager = { query };
      return { service: new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager), query, manager } as never, { processOutbox: jest.fn() } as never), query };
    };
    const ambiguous = makeService([
      { id: "33333333-3333-4333-8333-333333333333", division_id: "44444444-4444-4444-8444-444444444444" },
      { id: "55555555-5555-4555-8555-555555555555", division_id: "66666666-6666-4666-8666-666666666666" }
    ]);
    await expect(ambiguous.service.create("mps-base-plans", values, actor)).rejects.toThrow("存在多个承接事业部");
    const mismatch = makeService([]);
    await expect(mismatch.service.create("mps-base-plans", { ...values, divisionId: "44444444-4444-4444-8444-444444444444" }, actor)).rejects.toThrow("基础计划必须关联同租户、同订单号和品项编码的有效订单分配");
  });

  describe("dictionary values outside the field options", () => {
    const dictionaryActor = { ...actor, isSystemAdmin: false, permissions: ["*"], tableDataScopes: [{ resource: "mps-base-plans", scope: "ALL" as const }] };
    const buildService = () => {
      const query = jest.fn().mockResolvedValue([]);
      return { instance: new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never), query };
    };
    const basePlanValues = { orderNumber: "SO-1", itemCode: "ITEM-1", latestCustomerDueDate: "2026-10-01", plannedQuantity: 1, latestReviewDueDate: "2026-09-20", productAttribute: "五金", surfaceNature: "烤漆", manufacturingMethod: "自制" };

    it.each([
      ["productAttribute", "1", "产品属性只能选择：五金、木作、亚克力、五金+木作、其他、五金+亚克力、塑料"],
      ["productAttribute", "玻璃", "产品属性只能选择：五金、木作、亚克力、五金+木作、其他、五金+亚克力、塑料"],
      ["surfaceNature", "1", "表面性质只能选择：烤漆、电镀、热转印、毛坯、其他"],
      ["surfaceNature", "喷粉", "表面性质只能选择：烤漆、电镀、热转印、毛坯、其他"],
      ["manufacturingMethod", "自制+喷漆", "生产方式只能选择：自制、中心外购、外协、自制+外协"]
    ])("rejects illegal dictionary value %s=%s on base-plan create", async (field, value, reason) => {
      const { instance, query } = buildService();
      await expect(instance.create("mps-base-plans", { ...basePlanValues, [field]: value }, dictionaryActor)).rejects.toThrow(reason);
      expect(query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO mps_base_plans"))).toBe(false);
    });

    it.each([["productAttribute", "1"], ["surfaceNature", "1"]])("rejects illegal dictionary value %s=%s on base-plan single update and batch update", async (field, value) => {
      const { instance, query } = buildService();
      const id = "22222222-2222-4222-8222-222222222222";
      await expect(instance.update("mps-base-plans", id, { [field]: value, expectedVersion: 1 }, dictionaryActor)).rejects.toThrow("只能选择");
      await expect(instance.batchUpdate("mps-base-plans", { records: [{ id, expectedVersion: 1 }], fieldKey: field, value, idempotencyKey: "33333333-3333-4333-8333-333333333333" }, dictionaryActor)).rejects.toThrow("只能选择");
      expect(query.mock.calls.some(([sql]) => /UPDATE mps_base_plans|INSERT INTO mps_base_plans/.test(String(sql)))).toBe(false);
    });

    it("reports illegal dictionary values per row during Excel preview instead of writing them", async () => {
      const { instance } = buildService();
      const importActor = dictionaryActor;
      await expect(instance.validateImportUpdates("mps-base-plans", [
        { row: 2, id: null, expectedVersion: null, values: { ...basePlanValues, productAttribute: "1" } },
        { row: 3, id: null, expectedVersion: null, values: { ...basePlanValues, surfaceNature: "1" } }
      ], importActor)).resolves.toEqual([
        { row: 2, reason: "产品属性只能选择：五金、木作、亚克力、五金+木作、其他、五金+亚克力、塑料" },
        { row: 3, reason: "表面性质只能选择：烤漆、电镀、热转印、毛坯、其他" }
      ]);
    });

    it("accepts legal dictionary values and never persists a display label in place of its stable value", async () => {
      const { instance } = buildService();
      const importActor = dictionaryActor;
      await expect(instance.validateImportUpdates("mps-base-plans", [
        { row: 2, id: null, expectedVersion: null, values: { ...basePlanValues, productAttribute: "五金+亚克力", surfaceNature: "热转印" } }
      ], importActor)).resolves.toEqual([]);

      /* processCode 的 label（折弯）与 value（bending）不同：label 不得被直接持久化。 */
      const processActor = { ...actor, isSystemAdmin: false, permissions: ["*"] };
      const codes = "cutting、machining、bending、spotWelding、welding、woodworking、grinding、blank、surfaceTreatment、packaging";
      await expect(instance.validateImportUpdates("mps-process-reports", [
        { row: 2, id: null, expectedVersion: null, values: { weeklyPlanId: "22222222-2222-4222-8222-222222222222", processCode: "折弯", productionDate: "2026-09-15", productionQuantity: 1 } }
      ], processActor)).resolves.toEqual([{ row: 2, reason: `工序只能选择：${codes}` }]);
    });
  });

  it("allows a base plan to save one weekly-admission field while the other three are blank", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const current = { id, version: 3, order_number: "SO-1", item_code: "ITEM-1", delivery_number: 1, latest_customer_due_date: "2026-10-01", planned_quantity: "10", latest_review_due_date: null, product_attribute: null, surface_nature: null, manufacturing_method: null };
    const updated = { ...current, version: 4, latest_review_due_date: "2026-09-20" };
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_base_plans")) return [current];
      if (sql.startsWith("UPDATE mps_base_plans")) return [[updated], 1];
      return [];
    });
    const manager = { query }; const sync = { processOutbox: jest.fn().mockResolvedValue(undefined) };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query } as never, sync as never);
    await expect(service.update("mps-base-plans", id, { latestReviewDueDate: "2026-09-20", expectedVersion: 3 }, actor)).resolves.toEqual({
      id, version: 4, values: { latestReviewDueDate: "2026-09-20" }, reconciliation: { status: "PENDING", message: "基础计划已保存；符合准入条件的记录正在同步。缺少项可查看“周计划缺失字段”，补齐后自动生成。" }
    });
    expect(query.mock.calls.some(([sql]) => String(sql).includes("mps_reconciliation_outbox"))).toBe(true);
  });

  it("returns PENDING after a committed base-plan write without waiting for reconciliation", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const current = { id, version: 3, order_number: "SO-1", item_code: "ITEM-1", delivery_number: 1, latest_customer_due_date: "2026-10-01", planned_quantity: "10", latest_review_due_date: null };
    const updated = { ...current, version: 4, latest_review_due_date: "2026-09-20" };
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_base_plans")) return [current];
      if (sql.startsWith("UPDATE mps_base_plans")) return [[updated], 1];
      return [];
    });
    const manager = { query };
    const sync = { processOutbox: jest.fn().mockResolvedValue(1) };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query } as never, sync as never);

    await expect(service.update("mps-base-plans", id, { latestReviewDueDate: "2026-09-20", expectedVersion: 3 }, actor)).resolves.toEqual({
      id, version: 4, values: { latestReviewDueDate: "2026-09-20" },
      reconciliation: { status: "PENDING", message: "基础计划已保存；符合准入条件的记录正在同步。缺少项可查看“周计划缺失字段”，补齐后自动生成。" }
    });
    expect(sync.processOutbox).toHaveBeenCalledTimes(1);
    expect(query.mock.calls.some(([sql]) => String(sql).startsWith("UPDATE mps_base_plans"))).toBe(true);
  });

  it("keeps a committed base-plan write successful when the reconciliation pass itself throws", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const current = { id, version: 3, order_number: "SO-1", item_code: "ITEM-1", delivery_number: 1, latest_customer_due_date: "2026-10-01", planned_quantity: "10", latest_review_due_date: null };
    const updated = { ...current, version: 4, latest_review_due_date: "2026-09-20" };
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_base_plans")) return [current];
      if (sql.startsWith("UPDATE mps_base_plans")) return [[updated], 1];
      return [];
    });
    const manager = { query };
    const sync = { processOutbox: jest.fn().mockRejectedValue(new Error("连接中断")) };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query } as never, sync as never);

    await expect(service.update("mps-base-plans", id, { latestReviewDueDate: "2026-09-20", expectedVersion: 3 }, actor)).resolves.toEqual({
      id, version: 4, values: { latestReviewDueDate: "2026-09-20" }, reconciliation: { status: "PENDING", message: "基础计划已保存；符合准入条件的记录正在同步。缺少项可查看“周计划缺失字段”，补齐后自动生成。" }
    });
  });

  it("validates a blank-identity row as a create and rejects duplicate business keys", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const dataSource = { query, manager: { query } };
    const service = new MasterPlanApplicationService(dataSource as never, { processOutbox: jest.fn().mockResolvedValue(undefined) } as never);
    const rows = [
      { row: 2, id: null, expectedVersion: null, values: { itemCode: "ITEM-001", technicalDays: "1" } },
      { row: 3, id: null, expectedVersion: null, values: { itemCode: "ITEM-001", technicalDays: "2" } }
    ];

    await expect(service.validateImportUpdates("mps-process-cycles", rows, actor)).resolves.toEqual([
      { row: 3, reason: "文件中存在重复业务记录" }
    ]);
  });

  it("does not let import permission bypass create permission for blank-identity rows", async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new MasterPlanApplicationService({ query, manager: { query } } as never, { processOutbox: jest.fn() } as never);
    const importOnlyActor = { ...actor, isSystemAdmin: false, permissions: ["mps-process-cycles:*:import"] };

    await expect(service.validateImportUpdates("mps-process-cycles", [
      { row: 2, id: null, expectedVersion: null, values: { itemCode: "ITEM-001" } }
    ], importOnlyActor)).resolves.toEqual([
      { row: 2, reason: "当前权限组没有该表新增权限，不能导入新增记录" }
    ]);
  });

  it("creates an imported row transactionally and records create and batch audits", async () => {
    const inserted = { id: "22222222-2222-4222-8222-222222222222", version: 1, item_code: "ITEM-NEW" };
    const query = jest.fn(async (...args: [string, unknown[]?]) => {
      const [sql] = args;
      if (sql.includes("SELECT response_json")) return [];
      if (sql.includes("INSERT INTO mps_process_cycles")) return [inserted];
      return [];
    });
    const manager = { query };
    const dataSource = { transaction: (operation: (value: typeof manager) => unknown) => operation(manager), manager, query };
    const sync = { processOutbox: jest.fn().mockResolvedValue(undefined) };
    const service = new MasterPlanApplicationService(dataSource as never, sync as never);

    const result = await service.importUpdates("mps-process-cycles", [
      { id: null, expectedVersion: null, values: { itemCode: "ITEM-NEW", technicalDays: "1.5" } }
    ], "file-hash", actor);

    expect(result).toEqual({ total: 1, created: 1, updated: 0, repeated: false });
    expect(query.mock.calls.some(([, params]) => Array.isArray(params) && params.includes("mps-process-cycles.import_created"))).toBe(true);
    expect(query.mock.calls.some(([, params]) => Array.isArray(params) && params.includes("mps-process-cycles.import_confirmed"))).toBe(true);
  });

  it("returns server-confirmed normalized field values and latest version from update", async () => {
    const current = { id: "22222222-2222-4222-8222-222222222222", version: 4, item_code: "旧编码" };
    const updated = { ...current, version: 5, item_code: "服务端确认编码" };
    const query = jest.fn(async (...args: [string, unknown[]?]) => {
      const [sql] = args;
      if (sql.startsWith("SELECT * FROM mps_process_cycles")) return [current];
      if (sql.startsWith("UPDATE mps_process_cycles")) return [[updated], 1];
      return [];
    });
    const manager = { query }; const dataSource = { transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query };
    const service = new MasterPlanApplicationService(dataSource as never, { processOutbox: jest.fn().mockResolvedValue(undefined) } as never);

    await expect(service.update("mps-process-cycles", current.id, { itemCode: "  客户端编码  ", expectedVersion: 4 }, actor)).resolves.toEqual({
      id: current.id, version: 5, values: { itemCode: "服务端确认编码" }
    });
  });

  it("refreshes execution rows atomically for weekly execution fields but not remarks", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const current = { id, version: 4, division_id: "22222222-2222-4222-8222-222222222222", order_number: "SO-1", item_code: "ITEM-1", delivery_number: 1, latest_customer_due_date: "2026-10-01", latest_review_due_date: "2026-09-20", planned_quantity: "10", manufacturing_method: "中心外购", remark: "旧备注", created_by: actor.userId };
    const updated = { ...current, version: 5, manufacturing_method: "自制+外协" };
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM mps_weekly_plans")) return [current];
      if (sql.startsWith("UPDATE mps_weekly_plans")) return [[updated], 1];
      if (sql.startsWith("SELECT * FROM mps_weekly_plans WHERE tenant_id=$1 AND id=$2::uuid")) return [updated];
      return [];
    });
    const manager = { query };
    const sync = { refreshWeeklyExecution: jest.fn().mockResolvedValue(true), processOutbox: jest.fn().mockResolvedValue(undefined) };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query } as never, sync as never);

    await service.update("mps-weekly-plans", id, { manufacturingMethod: "自制+外协", expectedVersion: 4 }, actor);
    expect(sync.refreshWeeklyExecution).toHaveBeenCalledWith(manager, id, actor.tenantId, actor.userId, actor.userId);

    sync.refreshWeeklyExecution.mockClear();
    await service.update("mps-weekly-plans", id, { remark: "新备注", expectedVersion: 4 }, actor);
    expect(sync.refreshWeeklyExecution).not.toHaveBeenCalled();
  });

  it("refreshes only an authorized, tenant-scoped weekly plan through the manual command", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const current = { id, version: 4, manufacturing_method: "自制", created_by: actor.userId };
    const query = jest.fn(async (sql: string) => sql.startsWith("SELECT * FROM mps_weekly_plans") ? [current] : []);
    const manager = { query };
    const sync = { refreshWeeklyExecution: jest.fn().mockResolvedValue(true), processOutbox: jest.fn() };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query } as never, sync as never);

    await expect(service.refreshWeeklyExecution(id, actor)).resolves.toEqual({ id, version: 4 });
    expect(sync.refreshWeeklyExecution).toHaveBeenCalledWith(manager, id, actor.tenantId, actor.userId, actor.userId);
    await expect(service.refreshWeeklyExecution(id, { ...actor, permissions: [], isSystemAdmin: false })).rejects.toThrow("当前权限组没有该表修改权限");
  });

  it("records system execution refreshes with the audit API source accepted by the database", async () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const current = { id, version: 4, manufacturing_method: "中心外购", created_by: actor.userId };
    const query = jest.fn(async (sql: string) => sql.startsWith("SELECT * FROM mps_weekly_plans") ? [current] : []);
    const manager = { query };
    const service = new MasterPlanApplicationService({ transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query } as never, { refreshWeeklyExecution: jest.fn().mockResolvedValue(true), processOutbox: jest.fn() } as never);

    await service.refreshWeeklyExecution(id, { ...actor, source: "system" });
    const audit = (query.mock.calls as Array<[string, unknown[]?]>).find(([sql]) => String(sql).includes("INSERT INTO audit_logs"));
    expect(audit?.[1]?.[8]).toBe("api");
  });

  it("keeps batch update operational with expected versions, idempotency and audit", async () => {
    const id = "22222222-2222-4222-8222-222222222222"; const current = { id, version: 2, item_code: "旧编码", created_by: actor.userId };
    const query = jest.fn(async (...args: [string, unknown[]?]) => {
      const [sql] = args;
      if (sql.includes("SELECT request_hash,response_json")) return [];
      if (sql.startsWith("SELECT * FROM mps_process_cycles")) return [current];
      if (sql.startsWith("UPDATE mps_process_cycles")) return [[{ ...current, version: 3, item_code: "批量新编码" }], 1];
      return [];
    });
    const manager = { query }; const dataSource = { transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query };
    const service = new MasterPlanApplicationService(dataSource as never, { processOutbox: jest.fn().mockResolvedValue(undefined) } as never);
    const result = await service.batchUpdate("mps-process-cycles", {
      records: [{ id, expectedVersion: 2 }], fieldKey: "itemCode", value: "批量新编码", idempotencyKey: "33333333-3333-4333-8333-333333333333"
    }, actor);

    expect(result).toEqual(expect.objectContaining({ submitted: 1, succeeded: 1, failed: 0 }));
    expect(query.mock.calls.some(([, params]) => Array.isArray(params) && params.includes("mps-process-cycles.batch_item_updated"))).toBe(true);
    expect(query.mock.calls.some(([, params]) => Array.isArray(params) && params.includes("mps-process-cycles.batch_updated"))).toBe(true);
  });

  describe("shipping plan key-field notification", () => {
    const shippingId = "22222222-2222-4222-8222-222222222222";
    const oldDivision = "33333333-3333-4333-8333-333333333333";
    const newDivision = "44444444-4444-4444-8444-444444444444";
    const current = {
      id: shippingId, version: 4, customer_code: "C1", order_number: "SO-1", item_code: "ITEM-1", item_name: "品项",
      delivery_number: 1, latest_customer_due_date: "2026-10-08", planned_quantity: "500.0000", division_id: oldDivision,
      created_by: actor.userId
    };

    const buildShippingService = (updated: Record<string, unknown>) => {
      const query = jest.fn(async (sql: string) => {
        if (sql.startsWith("SELECT setting_key,value_json FROM mps_system_settings")) return [{ setting_key: "shipping_edit_weekday", value_json: "1,2,3,4,5,6,7" }];
        if (sql.startsWith("SELECT * FROM mps_shipping_plans")) return [current];
        if (sql.startsWith("UPDATE mps_shipping_plans")) return [[updated], 1];
        if (sql.startsWith("SELECT id,name FROM organization_units")) return [{ id: oldDivision, name: "事业三部" }, { id: newDivision, name: "事业四部" }];
        return [];
      });
      const manager = { query };
      const notifications = { enqueueEvent: jest.fn().mockResolvedValue({ created: true, row: {} }) };
      const sync = { processOutbox: jest.fn().mockResolvedValue(undefined) };
      const dataSource = { transaction: (work: (value: typeof manager) => unknown) => work(manager), manager, query };
      return { service: new MasterPlanApplicationService(dataSource as never, sync as never, notifications as never), query, manager, notifications };
    };

    it.each([
      ["plannedQuantity", { planned_quantity: "450.0000" }, "计划数量：500 → 450"],
      ["latestCustomerDueDate", { latest_customer_due_date: "2026-10-10" }, "最迟客户交期：2026-10-08 → 2026-10-10"],
      ["divisionId", { division_id: newDivision }, "承接事业部：事业三部 → 事业四部"]
    ])("validates %s before notifying and disallows direct division transfer", async (_field, change, summary) => {
      const updated = { ...current, ...change, version: 5 };
      const { service, notifications, manager } = buildShippingService(updated);
      if (_field === "divisionId") {
        await expect(service.update("mps-shipping-plans", shippingId, {divisionId:newDivision,expectedVersion:4}, actor))
          .rejects.toThrow("请在订单分配表办理事业部变更");
        expect(notifications.enqueueEvent).not.toHaveBeenCalled();
        return;
      }
      await service.update("mps-shipping-plans", shippingId, { ...Object.fromEntries(Object.entries(change).map(([key, value]) => [
        key === "planned_quantity" ? "plannedQuantity" : key === "latest_customer_due_date" ? "latestCustomerDueDate" : "divisionId", value
      ])), expectedVersion: 4 }, actor);
      expect(notifications.enqueueEvent).toHaveBeenCalledTimes(1);
      const [tenantId, input, eventManager] = notifications.enqueueEvent.mock.calls[0]!;
      expect(tenantId).toBe(actor.tenantId);
      expect(input).toMatchObject({
        eventType: "shipping_plan.key_fields_changed",
        channel: "WECHAT_WORK",
        dedupKey: `mps-shipping-plans:${shippingId}:5:shipping_plan.key_fields_changed`,
        payload: expect.objectContaining({ recordId: shippingId, customerCode: "C1", orderNumber: "SO-1", itemCode: "ITEM-1", itemName: "品项", divisionName: "事业三部", actorName: actor.username })
      });
      expect(input.payload.changeSummary).toBe(summary);
      expect(eventManager).toBe(manager);
    });

    it("combines multiple changed key fields into one event and ignores non-key changes", async () => {
      const updated = { ...current, order_number: "SO-2", planned_quantity: "450.0000", latest_customer_due_date: "2026-10-10", item_name: "新品项", version: 5 };
      const { service, notifications } = buildShippingService(updated);
      await service.update("mps-shipping-plans", shippingId, {
        orderNumber: "SO-2", plannedQuantity: "450", latestCustomerDueDate: "2026-10-10", itemName: "新品项", expectedVersion: 4
      }, actor);
      expect(notifications.enqueueEvent).toHaveBeenCalledTimes(1);
      expect(notifications.enqueueEvent.mock.calls[0]![1].payload.changeSummary).toBe("订单编号：SO-1 → SO-2\n最迟客户交期：2026-10-08 → 2026-10-10\n计划数量：500 → 450");
    });

    it("does not enqueue for non-key changes or numerically equal values", async () => {
      const unchanged = { ...current, item_name: "新品项", planned_quantity: "500", version: 5 };
      const { service, notifications } = buildShippingService(unchanged);
      await service.update("mps-shipping-plans", shippingId, { itemName: "新品项", plannedQuantity: "500.00", expectedVersion: 4 }, actor);
      expect(notifications.enqueueEvent).not.toHaveBeenCalled();
    });
  });
});

describe("MasterPlanApplicationService Division 3 residual command", () => {
  const allocationId="22222222-2222-4222-8222-222222222222";
  const body={idempotencyKey:"33333333-3333-4333-8333-333333333333",allocationChanges:[{
    id:allocationId,expectedVersion:1,action:"UPDATE" as const,divisionId:"6eec4f66-aab5-46ec-9245-b1d490d6812d"
  }],monthlyChanges:[],baseChanges:[],zeroQuantityBaseKeys:[]};

  it("is restricted to system administrators before opening a write transaction",async()=>{
    const transaction=jest.fn();const service=new MasterPlanApplicationService({transaction} as never,{processOutbox:jest.fn()} as never);
    await expect(service.finalizeDivisionThreeResidual(body,{...actor,isSystemAdmin:false})).rejects.toThrow("仅系统管理员");
    expect(transaction).not.toHaveBeenCalled();
  });

  it("rejects a destination outside Division 3 before opening a transaction",async()=>{
    const transaction=jest.fn();const service=new MasterPlanApplicationService({transaction} as never,{processOutbox:jest.fn()} as never);
    await expect(service.finalizeDivisionThreeResidual({...body,allocationChanges:[{...body.allocationChanges[0],divisionId:"ad238002-66e1-47db-94c6-8680e25fcf33"}]},actor)).rejects.toThrow("参数、版本或业务范围无效");
    expect(transaction).not.toHaveBeenCalled();
  });

  it("accepts only explicitly reviewed group aliases without hard-coded business order numbers",async()=>{
    const transaction=jest.fn(async()=>{throw new Error("transaction reached");});const service=new MasterPlanApplicationService({transaction} as never,{processOutbox:jest.fn()} as never);
    await expect(service.finalizeDivisionThreeResidual({...body,groupPlanAliases:[{sourceOrderNumber:"SYN-ORDER-A",targetOrderNumber:"SYN-ORDER-A-1"}]},actor)).rejects.toThrow("transaction reached");
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed stale-exception IDs before opening a transaction",async()=>{
    const transaction=jest.fn();const service=new MasterPlanApplicationService({transaction} as never,{processOutbox:jest.fn()} as never);
    await expect(service.finalizeDivisionThreeResidual({...body,resolveStaleDemandExceptionIds:["not-a-uuid"]},actor)).rejects.toThrow("参数、版本或业务范围无效");
    expect(transaction).not.toHaveBeenCalled();
  });

  it("refuses a quantity/division correction when a matching stock fact exists, before any write",async()=>{
    const current={id:allocationId,tenant_id:"KAINAN",version:1,order_number:"2301-2026A6038005",item_code:"013032-1/1",division_id:"d23442f9-4862-4641-b4a7-c8d470bc56ea",allocated_quantity:"11040",order_status:"已审核",archived_at:null};
    const query=jest.fn(async(sql:string)=>{
      if(sql.includes("SELECT request_hash,response_json"))return [];
      if(sql.includes("FROM organization_units"))return [{id:"6eec4f66-aab5-46ec-9245-b1d490d6812d"}];
      if(sql.startsWith("SELECT * FROM mps_order_allocations"))return [current];
      if(sql.includes("FROM finished_goods_inbound"))return [{shipping:false,weekly:false,reports:false,inbound:true}];
      return [];
    });
    const manager={query};const service=new MasterPlanApplicationService({transaction:(work:(m:typeof manager)=>unknown)=>work(manager)} as never,{processOutbox:jest.fn()} as never);
    await expect(service.finalizeDivisionThreeResidual(body,actor)).rejects.toThrow("存在出货、周计划、报工或入库事实");
    expect(query.mock.calls.some(([sql])=>String(sql).startsWith("UPDATE "))).toBe(false);
  });
});
