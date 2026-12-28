import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { message } from "antd";
import { tablePermissionFieldsFor, type MpsLifecycleAvailability } from "@kdos/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router-dom";
import { ApiError, api } from "../../api";
import { MasterPlanResourcePage } from "./MasterPlanPages";

vi.mock("../../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../api")>()), api: vi.fn() }));

const groupConfirm = vi.hoisted(()=>vi.fn());
const appMessage = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), destroy: vi.fn() }));
vi.mock("antd", async (importOriginal) => {
  const actual = await importOriginal<typeof import("antd")>();
  const RealApp = actual.App;
  const stubNotification = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), open: vi.fn(), destroy: vi.fn() };
  const stubModal = { confirm: groupConfirm, info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn(), destroy: vi.fn() };
  const App = ((props: Parameters<typeof RealApp>[0]) => RealApp(props)) as typeof RealApp;
  (App as unknown as { useApp: () => unknown }).useApp = () => ({ message: appMessage, notification: stubNotification, modal: stubModal });
  return { ...actual, App, message: appMessage };
});

let currentLocation = "";

function LocationSpy() {
  const location = useLocation();
  currentLocation = `${location.pathname}${location.search}`;
  return null;
}

function ResourceRoute() {
  const { resource } = useParams();
  return <MasterPlanResourcePage resource={String(resource)} />;
}

const clients = new Set<QueryClient>();
function newClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.add(client);
  return client;
}

// Static AntD messages own roots outside RTL; release them and Query observers before jsdom teardown.
afterEach(async () => {
  await act(async () => {
    cleanup();
    message.destroy();
    await Promise.all([...clients].map(client => client.cancelQueries()));
    for (const client of clients) client.clear();
    clients.clear();
  });
});

function renderPage(resource: string, initialEntry = `/master-plan-system/${resource}`, client = newClient()) {
  currentLocation = initialEntry;
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[initialEntry]}>
          <LocationSpy />
          <Routes>
            <Route path="/master-plan-system/:resource" element={<ResourceRoute />} />
            <Route path="*" element={<div>未匹配路由</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    )
  };
}

describe('lifecycle menu independent permissions', () => {
  let availability: MpsLifecycleAvailability | undefined;
  beforeEach(() => {
    availability = { schemaReady: true, serviceReady: true, writesEnabled: false, previewAvailable: true, historicalCorrectionAvailable: true, unavailableReason: null,
      operations: { HOLD: {previewAvailable:true,writeSupported:true,confirmEnabled:false}, CANCEL:{previewAvailable:true,writeSupported:false,confirmEnabled:false}, RESTORE:{previewAvailable:true,writeSupported:true,confirmEnabled:false}, CANCEL_REMAINING:{previewAvailable:true,writeSupported:false,confirmEnabled:false} } };
    vi.clearAllMocks();localStorage.clear();
    localStorage.setItem('sessionUser',JSON.stringify({sub:'synthetic-user',permissions:['mps-base-plans:*:read','mps-base-plans:*:update','mps-base-plans:orderNumber:read']}));
    vi.mocked(api).mockImplementation(async(path:string)=>{
      if(path.startsWith('/auth/preferences/'))return {config:null} as never;
      if(path.endsWith('/meta'))return {resource:'mps-base-plans',lifecycle:availability,fields:[{key:'orderNumber',label:'订单编号',type:'text',editable:false}],createFields:[],actions:{update:true,viewWeekly:true}} as never;
      if(path.includes('/lifecycle/preview'))return {resource:'mps-base-plans',recordId:'synthetic-base',operation:'CANCEL',currentStatus:'ACTIVE',targetStatus:'CANCELLED',orderNumber:'SYN-ORDER',itemCode:'SYN-ITEM',divisionName:'合成事业部',plannedQuantity:'10',expectedVersion:1,facts:{reportCount:0,reportedQuantity:'0',outsourcingDependencies:0,workOrderDependencies:0},affectedPlans:[],allowed:false,blockers:['父计划消费者尚未完成'],requiredPermissions:[],writesEnabled:false,previewToken:'synthetic',expiresAt:Date.now()+300000} as never;
      if(path.includes('/resources/mps-base-plans?'))return {rows:[{id:'synthetic-base',orderNumber:'SYN-ORDER',weeklyPlanId:'synthetic-week',version:1,canUpdate:true}],total:1} as never;
      return [] as never;
    });
  });
  it('does not offer cancellation merely because ordinary plan editing is allowed',async()=>{
    renderPage('mps-base-plans');fireEvent.click(await screen.findByRole('button',{name:'更多操作'}));
    await screen.findByText('查看周计划');expect(screen.queryByText('取消计划')).not.toBeInTheDocument();
    expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('/lifecycle/'))).toBe(false);
  });
  it('opens a read-only risk preview only with the independent cancellation grant',async()=>{
    const session=JSON.parse(localStorage.getItem('sessionUser')!);session.permissions.push('mps-plan-cancel:*:update');localStorage.setItem('sessionUser',JSON.stringify(session));
    renderPage('mps-base-plans');fireEvent.click(await screen.findByRole('button',{name:'更多操作'}));
    fireEvent.click(await screen.findByText('取消计划'));await screen.findByText('父计划消费者尚未完成');
    expect(screen.getByRole('button',{name:'确认执行'})).toBeDisabled();
    expect(vi.mocked(api).mock.calls.some(([path])=>path.endsWith('/lifecycle/confirm'))).toBe(false);
  });
  it.each(['old-api', 'schema-missing', 'service-missing', 'incomplete-capability', 'operation-unavailable'])('hides lifecycle actions for an administrator when %s', async scenario => {
    localStorage.setItem('sessionUser', JSON.stringify({sub:'synthetic-admin',permissions:['*'],isSystemAdmin:true}));
    if (scenario === 'old-api') availability = undefined;
    else if (scenario === 'schema-missing') availability = {...availability!,schemaReady:false,writesEnabled:true};
    else if (scenario === 'service-missing') availability = {...availability!,serviceReady:false,previewAvailable:false};
    else if (scenario === 'incomplete-capability') availability = {previewAvailable:true,operations:availability!.operations} as MpsLifecycleAvailability;
    else for (const op of Object.values(availability!.operations)) op.previewAvailable = false;
    renderPage('mps-base-plans');fireEvent.click(await screen.findByRole('button',{name:'更多操作'}));
    await screen.findByText('查看周计划');
    for (const label of ['暂停计划','取消计划','恢复/确认有效','取消剩余需求']) expect(screen.queryByText(label)).not.toBeInTheDocument();
    expect(vi.mocked(api).mock.calls.some(([path])=>path.includes('/lifecycle/'))).toBe(false);
  });
});

