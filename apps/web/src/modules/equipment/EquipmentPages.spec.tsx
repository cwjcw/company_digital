import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App as AntApp } from "antd";
import dayjs from "dayjs";
import { tablePermissionFieldsFor } from "@kdos/contracts";
import { api } from "../../api";
import { EquipmentDashboardPage, EquipmentRegisterPage, EquipmentStatusReportPage } from "./EquipmentPages";
import { equipmentStatusReportDateDisabled } from "./equipment-status-date-window";
import { downloadApiFile } from "../../shared/legacy-ui";

const chartProps = vi.hoisted(() => [] as Array<{ option: any; ariaLabel: string; empty?: boolean }>);

vi.mock("../../api", () => ({
  api: vi.fn(),
  getValue: vi.fn(),
  containsText: vi.fn()
}));

vi.mock("../../shared/legacy-ui", async () => {
  const actual = await vi.importActual<typeof import("../../shared/legacy-ui")>("../../shared/legacy-ui");
  return { ...actual, downloadApiFile: vi.fn(async () => undefined) };
});

vi.mock("../../shared/charts", async () => {
  const React = await import("react");
  return {
    KdosChart: (props: { option: any; ariaLabel: string; empty?: boolean }) => {
      chartProps.push(props);
      return React.createElement("div", { role: "img", "aria-label": props.ariaLabel, "data-kdos-chart": "true" });
    },
    formatChartDate: (value: string | undefined) => value ? `${Number(value.slice(5, 7))}月${Number(value.slice(8, 10))}日` : "—",
    formatChartDuration: (value: number | null | undefined) => value == null ? "—" : `${Math.floor(value / 60)}小时${value % 60 ? `${value % 60}分钟` : ""}`,
    formatChartPercent: (value: number | null | undefined) => value == null ? "—" : `${Number(value).toFixed(1)}%`
  };
});

afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<AntApp><QueryClientProvider client={client}><EquipmentStatusReportPage /></QueryClientProvider></AntApp>);
}

function renderDashboard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<AntApp><QueryClientProvider client={client}><EquipmentDashboardPage /></QueryClientProvider></AntApp>);
}

function shanghaiYesterday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  return new Date(Date.UTC(Number(value("year")), Number(value("month")) - 1, Number(value("day")) - 1)).toISOString().slice(0, 10);
}

const trendRows = Array.from({ length: 7 }, (_, index) => ({ date: `2026-09-${String(index + 15).padStart(2, "0")}`, expectedEquipmentCount: 100, filledEquipmentCount: 90 + index, unfilledEquipmentCount: 10 - index, reportingRate: 90 + index, plannedRuntimeMinutes: 47_940, runtimeMinutes: 37_680, utilizationRate: index === 0 ? null : index === 6 ? 105 : 78.6 }));
const divisionTwoTrendRows = trendRows.map((row, index) => ({ ...row, expectedEquipmentCount: 50, filledEquipmentCount: 35 + index, unfilledEquipmentCount: 15 - index, reportingRate: 70 + index, plannedRuntimeMinutes: 4_320, runtimeMinutes: index === 6 ? 4_752 : 3_240, utilizationRate: index === 0 ? null : index === 6 ? 110 : 75 }));
const equipmentDashboardReadPermissions = ["equipment-dashboard:*:read", ...tablePermissionFieldsFor("equipment-dashboard").map((field) => `equipment-dashboard:${field.key}:read`)];

