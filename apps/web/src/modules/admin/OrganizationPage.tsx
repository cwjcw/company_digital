import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApartmentOutlined, ReloadOutlined } from "@ant-design/icons";
import { Alert, Button, Modal, message, Space, Tag, Tooltip } from "antd";
import { ReadableSelect } from "../../shared/ReadableSelect";
import { api } from "../../api";
import { PageHeader } from "../../shared/legacy-ui";
import { KdosDataTable,canManageTablePermissions } from "../../shared/KdosDataTable";
import { blankPlatformQuery, platformRowsKey, platformRowsUrl, type PlatformTablePage } from "../../shared/platform-table";

type OrganizationRow = {
  id: string; wechatDepartmentId: string | null; name: string; pathLabel: string; level: number;
  approverLabel?:string; approvalUserId: string|null; leaderNames: string[]; memberCount: number; enabled: boolean; updatedAt: string;
};

export function OrganizationPage() {
  const queryClient = useQueryClient();
  /* KN-FILTER-001：组织架构通过平台统一读取入口，服务端完成权限→租户→搜索→FilterGroup→排序→分页。 */
  const [tableQuery, setTableQuery] = useState(blankPlatformQuery());
  const rows = useQuery({
    queryKey: platformRowsKey("organization", tableQuery),
    queryFn: () => api<PlatformTablePage<OrganizationRow>>(platformRowsUrl("organization", tableQuery)),
    placeholderData: (previous) => previous
  });
  type Options = {approvalUserId:string|null;version:number;options:{value:string;label:string}[]};
  const [editor,setEditor] = useState<(Options & {id:string;name:string})>();
  const [saving,setSaving] = useState(false);
  const edit = async (unit:OrganizationRow)=>{
    try {
      const detail=await api<Options>(`/admin/organization-units/${unit.id}/approver`);
      setEditor({...detail,id:unit.id,name:unit.pathLabel});
    } catch(error){message.error((error as Error).message);}
  };
  const save=async()=>{
    if(!editor)return;
    setSaving(true);
    try{
      await api(`/admin/organization-units/${editor.id}/approver`,{method:"PATCH",body:JSON.stringify({approvalUserId:editor.approvalUserId,expectedVersion:editor.version})});
      setEditor(undefined);
      await Promise.all(["organization","organization-units"].map(key=>queryClient.invalidateQueries({queryKey:[key]})));
    }catch(error){message.error((error as Error).message);}finally{setSaving(false);}
  };
  const columns = [
    { title: "组织路径", dataIndex: "pathLabel", width: 360, render: (value: string) => <Tooltip title={value}><span>{value}</span></Tooltip> },
    { title: "部门名称", dataIndex: "name", width: 180 },
    { title: "企业微信部门 ID", dataIndex: "wechatDepartmentId", width: 180, render: (value: string | null) => value || "—" },
    { title: "层级", dataIndex: "level", width: 90 },
    { title: "部门负责人", dataIndex: "leaderNames", width: 240, render: (names: string[]) => names?.length ? <Space wrap>{names.map((name) => <Tag color="blue" key={name}>{name}</Tag>)}</Space> : "—" },
    { title: "权限审批人", dataIndex:"approvalUserId",width:200,render:(_id:string,unit:OrganizationRow)=>
      !canManageTablePermissions("organization")?unit.approverLabel||"待配置":<Button type="link" disabled={!unit.enabled} onClick={()=>void edit(unit)}>{unit.approverLabel||"待配置"}</Button> },
    { title: "直属在职成员", dataIndex: "memberCount", width: 130 },
    { title: "状态", dataIndex: "enabled", width: 100, render: (enabled: boolean) => <Tag color={enabled ? "success" : "default"}>{enabled ? "启用" : "停用"}</Tag> },
    { title: "最近更新", dataIndex: "updatedAt", width: 190, render: (value: string) => value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—" }
  ];
  return <div>
    <PageHeader title="组织架构表" actions={<Button icon={<ReloadOutlined />} loading={rows.isFetching} onClick={() => void queryClient.invalidateQueries({ queryKey: ["organization"] })}>刷新同步结果</Button>} />
    <Alert showIcon icon={<ApartmentOutlined />} type="info" message="组织架构随企业微信通讯录全量同步，当前计划每天 03:00 自动更新；部门字段始终保存稳定部门 ID。" style={{ marginBottom: 12 }} />
    <Modal title={`权限审批人 · ${editor?.name??""}`} open={!!editor} onCancel={()=>setEditor(undefined)} onOk={()=>void save()} confirmLoading={saving} okText="保存" cancelText="取消">
      {editor&&<ReadableSelect aria-label="权限审批人" style={{width:"100%"}} allowClear placeholder="待配置" options={editor.options}
        value={editor.options.some(u=>u.value===editor.approvalUserId)?editor.approvalUserId:undefined}
        onChange={value=>setEditor({...editor,approvalUserId:value??null})}/>}
      <p>清空后新审批任务将等待配置。已派发任务保持原审批人。</p>
    </Modal>
    <KdosDataTable resource="organization" rowKey="id" loading={rows.isLoading} dataSource={rows.data?.rows} columns={columns} serverData={{ total: rows.data?.total ?? 0, onQueryChange: setTableQuery }} scroll={{ x: "max-content" }} />
  </div>;
}