describe("MasterPlanResourcePage create feedback", () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "user-1", permissions: ["*"], isSystemAdmin: true }));
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) {
        const fields = tablePermissionFieldsFor("mps-shipping-plans");
        return { resource: "mps-shipping-plans", fields, createFields: fields.filter((field) => field.editable || field.key === "divisionId"), actions: { create: true, createTemplate: true, update: true, delete: true, import: true, updateTemplate: true, export: true, batchUpdate: true } } as never;
      }
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans/import-template")) return new Blob(["template"]) as never;
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?")) return { rows: [], total: 0 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
  });

  afterEach(() => cleanup());

  it("标准业务表只显示公共导出，不再与导入同行重复显示", async () => {
    const implementation = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path, init) => path === "/table-exports/capabilities"
      ? [{ code: "mps-shipping-plans", supported: true, allowed: true }] as never
      : implementation(path, init));
    renderPage("mps-shipping-plans");
    await screen.findByRole("button", { name: /导入模板/ });
    await waitFor(() => expect(screen.getAllByRole("button", { name: /导\s*出/ })).toHaveLength(1));
  }, 15_000);

  it("同一个下载模板入口提供更新模板，并请求当前视图下的服务端模板", async () => {
    const implementation = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path, init) => path === "/table-exports/capabilities"
      ? [{ code: "mps-shipping-plans", supported: true, allowed: true }] as never
      : implementation(path, init));
    renderPage("mps-shipping-plans");
    fireEvent.click(await screen.findByRole("button", { name: /下载导入模板/ }));
    fireEvent.click(await screen.findByText("新增数据模板"));
    await waitFor(() => expect(vi.mocked(api).mock.calls.some(([path]) => String(path).includes("/import-template?mode=CREATE&view=ALL"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: /下载导入模板/ }));
    fireEvent.click(await screen.findByText("更新已有数据模板"));
    await waitFor(() => expect(vi.mocked(api).mock.calls.some(([path]) => String(path).includes("/import-template?mode=UPDATE&view=ALL"))).toBe(true));
  }, 15_000);

  it("shows a concrete validation error instead of silently ignoring confirm", async () => {
    renderPage("mps-shipping-plans");

    fireEvent.click(await screen.findByRole("button", { name: /新\s*增/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /OK|确\s*定/ }));

    await waitFor(() => expect(screen.getAllByText("请填写客户编码").length).toBeGreaterThan(0));
    expect(vi.mocked(api).mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    expect(dialog).toBeInTheDocument();
  }, 15_000);

  it("creates a shipping plan with item name, order date and model age all blank", async () => {
    const fallback = vi.mocked(api).getMockImplementation()!;
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations")) return [{ id: "division-1", name: "测试事业部", pathLabel: "测试事业部" }] as never;
      if (path === "/master-plan-system/resources/mps-shipping-plans" && init?.method === "POST") return { id: "synthetic-row", version: 1 } as never;
      return fallback(path, init);
    });
    renderPage("mps-shipping-plans");
    fireEvent.click(await screen.findByRole("button", { name: /新\s*增/ }));
    const dialog = await screen.findByRole("dialog");
    for (const [label, value] of [["客户编码", "TEST-C"], ["订单编号", "TEST-SO"], ["品项编码", "TEST-I"], ["计划数量", "1"]] as const) {
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    }
    const dueDate = within(dialog).getByLabelText("最迟客户交期");
    fireEvent.change(dueDate, { target: { value: "2026-10-30" } });
    fireEvent.keyDown(dueDate, { key: "Enter", code: "Enter" });
    fireEvent.mouseDown(within(dialog).getByLabelText("承接事业部"));
    fireEvent.click(await screen.findByText("测试事业部", { selector: ".kdos-organization-option" }));
    for (const label of ["品项名称", "下单日期", "新旧款"]) {
      expect(within(dialog).getByLabelText(label).closest(".ant-form-item")?.querySelector(".ant-form-item-required")).toBeNull();
    }
    fireEvent.click(within(dialog).getByRole("button", { name: /OK|确\s*定/ }));
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith("/master-plan-system/resources/mps-shipping-plans", expect.objectContaining({ method: "POST" })));
    const body = JSON.parse(String(vi.mocked(api).mock.calls.find(([path, init]) => path === "/master-plan-system/resources/mps-shipping-plans" && init?.method === "POST")![1]!.body));
    expect(body).toMatchObject({ customerCode: "TEST-C", orderNumber: "TEST-SO", itemCode: "TEST-I", latestCustomerDueDate: "2026-10-30", divisionId: "division-1" });
    for (const key of ["itemName", "orderDate", "modelAge"]) expect(body[key] ?? "").toBe("");
  }, 15_000);

  it("patches only the changed cell with expectedVersion after edit mode is entered", async () => {
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) {
        const fields = tablePermissionFieldsFor("mps-shipping-plans");
        return { resource: "mps-shipping-plans", fields, createFields: fields.filter((field) => field.editable || field.key === "divisionId"), actions: { create: true, update: true, delete: true, import: true, export: true, batchUpdate: true } } as never;
      }
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?") && !init) return { rows: [{ id: "row-1", version: 4, itemName: "旧品项名称", canUpdate: true }], total: 1 } as never;
      if (path === "/master-plan-system/resources/mps-shipping-plans/row-1" && init?.method === "PATCH") return { version: 5, values: { itemName: "新品项名称" } } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-shipping-plans");
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    const input = await screen.findByDisplayValue("旧品项名称"); fireEvent.change(input, { target: { value: "新品项名称" } }); fireEvent.blur(input);
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith("/master-plan-system/resources/mps-shipping-plans/row-1", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ itemName: "新品项名称", expectedVersion: 4 }) })));
    expect(await screen.findByDisplayValue("新品项名称")).toBeInTheDocument();
  }, 15_000);

  it("is read-only by default and becomes read-only again after exiting edit mode", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-shipping-plans", fields: [{ key: "itemName", label: "品项名称", type: "text", editable: true }], createFields: [], actions: { create: false, update: true, delete: false, import: false, export: false, batchUpdate: true } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?")) return { rows: [{ id: "row-1", version: 4, itemName: "只读品项", canUpdate: true }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-shipping-plans");
    expect(await screen.findByText("只读品项")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("只读品项")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /进入\s*编辑模式/ }));
    expect(await screen.findByDisplayValue("只读品项")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /退出\s*编辑模式/ }));
    await waitFor(() => expect(screen.queryByDisplayValue("只读品项")).not.toBeInTheDocument());
  });

  it("does not edit a field without field update permission", async () => {
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "user-1", permissions: ["mps-shipping-plans:*:read", "mps-shipping-plans:*:update", "mps-shipping-plans:itemName:read"] }));
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-shipping-plans", fields: [{ key: "itemName", label: "品项名称", type: "text", editable: true }], createFields: [], actions: { create: false, update: true, delete: false, import: false, export: false, batchUpdate: false } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?")) return { rows: [{ id: "row-1", version: 4, itemName: "无字段修改权", canUpdate: true }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-shipping-plans");
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    expect(screen.queryByDisplayValue("无字段修改权")).not.toBeInTheDocument();
    expect(await screen.findByText("无字段修改权", {}, { timeout: 5_000 })).toBeInTheDocument();
  });

  it("does not PATCH an unchanged value", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-shipping-plans", fields: [{ key: "itemName", label: "品项名称", type: "text", editable: true }], createFields: [], actions: { create: false, update: true, delete: false, import: false, export: false, batchUpdate: false } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?")) return { rows: [{ id: "row-1", version: 4, itemName: "未变化", canUpdate: true }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-shipping-plans");
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    fireEvent.blur(await screen.findByDisplayValue("未变化"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(vi.mocked(api).mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  });

  it("uses server-confirmed values and the latest version for consecutive blur saves", async () => {
    let save = 0;
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-shipping-plans", fields: [{ key: "itemName", label: "品项名称", type: "text", editable: true }], createFields: [], actions: { create: false, update: true, delete: false, import: false, export: false, batchUpdate: false } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?") && !init) return { rows: [{ id: "row-1", version: 4, itemName: "原值", canUpdate: true }], total: 1 } as never;
      if (path.endsWith("/row-1") && init?.method === "PATCH") return ++save === 1 ? { version: 5, values: { itemName: "服务端规范值" } } as never : { version: 6, values: { itemName: "第二次服务端值" } } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-shipping-plans");
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    let input = await screen.findByDisplayValue("原值"); fireEvent.change(input, { target: { value: "客户端值" } }); fireEvent.blur(input);
    input = await screen.findByDisplayValue("服务端规范值"); fireEvent.change(input, { target: { value: "第二次客户端值" } }); fireEvent.blur(input);
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith("/master-plan-system/resources/mps-shipping-plans/row-1", expect.objectContaining({ body: JSON.stringify({ itemName: "第二次客户端值", expectedVersion: 5 }) })));
    expect(await screen.findByDisplayValue("第二次服务端值")).toBeInTheDocument();
  }, 15_000);

  it("restores the old value when a version conflict rejects the save", async () => {
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-shipping-plans", fields: [{ key: "itemName", label: "品项名称", type: "text", editable: true }], createFields: [], actions: { create: false, update: true, delete: false, import: false, export: false, batchUpdate: false } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?") && !init) return { rows: [{ id: "row-1", version: 4, itemName: "冲突前原值", canUpdate: true }], total: 1 } as never;
      if (path.endsWith("/row-1") && init?.method === "PATCH") throw new Error("记录已被其他用户修改，请刷新后重试");
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-shipping-plans");
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    const input = await screen.findByDisplayValue("冲突前原值"); fireEvent.change(input, { target: { value: "不应保留" } }); fireEvent.blur(input);
    expect(await screen.findByDisplayValue("冲突前原值")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("不应保留")).not.toBeInTheDocument();
  }, 15_000);

  it("keeps batch modification available alongside inline editing", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-shipping-plans", fields: [{ key: "itemName", label: "品项名称", type: "text", editable: true }], createFields: [], actions: { create: false, update: true, delete: false, import: false, export: false, batchUpdate: true } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?")) return { rows: [{ id: "row-1", version: 4, itemName: "批量品项", canUpdate: true }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-shipping-plans");
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    const checkboxes = await screen.findAllByRole("checkbox"); fireEvent.click(checkboxes.at(-1)!);
    fireEvent.click(await screen.findByRole("button", { name: "批量修改" }));
    expect(await screen.findByRole("dialog", { name: /批量修改/ })).toBeInTheDocument();
    expect(screen.getByText(/本次操作将修改 1 条数据/)).toBeInTheDocument();
  }, 15_000);

  it("keeps preview and confirm failures visible instead of closing the import dialog", async () => {
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-shipping-plans", fields: [], createFields: [], actions: { create: false, update: false, delete: false, import: true, export: false, batchUpdate: false } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?")) return { rows: [], total: 0 } as never;
      if (path.endsWith("/import-preview")) return { total: 1255, errors: [], previewId: "22222222-2222-4222-8222-222222222222" } as never;
      if (path.endsWith("/import-confirm") && init?.method === "POST") throw new Error("记录版本已变化，请重新导出后导入");
      throw new Error(`unexpected request: ${path}`);
    });
    const { container } = renderPage("mps-shipping-plans");
    await screen.findByText("导入");
    const input = container.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["test"], "import.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] } });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("共解析 1255 条。确认后整批事务提交。")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: /确认导入|OK/ }));
    await waitFor(() => expect(within(dialog).getByText(/本次整批数据均未写入/)).toBeInTheDocument());
    expect(dialog).toBeInTheDocument();
  }, 15_000);
});