const dashboardResponse = {
  windowStart: "2026-09-14", windowEnd: "2026-09-14", windowDays: 1,
  metrics: { dailyRecordedEquipment: 1 }, divisionRows: [], departmentRows: [], filters: { divisions: [], departments: [] },
  operationsMonitoring: {
    yesterday: { date: "2026-09-21", expectedEquipmentCount: 150, filledEquipmentCount: 120, unfilledEquipmentCount: 30, reportingRate: 80, plannedRuntimeMinutes: 1080, runtimeMinutes: 1380, utilizationRate: 83.3 },
    yesterdayDivisionRows: [
      { divisionId: "division-1", division: "凯南事业一部", expectedEquipmentCount: 100, filledEquipmentCount: 90, unfilledEquipmentCount: 10, reportingRate: 90, plannedRuntimeMinutes: 1080, runtimeMinutes: 900, utilizationRate: 83.3 },
      { divisionId: "division-2", division: "凯南事业二部", expectedEquipmentCount: 50, filledEquipmentCount: 30, unfilledEquipmentCount: 20, reportingRate: 60, plannedRuntimeMinutes: 0, runtimeMinutes: 480, utilizationRate: null }
    ],
    yesterdayDepartmentRows: [
      { divisionId: "division-1", division: "凯南事业一部", departmentId: "department-1", department: "五金车间", expectedEquipmentCount: 20, filledEquipmentCount: 19, unfilledEquipmentCount: 1, reportingRate: 95, plannedRuntimeMinutes: 480, runtimeMinutes: 420, utilizationRate: 87.5 },
      { divisionId: "division-1", division: "凯南事业一部", departmentId: "department-2", department: "木作车间", expectedEquipmentCount: 80, filledEquipmentCount: 71, unfilledEquipmentCount: 9, reportingRate: 88.8, plannedRuntimeMinutes: 600, runtimeMinutes: 480, utilizationRate: 80 },
      { divisionId: "division-2", division: "凯南事业二部", departmentId: "department-3", department: "五金车间", expectedEquipmentCount: 50, filledEquipmentCount: 30, unfilledEquipmentCount: 20, reportingRate: 60, plannedRuntimeMinutes: 0, runtimeMinutes: 480, utilizationRate: null }
    ],
    sevenDayTrend: {
      total: trendRows,
      divisions: [
        { divisionId: "division-1", divisionName: "凯南事业一部", rows: trendRows },
        { divisionId: "division-2", divisionName: "凯南事业二部", rows: divisionTwoTrendRows }
      ]
    }
  }
};

describe("equipment status report date window", () => {
  const today = dayjs("2026-10-06");

  it("matches the backend ten-day inclusive boundary", () => {
    expect(equipmentStatusReportDateDisabled(today, today)).toBe(false);
    expect(equipmentStatusReportDateDisabled(today.subtract(7, "day"), today)).toBe(false);
    expect(equipmentStatusReportDateDisabled(today.subtract(8, "day"), today)).toBe(false);
    expect(equipmentStatusReportDateDisabled(today.subtract(9, "day"), today)).toBe(false);
    expect(equipmentStatusReportDateDisabled(today.subtract(10, "day"), today)).toBe(true);
    expect(equipmentStatusReportDateDisabled(today.add(1, "day"), today)).toBe(true);
  });
});

