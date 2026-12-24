import { TablePrintService, PRINT_BATCH_SIZE } from "./table-print.service";
import { TableFilterRegistry, type TableFilterActor, type TableFilterSource } from "../filtering/table-filter.registry";
import ExcelJS from "exceljs";
import { financeOrderFields, financeMonthlyFields } from "@kdos/contracts";

/**
 * KN-PRINT-001：平台打印服务的核心契约。
 * 覆盖：受控分批（打印全部匹配行而不是当前页）、稳定 ID 重新取数、越权 ID 过滤、排序继承、
 * batch_print 403、字段读权限、敏感字段保护与统一格式化。
 */
const actor = (permissions: string[], extra: Partial<TableFilterActor> = {}): TableFilterActor => ({
  tenantId: "KAINAN", userId: "u1", permissions, isSystemAdmin: false, tableDataScopes: [], ...extra
});

function registryWith(source: Partial<TableFilterSource> & { code: string }) {
  const registry = new TableFilterRegistry();
  registry.register({
    table: "demo_rows",
    columns: { id: "id", orderNumber: "order_number", itemName: "item_name", quantity: "quantity", status: "status" },
    fields: [
      { key: "id", label: "ID", type: "text", editable: false },
      { key: "orderNumber", label: "订单编号", type: "text", editable: true },
      { key: "quantity", label: "数量", type: "number", editable: true, format: "decimal" },
      { key: "status", label: "状态", type: "dictionary", editable: true, options: [{ value: "NORMAL", label: "正常" }] },
      { key: "createdAt", label: "创建时间", type: "datetime", editable: false }
    ],
    buildScope: () => "1=1",
    ...source
  } as TableFilterSource);
  return registry;
}

const resource = "mps-weekly-plans"; /* 已注册为 PRINTABLE 的正式 resource，用于测试打印服务契约。 */
const fullPrintPermissions = [`${resource}:*:batch_print`, `${resource}:*:read`, `${resource}:orderNumber:read`, `${resource}:quantity:read`, `${resource}:status:read`];

