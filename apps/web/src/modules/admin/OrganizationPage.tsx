import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreOutlined, SyncOutlined } from "@ant-design/icons";
import { App, Button, Descriptions, Dropdown, Form, Modal, Space, Tag, Tooltip } from "antd";
import { organizationLevelLabel } from "@kdos/contracts";
import { ReadableSelect } from "../../shared/ReadableSelect";
import { api } from "../../api";
import { KdosDataTable, type KdosDataColumn } from "../../shared/KdosDataTable";
import { blankPlatformQuery, platformRowsKey, platformRowsUrl, type PlatformTablePage } from "../../shared/platform-table";
import "./OrganizationPage.css";

type OrganizationRow = {
  id: string; name: string; enabled: boolean; canUpdate?: boolean;
};
type ApproverOption = {value: string; label: string; invalid?: boolean};
type Editor = {
  id: string; version: number; name?: string; level?: number | null; parentName?: string | null; pathLabel?: string | null;
  approvalUserId: string | null; approvalUserIds: string[]; options: ApproverOption[]; selected: ApproverOption[];
};
type SyncStatus = {
  lastSuccessAt: string | null;
  canSync: boolean;
  latest: {id: string; status: "RUNNING" | "SUCCEEDED" | "SUCCEEDED_WITH_WARNINGS" | "FAILED" | "SKIPPED"; errorMessage?: string} | null;
};

const runPath = "/integrations/wecom/contacts/runs";
const syncKey = ["organization-sync-status"];
const hiddenByDefault = ["wechatDepartmentId", "syncedAt"] as const;
const newDefaultFields = ["parentName", "approverLabel", "subtreeMemberCount"] as const;
const dateTime = (value?: string | null) => value
  ? new Date(value).toLocaleString("zh-CN", {timeZone:"Asia/Shanghai",hour12:false}) : "—";
const labelCount = (value?: number | null) => <Tooltip title={value == null ? "归属数据尚未完整核验" : "企业微信已核验的应用可见范围"}>
  <span>{value ?? "未同步"}</span>
</Tooltip>;