describe("EquipmentStatusReportPage live permissions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    chartProps.length = 0;
  });

  it("does not trust stale local permissions to open the create dialog", async () => {
    localStorage.setItem("sessionUser", JSON.stringify({ permissions: ["equipment-status-report:*:create"] }));
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/auth/me") return { permissions: [] } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage();
    await waitFor(() => expect(api).toHaveBeenCalledWith("/auth/me"));
    expect(screen.queryByRole("button", { name: /填报设备状态/ })).not.toBeInTheDocument();
    expect(vi.mocked(api).mock.calls.some(([path]) => path === "/equipment/status-options")).toBe(false);
  });

  it("loads status equipment candidates and opens the dialog with live create permission", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/auth/me") return { permissions: ["equipment-status-report:*:create"] } as never;
      if (path === "/equipment/status-options") return {
        equipment: [{ id: "asset-1", equipmentCode: "A001", equipmentName: "设备甲", divisionId: "d1", divisionName: "事业一部", usageDepartmentId: null, usageDepartmentName: "生产部" }],
        users: [], organizations: [], faultReasons: []
      } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage();
    const button = await screen.findByRole("button", { name: /填报设备状态/ });
    expect(screen.getByRole("button", { name: /导出模板/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^导入$/ })).not.toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(api).mock.calls.some(([path]) => path === "/equipment/status-options")).toBe(true));
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "填报设备状态" });
    expect(within(dialog).getAllByRole("spinbutton").map((input) => (input as HTMLInputElement).value)).toEqual(["0", "0", "0", "0", "0", "0"]);
  });

  it("deletes a status row with its optimistic version in the query string", async () => {
    localStorage.setItem("sessionUser", JSON.stringify({ permissions: [
      "equipment-status-report:equipmentCode:read"
    ] }));
    const row = {
      id: "status-1", equipmentId: "asset-1", equipmentCode: "A001", equipmentName: "设备甲",
      divisionId: "d1", divisionName: "事业一部", usageDepartmentId: null, usageDepartmentName: "生产部",
      reportDate: "2026-09-07", runtimeMinutes: 60, faultMinutes: 0, faultReason: null,
      responsibleUserIds: [], responsibleUsers: [], version: 3
    };
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/auth/me") return { isSystemAdmin: true, permissions: [] } as never;
      if (path === "/equipment/status-reports/status-1?expectedVersion=3" && init?.method === "DELETE") return { id: row.id, active: false, version: 4 } as never;
      if (path.startsWith("/equipment/status-reports?")) return { rows: [row], total: 1, page: 1, pageSize: 50 } as never;
      throw new Error(`unexpected request: ${path}`);
    });

    renderPage();
    const deleteButton = await screen.findByRole("button", { name: "删除" }, { timeout: 10_000 });
    expect(deleteButton).toBeDisabled();
    const equipmentCode = await screen.findByText("A001");
    const rowCheckbox = equipmentCode.closest("tr")?.querySelector("input[type=checkbox]");
    expect(rowCheckbox).not.toBeNull();
    fireEvent.click(rowCheckbox!);
    await waitFor(() => expect(deleteButton).toBeEnabled());
    fireEvent.click(deleteButton);
    const dialog = await screen.findByRole("dialog", { name: "确认删除选中的 1 条设备状态填报？" });
    fireEvent.click(dialog.querySelector(".ant-modal-confirm-btns .ant-btn-primary")!);

    await waitFor(() => expect(api).toHaveBeenCalledWith("/equipment/status-reports/status-1?expectedVersion=3", { method: "DELETE" }));
  }, 15_000);

  it("keeps an old-template preview failure visible and offers the latest template", async () => {
    const legacyMessage = "当前导入文件使用的是旧版设备状态模板，缺少“计划运行时间”字段。设备状态模板已升级，请重新下载最新模板，填写“计划运行时间”后再上传。";
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/auth/me") return { permissions: ["equipment-status-report:*:read", "equipment-status-report:*:import"] } as never;
      if (path === "/table-filters/resources") return [{ code: "equipment-status-report", filterableFields: ["equipmentCode"] }] as never;
      if (path.startsWith("/equipment/status-reports?")) return { rows: [], total: 0, page: 1, pageSize: 50 } as never;
      if (path === "/equipment/status-reports/import-preview") throw new Error(legacyMessage);
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage();
    const upload = await screen.findByRole("button", { name: /导入/ });
    const input = upload.closest("span")?.querySelector("input[type=file]") ?? document.querySelector("input[type=file]");
    expect(input).toBeTruthy();
    const file = new File(["old-template"], "旧版设备状态模板.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    fireEvent.change(input!, { target: { files: [file] } });
    await waitFor(() => expect(vi.mocked(api).mock.calls.some(([path]) => path === "/equipment/status-reports/import-preview")).toBe(true), { timeout: 10_000 });
    expect(vi.mocked(api).mock.calls.filter(([path]) => path === "/equipment/status-reports/import-preview")).toHaveLength(1);

    const dialog = await screen.findByRole("dialog", { name: "导入失败" });
    expect(within(dialog).getByText(legacyMessage)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "下载最新模板" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "设备状态导入预览" })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "下载最新模板" }));
    await waitFor(() => expect(vi.mocked(downloadApiFile)).toHaveBeenCalledWith("/equipment/status-reports/import-template", "设备状态填报导入模板.xlsx"));
  });

  it("keeps confirmation failures in the preview modal and clears them on a successful retry", async () => {
    let confirmAttempts = 0;
    const confirmError = "ck_equipment_status_planned_runtime：计划运行时间必须为非负数";
    const preview = {
      fileHash: "a".repeat(64), signature: "signature", total: 1, createCount: 1, updateCount: 0, unchangedCount: 0,
      rows: [{ rowNumber: 2, divisionName: "事业一部", equipmentCode: "KN-020YK005", equipmentName: "设备甲", reportDate: "2026-09-26", plannedRuntimeMinutes: 0, runtimeMinutes: 0, faultMinutes: 0, faultReason: null, equipmentId: "asset-1", action: "CREATE" }],
      errors: []
    };
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/auth/me") return { permissions: ["equipment-status-report:*:read", "equipment-status-report:*:import"] } as never;
      if (path === "/table-filters/resources") return [{ code: "equipment-status-report", filterableFields: ["equipmentCode"] }] as never;
      if (path.startsWith("/equipment/status-reports?")) return { rows: [], total: 0, page: 1, pageSize: 50 } as never;
      if (path === "/equipment/status-reports/import-preview") return preview as never;
      if (path === "/equipment/status-reports/import-confirm" && init?.method === "POST") {
        confirmAttempts += 1;
        if (confirmAttempts === 1) throw new Error(confirmError);
        return { created: 1, updated: 0, unchanged: 0, repeated: false } as never;
      }
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage();
    const upload = await screen.findByRole("button", { name: /导入/ });
    const input = upload.closest("span")?.querySelector("input[type=file]") ?? document.querySelector("input[type=file]");
    const file = new File(["zero-runtime"], "设备状态.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    fireEvent.change(input!, { target: { files: [file] } });

    const dialog = await screen.findByRole("dialog", { name: "设备状态导入预览" });
    fireEvent.click(within(dialog).getByRole("button", { name: "确认导入" }));
    await waitFor(() => expect(within(dialog).getByText("导入失败")).toBeInTheDocument());
    expect(within(dialog).getByText(confirmError)).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "确认导入" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "设备状态导入预览" })).not.toBeInTheDocument());
    expect(confirmAttempts).toBe(2);
  });

  it("clears a confirmation failure when a new file enters preview", async () => {
    const confirmError = "导入事务失败，请稍后重试";
    const preview = {
      fileHash: "b".repeat(64), signature: "signature", total: 1, createCount: 1, updateCount: 0, unchangedCount: 0,
      rows: [{ rowNumber: 2, divisionName: "事业一部", equipmentCode: "KN-020YK005", equipmentName: "设备甲", reportDate: "2026-09-26", plannedRuntimeMinutes: 0, runtimeMinutes: 0, faultMinutes: 0, faultReason: null, equipmentId: "asset-1", action: "CREATE" }],
      errors: []
    };
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/auth/me") return { permissions: ["equipment-status-report:*:read", "equipment-status-report:*:import"] } as never;
      if (path === "/table-filters/resources") return [{ code: "equipment-status-report", filterableFields: ["equipmentCode"] }] as never;
      if (path.startsWith("/equipment/status-reports?")) return { rows: [], total: 0, page: 1, pageSize: 50 } as never;
      if (path === "/equipment/status-reports/import-preview") return { ...preview, fileHash: `${preview.fileHash.slice(0, 63)}${String(vi.mocked(api).mock.calls.filter(([calledPath]) => calledPath === path).length)}` } as never;
      if (path === "/equipment/status-reports/import-confirm" && init?.method === "POST") throw new Error(confirmError);
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage();
    const upload = await screen.findByRole("button", { name: /导入/ });
    const input = upload.closest("span")?.querySelector("input[type=file]") ?? document.querySelector("input[type=file]");
    const file = new File(["first"], "设备状态-1.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    fireEvent.change(input!, { target: { files: [file] } });
    const dialog = await screen.findByRole("dialog", { name: "设备状态导入预览" });
    fireEvent.click(within(dialog).getByRole("button", { name: "确认导入" }));
    await waitFor(() => expect(within(dialog).getByText(confirmError)).toBeInTheDocument());

    const newFile = new File(["second"], "设备状态-2.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const newInput = document.querySelector("input[type=file]") ?? input;
    fireEvent.change(newInput!, { target: { files: [newFile] } });
    await waitFor(() => expect(vi.mocked(api).mock.calls.filter(([calledPath]) => calledPath === "/equipment/status-reports/import-preview")).toHaveLength(2), { timeout: 15_000 });
    const newDialog = await screen.findByRole("dialog", { name: "设备状态导入预览" });
    expect(within(newDialog).queryByText(confirmError)).not.toBeInTheDocument();
  }, 15_000);
});