describe("allocation division autosave",()=>{
  const oldDivision="33333333-3333-4333-8333-333333333333",targetDivision="44444444-4444-4444-8444-444444444444";
  const configure=({previewAllowed=true,grouped=false,confirmBehavior="success",status="PENDING"}:{previewAllowed?:boolean;grouped?:boolean;confirmBehavior?:"success"|"committed-timeout"|"rejected";status?:string}={})=>{
    vi.clearAllMocks();localStorage.clear();localStorage.setItem("sessionUser",JSON.stringify({sub:"allocation-user",permissions:["*"]}));
    let division=oldDivision,confirmCalls=0,listReads=0;
    vi.mocked(api).mockImplementation(async(path:string,init?:RequestInit)=>{
      if(path.startsWith("/master-plan-system/references/organizations"))return [{id:oldDivision,pathLabel:"事业一部"},{id:targetDivision,pathLabel:"事业二部"}] as never;
      if(path==="/directory/users")return [] as never;
      if(path.endsWith("/meta")){const fields=tablePermissionFieldsFor("mps-order-allocations");return {resource:"mps-order-allocations",fields,createFields:[],actions:{create:true,update:true,delete:false,import:false,export:false,batchUpdate:true}} as never;}
      if(path.startsWith("/master-plan-system/resources/mps-order-allocations?")&&!init){listReads++;return {rows:[{id:"row-1",version:4,orderNumber:"SO-1",itemCode:"ITEM-1",allocatedQuantity:"10",divisionId:division,divisionName:division===targetDivision?"事业二部":"事业一部",canUpdate:true}],total:1} as never;}
      if(path.endsWith("/division-transfer/preview"))return {...(grouped?{allocationCount:2,totalAllocatedQuantity:"9.8",allocations:[{id:"row-1",allocatedQuantity:"5.9",supplierName:"旧供应商甲",targetSupplierName:"正式供应商乙"},{id:"row-2",allocatedQuantity:"3.9",supplierName:"旧供应商甲",targetSupplierName:"正式供应商乙"}]}:{}),allocationId:"row-1",version:4,orderNumber:"SO-1",itemCode:"ITEM-1",currentDivisionId:oldDivision,targetDivisionId:targetDivision,targetDivisionName:"事业二部",allocatedQuantity:"10",monthlyPlanCount:1,basePlanCount:1,weeklyPlanCount:0,executionWeeklyPlanCount:0,hasInbound:false,targetMonthlyPlanCount:0,linkedPlans:{monthly:[{id:"monthly-1",version:3,plannedQuantity:"10",deliveryNumber:null,status:"ACTIVE"}],base:[{id:"base-1",version:2,plannedQuantity:"10",deliveryNumber:"001",status:"ACTIVE"}],weekly:[]},targetLinkedPlans:{monthly:[],base:[],weekly:[]},canTransfer:previewAllowed,reasons:previewAllowed?[]:["已发现实际执行事实，不能自动转移"],previewFingerprint:"synthetic"} as never;
      if(path.endsWith("/division-transfer/confirm")){
        confirmCalls++;const body=JSON.parse(String(init?.body??"{}"));if(grouped)expect(body.confirmSourceGroup).toBe(true);expect(body.reason).toBe("手工修正承接事业部：事业一部→事业二部");expect(body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/i);
        if(confirmBehavior==="rejected")throw new ApiError("执行事实保护：该计划已有入库记录",409);
        if(confirmBehavior==="committed-timeout"){division=targetDivision;throw new ApiError("请求超时",0);}
        division=targetDivision;return {status:"PENDING",message:"事业部变更已提交，后续计划正在同步。"} as never;
      }
      if(path.includes("/division-transfer/")){
        if(status==="VERIFYING")throw new ApiError("未找到",404);
        return {allocationId:"row-1",status,message:status==="PARTIAL"?"集团及月度投影完成，仍有下游阶段待核验。":"后续计划正在同步。"} as never;
      }
      throw new Error(`unexpected request: ${path}`);
    });
    return {getConfirmCalls:()=>confirmCalls,getDivision:()=>division,getListReads:()=>listReads};
  };
  const selectTarget=async()=>{
    const {container}=renderPage("mps-order-allocations");
    await screen.findByText("SO-1");
    fireEvent.click(await screen.findByRole("button",{name:/进入\s*编辑模式/}));
    fireEvent.mouseDown(container.querySelector(".ant-table-row .ant-select-selector")!);
    fireEvent.click(await screen.findByText("事业二部",{selector:".kdos-organization-option"}));
    return container;
  };

  it("saves immediately from the organization select without a modal and tracks pending sync per row",async()=>{
    const fixture=configure({status:"PENDING"});const container=await selectTarget();
    await screen.findByText("后续同步中");
    expect(screen.queryByRole("dialog",{name:"变更承接事业部"})).not.toBeInTheDocument();
    expect(fixture.getConfirmCalls()).toBe(1);expect(fixture.getDivision()).toBe(targetDivision);
    expect(vi.mocked(api).mock.calls.some(([path,init])=>path.endsWith("/division-transfer/preview")&&init?.method==="POST")).toBe(true);
    expect(vi.mocked(api).mock.calls.some(([path,init])=>path.endsWith("/division-transfer/confirm")&&init?.method==="POST")).toBe(true);
    expect(vi.mocked(api).mock.calls.some(([path,init])=>path.endsWith("/row-1")&&init?.method==="PATCH")).toBe(false);
    expect(container.querySelector(".ant-table-row .ant-select-disabled")).toBeNull();
  },15_000);

  it("requires explicit confirmation of every shared-plan source and its exact total",async()=>{
    const fixture=configure({grouped:true});await selectTarget();
    await waitFor(()=>expect(groupConfirm).toHaveBeenCalled());
    expect(fixture.getConfirmCalls()).toBe(0);
    const options=groupConfirm.mock.calls.at(-1)![0];
    expect(options.title).toBe("整组变更承接事业部");
    render(options.content);
    expect(screen.getByText(/合计：9.8/)).toBeInTheDocument();
    expect(screen.getAllByText("供应商名称：旧供应商甲 → 正式供应商乙")).toHaveLength(2);
    expect(screen.getByText(/5.9 \+ 3.9/)).toBeInTheDocument();
    await act(async()=>options.onOk());
    await waitFor(()=>expect(fixture.getConfirmCalls()).toBe(1));
  },15_000);

  it("cancels the shared-plan transfer without a write",async()=>{
    const fixture=configure({grouped:true});const container=await selectTarget();
    await waitFor(()=>expect(groupConfirm).toHaveBeenCalled());
    await act(async()=>groupConfirm.mock.calls.at(-1)![0].onCancel());
    expect(fixture.getConfirmCalls()).toBe(0);expect(fixture.getDivision()).toBe(oldDivision);
    await waitFor(()=>expect(container.querySelector(".kdos-organization-selected-label")?.textContent).toBe("事业一部"));
  },15_000);

  it("refuses a preview blocker, restores the old value and never calls confirm",async()=>{
    const fixture=configure({previewAllowed:false});const container=await selectTarget();
    await waitFor(()=>expect(fixture.getConfirmCalls()).toBe(0));
    expect((await screen.findAllByText("事业一部")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(container.querySelector(".ant-table-row .ant-select-disabled")).toBeNull();
  },15_000);

  it("restores the original organization and shows the exact confirmation error",async()=>{
    const fixture=configure({confirmBehavior:"rejected"});const container=await selectTarget();
    await waitFor(()=>expect(fixture.getConfirmCalls()).toBe(1));
    await waitFor(()=>expect(container.querySelector(".kdos-organization-selected-label")?.textContent).toBe("事业一部"));
    expect(appMessage.error).toHaveBeenCalledWith("执行事实保护：该计划已有入库记录");
  },15_000);

  it("checks the formal status after an ambiguous response and never repeats confirmation",async()=>{
    const fixture=configure({confirmBehavior:"committed-timeout",status:"PENDING"});await selectTarget();
    await screen.findByText("后续同步中");
    expect(fixture.getConfirmCalls()).toBe(1);expect(fixture.getDivision()).toBe(targetDivision);
    expect(vi.mocked(api).mock.calls.some(([path])=>path.includes("/division-transfer/")&&!path.endsWith("/preview")&&!path.endsWith("/confirm"))).toBe(true);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  },15_000);

  it("surfaces PARTIAL without keeping the row in a saving state",async()=>{
    configure({status:"PARTIAL"});const container=await selectTarget();
    await screen.findByText("部分同步");
    expect(screen.queryByText("保存中")).not.toBeInTheDocument();
    expect(container.querySelector(".ant-table-row .ant-select-disabled")).toBeNull();
  },15_000);

  it("refreshes the allocation row from the server-confirmed division",async()=>{
    const fixture=configure({status:"PENDING"});await selectTarget();
    await screen.findByText("后续同步中");
    await waitFor(()=>expect(fixture.getListReads()).toBeGreaterThan(1));
    fireEvent.click(await screen.findByRole("button",{name:/退出\s*编辑模式/}));
    expect(await screen.findByText("事业二部")).toBeInTheDocument();
  },15_000);
});

describe("KDOS-SHIPPING-ORDER-DATE-ACTION-001 出货计划顶部删除", () => {
  const shippingRow = {
    id: "shipping-row-1", version: 4, customerCode: "C001", orderNumber: "O001", itemCode: "I001", itemName: "品项一",
    deliveryNumber: "1", orderDate: "2026-09-30", latestCustomerDueDate: "2026-10-15", plannedQuantity: "10",
    divisionId: null, modelAge: "NEW", enteredWeeklyPlan: false, canUpdate: true, canDelete: true
  };

  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "shipping-user", permissions: ["*"], isSystemAdmin: true }));
  });

  afterEach(() => cleanup());

  function mockShipping(deleteAllowed: boolean) {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) {
        const fields = tablePermissionFieldsFor("mps-shipping-plans");
        return { resource: "mps-shipping-plans", fields, createFields: [], actions: { create: false, update: true, delete: deleteAllowed, import: false, export: false, batchUpdate: false } } as never;
      }
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?")) return { rows: [shippingRow], total: 1 } as never;
      return [] as never;
    });
  }

  it("orderDate 和行级菜单均不承载删除，顶部删除在勾选后启用", async () => {
    mockShipping(true);
    const { container } = renderPage("mps-shipping-plans");
    const date = await screen.findByText("2026-09-30");
    const dateCell = date.closest("td");
    expect(dateCell?.querySelector('[aria-label="更多操作"]')).toBeNull();
    expect(dateCell).not.toHaveClass("kdos-row-actions-column");
    expect(screen.queryByRole("button", { name: "更多操作" })).not.toBeInTheDocument();
    const deleteButton = screen.getByRole("button", { name: "删除" });
    expect(deleteButton).toBeDisabled();
    const rowCheckboxes = container.querySelectorAll("tbody tr input[type=checkbox]");
    fireEvent.click(rowCheckboxes[rowCheckboxes.length - 1]!);
    expect(deleteButton).toBeEnabled();
  }, 15_000);

  it("没有 delete operation permission 时不显示顶部删除，也没有行内删除入口", async () => {
    mockShipping(false);
    renderPage("mps-shipping-plans");
    expect(await screen.findByText("2026-09-30")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "更多操作" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "删除" })).not.toBeInTheDocument();
  }, 15_000);

  it("选中 canDelete=false 的出货计划时顶部删除保持禁用", async () => {
    mockShipping(true);
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) {
        const fields = tablePermissionFieldsFor("mps-shipping-plans");
        return { resource: "mps-shipping-plans", fields, createFields: [], actions: { create: false, update: true, delete: true, import: false, export: false, batchUpdate: false } } as never;
      }
      if (path.startsWith("/master-plan-system/resources/mps-shipping-plans?")) return { rows: [{ ...shippingRow, canDelete: false }], total: 1 } as never;
      return [] as never;
    });
    const { container } = renderPage("mps-shipping-plans");
    await screen.findByText("2026-09-30");
    const rowCheckboxes = container.querySelectorAll("tbody tr input[type=checkbox]");
    fireEvent.click(rowCheckboxes[rowCheckboxes.length - 1]!);
    expect(screen.getByRole("button", { name: "删除" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "删除" })).toHaveAttribute("title", "选中记录中包含无删除权限的数据");
  }, 15_000);

  it("进入编辑模式后 orderDate 仍使用正式日期编辑器", async () => {
    mockShipping(true);
    renderPage("mps-shipping-plans");
    await screen.findByText("2026-09-30");
    fireEvent.click(screen.getByRole("button", { name: /进入\s*编辑模式/ }));
    const dateInput = await screen.findByDisplayValue("2026-09-30");
    expect(dateInput.closest("td")).not.toHaveClass("kdos-row-actions-column");
    expect(dateInput.closest("td")?.querySelector('[aria-label="更多操作"]')).toBeNull();
    const more = await screen.findByRole("button", { name: "更多操作" });
    fireEvent.click(more);
    expect(await screen.findByText("编辑")).toBeInTheDocument();
    const menu = document.querySelector(".ant-dropdown-menu");
    expect(menu).not.toBeNull();
    expect(within(menu as HTMLElement).queryByText("删除")).not.toBeInTheDocument();
  }, 15_000);
});

