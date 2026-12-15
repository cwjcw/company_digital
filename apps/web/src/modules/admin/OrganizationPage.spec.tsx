import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "antd";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api";
import { OrganizationPage } from "./OrganizationPage";

vi.mock("../../api", async original => ({...await original<object>(),api:vi.fn()}));
const id = "01900000-0000-7000-8000-000000000001";
const primary = "01900000-0000-7000-8000-000000000002";
const second = "01900000-0000-7000-8000-000000000003";
let permitted: boolean;
let labels: string;
let activity: {id:string;status:string;errorMessage?:string} | null;

function mount() {
  const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<QueryClientProvider client={client}><App><OrganizationPage/></App></QueryClientProvider>);
  return client;
}
beforeEach(() => {
  permitted = true;
  labels = "合成甲（已失效）";
  activity = null;
  localStorage.setItem("sessionUser",JSON.stringify({sub:"org-editor",permissions:["*"]}));
  vi.mocked(api).mockImplementation(async (url,options) => {
    if (url.includes("/table-filters/rows")) return {rows:[{id,name:"合成部门",level:1,pathLabel:"集团 / 合成部门",
      parentName:"集团",enabled:true,canUpdate:permitted,approverLabel:labels,memberCount:0,subtreeMemberCount:null}],total:1} as never;
    if (url.endsWith("/runs/status")) {
      return {canSync:permitted,lastSuccessAt:"2026-12-15T01:00:00+08:00",latest:activity} as never;
    }
    if (url.endsWith("/runs") && options?.method === "POST") {
      activity = {id:"sync-1",status:"RUNNING"};
      return activity as never;
    }
    if (url.endsWith("/approver")) {
      if (options?.method === "PATCH") {
        labels = "合成乙、合成甲（已失效）";
        return {version:8} as never;
      }
      return {version:7,name:"刚改名的部门",level:2,parentName:"部门甲",pathLabel:"集团 / 部门甲 / 刚改名的部门",
        approvalUserId:primary, approvalUserIds:[primary],options:[{value:second,label:"合成乙"}],
        selected:[{value:primary,label:"合成甲",invalid:true}]} as never;
    }
    return {} as never;
  });
});
afterEach(() => {cleanup();vi.clearAllMocks();localStorage.clear();});

describe("组织架构表", () => {
  it("区分 0 和未同步、按默认列展示并对无权者隐藏入口", async () => {
    permitted = false;
    mount();
    await screen.findByText("合成部门");
    expect(screen.getByText("一级部门")).toBeVisible();
    expect(screen.getByText("未同步")).toBeVisible();
    expect(screen.getAllByText("0").length).toBeGreaterThan(0);
    expect(screen.queryByText("部门 ID")).toBeNull();
    expect(screen.queryByText("最近同步时间")).toBeNull();
    expect(screen.queryByRole("button",{name:"合成部门操作"})).toBeNull();
    expect(screen.queryByRole("button",{name:"立即同步"})).toBeNull();
    expect(screen.queryByText(/组织架构随企业微信通讯录全量同步/)).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:/字段显示/}));
    const fields = within(await screen.findByRole("dialog",{name:"字段显示与个人视图"}));
    fireEvent.click(fields.getByRole("checkbox",{name:"部门 ID"}));
    fireEvent.click(fields.getByRole("checkbox",{name:"最近同步时间"}));
    expect(screen.getByRole("button",{name:"部门 ID列菜单"})).toBeVisible();
    expect(screen.getByRole("button",{name:"最近同步时间列菜单"})).toBeVisible();
  });

  it("按稳定 ID 读取最新详情，保留失效选项并保存多名人员", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button",{name:"合成部门操作"}));
    fireEvent.click(await screen.findByText("编辑"));
    await screen.findByText("刚改名的部门");
    const select = screen.getByRole("combobox",{name:"权限审批人"});
    fireEvent.mouseDown(select);
    fireEvent.change(select,{target:{value:"合成乙"}});
    const options = await screen.findAllByText("合成乙");
    fireEvent.click(options[options.length-1]!);
    const first = await screen.findByRole("combobox",{name:"首位审批人"});
    fireEvent.mouseDown(first);
    const primaryOptions = await screen.findAllByText("合成乙");
    fireEvent.click(primaryOptions[primaryOptions.length-1]!);
    fireEvent.click(screen.getByRole("button",{name:/保\s*存/}));
    await waitFor(() => {
      const patch = vi.mocked(api).mock.calls.find(([,options]) => options?.method === "PATCH");
      expect(patch?.[0]).toBe(`/admin/organization-units/${id}/approver`);
      expect(JSON.parse(String(patch?.[1]?.body))).toEqual({approvalUserIds:[second,primary],expectedVersion:7});
    });
    expect(await screen.findByText("合成乙、合成甲（已失效）")).toBeVisible();
  });

  it("手工请求变更为执行中，失败时继续显示原成功时间", async () => {
    const client = mount();
    fireEvent.click(await screen.findByRole("button",{name:"立即同步"}));
    await screen.findByText("同步中");
    activity = {id:"sync-1",status:"FAILED",errorMessage:"企业微信成员读取失败"};
    await act(async () => {await client.invalidateQueries({queryKey:["organization-sync-status"]});});
    expect(await screen.findByText("同步失败")).toBeVisible();
    expect(screen.getByText(/最近成功.*01:00:00/)).toBeVisible();
    expect(await screen.findByText("企业微信成员读取失败")).toBeVisible();
  });
});