describe("EquipmentRegisterPage server filters", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it("only exposes the single advanced filter entry (legacy 筛选 drawer and header filters removed)", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/auth/me") return { permissions: ["equipment-register:*:read"] } as never;
      if (path === "/directory/users") return [] as never;
      if (path === "/table-filters/resources") return [{ code: "equipment-register", filterableFields: ["equipmentCode", "monitored"] }] as never;
      if (path.startsWith("/equipment/assets?")) return { rows: [], total: 0, page: 1, pageSize: 50 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(<QueryClientProvider client={client}><EquipmentRegisterPage /></QueryClientProvider>);

    await waitFor(() => expect(view.container.querySelector('[data-resource="equipment-register"]')).toBeInTheDocument());
    const toolbar = view.container.querySelector<HTMLElement>('[data-resource="equipment-register"] .kdos-data-table-toolbar')!;
    /* KN-FILTER-002：工具栏只保留快速搜索 + 高级筛选。 */
    expect(await within(toolbar).findByRole("button", { name: /高级筛选/ })).toBeEnabled();
    expect(within(toolbar).queryByRole("button", { name: /^筛选/ })).not.toBeInTheDocument();
    /* 列头不再提供第二套筛选入口。 */
    expect(view.container.querySelectorAll(".ant-table-filter-trigger").length).toBe(0);
  });

  it("renders planned startup time in hours and minutes", async () => {
    localStorage.setItem("sessionUser", JSON.stringify({ permissions: [
      "equipment-register:plannedStartupMinutes:read"
    ] }));
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/auth/me") return { permissions: ["equipment-register:*:read"] } as never;
      if (path.startsWith("/equipment/assets?")) return { rows: [{
        id: "asset-1", divisionId: "d1", divisionName: "事业一部", usageDepartmentId: null, usageDepartmentName: "生产部",
        equipmentCode: "A001", equipmentName: "设备甲", purchaseDate: null, plannedStartupMinutes: 510,
        monitored: false, responsibleUserIds: [], responsibleUsers: [], version: 1
      }], total: 1, page: 1, pageSize: 50 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><EquipmentRegisterPage /></QueryClientProvider>);

    expect(await screen.findByText("8小时30分钟")).toBeInTheDocument();
  });
});