describe("MasterPlanResourcePage base-plan weekly feedback", () => {
  const basePlanId = "33333333-3333-4333-8333-333333333333";
  const baseMeta = { resource: "mps-base-plans", fields: tablePermissionFieldsFor("mps-base-plans"), createFields: [], actions: { create: false, update: true, delete: false, import: false, export: true, batchUpdate: false, viewWeekly: true } };
  const baseRow = {
    id: "row-1", version: 4, itemName: "基础品项", latestReviewDueDate: null,
    weeklyPlanState: "待完善", weeklyPlanMissingFields: "最迟评审交期、生产方式", weeklyPlanGenerationIssue: null, weeklyPlanId: null, canUpdate: true
  };

  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "user-1", permissions: ["*"], isSystemAdmin: true }));
  });

  afterEach(() => cleanup());

  const mockBasePlans = (overrides: Record<string, unknown> = {}) => {
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return baseMeta as never;
      if (path.startsWith("/master-plan-system/resources/mps-base-plans?") && !init) return { rows: [{ ...baseRow, ...overrides }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
  };

  it("renders the read-only weekly state, missing admission fields and the generation hint", async () => {
    mockBasePlans({ weeklyPlanGenerationIssue: "未维护工序周期" });
    renderPage("mps-base-plans");

    expect(await screen.findByText("待完善", {}, { timeout: 10_000 })).toBeInTheDocument();
    expect(screen.getByText("缺少：最迟评审交期、生产方式")).toBeInTheDocument();
    expect(screen.getByText("同步提示：未维护工序周期")).toBeInTheDocument();
  });

  it.each(["已具备条件，等待自动同步", "同步失败"])("renders the current weekly sync state %s", async state => {
    mockBasePlans({ weeklyPlanState: state, weeklyPlanMissingFields: null, weeklyPlanGenerationIssue: state === "同步失败" ? "同步事务异常" : null });
    renderPage("mps-base-plans");
    expect(await screen.findByText(state, {}, { timeout: 10_000 })).toBeInTheDocument();
  });

  it("shows the manual base-to-weekly action only with sync update permission", async () => {
    mockBasePlans();
    renderPage("mps-base-plans");
    await screen.findByText("待完善");
    const action = screen.getByText("同步到周计划").closest("button");
    if (!action?.parentElement) throw new Error("未找到同步到周计划按钮");
    const button = within(action.parentElement).getByRole("button", { name: /同步到周计划/ });
    expect(button).toBeInTheDocument();
    expect(button).toBeVisible();
    expect(button).toBe(action);
  });

  it("hides the manual base-to-weekly action without sync update permission", async () => {
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "user-1", permissions: ["mps-base-plans:*:read", "mps-base-plans:*:update"] }));
    mockBasePlans();
    renderPage("mps-base-plans");
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith("/master-plan-system/resources/mps-base-plans/meta"));
    expect(screen.queryByRole("button", { name: "同步到周计划" })).not.toBeInTheDocument();
  });

  it("requires confirmation before calling base-to-weekly", async () => {
    mockBasePlans();
    renderPage("mps-base-plans");
    await screen.findByText("待完善");
    fireEvent.click(screen.getByText("同步到周计划"));

    const dialog = await screen.findByText("确认同步到周计划？").then((title) => title.closest<HTMLElement>(".ant-modal"));
    expect(dialog).not.toBeNull();
    if (!dialog) throw new Error("confirmation modal did not open");
    expect(within(dialog).getByText("确认同步到周计划？")).toBeInTheDocument();
    expect(within(dialog).getByText(/该操作不是只同步当前筛选结果/)).toBeInTheDocument();
    expect(vi.mocked(api).mock.calls.some(([path, init]) => String(path).includes("/sync/base-to-weekly") && init?.method === "POST")).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: /取\s*消/ }));
  });

  it.each([
    [{ count: 3 }, "同步到周计划完成，共处理 3 条变更"],
    [{ count: 0 }, "同步完成，没有需要更新的数据"]
  ] as const)("calls base-to-weekly once and reports count=%s", async (result, successText) => {
    const success = vi.spyOn(message, "success").mockImplementation(() => undefined as never);
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return baseMeta as never;
      if (path.startsWith("/master-plan-system/resources/mps-base-plans?") && !init) return { rows: [{ ...baseRow }], total: 1 } as never;
      if (path === "/master-plan-system/sync/base-to-weekly" && init?.method === "POST") return result as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-base-plans");
    await screen.findByText("待完善");
    fireEvent.click(screen.getByText("同步到周计划"));
    const dialog = await screen.findByText("确认同步到周计划？").then((title) => title.closest<HTMLElement>(".ant-modal"));
    expect(dialog).not.toBeNull();
    if (!dialog) throw new Error("confirmation modal did not open");
    fireEvent.click(within(dialog).getByRole("button", { name: /确认同步/ }));

    await waitFor(() => expect(vi.mocked(api).mock.calls.filter(([path, init]) => path === "/master-plan-system/sync/base-to-weekly" && init?.method === "POST")).toHaveLength(1));
    expect(success).toHaveBeenCalledWith(successText);
    success.mockRestore();
  });

  it("shows the backend error and restores the action after a failed sync", async () => {
    const error = vi.spyOn(message, "error").mockImplementation(() => undefined as never);
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return baseMeta as never;
      if (path.startsWith("/master-plan-system/resources/mps-base-plans?") && !init) return { rows: [{ ...baseRow }], total: 1 } as never;
      if (path === "/master-plan-system/sync/base-to-weekly" && init?.method === "POST") throw new Error("后端真实错误");
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-base-plans");
    await screen.findByText("待完善");
    fireEvent.click(screen.getByText("同步到周计划"));
    const dialog = await screen.findByText("确认同步到周计划？").then((title) => title.closest<HTMLElement>(".ant-modal"));
    if (!dialog) throw new Error("confirmation modal did not open");
    fireEvent.click(within(dialog).getByRole("button", { name: /确认同步/ }));
    await waitFor(() => expect(error).toHaveBeenCalledWith("同步到周计划失败：后端真实错误"));
    expect(screen.getByRole("button", { name: /同步到周计划/ })).not.toBeDisabled();
    error.mockRestore();
  }, 10_000);

  it("locates the generated weekly plan by stable base_plan_id instead of a business search", async () => {
    mockBasePlans({ weeklyPlanState: "已进入周计划", weeklyPlanMissingFields: null, weeklyPlanId: basePlanId });
    renderPage("mps-base-plans");

    expect(await screen.findByText("已进入周计划", {}, { timeout: 10_000 })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "更多操作" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "查看周计划" }));

    /* 定位参数必须是基础计划自身的稳定 ID（上游关系），不是周计划 ID 或订单业务键。 */
    await waitFor(() => expect(currentLocation).toBe("/master-plan-system/mps-weekly-plans?basePlanId=row-1"));
  }, 20_000);

  it("shows the located base-plan notice on the weekly plan page and can clear the locator", async () => {
    const weeklyMeta = { resource: "mps-weekly-plans", fields: tablePermissionFieldsFor("mps-weekly-plans"), createFields: [], actions: { create: false, update: false, delete: false, import: false, export: false, batchUpdate: false } };
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return weeklyMeta as never;
      if (path.startsWith("/master-plan-system/resources/mps-weekly-plans?") && !init) return { rows: [{ id: "weekly-1", version: 1, orderNumber: "2026A027192" }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-weekly-plans", `/master-plan-system/mps-weekly-plans?page=1&pageSize=50&view=ALL&basePlanId=${basePlanId}`);

    expect(await screen.findByText("仅显示该事业部基础计划生成的周计划")).toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(api).mock.calls.some(([path]) => String(path).includes(`basePlanId=${basePlanId}`))).toBe(true));
    expect(vi.mocked(api).mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "清除定位" }));
    await waitFor(() => expect(currentLocation).toBe("/master-plan-system/mps-weekly-plans"));
  }, 20_000);

  it("invalidates both base plans and weekly plans after an inline save and surfaces the reconciliation failure", async () => {
    const client = newClient();
    let patched = false;
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return baseMeta as never;
      if (path === "/master-plan-system/resources/mps-base-plans/row-1" && init?.method === "PATCH") {
        patched = true;
        return { version: 5, values: { itemName: "新基础品项" }, reconciliation: { status: "FAILED", message: "基础计划已保存，但周计划生成失败：未维护工序周期" } } as never;
      }
      if (path.startsWith("/master-plan-system/resources/mps-base-plans?") && !init) return { rows: [{ ...baseRow, itemName: patched ? "新基础品项" : "基础品项" }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-base-plans", "/master-plan-system/mps-base-plans", client);
    const invalidated = vi.spyOn(client, "invalidateQueries");
    const warning = vi.spyOn(message, "warning").mockImplementation(() => undefined as never);

    expect(await screen.findByText("待完善", {}, { timeout: 10_000 })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    const input = await screen.findByDisplayValue("基础品项", {}, { timeout: 5_000 }); fireEvent.change(input, { target: { value: "新基础品项" } }); fireEvent.blur(input);

    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith("/master-plan-system/resources/mps-base-plans/row-1", expect.objectContaining({ method: "PATCH" })));
    await waitFor(() => expect(warning).toHaveBeenCalledWith("基础计划已保存，但周计划生成失败：未维护工序周期"));
    const invalidatedKeys = invalidated.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey ?? []));
    expect(invalidatedKeys.some((key) => key.includes("mps-base-plans"))).toBe(true);
    expect(invalidatedKeys.some((key) => key.includes("mps-weekly-plans"))).toBe(true);
  }, 20_000);
});