describe("平台打印服务（KN-PRINT-001）", () => {
  it("字段设置按客户端顺序取获权交集，空字段拒绝，分组表头覆盖每一列", async () => {
    const registry = registryWith({ code: resource, printHeaderGroups: [{ label: "业务", columns: ["orderNumber", "quantity"] }],
      printRows: async () => ({ rows: [{ id: "row", orderNumber: "A", quantity: 2, status: "NORMAL" }], total: 1 }) });
    const service = new TablePrintService(registry, {} as never);
    const dto = await service.render(resource, { columnKeys: ["quantity", "password", "status", "orderNumber", "quantity", "id"] }, actor(fullPrintPermissions));
    expect(dto.columns.map(column => column.key)).toEqual(["quantity", "status", "orderNumber"]);
    expect(dto.headerGroups.map(group => group.columns)).toEqual([["quantity"], ["status"], ["orderNumber"]]);
    expect(Object.keys(dto.rows[0]!)).toEqual(["quantity", "status", "orderNumber"]);
    for (const columnKeys of [[], "", ["password", "id"], ["deleted"]]) {
      await expect(service.render(resource, { columnKeys }, actor(fullPrintPermissions))).rejects.toThrow(/字段/);
    }
    await expect(service.render(resource, { columnKeys: ["quantity"] }, actor(fullPrintPermissions.filter(p => p !== `${resource}:quantity:read`)))).rejects.toThrow(/没有可打印字段/);
  });

  it("财务模板导出保留36/17列、KDOS时间和金额，空交期为空单元格（含流式输出）", async () => {
    for (const [code, fields] of [["finance-e10-lines", financeOrderFields], ["finance-e10-monthly", financeMonthlyFields]] as const) {
      const registry = new TableFilterRegistry();
      registry.register({code, table:"synthetic", fields, buildScope:()=>"1=1", columns:Object.fromEntries(fields.map(f=>[f.key,f.key])),
        exportNullAsBlank:true, exportExactNumbers:true, ...(code==="finance-e10-lines"?{exportMaxRows:200000}:{}),
        printRows:async()=>({rows:[{id:"synthetic",deliveryDate:null,orderTotal:"9007199254740993.12",localGross:"9007199254740993.12",businessQty:"1.12345678"}],total:1})});
      const service = new TablePrintService(registry, {} as never);
      const book = new ExcelJS.Workbook(); await book.xlsx.load(await service.exportXlsx(code,{},actor(["*"])) as never);
      const sheet = book.worksheets[0]!;
      expect(sheet.columnCount).toBe(fields.length);
      expect(sheet.getCell(2,fields.findIndex(f=>f.key==="deliveryDate")+1).text).toBe("");
      expect(sheet.getCell(2,fields.findIndex(f=>f.key===(code==="finance-e10-lines"?"localGross":"orderTotal"))+1).text).toBe("9007199254740993.12");
      if(code==="finance-e10-lines")expect(sheet.getCell(2,fields.findIndex(f=>f.key==="businessQty")+1).text).toBe("1.12345678");
    }
  });
  it("标准导出使用 export 权限、当前排序并导出全部匹配记录，而不是当前页", async () => {
    const calls: Array<{ page: number; action?: string; search?: string; sort?: unknown; filterGroup?: unknown }> = [];
    const total = PRINT_BATCH_SIZE + 3;
    const registry = registryWith({
      code: resource,
      printRows: async (query) => {
        calls.push({ page: query.page, action: query.action, search: query.search, sort: [query.sortField, query.sortOrder], filterGroup: query.filterGroup });
        const start = (query.page - 1) * query.pageSize;
        const size = Math.max(0, Math.min(query.pageSize, total - start));
        return { rows: Array.from({ length: size }, (_, index) => ({ id: `row-${start + index}`, orderNumber: `A${start + index}`, itemName: "不应导出的字段" })), total };
      }
    });
    const service = new TablePrintService(registry, {} as never);
    const appliedFilter = { logic: "AND", rules: [{ field: "orderNumber", operator: "contains", value: "A" }] };
    const buffer = await service.exportXlsx(resource, { search: "关键字", filterGroup: appliedFilter, sortField: "orderNumber", sortOrder: "desc" }, actor([
      `${resource}:*:export`, `${resource}:*:read`, `${resource}:orderNumber:read`
    ]));
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as never);
    const sheet = workbook.worksheets[0]!;
    expect(sheet.rowCount).toBe(total + 1);
    expect(sheet.getCell("A1").text).toBe("订单编号");
    expect(sheet.columnCount).toBe(1);
    expect(calls.length).toBe(2);
    expect(calls.every((call) => call.action === "export" && call.search === "关键字")).toBe(true);
    expect(calls[0]?.sort).toEqual(["orderNumber", "desc"]);
    expect(calls[0]?.filterGroup).toEqual(appliedFilter);
  });

  it("可回导文件按已选 ID 去重取数，超限、无效或集合变化均拒绝，不能退化成导出筛选结果", async () => {
    const code = "mps-base-plans";
    const ids = Array.from({ length: 5001 }, (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`);
    const principal = actor(["*"]);
    const build = jest.fn(async () => Buffer.from("workbook"));
    const registry = registryWith({ code, snapshotWorkbook: { limit: 5000, build },
      printRows: async q => {
        expect(q.action).toBe("export");
        expect(q.search).toBe("");
        expect(q.filterGroup).toBeUndefined();
        const picked = q.ids ?? [];
        return { total: picked.length, rows: picked.map(id => ({ id: id === ids[5000] ? ids[100] : id, orderNumber: id })) };
      }
    });
    const service = new TablePrintService(registry, {} as never);
    const run = (selectedIds: string[]) => service.exportXlsx(code, {
      rangeType: "SELECTED", selectedIds, columnKeys: ["orderNumber"], search: "other", filterGroup: { logic: "AND", rules: [] }
    }, principal);
    await expect(run([])).rejects.toThrow("必须提供");
    await expect(run(ids)).rejects.toThrow("5000");
    await expect(run([ids[0]!, ids[5000]!])).rejects.toThrow("失效");
    expect(build).not.toHaveBeenCalled();
    await run([ids[0]!, ...ids.slice(0, 5000)]);
    expect(build).toHaveBeenCalledWith(expect.any(Array), expect.arrayContaining([{ id: ids[4999], orderNumber: ids[4999] }]), expect.any(Function), principal);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("标准导出 SELECTED 只导出稳定 ID 集合，忽略搜索/筛选扩展但保留上下文、字段顺序和export范围", async () => {
    const selected = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    const calls: Array<{ ids?: string[]; search: string; filterGroup?: unknown; context: Record<string, unknown>; action?: string }> = [];
    const registry = registryWith({
      code: resource,
      printRows: async (query) => {
        calls.push({ ids: query.ids, search: query.search, filterGroup: query.filterGroup, context: query.context, action: query.action });
        const rows = (query.ids ?? []).map((id, index) => ({ id, orderNumber: index === 0 ? "A-SELECTED" : "B-SELECTED", quantity: 1 }));
        return { rows, total: rows.length };
      }
    });
    const service = new TablePrintService(registry, {} as never);
    const buffer = await service.exportXlsx(resource, {
      rangeType: "SELECTED", selectedIds: selected, search: "exclude selected", filterGroup: { logic: "AND", rules: [{ field: "status", operator: "eq", value: "NORMAL" }] },
      context: { view: "PENDING" }, columnKeys: ["quantity", "orderNumber"]
    }, actor([`${resource}:*:export`, `${resource}:*:read`, `${resource}:quantity:read`, `${resource}:orderNumber:read`]));
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as never);
    const sheet = workbook.worksheets[0]!;
    expect(sheet.getRow(1).values).toEqual([undefined, "数量", "订单编号"]);
    expect([sheet.getCell("A2").text, sheet.getCell("A3").text]).toEqual(["1", "1"]);
    expect([sheet.getCell("B2").text, sheet.getCell("B3").text]).toEqual(["A-SELECTED", "B-SELECTED"]);
    expect(calls).toEqual([{ ids: selected, search: "", filterGroup: undefined, context: { view: "PENDING" }, action: "export" }]);
  });

  it("已选记录失效或超出当前可导出范围时明确拒绝，不能静默导出剩余行或当前视图", async () => {
    const registry = registryWith({
      code: resource,
      printRows: async (query) => {
        const id = query.ids?.[0] ?? "";
        return { rows: [{ id, orderNumber: "DUPLICATED" }, { id, orderNumber: "DUPLICATED" }], total: query.ids?.length ?? 0 };
      }
    });
    const service = new TablePrintService(registry, {} as never);
    await expect(service.exportXlsx(resource, {
      rangeType: "SELECTED", selectedIds: ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]
    }, actor([`${resource}:*:export`, `${resource}:*:read`, `${resource}:orderNumber:read`]))).rejects.toThrow("部分选中记录已失效或超出当前可导出范围");
  });

  it("显式选中导出拒绝空集和格式错误的ID，不会退化为当前视图导出", async () => {
    const list = jest.fn().mockResolvedValue({ rows: [{ id: "row", orderNumber: "A" }], total: 1 });
    const registry = registryWith({ code: resource, printRows: list });
    const service = new TablePrintService(registry, {} as never);
    const permissions = [`${resource}:*:export`, `${resource}:*:read`, `${resource}:orderNumber:read`];
    await expect(service.exportXlsx(resource, { rangeType: "SELECTED", selectedIds: [] }, actor(permissions))).rejects.toThrow(/必须提供有效的记录 ID/);
    await expect(service.exportXlsx(resource, { rangeType: "SELECTED", selectedIds: ["not-a-uuid"] }, actor(permissions))).rejects.toThrow(/ID 格式无效/);
    expect(list).not.toHaveBeenCalled();
  });

  it("标准导出没有 export 权限时拒绝 API 请求", async () => {
    const registry = registryWith({ code: resource, printRows: async () => ({ rows: [], total: 0 }) });
    const service = new TablePrintService(registry, {} as never);
    await expect(service.exportXlsx(resource, {}, actor([`${resource}:*:read`, `${resource}:orderNumber:read`]))).rejects.toThrow(/没有该表导出权限/);
  });

  it("打印筛选结果是全部匹配记录（受控分批），不是当前页", async () => {
    const calls: number[] = [];
    const total = PRINT_BATCH_SIZE * 2 + 37;
    const registry = registryWith({
      code: resource,
      printRows: async (query) => {
        calls.push(query.page);
        const start = (query.page - 1) * query.pageSize;
        const size = Math.max(0, Math.min(query.pageSize, total - start));
        return { rows: Array.from({ length: size }, (_, index) => ({ id: `row-${start + index}`, orderNumber: `A${start + index}`, quantity: index, status: "NORMAL" })), total };
      }
    });
    const service = new TablePrintService(registry, {} as never);
    const dto = await service.render(resource, { rangeType: "FILTERED", search: "", filterGroup: { logic: "AND", rules: [] } }, actor(fullPrintPermissions));
    expect(dto.rows.length).toBe(total);
    expect(calls.length).toBeGreaterThan(1);
    expect(dto.meta.rangeType).toBe("FILTERED");
    expect(dto.meta.printedCount).toBe(total);
  });

  it("SELECTED 1 条：manifest/render 都只含该记录，rangeType=SELECTED", async () => {
    const registry = registryWith({
      code: resource,
      printRows: async (query) => ({
        rows: (query.ids ?? []).map((id) => ({ id, orderNumber: "A1", quantity: 1, status: "NORMAL" })),
        total: (query.ids ?? []).length
      })
    });
    const service = new TablePrintService(registry, {} as never);
    const id = "11111111-1111-4111-8111-111111111111";
    const manifest = await service.manifest(resource, { rangeType: "SELECTED", selectedIds: [id] }, actor(fullPrintPermissions));
    expect(manifest.total).toBe(1);
    const dto = await service.render(resource, { rangeType: "SELECTED", selectedIds: [id] }, actor(fullPrintPermissions));
    expect(dto.meta.rangeType).toBe("SELECTED");
    expect(dto.meta.requestedCount).toBe(1);
    expect(dto.meta.printedCount).toBe(1);
    expect(dto.rows.length).toBe(1);
  });

  it("SELECTED 与非 UUID 主键：文本主键资源按真实主键重取（不再假设 UUID）", async () => {
    const registry = registryWith({
      code: resource,
      recordKey: { field: "orderNumber", type: "text" },
      printRows: async (query) => ({
        rows: (query.ids ?? []).map((id) => ({ id: "ignored", orderNumber: id, quantity: 1, status: "NORMAL" })),
        total: (query.ids ?? []).length
      })
    });
    const service = new TablePrintService(registry, {} as never);
    const dto = await service.render(resource, { rangeType: "SELECTED", selectedIds: ["ORDER-001"] }, actor(fullPrintPermissions));
    expect(dto.meta.requestedCount).toBe(1);
    expect(dto.meta.printedCount).toBe(1);
    expect(dto.rows[0]!.orderNumber).toBe("ORDER-001");
  });

  it("SELECTED 空/非法 ID：400，绝不退化为 FILTERED", async () => {
    const registry = registryWith({ code: resource, printRows: async () => ({ rows: [{ id: "x" }], total: 1 }) });
    const service = new TablePrintService(registry, {} as never);
    const permissions = fullPrintPermissions;
    await expect(service.render(resource, { rangeType: "SELECTED", selectedIds: [] }, actor(permissions))).rejects.toThrow(/必须提供有效的记录 ID/);
    await expect(service.render(resource, { rangeType: "SELECTED", selectedIds: ["not-a-uuid"] }, actor(permissions))).rejects.toThrow(/ID 格式无效/);
    await expect(service.manifest(resource, { rangeType: "SELECTED", selectedIds: [] }, actor(permissions))).rejects.toThrow(/必须提供有效的记录 ID/);
  });

  it("FILTERED 即使误传 selectedIds 也忽略，仍打印全部匹配结果", async () => {
    let seenIds: string[] | undefined = ["sentinel"];
    const registry = registryWith({
      code: resource,
      printRows: async (query) => { seenIds = query.ids; return { rows: [{ id: "11111111-1111-4111-8111-111111111111", orderNumber: "A1" }], total: 1 }; }
    });
    const service = new TablePrintService(registry, {} as never);
    const dto = await service.render(resource, { rangeType: "FILTERED", selectedIds: ["11111111-1111-4111-8111-111111111111"] }, actor(fullPrintPermissions));
    /* FILTERED 模式不把 selectedIds 传给取数层（等于忽略）。 */
    expect(seenIds ?? []).toEqual([]);
    expect(dto.meta.rangeType).toBe("FILTERED");
    expect(dto.meta.requestedCount).toBeUndefined();
  });

  it("打印已选：按稳定 ID 重新取数，越权/不存在 ID 被过滤且不泄漏", async () => {
    const seenIds: string[][] = [];
    const registry = registryWith({
      code: resource,
      printRows: async (query) => {
        const ids = query.ids ?? [];
        seenIds.push(ids);
        /* 模拟后端权限过滤：只返回授权可见的两条。 */
        const allowed = ids.filter((id) => id.startsWith("1111111"));
        return { rows: allowed.map((id) => ({ id, orderNumber: "A1", quantity: 1, status: "NORMAL" })), total: allowed.length };
      }
    });
    const service = new TablePrintService(registry, {} as never);
    const dto = await service.render(resource, {
      rangeType: "SELECTED",
      selectedIds: [
        "11111111-1111-4111-8111-111111111111",
        "11111111-1111-4111-8111-222222222222",
        "99999999-9999-4999-8999-999999999999",
        "88888888-8888-4888-8888-888888888888"
      ]
    }, actor(fullPrintPermissions));
    /* manifest 先做 count、render 再取数：两次都按稳定 ID 重新查询，ID 集合一致。 */
    expect(new Set(seenIds.flat()).size).toBe(4);
    expect(dto.rows.length).toBe(2);
    expect(dto.meta.requestedCount).toBe(4);
    expect(dto.meta.printedCount).toBe(2);
    expect(JSON.stringify(dto)).not.toContain("99999999-9999-4999-8999-999999999999");
  });

  it("排序继承：打印使用当前列表排序字段", async () => {
    const sorts: Array<unknown> = [];
    const registry = registryWith({
      code: resource,
      printRows: async (query) => { sorts.push([query.sortField, query.sortOrder]); return { rows: [], total: 0 }; }
    });
    const service = new TablePrintService(registry, {} as never);
    await service.render(resource, { rangeType: "FILTERED", sortField: "orderNumber", sortOrder: "desc" }, actor(fullPrintPermissions));
    expect(sorts[0]).toEqual(["orderNumber", "desc"]);
  });

  it("没有 batch_print 权限 → 403；没有 read 权限同样拒绝", async () => {
    const registry = registryWith({ code: resource, printRows: async () => ({ rows: [], total: 0 }) });
    const service = new TablePrintService(registry, {} as never);
    await expect(service.render(resource, { rangeType: "FILTERED" }, actor([`${resource}:*:read`]))).rejects.toThrow(/没有该表打印权限/);
    await expect(service.render(resource, { rangeType: "FILTERED" }, actor([`${resource}:*:batch_print`]))).rejects.toThrow(/没有此表的查看权限/);
  });

  it("字段读权限与敏感字段保护：不可读字段与审计字段不进入打印列", async () => {
    const registry = registryWith({ code: resource, printRows: async () => ({ rows: [], total: 0 }) });
    const service = new TablePrintService(registry, {} as never);
    const manifest = await service.manifest(resource, { rangeType: "FILTERED" }, actor([
      `${resource}:*:batch_print`, `${resource}:*:read`, `${resource}:orderNumber:read`, `${resource}:status:read`
    ]));
    const keys = manifest.columns.map((column) => column.key);
    /* 表级 read 不会扩大字段权限；只声明两个可读字段时只输出它们。 */
    expect(keys).toContain("orderNumber");
    expect(keys).not.toContain("createdAt");
    expect(keys).not.toContain("id");
  });

  it("统一格式化：dictionary→label、boolean→是/否、percentage→%、durationMinutes→小时分钟、空值→—", () => {
    const service = new TablePrintService(registryWith({ code: resource }), {} as never);
    const format = service.formatValue.bind(service);
    expect(format({ key: "status", label: "状态", type: "dictionary", editable: true, options: [{ value: "NORMAL", label: "正常" }] }, "正常")).toBe("正常");
    expect(format({ key: "enabled", label: "状态", type: "boolean", editable: true }, true)).toBe("是");
    expect(format({ key: "enabled", label: "状态", type: "boolean", editable: true }, false)).toBe("否");
    expect(format({ key: "rate", label: "比例", type: "number", editable: true, format: "percentage" }, 0.8)).toBe("80%");
    expect(format({ key: "rate", label: "比例", type: "number", editable: true, format: "percentage", percentageScale: "percent" }, 80)).toBe("80%");
    expect(format({ key: "minutes", label: "时长", type: "number", editable: true, format: "durationMinutes" }, 630)).toBe("10小时30分钟");
    expect(format({ key: "remark", label: "备注", type: "text", editable: true }, null)).toBe("—");
    expect(format({ key: "members", label: "成员", type: "member", editable: true, multiple: true }, ["张三", "李四"])).toBe("张三、李四");
  });

  it("打印人：优先 displayName，其次 username，绝不显示 userId/UUID", async () => {
    const registry = registryWith({ code: resource, printRows: async () => ({ rows: [], total: 0 }) });
    const service = new TablePrintService(registry, {} as never);
    const permissions = fullPrintPermissions;
    const withName = await service.render(resource, { rangeType: "FILTERED" }, {
      ...actor(permissions), userId: "f6756112-dfef-4082-b250-96a3b7607b1a", displayName: "崔玮杰", username: "cuiweijie"
    });
    expect(withName.meta.printedBy).toBe("崔玮杰");
    const withoutName = await service.render(resource, { rangeType: "FILTERED" }, {
      ...actor(permissions), userId: "f6756112-dfef-4082-b250-96a3b7607b1a", username: "cuiweijie"
    });
    expect(withoutName.meta.printedBy).toBe("cuiweijie");
    const neither = await service.render(resource, { rangeType: "FILTERED" }, {
      ...actor(permissions), userId: "f6756112-dfef-4082-b250-96a3b7607b1a", displayName: "  ", username: ""
    });
    expect(neither.meta.printedBy).toBe("—");
    /* 任何情况下都不得把 UUID 作为打印人输出。 */
    for (const dto of [withName, withoutName, neither]) expect(JSON.stringify(dto.meta.printedBy)).not.toContain("f6756112");
  });

  it("NOT_APPLICABLE 的 resource 拒绝打印并给出真实产品理由", async () => {
    const service = new TablePrintService(registryWith({ code: "roles" }), {} as never);
    await expect(service.manifest("roles", { rangeType: "FILTERED" }, actor(["*"]))).rejects.toThrow(/角色树配置模式/);
  });

  it("能力清单覆盖全部正式 resource，且没有 UNKNOWN", async () => {
    const service = new TablePrintService(registryWith({ code: resource }), {} as never);
    const capabilities = service.capabilities(actor(["*"], { isSystemAdmin: true }));
    expect(capabilities.every((entry) => entry.print.status === "PRINTABLE" || entry.print.status === "NOT_APPLICABLE")).toBe(true);
  });
});