describe("EquipmentDashboardPage date filters", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ permissions: equipmentDashboardReadPermissions }));
    chartProps.length = 0;
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/equipment/dashboard?")) return dashboardResponse as never;
      throw new Error(`unexpected request: ${path}`);
    });
  });

  const dashboardPaths = () => vi.mocked(api).mock.calls.map(([path]) => String(path)).filter((path) => path.startsWith("/equipment/dashboard?"));
  const selectPeriod = async (label: string) => {
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "设备驾驶舱统计周期" }));
    const option = await screen.findByText(label, { selector: ".ant-select-item-option-content" });
    fireEvent.click(option.parentElement!);
  };

  it("defaults to Shanghai yesterday in day mode and requests the matching daily window", async () => {
    renderDashboard();
    const expected = shanghaiYesterday();
    await waitFor(() => expect(dashboardPaths()).toContain(`/equipment/dashboard?periodType=day&period=${expected}`));
    expect(screen.getByText("按日", { selector: ".ant-select-selection-item" })).toBeInTheDocument();
    expect(screen.getByLabelText("设备驾驶舱统计日期")).toHaveValue(expected);
    expect(screen.getByText("有数据设备")).toBeInTheDocument();
  });

  it("renders total and per-division ECharts dual-line trends with one shared axis", async () => {
    const view = renderDashboard();
    expect(await screen.findByText("设备运行与填报监控")).toBeInTheDocument();
    expect(await screen.findByText("9月21日填报率")).toBeInTheDocument();
    expect(screen.getAllByText("80.0%").length).toBeGreaterThan(0);
    expect(screen.getByText("9月21日稼动率")).toBeInTheDocument();
    expect(screen.getByText("实际 23小时0分钟 / 计划 18小时0分钟")).toBeInTheDocument();
    expect(screen.getByText("9月21日事业部填报与稼动情况")).toBeInTheDocument();
    expect(screen.getByText("9月21日部门填报与稼动情况")).toBeInTheDocument();
    const divisionMonitoringTable = screen.getByText("9月21日事业部填报与稼动情况").closest(".ant-card") as HTMLElement;
    const departmentMonitoringTable = screen.getByText("9月21日部门填报与稼动情况").closest(".ant-card") as HTMLElement;
    expect(within(divisionMonitoringTable).queryAllByText("使用部门/车间")).toHaveLength(0);
    expect(within(departmentMonitoringTable).queryAllByText("使用部门/车间").length).toBeGreaterThan(0);
    expect(screen.getAllByText("所属事业部").length).toBeGreaterThan(0);
    expect(screen.getAllByText("事业一部").length).toBeGreaterThan(0);
    expect(screen.getAllByText("事业二部").length).toBeGreaterThan(0);
    expect(screen.getAllByText("五金车间")).toHaveLength(2);
    expect(screen.getByText("100")).toBeInTheDocument();
    expect(screen.getByText("7小时0分钟")).toBeInTheDocument();
    expect(screen.getByText("87.5%")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.queryByText("层级")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "最近7天（截至9月21日）总体填报率与稼动率趋势" })).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: /最近7天（截至9月21日）填报率与稼动率趋势/ })).toHaveLength(2);
    expect(view.container.querySelectorAll("[data-kdos-chart='true']")).toHaveLength(3);
    const options = chartProps.slice(-3).map((props) => props.option);
    expect(options).toHaveLength(3);
    for (const option of options) {
      expect(option.series).toHaveLength(2);
      expect(option.xAxis.data).toEqual(trendRows.map((row) => row.date));
      expect(option.yAxis.min).toBe(0);
      expect(option.yAxis.max).toBe(120);
    }
    expect(options[0].series[1].data[0]).toBeNull();
    expect(options[0].series[1].data[6]).toBe(105);
    expect(options[0].tooltip.formatter([{ dataIndex: 6 }])).toContain("实际运行 628小时");
    expect(options[0].tooltip.formatter([{ dataIndex: 6 }])).toContain("稼动率 105.0%");
  }, 15_000);

  it("restores Shanghai yesterday on clear and retains month, year, and custom filters", async () => {
    renderDashboard();
    const expected = shanghaiYesterday();
    await waitFor(() => expect(dashboardPaths()).toContain(`/equipment/dashboard?periodType=day&period=${expected}`));

    await selectPeriod("按月");
    await waitFor(() => expect(dashboardPaths().some((path) => new URL(path, "http://kdos.local").searchParams.get("periodType") === "month")).toBe(true));
    await selectPeriod("按年");
    await waitFor(() => expect(dashboardPaths().some((path) => new URL(path, "http://kdos.local").searchParams.get("periodType") === "year")).toBe(true));
    await selectPeriod("自定义日期");
    await waitFor(() => expect(dashboardPaths().some((path) => new URL(path, "http://kdos.local").searchParams.get("periodType") === "custom")).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "清空筛选" }));
    await waitFor(() => expect(dashboardPaths().at(-1)).toBe(`/equipment/dashboard?periodType=day&period=${expected}`));
  }, 15_000);
});