describe("MasterPlanResourcePage weekly execution refresh", () => {
  const weeklyId = "33333333-3333-4333-8333-333333333333";
  const weeklyMeta = { resource: "mps-weekly-plans", fields: tablePermissionFieldsFor("mps-weekly-plans"), createFields: [], actions: { create: false, update: true, delete: false, import: false, export: false, batchUpdate: false } };

  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "user-1", permissions: ["*"], isSystemAdmin: true }));
  });

  afterEach(() => cleanup());

  it("previews a weekly process configuration and confirms the exact preview", async () => {
    const client = newClient(); const invalidated = vi.spyOn(client, "invalidateQueries");
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return weeklyMeta as never;
      if (path.startsWith("/master-plan-system/resources/mps-weekly-plans?") && !init) return { rows: [{ id: weeklyId, version: 3, orderNumber: "2026A027336", itemCode: "TGH002HT-1/1", canUpdate: true }], total: 1 } as never;
      if (path === `/master-plan-system/resources/mps-weekly-plans/${weeklyId}/process-config/preview` && init?.method === "POST") return {
        weeklyPlanId: weeklyId, expectedVersion: 3, previewHash: "a".repeat(64), locked: false, canConfirm: true,
        source: "品项独立路线", changes: { added: [{ processCode: "cutting", processName: "下料", sequence: 1, cycleDays: 2 }], removed: [], changed: [] }
      } as never;
      if (path === `/master-plan-system/resources/mps-weekly-plans/${weeklyId}/process-config/confirm` && init?.method === "POST") return { weeklyPlanId: weeklyId, version: 4 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-weekly-plans", "/master-plan-system/mps-weekly-plans", client);
    await screen.findByText("2026A027336");
    fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "预览工序配置差异" }));
    const dialog = await screen.findByRole("dialog", { name: "工序配置差异预览" });
    expect(within(dialog).getByText(/品项独立路线/)).toBeInTheDocument();
    expect(within(dialog).getByText(/新增：1. 下料/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "确认更新工序" }));
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith(`/master-plan-system/resources/mps-weekly-plans/${weeklyId}/process-config/confirm`, expect.objectContaining({ method: "POST", body: JSON.stringify({ expectedVersion: 3, previewHash: "a".repeat(64) }) })));
    const keys = invalidated.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey ?? []));
    for (const resource of ["mps-weekly-plans", "mps-weekly-process-plans", "mps-process-reports", "mps-outsourcing-reports", "mps-technical-reports", "mps-material-reports"]) expect(keys.some((key) => key.includes(resource))).toBe(true);
  }, 20_000);
});