export function OrganizationPage() {
  const queryClient = useQueryClient();
  const {message} = App.useApp();
  const [tableQuery, setTableQuery] = useState(blankPlatformQuery());
  const rows = useQuery({
    queryKey: platformRowsKey("organization", tableQuery),
    queryFn: () => api<PlatformTablePage<OrganizationRow>>(platformRowsUrl("organization", tableQuery)),
    placeholderData: previous => previous
  });
  const [editor, setEditor] = useState<Editor>();
  const [waitingFor, setWaitingFor] = useState<string>();
  const observedRun = useRef<string | undefined>(undefined);
  const status = useQuery({
    queryKey: syncKey,
    queryFn: () => api<SyncStatus>(`${runPath}/status`),
    refetchInterval: query => waitingFor || query.state.data?.latest?.status === "RUNNING" ? 2000 : 30000,
    retry: false
  });
  const refreshDirectory = () => Promise.all(["organization","organization-units"].map(key => queryClient.invalidateQueries({queryKey:[key]})));
  const latest = status.data?.latest;

  useEffect(() => {
    if (!latest || latest.status === "RUNNING") {
      if (latest) observedRun.current = latest.id;
      return;
    }
    if (observedRun.current === latest.id || waitingFor === latest.id) {
      observedRun.current = undefined;
      setWaitingFor(undefined);
      if (latest.status === "SUCCEEDED" || latest.status === "SUCCEEDED_WITH_WARNINGS") {
        void Promise.all(["organization","organization-units"].map(key => queryClient.invalidateQueries({queryKey:[key]})));
        if (waitingFor === latest.id) {
          if (latest.status === "SUCCEEDED_WITH_WARNINGS") message.warning("组织架构同步已完成，但存在待核实数据异常");
          else message.success("组织架构同步完成");
        }
      } else if (waitingFor === latest.id) {
        message.error(latest.errorMessage ?? "组织架构同步失败");
      }
    }
  }, [latest, waitingFor, queryClient, message]);

  const edit = useMutation({
    mutationFn: (id: string) => api<Omit<Editor,"id">>(`/admin/organization-units/${id}/approver`).then(detail => ({id,...detail})),
    onSuccess: setEditor,
    onError: (error: Error) => message.error(error.message)
  });
  const save = useMutation({
    mutationFn: (detail: Editor) => api(`/admin/organization-units/${detail.id}/approver`, {
      method:"PATCH", body:JSON.stringify({approvalUserIds:detail.approvalUserIds, expectedVersion:detail.version})
    }),
    onSuccess: async () => {
      message.success("权限审批人已保存");
      setEditor(undefined);
      await refreshDirectory();
    },
    onError: (error: Error) => message.error(error.message)
  });
  const startSync = useMutation({
    mutationFn: () => api<{id:string}>(runPath, {method:"POST"}),
    onSuccess: async ({id}) => {
      setWaitingFor(id);
      await queryClient.invalidateQueries({queryKey:syncKey});
    },
    onError: (error: Error) => {
      message.error(error.message);
      void queryClient.invalidateQueries({queryKey:syncKey});
    }
  });
  const canEdit = rows.data?.rows.some(row => row.canUpdate) ?? false;
  const columns: KdosDataColumn<OrganizationRow>[] = ([
    {title:"部门名称",dataIndex:"name",width:128,ellipsis:true},
    {title:"部门层级",dataIndex:"level",width:94,render:organizationLevelLabel},
    {title:"上级部门",dataIndex:"parentName",width:96,ellipsis:true,render:(value?:string) => value || "—"},
    {title:"部门完整路径",dataIndex:"pathLabel",width:166,ellipsis:true,render:(value?:string) => <Tooltip title={value}>{value || "未确认"}</Tooltip>},
    {title:"部门负责人",dataIndex:"leaderNames",width:96,ellipsis:true,render:(names?:string[]) => names?.join("、") || "—"},
    {title:"权限审批人",dataIndex:"approverLabel",width:122,ellipsis:true,render:(value?:string) => <Tooltip title={value}>
      <span style={value?.includes("（已失效）") ? {color:"var(--ant-color-warning-text, #ad6800)"} : undefined}>{value || "待配置"}</span>
    </Tooltip>},
    {title:"直属在职人数",dataIndex:"memberCount",width:108,render:labelCount},
    {title:"含下级部门在职人数",dataIndex:"subtreeMemberCount",width:146,render:labelCount},
    {title:"部门状态",dataIndex:"enabled",width:88,render:(enabled:boolean) => <Tag color={enabled ? "success" : "default"}>{enabled ? "启用" : "停用"}</Tag>},
    {title:"部门 ID",dataIndex:"wechatDepartmentId",width:112},
    {title:"最近同步时间",dataIndex:"syncedAt",width:170,render:dateTime},
    ...(canEdit ? [{title:"操作",key:"__actions",width:56,fixed:"right" as const,render:(_:unknown,row:OrganizationRow) =>
      row.canUpdate && <Dropdown trigger={["click"]} menu={{items:[{key:"edit",label:"编辑"}],onClick:() => edit.mutate(row.id)}}>
        <Button type="text" icon={<MoreOutlined/>} aria-label={`${row.name}操作`} loading={edit.isPending && edit.variables === row.id}/>
      </Dropdown>}] : [])
  ] satisfies KdosDataColumn<OrganizationRow>[]).map(column => ({...column,align:"center"}));
  const invalidOptions = editor?.selected.filter(option => option.invalid) ?? [];
  const optionLabel = (value: string) => {
    const invalid = invalidOptions.find(option => option.value === value);
    return invalid ? `${invalid.label}（已失效）` : editor?.options.find(option => option.value === value)?.label;
  };
  const running = Boolean(waitingFor) || latest?.status === "RUNNING";
  const syncLabel = running ? "同步中" : latest?.status === "SUCCEEDED_WITH_WARNINGS" ? "同步完成，有异常待核实" : latest?.status === "SUCCEEDED" ? "同步成功" : latest?.status === "FAILED" ? "同步失败" : latest?.status === "SKIPPED" ? "本次跳过" : "待同步";

  return <>
    <KdosDataTable resource="organization" rowKey="id" loading={rows.isLoading} dataSource={rows.data?.rows}
      columns={columns} shellClassName="organization-governance-table" systemFields={false} defaultHiddenFields={hiddenByDefault} newDefaultVisibleFields={newDefaultFields}
      exportFilename={() => "organization.xlsx"}
      serverData={{total: rows.data?.total ?? 0, onQueryChange: setTableQuery}} scroll={{x:"max-content"}}
      toolbarActions={() => status.data && <Space wrap size={8}>
        {status.data.canSync && <Button aria-label="立即同步" icon={<SyncOutlined/>} loading={startSync.isPending || running}
          onClick={() => startSync.mutate()}>立即同步</Button>}
        <span>最近成功 {dateTime(status.data.lastSuccessAt)}</span>
        <Tooltip title={latest?.errorMessage}>
          <Tag color={running ? "processing" : latest?.status === "FAILED" ? "error" : latest?.status === "SUCCEEDED_WITH_WARNINGS" ? "warning" : latest?.status === "SUCCEEDED" ? "success" : "default"}>{syncLabel}</Tag>
        </Tooltip>
      </Space>}
    />
    <Modal title="编辑权限审批人" open={!!editor} width={660} onCancel={() => setEditor(undefined)}
      onOk={() => editor && save.mutate(editor)} confirmLoading={save.isPending} okText="保存" cancelText="取消">
      {editor && <>
        <Descriptions column={{xs:1,sm:2}} size="small" style={{marginBottom:16}} items={[
          {key:"name",label:"部门名称",children:editor.name ?? "—"},
          {key:"level",label:"部门层级",children:organizationLevelLabel(editor.level)},
          {key:"parent",label:"上级部门",children:editor.parentName ?? "—"},
          {key:"path",label:"部门完整路径",children:editor.pathLabel ?? "未确认"}
        ]}/>
        <Form layout="vertical">
          <Form.Item label="权限审批人">
            <ReadableSelect aria-label="权限审批人" mode="multiple" allowClear placeholder="按姓名搜索人员" options={editor.options}
              labelRender={({value}) => optionLabel(String(value))}
              value={editor.approvalUserIds} onChange={(value: string[]) => setEditor({...editor,approvalUserIds:value})}/>
          </Form.Item>
          {editor.approvalUserIds.length > 1 && <Form.Item label="首位审批人" extra="现有单人审批流程使用首位配置。">
            <ReadableSelect aria-label="首位审批人" options={editor.options.filter(option => editor.approvalUserIds.includes(option.value))}
              labelRender={({value}) => optionLabel(String(value))}
              value={editor.approvalUserIds[0]} onChange={(value: string) => setEditor({...editor,
                approvalUserIds:[value,...editor.approvalUserIds.filter(id => id !== value)]
              })}/>
          </Form.Item>}
        </Form>
      </>}
    </Modal>
  </>;
}