describe("equipment dashboard detail and six exports", () => {
  const asset = { equipmentId: "asset-1", divisionName: "事业四部", usageDepartmentName: "木作车间", equipmentCode: "00001", equipmentName: "未填设备甲", responsibleUsers: [{ id: "user-1", displayName: "责任人甲" }] };
  let response: any;
  let permissions: string[];
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear(); chartProps.length = 0;
    localStorage.setItem("sessionUser", JSON.stringify({ permissions: equipmentDashboardReadPermissions }));
    permissions = ["*"];
    response = { ...dashboardResponse, windowEnd: "2026-10-06", unreportedEquipmentRows: [asset], divisionRows: [{ division: "事业四部", equipmentCount: 100 }], departmentRows: [{ division: "事业四部", department: "木作车间" }], equipmentRows: Array.from({ length: 2 }, (_, i) => ({ ...asset, equipmentId: `equipment-${i}`, division: "事业四部", department: "木作车间", equipmentCode: String(i).padStart(5, "0") })) };
    vi.mocked(downloadApiFile).mockResolvedValue(undefined);
    vi.mocked(api).mockImplementation(async path => {
      if (path === "/auth/me") return { permissions } as never;
      if (String(path).startsWith("/equipment/dashboard?")) return response as never;
      throw new Error(`unexpected request: ${path}`);
    });
  });
  const card = (title: string) => within(screen.getByText(title).closest(".ant-card")! as HTMLElement);
  it("shows master-data fields and all six title-level export buttons with a common full-filter URL", async () => {
    renderDashboard(); await waitFor(() => expect(card("未填报设备明细").getByText("未填设备甲")).toBeTruthy()); expect(card("未填报设备明细").getByText("责任人甲")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByRole("button", { name: /导出 Excel/ })).toHaveLength(6));
    const tables = ["division_reporting", "department_reporting", "unreported", "division_operation", "department_operation", "utilization_detail"];
    for (let index = 0; index < 6; index++) { fireEvent.click(screen.getAllByRole("button", { name: /导出 Excel/ })[index]!); await waitFor(() => expect(vi.mocked(downloadApiFile)).toHaveBeenCalledTimes(index + 1)); await waitFor(() => expect(screen.getAllByRole("button", { name: /导出 Excel/ })[index]).not.toBeDisabled()); }
    const query = vi.mocked(api).mock.calls.map(([path]) => String(path)).find(path => path.startsWith("/equipment/dashboard?"))!.split("?")[1];
    vi.mocked(downloadApiFile).mock.calls.forEach(([url, filename], index) => { expect(url).toBe(`/equipment/dashboard/export/${tables[index]}?${query}`); expect(filename).toMatch(/^equipment_[a-z_]+_2026-10-06\.xlsx$/); expect(url).not.toContain("pageSize"); });
  }, 15_000);
  it("prevents repeat clicks, restores the button, and displays download failures", async () => {
    let rejectDownload!: (error: Error) => void;
    vi.mocked(downloadApiFile).mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectDownload = reject; }));
    renderDashboard(); await waitFor(() => expect(card("未填报设备明细").getByText("未填设备甲")).toBeTruthy()); const button = card("未填报设备明细").getByRole("button", { name: /导出 Excel/ });
    fireEvent.click(button); fireEvent.click(button); expect(vi.mocked(downloadApiFile)).toHaveBeenCalledTimes(1); expect(button).toBeDisabled();
    rejectDownload(new Error("设备导出连接失败")); await screen.findByText("设备导出连接失败"); await waitFor(() => expect(button).not.toBeDisabled());
  });
  it("hides exports without export permission and disables empty data exports", async () => {
    permissions = ["equipment-dashboard:*:read", "equipment-dashboard:equipmentCode:read"];
    const view = renderDashboard(); await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith("/auth/me")); expect(screen.queryByRole("button", { name: /导出 Excel/ })).toBeNull(); view.unmount();
    permissions = ["*"]; response = { ...response, unreportedEquipmentRows: [], divisionRows: [], departmentRows: [], equipmentRows: [], operationsMonitoring: { ...response.operationsMonitoring, yesterdayDivisionRows: [], yesterdayDepartmentRows: [] } };
    renderDashboard(); await waitFor(() => expect(screen.getAllByRole("button", { name: /导出 Excel/ })).toHaveLength(6)); expect(screen.getAllByRole("button", { name: /导出 Excel/ }).every(button => (button as HTMLButtonElement).disabled)).toBe(true); expect(vi.mocked(downloadApiFile)).not.toHaveBeenCalled();
  });
  it("exports the same division and department filters as the dashboard request", async () => {
    response.filters = { divisions: [{ id: "division-4", name: "事业四部" }], departments: [{ id: "department-4", name: "木作车间" }] };
    renderDashboard(); await waitFor(() => expect(card("未填报设备明细").getByText("未填设备甲")).toBeTruthy());
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "设备驾驶舱事业部筛选" })); fireEvent.click((await screen.findAllByText("事业四部")).find(element => element.classList.contains("ant-select-item-option-content"))!);
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "设备驾驶舱部门筛选" })); fireEvent.click((await screen.findAllByText("木作车间")).find(element => element.classList.contains("ant-select-item-option-content"))!);
    await waitFor(() => expect(card("未填报设备明细").getByRole("button", { name: /导出 Excel/ })).not.toBeDisabled()); fireEvent.click(card("未填报设备明细").getByRole("button", { name: /导出 Excel/ }));
    await waitFor(() => expect(vi.mocked(downloadApiFile)).toHaveBeenCalled()); const [url] = vi.mocked(downloadApiFile).mock.calls[0]!; const params = new URL(url, "http://test").searchParams; expect(params.get("divisionId")).toBe("division-4"); expect(params.getAll("departmentId")).toEqual(["department-4"]);
  }, 15_000);
});