describe("MasterPlanResourcePage pending process reporting", () => {
  const weeklyPlanId = "33333333-3333-4333-8333-333333333333";
  const pendingRow = {
    id: "44444444-4444-4444-8444-444444444444", version: 2, weeklyPlanId, processCode: "bending",
    divisionId: "55555555-5555-4555-8555-555555555555", divisionName: "集团 / 事业部甲",
    orderNumber: "2026A027192", itemCode: "TGG919BDP-1/1", itemName: "品项", plannedQuantity: "100.0000",
    cumulativeReportedQuantity: "40.0000", remainingQuantity: "60.0000", canUpdate: false, canDelete: false, pendingTask: true
  };
  const pendingFields = [
    { key: "divisionId", label: "事业部", type: "department", editable: false, required: false, input: false },
    { key: "orderNumber", label: "订单编号", type: "text", editable: false, required: false, input: false },
    { key: "itemCode", label: "品项编码", type: "text", editable: false, required: false, input: false },
    { key: "itemName", label: "品项名称", type: "text", editable: false, required: false, input: false },
    { key: "processCode", label: "工序", type: "dictionary", editable: false, required: false, input: false, options: [{ value: "bending", label: "折弯" }] },
    { key: "plannedQuantity", label: "计划数量", type: "number", editable: false, required: false, input: false },
    { key: "cumulativeReportedQuantity", label: "累计报工", type: "number", editable: false, required: false, input: false },
    { key: "remainingQuantity", label: "剩余数量", type: "number", editable: false, required: false, input: false },
    { key: "productionQuantity", label: "本次报工数量", type: "number", editable: true, required: true, input: true },
    { key: "productionDate", label: "生产日期", type: "date", editable: true, required: true, input: true },
    /* KN-MPS-UI-001：异常为可选人工文本，和本次报工数量/生产日期一起提交。 */
    { key: "exceptionText", label: "异常", type: "text", editable: true, required: false, input: true }
  ];
  const meta = { resource: "mps-process-reports", fields: [{ key: "productionQuantity", label: "报工数量", type: "number", editable: true }], createFields: [], pendingFields, actions: { create: true, update: true, delete: true, import: true, export: false, batchUpdate: false, reportProcess: true } };

  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "user-1", permissions: ["*"], isSystemAdmin: true }));
  });

  afterEach(() => cleanup());

  const mockPending = (onReport?: (body: any) => void) => {
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return meta as never;
      if (path === "/master-plan-system/resources/mps-process-reports" && init?.method === "POST") { onReport?.(JSON.parse(String(init.body))); return { id: "report-1", reconciliation: { status: "SUCCESS", message: null } } as never; }
      if (path.includes("view=PENDING")) return { rows: [pendingRow], total: 1 } as never;
      if (path.startsWith("/master-plan-system/resources/mps-process-reports?")) return { rows: [], total: 0 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
  };

  it("renders the approved pending columns in order with no action column and read-only tasks", async () => {
    mockPending();
    const { container } = renderPage("mps-process-reports", "/master-plan-system/mps-process-reports");
    fireEvent.click(await screen.findByRole("tab", { name: "待报工任务" }));

    await waitFor(() => expect(screen.getByText("2026A027192")).toBeInTheDocument());
    const headers = Array.from(container.querySelectorAll(".ant-table-thead th")).map((cell) => cell.textContent?.trim() ?? "");
    for (const label of ["事业部", "订单编号", "品项编码", "品项名称", "工序", "计划数量", "累计报工", "剩余数量", "本次报工数量", "生产日期", "异常"]) expect(headers).toContain(label);
    expect(headers.indexOf("事业部")).toBeLessThan(headers.indexOf("订单编号"));
    expect(screen.getByText("集团 / 事业部甲")).toBeInTheDocument();
    /* 异常列在最后（与权威定义顺序一致，不新增操作列）。 */
    expect(headers.indexOf("异常")).toBeGreaterThan(headers.indexOf("生产日期"));
    expect(headers.indexOf("品项编码")).toBeGreaterThan(headers.indexOf("订单编号"));
    expect(headers.indexOf("品项名称")).toBeGreaterThan(headers.indexOf("品项编码"));
    expect(headers).not.toContain("操作");
    expect(headers).not.toContain("更多操作");
    expect(screen.getByText("40.0000")).toBeInTheDocument();
    expect(screen.getByText("60.0000")).toBeInTheDocument();
    /* 只读浏览模式下没有可填写的报工控件。 */
    expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
  }, 20_000);

  it("actual report keeps the read-only division as the first business column and displays its organization path", async () => {
    const fields = [
      { key: "divisionId", label: "事业部", type: "department", editable: false },
      { key: "productionQuantity", label: "报工数量", type: "number", editable: false }
    ];
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { ...meta, fields, pendingFields: [] } as never;
      if (path.startsWith("/master-plan-system/resources/mps-process-reports?")) return { rows: [{
        id: "actual-report-1", divisionId: "55555555-5555-4555-8555-555555555555", divisionName: "集团 / 事业部甲", productionQuantity: "20.0000"
      }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    const { container } = renderPage("mps-process-reports", "/master-plan-system/mps-process-reports");
    await screen.findByText("20.0000");
    expect(screen.getByText("集团 / 事业部甲")).toBeInTheDocument();
    const keys = Array.from(container.querySelectorAll(".ant-table-thead th[data-kdos-column-key]"))
      .map((header) => header.getAttribute("data-kdos-column-key"));
    expect(keys.indexOf("divisionId")).toBeLessThan(keys.indexOf("productionQuantity"));
    expect(container.textContent).not.toContain("55555555-5555-4555-8555-555555555555");
  }, 20_000);

  it("creates an actual report from the pending row and refreshes the weekly plan", async () => {
    const bodies: any[] = []; mockPending((body) => bodies.push(body));
    const client = newClient(); const invalidated = vi.spyOn(client, "invalidateQueries");
    renderPage("mps-process-reports", "/master-plan-system/mps-process-reports", client);
    fireEvent.click(await screen.findByRole("tab", { name: "待报工任务" }));
    await screen.findByText("2026A027192", {}, { timeout: 10_000 });

    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    const quantity = await screen.findByPlaceholderText("本次报工", {}, { timeout: 5_000 }) as HTMLInputElement;
    fireEvent.change(quantity, { target: { value: "20" } });
    fireEvent.click(await screen.findByRole("button", { name: /提交报工/ }));

    await waitFor(() => expect(bodies.length).toBe(1));
    /* 提交语义是 CREATE 实际报工：身份来自待报工任务，不允许前端自带来源快照。 */
    expect(bodies[0]).toMatchObject({ weeklyPlanId, processCode: "bending", productionQuantity: 20 });
    expect(typeof bodies[0].productionDate).toBe("string");
    expect(Object.keys(bodies[0]).sort()).toEqual(["processCode", "productionDate", "productionQuantity", "weeklyPlanId"]);
    await waitFor(() => expect(invalidated.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey ?? [])).some((key) => key.includes("mps-weekly-plans"))).toBe(true));
  }, 25_000);

  it("submits the optional human exception with the report and omits it when left blank", async () => {
    const bodies: any[] = []; mockPending((body) => bodies.push(body));
    renderPage("mps-process-reports", "/master-plan-system/mps-process-reports");
    fireEvent.click(await screen.findByRole("tab", { name: "待报工任务" }));
    await screen.findByText("2026A027192", {}, { timeout: 10_000 });

    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    const quantity = await screen.findByPlaceholderText("本次报工", {}, { timeout: 5_000 }) as HTMLInputElement;
    fireEvent.change(quantity, { target: { value: "20" } });
    const exception = await screen.findByPlaceholderText("可选：人工确认的异常") as HTMLInputElement;
    fireEvent.change(exception, { target: { value: "  夹具异常  " } });
    fireEvent.click(await screen.findByRole("button", { name: /提交报工/ }));

    await waitFor(() => expect(bodies.length).toBe(1));
    /* 人工异常原样（去首尾空格）写入本次报工事实。 */
    expect(bodies[0]).toMatchObject({ weeklyPlanId, processCode: "bending", productionQuantity: 20, exceptionText: "夹具异常" });

    /* 留空时不写入 exceptionText（不制造空异常）。 */
    fireEvent.change(await screen.findByPlaceholderText("可选：人工确认的异常") as HTMLInputElement, { target: { value: "" } });
    fireEvent.change(await screen.findByPlaceholderText("本次报工", {}, { timeout: 5_000 }) as HTMLInputElement, { target: { value: "10" } });
    fireEvent.click(await screen.findByRole("button", { name: /提交报工/ }));
    await waitFor(() => expect(bodies.length).toBe(2));
    expect(Object.keys(bodies[1]).sort()).toEqual(["processCode", "productionDate", "productionQuantity", "weeklyPlanId"]);
  }, 25_000);

  /* KN-MPS-UI-REPORT-001：报工成功必须立即可见，刷新失败不得否定已保存的报工。 */
  const rowOf = (id: string, orderNumber: string, processCode: string) => ({ ...pendingRow, id, orderNumber, itemCode: `${orderNumber}-ITEM`, processCode });
  const secondRow = rowOf("55555555-5555-4555-8555-555555555555", "2026A027193", "cutting");
  const mockSubmit = (report: (body: any) => unknown) => {
    vi.mocked(api).mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return meta as never;
      if (path === "/master-plan-system/resources/mps-process-reports" && init?.method === "POST") return await report(JSON.parse(String(init.body))) as never;
      if (path.includes("view=PENDING")) return { rows: [pendingRow, secondRow], total: 2 } as never;
      if (path.startsWith("/master-plan-system/resources/mps-process-reports?")) return { rows: [], total: 0 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
  };
  const openPending = async () => {
    renderPage("mps-process-reports", "/master-plan-system/mps-process-reports");
    fireEvent.click(await screen.findByRole("tab", { name: "待报工任务" }));
    await screen.findByText("2026A027192", {}, { timeout: 10_000 });
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
  };
  const quantityInputs = () => screen.findAllByPlaceholderText("本次报工", {}, { timeout: 5_000 });
  /* antd InputNumber 按 precision=4 回显，断言只比较数值，避免格式差异造成假失败。 */
  const quantityValues = () => Array.from(document.querySelectorAll("input[placeholder='本次报工']")).map((input) => Number((input as HTMLInputElement).value || 0));
  const fill = async (values: string[]) => {
    const inputs = await quantityInputs();
    for (let index = 0; index < values.length; index += 1) fireEvent.change(inputs[index]!, { target: { value: values[index] } });
  };
  const submitButton = () => screen.getByRole("button", { name: /提交报工/ });

  it("没有填写正数报工数量时点击会解释原因，且不会发送请求", async () => {
    mockSubmit(() => ({ id: "report-1", reconciliation: { status: "SUCCESS", message: null } }));
    const warning = vi.spyOn(message, "warning").mockImplementation(() => undefined as never);
    await openPending();

    expect(submitButton()).toBeEnabled();
    fireEvent.click(submitButton());

    await waitFor(() => expect(warning).toHaveBeenCalledWith("请至少填写一条大于0的报工数量"));
    expect(vi.mocked(api).mock.calls.some(([path, init]) => path === "/master-plan-system/resources/mps-process-reports" && init?.method === "POST")).toBe(false);
  }, 25_000);

  it("连续点击同一提交入口只创建一条报工请求", async () => {
    let resolveReport: ((value: unknown) => void) | undefined;
    const report = vi.fn(() => new Promise((resolve) => { resolveReport = resolve; }));
    mockSubmit(() => report());
    const success = vi.spyOn(message, "success").mockImplementation(() => undefined as never);
    await openPending(); await fill(["20"]);
    const button = submitButton();

    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    await act(async () => resolveReport?.({ id: "report-1", reconciliation: { status: "SUCCESS", message: null } }));
    await waitFor(() => expect(success).toHaveBeenCalledWith("报工成功；事业部计划已刷新"));
  }, 25_000);

  it("Case 1：单条成功后立即反馈，清空该条输入并恢复 loading", async () => {
    mockSubmit(() => ({ id: "report-1", reconciliation: { status: "SUCCESS", message: null } }));
    const success = vi.spyOn(message, "success").mockImplementation(() => undefined as never);
    await openPending(); await fill(["20"]);
    fireEvent.click(submitButton());

    await waitFor(() => expect(success).toHaveBeenCalledWith("报工成功；事业部计划已刷新"));
    await waitFor(() => expect(quantityValues()).toEqual([0, 0]));
    const button = submitButton();
    expect(button).toBeEnabled();
    await waitFor(() => expect(button.className).not.toContain("ant-btn-loading"));
  }, 25_000);

  it("Case 2：成功后刷新失败仍显示报工成功，并额外提示刷新失败", async () => {
    const client = newClient();
    mockSubmit(() => ({ id: "report-1", reconciliation: { status: "SUCCESS", message: null } }));
    const success = vi.spyOn(message, "success").mockImplementation(() => undefined as never);
    const warning = vi.spyOn(message, "warning").mockImplementation(() => undefined as never);
    /* 缓存刷新异常：不得把已经成功的报工表现成失败。 */
    vi.spyOn(client, "invalidateQueries").mockRejectedValue(new Error("cache boom"));
    renderPage("mps-process-reports", "/master-plan-system/mps-process-reports", client);
    fireEvent.click(await screen.findByRole("tab", { name: "待报工任务" }));
    await screen.findByText("2026A027192", {}, { timeout: 10_000 });
    fireEvent.click(await screen.findByRole("button", { name: /进入\s*编辑模式/ }));
    await fill(["20"]);
    fireEvent.click(submitButton());

    await waitFor(() => expect(success).toHaveBeenCalledWith("报工成功；事业部计划已刷新"));
    await waitFor(() => expect(warning).toHaveBeenCalledWith("报工已保存，但页面数据刷新失败，请手动刷新页面"));
  }, 25_000);

  it("Case 3：POST 失败时保留输入、给出后端错误、不出现成功提示", async () => {
    mockSubmit(() => { throw new Error("当前生产方式不允许创建工序任务或工序报工"); });
    const error = vi.spyOn(message, "error").mockImplementation(() => undefined as never);
    const success = vi.spyOn(message, "success").mockImplementation(() => undefined as never);
    await openPending(); await fill(["20"]);
    fireEvent.click(submitButton());

    await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining("报工提交失败：")));
    expect(String(error.mock.calls[0]![0])).toContain("当前生产方式不允许创建工序任务或工序报工");
    expect(success).not.toHaveBeenCalled();
    expect(quantityValues()).toEqual([20, 0]);
    const button = submitButton();
    expect(button).toBeEnabled();
    await waitFor(() => expect(button.className).not.toContain("ant-btn-loading"));
  }, 25_000);

  it("Case 4：部分成功时只清空成功记录，失败记录保留原数量", async () => {
    mockSubmit((body) => body.processCode === "cutting"
      ? (() => { throw new Error("cutting 报工被拒绝"); })()
      : ({ id: "report-1", reconciliation: { status: "SUCCESS", message: null } }));
    const warning = vi.spyOn(message, "warning").mockImplementation(() => undefined as never);
    await openPending(); await fill(["20", "20"]);
    fireEvent.click(submitButton());

    await waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining("已成功提交 1 条报工，1 条提交失败")));
    expect(String(warning.mock.calls[0]![0])).toContain("cutting 报工被拒绝");
    await waitFor(() => expect(quantityValues()).toEqual([0, 20]));
  }, 25_000);

  it("Case 5：多条全部成功时清空全部输入并恢复按钮可用状态", async () => {
    mockSubmit(() => ({ id: "report-1", reconciliation: { status: "SUCCESS", message: null } }));
    const success = vi.spyOn(message, "success").mockImplementation(() => undefined as never);
    await openPending(); await fill(["20", "30"]);
    fireEvent.click(submitButton());

    await waitFor(() => expect(success).toHaveBeenCalledWith("已成功提交 2 条报工；事业部计划已刷新"));
    await waitFor(() => expect(quantityValues()).toEqual([0, 0]));
    expect(submitButton()).toBeEnabled();
  }, 25_000);

  it("Case 6：意外异常后 loading 必须恢复（finally），且不残留已成功输入", async () => {
    let attempts = 0;
    mockSubmit(() => { attempts += 1; return { id: `report-${attempts}`, reconciliation: { status: "SUCCESS", message: null } }; });
    /* 反馈层抛出意外异常：必须在 finally 恢复 loading，并在兜底分支清理已成功输入。 */
    vi.spyOn(message, "success").mockImplementationOnce(() => { throw new Error("toast boom"); }).mockImplementation(() => undefined as never);
    const warning = vi.spyOn(message, "warning").mockImplementation(() => undefined as never);
    await openPending(); await fill(["20"]);
    fireEvent.click(submitButton());

    await waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining("已成功提交 1 条报工")));
    await waitFor(() => expect(quantityValues()).toEqual([0, 0]));
    const button = submitButton();
    await waitFor(() => expect(button.className).not.toContain("ant-btn-loading"));
    /* loading 已恢复：重新填写后可再次提交（若 pendingSubmitting 卡死则不会产生第二次 POST）。 */
    await fill(["5"]);
    fireEvent.click(submitButton());
    await waitFor(() => expect(attempts).toBe(2));
  }, 25_000);
});

describe("MasterPlanResourcePage weekly plan process groups", () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "user-1", permissions: ["*"], isSystemAdmin: true }));
  });
  afterEach(() => cleanup());

  it("renders the 毛坯 field group between 研磨 and 表面处理 from the canonical process registry", async () => {
    const processField = (code: string, label: string, suffix: string, suffixLabel: string, type: string) =>
      ({ key: `${code}${suffix}`, label: `${label}·${suffixLabel}`, type, editable: false, required: false });
    const fields = [
      { key: "orderNumber", label: "订单编号", type: "text", editable: true, required: true },
      processField("grinding", "研磨", "CycleDays", "所需周期", "number"),
      processField("grinding", "研磨", "Status", "状态", "dictionary"),
      processField("blank", "毛坯", "CycleDays", "所需周期", "number"),
      processField("blank", "毛坯", "DueDate", "交期", "date"),
      processField("blank", "毛坯", "Status", "状态", "dictionary"),
      processField("blank", "毛坯", "ProductionProgress", "生产进度", "number"),
      { key: "exceptionSummary", label: "异常", type: "text", editable: false, required: false },
      processField("surfaceTreatment", "表面处理", "Status", "状态", "dictionary"),
      { key: "packagingStatus", label: "包装·状态", type: "dictionary", editable: false, required: false }
    ];
    const processes = [
      { code: "cutting", name: "下料", order: 1 }, { code: "machining", name: "机加", order: 2 }, { code: "bending", name: "折弯", order: 3 },
      { code: "spotWelding", name: "点焊", order: 4 }, { code: "welding", name: "焊接", order: 5 }, { code: "woodworking", name: "木作", order: 6 },
      { code: "grinding", name: "研磨", order: 7 }, { code: "blank", name: "毛坯", order: 8 },
      { code: "surfaceTreatment", name: "表面处理", order: 9 }, { code: "packaging", name: "包装", order: 10 }
    ];
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-weekly-plans", fields, createFields: [], processes, actions: { create: false, update: false, delete: false, import: false, export: false, batchUpdate: false } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-weekly-plans?")) return { rows: [{ id: "w1", version: 1, orderNumber: "2026A027192" }], total: 1 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    const { container } = renderPage("mps-weekly-plans");
    await screen.findByDisplayValue("") .catch(() => undefined);
    await waitFor(() => expect(container.querySelectorAll(".ant-table-thead").length).toBeGreaterThan(0));
    expect(screen.getAllByText("不适用").length).toBeGreaterThan(0);

    const headerRows = Array.from(container.querySelectorAll(".ant-table-thead tr"));
    const headers = Array.from(container.querySelectorAll(".ant-table-thead th")).map((cell) => cell.textContent?.trim() ?? "");
    const groupTitles = headers.filter((header) => ["研磨", "毛坯", "表面处理", "包装"].includes(header));
    expect(groupTitles).toEqual(["研磨", "毛坯", "表面处理", "包装"]);
    /* 第一行是工序分组标题（顺序即 registry），第二行是组内字段标题：毛坯组包含周期/交期/状态/异常。 */
    expect(headers.indexOf("研磨")).toBeLessThan(headers.indexOf("毛坯"));
    expect(headers.indexOf("毛坯")).toBeLessThan(headers.indexOf("表面处理"));
    const childHeaders = Array.from((headerRows.at(-1) ?? headerRows[0]!).querySelectorAll("th")).map((cell) => cell.textContent?.trim() ?? "");
    /* KN-MPS-EXEC-001：工序组内字段固定为 周期/交期/状态/生产进度（不再有每工序异常列）。 */
    /* 组内字段为 周期/交期/状态/生产进度（该用例只 mock 了部分工序字段，其余工序显示占位，不泄露数据）。 */
    expect(childHeaders).toContain("所需周期");
    expect(childHeaders).toContain("状态");
    expect(childHeaders).toContain("生产进度");
    expect(childHeaders).not.toContain("异常");
    expect(childHeaders.indexOf("毛坯")).toBe(-1);
    /* 整张表只有 1 个「异常」列（统一异常汇总），位于工序组之后。 */
    const exceptionHeaders = headers.filter((header) => header === "异常");
    expect(exceptionHeaders.length).toBe(1);
    expect(headers.indexOf("异常")).toBeGreaterThan(headers.indexOf("包装"));
  }, 20_000);
});


describe("generic import preview", () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "user-1", permissions: ["*"], isSystemAdmin: true }));
  });

  it.each([false, true])("keeps base-plan preview visible without allocation fields (invalid=%s)", async (invalid) => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-base-plans", fields: [], createFields: [], actions: { import: true } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-base-plans?")) return { rows: [], total: 0 } as never;
      if (path.endsWith("/import-preview")) return {
        total: 2, errors: invalid ? [{ row: 3, reason: "计划数量必须大于0" }] : [],
        previewId: invalid ? null : "synthetic-preview",
        rows: invalid ? [] : [{ row: 2, id: "synthetic-row", expectedVersion: 1, values: { itemCode: "ITEM", plannedQuantity: "10" } }]
      } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    const { container } = renderPage("mps-base-plans");
    await screen.findByText("导入");
    expect(screen.queryByText("下载导入模板")).not.toBeInTheDocument();
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["fixture"], "base-plan.xlsx")] } });
    const dialog = await screen.findByRole("dialog", { name: "导入预览" });
    expect(within(dialog).getByText("共解析 2 条。确认后整批事务提交。")).toBeInTheDocument();
    const confirm = within(dialog).getByRole("button", { name: /确认导入/ });
    if (invalid) {
      await waitFor(() => expect(within(dialog).getByText("第 3 行：计划数量必须大于0")).toBeVisible());
      expect(confirm).toBeDisabled();
    } else {
      await waitFor(() => expect(within(dialog).getByText("校验通过，可以确认导入")).toBeVisible());
      expect(confirm).toBeEnabled();
    }
    fireEvent.click(within(dialog).getByRole("button", { name: /取\s*消/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("导入")).toBeVisible();
    expect(vi.mocked(api).mock.calls.some(([path]) => path.endsWith("/import-confirm"))).toBe(false);
  }, 15_000);
});

describe("allocation append preview", () => {
  it("shows batch append, quantity mapping, repeated-file and ignored-identity notices", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return {resource:"mps-order-allocations",fields:[],createFields:[],actions:{create:true,createTemplate:true,import:true}} as never;
      if (path.startsWith("/master-plan-system/resources/mps-order-allocations?")) return {rows:[],total:0} as never;
      if (path.includes("/import-preview")) return {total:2,fileTotalRows:3,validRows:2,orderCount:1,importBatchId:"synthetic-batch",quantitySource:"ERP_UNALLOCATED",ignoredIdentity:true,repeatedFile:true,errors:[],rows:[{row:2,classification:"NEW",fields:[{label:"已分配数量",before:null,after:"10"}]}],previewId:"synthetic-preview",counts:{created:2,updated:0,unchanged:0,errors:0}} as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-order-allocations");
    await screen.findByText("导入");
    fireEvent.click(screen.getByText("导入").closest("button")!);
    fireEvent.click(await screen.findByText("新增数据"));
    const fileInput=document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();
    fireEvent.change(fileInput!,{target:{files:[new File(["fixture"],"allocation.xlsx")]}});
    const dialog=await screen.findByRole("dialog");
    expect(within(dialog).getByText(/导入批次：synthetic-batch/)).toBeInTheDocument();
    expect(within(dialog).getByText(/已分配数量：空 → 10/)).toBeInTheDocument();
    expect(within(dialog).getByText(/ERP未分配数量 → 已分配数量/)).toBeInTheDocument();
    expect(within(dialog).getByText(/源文件记录ID和版本不用于更新历史数据/)).toBeInTheDocument();
    expect(within(dialog).getByText(/新的独立批次新增全部记录/)).toBeInTheDocument();
    expect(api).not.toHaveBeenCalledWith(expect.stringContaining("import-confirm"),expect.anything());
  },15_000);
});

describe("allocation table delete entry", () => {
  beforeEach(() => {
    vi.clearAllMocks(); localStorage.clear();
    localStorage.setItem("sessionUser", JSON.stringify({ sub: "allocation-manager", permissions: ["mps-order-allocations:*:read", "mps-order-allocations:*:delete"] }));
  });

  it("shows the standard toolbar delete action only when authorized by server metadata", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/table-filters/resources") return [] as never;
      if (path === "/table-exports/capabilities") return [] as never;
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-order-allocations", fields: tablePermissionFieldsFor("mps-order-allocations"), createFields: [], actions: { create: false, update: false, delete: true, import: false, export: false, batchUpdate: false } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-order-allocations?")) return { rows: [], total: 0 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    const { container } = renderPage("mps-order-allocations");
    const deleteButton = await screen.findByRole("button", { name: "删除" });
    expect(deleteButton).toBeDisabled();
    expect(deleteButton).toHaveAttribute("title", "请先勾选要删除的记录");
    expect(container.querySelector("[data-resource='mps-order-allocations']")).toBeInTheDocument();
  });

  it("hides the delete action when server metadata denies it", async () => {
    vi.mocked(api).mockImplementation(async (path: string) => {
      if (path === "/table-filters/resources") return [] as never;
      if (path === "/table-exports/capabilities") return [] as never;
      if (path.startsWith("/master-plan-system/references/organizations") || path === "/directory/users") return [] as never;
      if (path.endsWith("/meta")) return { resource: "mps-order-allocations", fields: tablePermissionFieldsFor("mps-order-allocations"), createFields: [], actions: { create: false, update: false, delete: false, import: false, export: false, batchUpdate: false } } as never;
      if (path.startsWith("/master-plan-system/resources/mps-order-allocations?")) return { rows: [], total: 0 } as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderPage("mps-order-allocations");
    await screen.findByRole("button", { name: /字段显示/ });
    expect(screen.queryByRole("button", { name: "删除" })).not.toBeInTheDocument();
  });
});


describe('demand association capability menu',()=>{
  it.each([true,false])('offers read-only association only when schema is ready (%s)',async ready=>{
    vi.clearAllMocks();localStorage.clear();localStorage.setItem('sessionUser',JSON.stringify({sub:'synthetic-reader',permissions:['*']}));
    vi.mocked(api).mockImplementation(async(path:string)=>{
      if(path.startsWith('/auth/preferences/'))return {config:null} as never;
      if(path.endsWith('/meta'))return {resource:'mps-base-plans',demandLinks:{schemaReady:ready,canRead:true,canBind:false},fields:[{key:'orderNumber',label:'订单编号',type:'text',editable:false}],createFields:[],actions:{create:false,update:false,delete:false,import:false,export:false,batchUpdate:false}} as never;
      if(path.includes('/resources/mps-base-plans?'))return {rows:[{id:'synthetic-base',orderNumber:'SYN-DEMAND',version:1,canUpdate:false}],total:1} as never;
      return [] as never;
    });
    renderPage('mps-base-plans');await screen.findByText('SYN-DEMAND');
    if(ready){fireEvent.click(await screen.findByRole('button',{name:'更多操作'}));await screen.findByText('需求关联');}
    else expect(screen.queryByRole('button',{name:'更多操作'})).not.toBeInTheDocument();
  });
});
