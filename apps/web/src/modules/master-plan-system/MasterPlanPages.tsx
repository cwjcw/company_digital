import { MasterPlanDemandQuantityDialog } from './MasterPlanDemandQuantityDialog';
import { MasterPlanDemandLinkDialog } from "./MasterPlanDemandLinkDialog";
import { MasterPlanLifecycleDialog } from './MasterPlanLifecycleDialog';
import { mpsLifecycleResources, mpsLifecycleOperations, type MpsLifecycleOperation, type MpsLifecycleAvailability, auxiliaryPlanGroups } from "@kdos/contracts";
/* eslint-disable react-refresh/only-export-components -- 工序配色/进度格式化等纯函数与页面组件同文件，供测试与表格渲染共用 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient, type Query } from "@tanstack/react-query";
import { Alert, App as AntApp, Button, DatePicker, Dropdown, Flex, Form, Input, InputNumber, message, Modal, Select, Space, Spin, Switch, Tabs, Tag, Upload, Tooltip} from "antd";
import { DownloadOutlined, MoreOutlined, SyncOutlined, UploadOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import type { Dayjs } from "dayjs";
import { masterPlanResourceDefinitions, type TablePermissionFieldDefinition } from "@kdos/contracts";
import { formatProductionProgress as sharedFormatProductionProgress } from "@tracker/shared";
import { ApiError, api } from "../../api";
import { deleteTableRowsSequentially, hasFieldPermission, hasResourcePermission, KdosDataTable, kdosDefaultPageSize, useKdosTableEditMode, type KdosTableSelection } from "../../shared/KdosDataTable";
import { PageHeader } from "../../shared/legacy-ui";
import { OrganizationSelect, type OrganizationSelectOption } from "../../shared/OrganizationSelect";
import type { AuditDirectoryUser } from "../../shared/audit-fields";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { AdvancedFilterGroup } from "../../shared/advanced-filter";

type TableQuery = { page: number; pageSize: number; search: string; filters: Record<string, string>; filterGroup?: AdvancedFilterGroup; sortField?: string; sortOrder?: "asc" | "desc" };
type PendingField = TablePermissionFieldDefinition & { input: boolean };
type ProcessOption = { code: string; name: string; order: number };
type Metadata = { resource: string; quantities?: {schemaReady:boolean;canRead:boolean}; demandLinks?: {schemaReady:boolean;canBind:boolean;canRead?:boolean}; lifecycle?: MpsLifecycleAvailability; fields: TablePermissionFieldDefinition[]; createFields: TablePermissionFieldDefinition[]; pendingFields?: PendingField[]; processes?: ProcessOption[]; actions: { create: boolean; createTemplate?: boolean; update: boolean; delete: boolean; import: boolean; updateTemplate?: boolean; export: boolean; batchUpdate: boolean; viewWeekly?: boolean; reportProcess?: boolean } };
type Reconciliation = { status: string; message: string | null };
type AllocationTransferTracking = { allocationId:string; requestId:string; status:string; message:string|null };
type AllocationDivisionTransferPreview = { allocationId:string; version:number; currentDivisionId:string; targetDivisionId:string; canTransfer:boolean; reasons:string[]; previewFingerprint:string; allocationCount?:number; totalAllocatedQuantity?:string; allocations?:Array<{id:string;allocatedQuantity:string;supplierName?:string|null;targetSupplierName?:string}> };
/** 报工类资源写入后需要联动失效的事业部计划视图（周计划/月度计划都直接展示执行汇总）。 */
const reportDependentResources = ["mps-weekly-plans", "mps-monthly-plans"];
const reportResources = new Set(["mps-process-reports", "mps-weekly-process-plans", "mps-material-reports", "mps-outsourcing-reports", "mps-technical-reports"]);
const initialQuery: TableQuery = { page: 1, pageSize: kdosDefaultPageSize, search: "", filters: {} };
const auditFields = new Set(["createdBy", "createdAt", "updatedBy", "updatedAt"]);
const definitionMap = new Map(masterPlanResourceDefinitions.map((entry) => [entry.code, entry]));
/** KN-MPS-WO-001：3天生产工单（只能由“从周计划同步”生成）。 */
const WORK_ORDER_RESOURCE = "mps-three-day-work-orders";
/** 只在打印/合并展示中使用、不作为普通表格列的服务端派生字段。 */
const WORK_ORDER_MERGED_FIELDS = new Set(["productionDateRange", "productionStartDate", "productionEndDate", "weeklyPlanId"]);
const baseToWeeklyRefreshResources = [
  "mps-base-plans",
  "mps-weekly-plans",
  "mps-weekly-process-plans",
  "mps-process-reports",
  "mps-technical-reports",
  "mps-material-reports",
  "mps-outsourcing-reports"
];
const weeklyExecutionRefreshResources = [
  "mps-weekly-plans",
  "mps-weekly-process-plans",
  "mps-process-reports",
  "mps-outsourcing-reports",
  "mps-technical-reports",
  "mps-material-reports"
];

function pageUrl(resource: string, query: TableQuery, view: string, basePlanId?: string) {
  const params = new URLSearchParams({ page: String(query.page), pageSize: String(query.pageSize), view });
  if (query.search) params.set("search", query.search);
  if (Object.values(query.filters).some((value) => value.trim())) params.set("filters", JSON.stringify(query.filters));
  if (query.filterGroup?.rules?.length || query.filterGroup?.groups?.length) params.set("filterGroup", JSON.stringify(query.filterGroup));
  if (query.sortField) params.set("sortField", query.sortField);
  if (query.sortOrder) params.set("sortOrder", query.sortOrder);
  if (basePlanId) params.set("basePlanId", basePlanId);
  return `/master-plan-system/resources/${resource}?${params}`;
}

function FieldInput({ field, resource, organizations = [], users = [], weeklyPlans = [], ...control }: { field: TablePermissionFieldDefinition; resource?: string; organizations?: OrganizationSelectOption[]; users?: AuditDirectoryUser[]; weeklyPlans?: Array<{ id: string; label: string }> } & Record<string, any>) {
  if (field.type === "boolean") return <Switch {...control} />;
  if (field.type === "number") return <InputNumber {...control} min={0} stringMode={["financialExchangeRate", "settlementRatio"].includes(field.key)} precision={["financialExchangeRate", "settlementRatio"].includes(field.key) ? 8 : field.key.includes("Days") || ["deliveryNumber", "intervalMinutes", "plannedPageCount", "orderWeekCount"].includes(field.key) ? 0 : 4} style={{ width: "100%" }} />;
  if (field.type === "date") return <DatePicker {...control} style={{ width: "100%" }} />;
  if (field.key === "weeklyPlanId") return <Select {...control} showSearch optionFilterProp="label" placeholder="按订单编号、品项或交期编码选择" options={weeklyPlans.map((plan) => ({ value: plan.id, label: plan.label }))} />;
  if (field.type === "dictionary" && field.options?.length) return <Select {...control} options={field.options} />;
  if (field.type === "department") return <OrganizationSelect {...control} organizations={organizations} placeholder="选择完整组织路径" />;
  if (field.type === "member") return <Select {...control} showSearch optionFilterProp="label" allowClear placeholder="选择成员" options={users.filter((user) => user.enabled).map((user) => ({ value: user.id, label: user.displayName?.trim() || user.username }))} />;
  if (resource === "mps-system-settings" && field.key === "valueJson") return <div><Input {...control} placeholder="例如：2,4,5" /><div style={{ marginTop: 6, color: "#667085", fontSize: 12, lineHeight: 1.7, whiteSpace: "pre-line" }}>1=周一，2=周二，3=周三，4=周四，{"\n"}5=周五，6=周六，7=周日；{"\n"}多个星期使用英文逗号分隔，例如：2,4,5</div></div>;
  return <Input.TextArea {...control} autoSize={{ minRows: 1, maxRows: 4 }} />;
}

function display(value: unknown, field: TablePermissionFieldDefinition, row: any) {
  if (field.key === "e10CloseStatus") {
    if (value === "指定结束" || value === "部分指定结束") return <Tag color={value === "指定结束" ? "red" : "orange"}>{value}</Tag>;
    return <span>{String(value ?? "待核实")}</span>;
  }
  if (field.key === "weeklyPlanState") return <Tag color={({ "待完善": "default", "已具备条件，等待自动同步": "processing", "同步失败": "warning", "生成受阻": "error", "已进入周计划": "success" } as Record<string, string>)[String(value)]}>{value ? String(value) : "—"}</Tag>;
  if (field.key === "weeklyPlanMissingFields") return value ? `缺少：${String(value)}` : "—";
  if (field.key === "weeklyPlanGenerationIssue") return value ? <Tag color="error">同步提示：{String(value)}</Tag> : "—";
  if (field.type === "boolean") return <Tag color={value ? "success" : "default"}>{value ? "是" : "否"}</Tag>;
  if (field.type === "department" && row.divisionName) return row.divisionName;
  if (field.key === "weeklyPlanId" && row.weeklyPlanLabel) return row.weeklyPlanLabel;
  if (field.type === "dictionary" && value != null) return field.options?.find((option) => option.value === String(value))?.label ?? String(value);
  if (field.type === "date" && value) return dayjs(String(value)).format("YYYY-MM-DD");
  /* KN-MPS-WO-001：简图列保持紧凑，绝不把附件 JSON 原样铺进表格。 */
  if (field.key === "importedBy") return row?.importedByName ?? (value?"未匹配操作人":"—");
  if (field.type === "datetime") return value?new Date(String(value)).toLocaleString("sv-SE",{timeZone:"Asia/Shanghai"}):"—";
  if (field.type === "attachment") {
    const items = Array.isArray(value) ? value : [];
    if (!items.length) return "—";
    const first = items[0] as unknown;
    const label = typeof first === "string" ? first : String((first as { name?: string; url?: string })?.name ?? (first as { url?: string })?.url ?? "附件");
    return items.length > 1 ? `${label} 等 ${items.length} 个` : label;
  }
  if (field.key === "completionRate") return `${Math.round(Number(value || 0) * 100)}%`;
  if (field.key === "exceptionSummary") return value ? String(value) : "—";
  if (value && typeof value === "object") return JSON.stringify(value);
  return value == null || value === "" ? "—" : String(value);
}

/**
 * KN-MPS-EXEC-001 工序低饱和配色（唯一来源：process.order）。三层：一级表头较明显、二级表头更浅、数据单元格极浅。
 * 周计划与月计划使用同一函数 → 同一工序颜色稳定一致；新增工序时无需改代码。
 */
const PROCESS_PALETTE = [
  { header: "#e8f0fb", sub: "#f2f7fd", cell: "#f9fbfe", text: "#1f4e79" },
  { header: "#fdf0e3", sub: "#fef7ef", cell: "#fffbf7", text: "#8a4b12" },
  { header: "#e9f5ec", sub: "#f3faf5", cell: "#fafdfb", text: "#1f6b3a" },
  { header: "#f3edfa", sub: "#f8f4fc", cell: "#fcfafe", text: "#5b3d8a" },
  { header: "#fdeeee", sub: "#fef6f6", cell: "#fffbfb", text: "#8a2f2f" },
  { header: "#eaf4f6", sub: "#f3f9fa", cell: "#f9fcfd", text: "#155e6b" },
  { header: "#f6f2e6", sub: "#faf8f0", cell: "#fdfcf7", text: "#6b5a17" },
  { header: "#eef0f6", sub: "#f5f6fa", cell: "#fafbfd", text: "#3d4a6b" },
  { header: "#f0eef5", sub: "#f7f5fa", cell: "#fbfafd", text: "#4f3f6b" },
  { header: "#eef5ee", sub: "#f5faf5", cell: "#fbfdfb", text: "#2f5d3a" }
];
export function processColor(order: number) {
  const index = Math.max(0, (Math.trunc(order) || 1) - 1) % PROCESS_PALETTE.length;
  return PROCESS_PALETTE[index]!;
}
/** 工序语义 class token：测试与主题都基于 token，不依赖具体 RGB。 */
export const processColorClass = (code: string) => `kdos-process kdos-process-${code}`;

/** 未取到服务端工序定义时的兜底顺序（唯一权威定义在 @tracker/shared，服务端通过 metadata.processes 下发）。 */
const fallbackProcessGroups: ProcessOption[] = [
  { code: "cutting", name: "下料", order: 1 }, { code: "machining", name: "机加", order: 2 }, { code: "bending", name: "折弯", order: 3 },
  { code: "spotWelding", name: "点焊", order: 4 }, { code: "welding", name: "焊接", order: 5 }, { code: "woodworking", name: "木作", order: 6 },
  { code: "grinding", name: "研磨", order: 7 }, { code: "blank", name: "毛坯", order: 8 },
  { code: "surfaceTreatment", name: "表面处理", order: 9 }, { code: "packaging", name: "包装", order: 10 }
];

function InlineMasterPlanCell({ resource, field, row, value, organizations, users, weeklyPlans, transferTracking, onSave }: {
  resource: string; field: TablePermissionFieldDefinition; row: any; value: unknown;
  organizations: OrganizationSelectOption[]; users: AuditDirectoryUser[]; weeklyPlans: Array<{ id: string; label: string }>;
  transferTracking?: AllocationTransferTracking;
  onSave: (row: any, field: TablePermissionFieldDefinition, value: unknown) => Promise<void | false>;
}) {
  const { editing } = useKdosTableEditMode(); const [draft, setDraft] = useState<any>(value); const [saving, setSaving] = useState(false); const lock = useRef(false);
  useEffect(() => setDraft(value), [value]);
  const editable = editing && row.canUpdate !== false && field.editable && hasFieldPermission(resource, field.key, "update");
  if (!editable) return <>{display(value, field, row)}</>;
  const commit = async (next = draft) => {
    const normalized = next?.format ? next.format("YYYY-MM-DD") : next;
    const previous = value == null ? null : String(value); const comparable = normalized == null || normalized === "" ? null : String(normalized);
    if (lock.current || previous === comparable) return;
    lock.current = true; setSaving(true);
    try { if(await onSave(row, field, normalized)===false) setDraft(value); }
    catch { setDraft(value); }
    finally { lock.current = false; setSaving(false); }
  };
  if (field.type === "boolean") return <Switch size="small" checked={Boolean(draft)} loading={saving} onChange={(next) => { setDraft(next); void commit(next); }} />;
  if (field.type === "date") return <DatePicker size="small" value={draft ? dayjs(draft) : null} disabled={saving} onChange={(next) => { setDraft(next); void commit(next); }} style={{ width: "100%" }} />;
  if (field.type === "dictionary") return <Select size="small" value={draft || undefined} allowClear disabled={saving} onChange={(next) => { setDraft(next); void commit(next); }} options={field.options ?? []} style={{ width: "100%" }} />;
  if (field.type === "department") {
    const allocationDivision = resource === "mps-order-allocations" && field.key === "divisionId";
    const verifying = allocationDivision && transferTracking?.status === "VERIFYING";
    const status = allocationDivision ? transferTracking?.status : undefined;
    const statusTag = saving ? <Tag icon={<Spin size="small" />} color="processing">保存中</Tag>
      : verifying ? <Tooltip title={transferTracking?.message ?? "正在通过正式状态接口核实请求结果，请勿重复修改。"}><Tag color="warning">结果核实中</Tag></Tooltip>
      : status === "PENDING" || status === "PROCESSING" ? <Tooltip title={transferTracking?.message ?? "事业部变更已提交，后续计划正在同步。"}><Tag color="processing">后续同步中</Tag></Tooltip>
      : status === "PARTIAL" ? <Tooltip title={transferTracking?.message ?? "部分后续同步尚未完成。"}><Tag color="warning">部分同步</Tag></Tooltip>
      : status === "STATUS_UNAVAILABLE" ? <Tooltip title={transferTracking?.message ?? "无法读取后台同步状态，请稍后刷新核实。"}><Tag color="warning">状态待核实</Tag></Tooltip>
      : status === "FAILED" || status === "BLOCKED" ? <Tooltip title={transferTracking?.message ?? "后续计划同步失败。"}><Tag color="error">同步异常</Tag></Tooltip>
      : status === "SUCCESS" || status === "COMPLETED" ? <Tooltip title={transferTracking?.message ?? "后续计划同步完成。"}><Tag color="success">已同步</Tag></Tooltip>
      : null;
    return <Space size={4}>
      <OrganizationSelect size="small" value={draft || undefined} disabled={saving || Boolean(verifying)} organizations={organizations} onChange={(next) => { setDraft(next); void commit(next); }} />
      {statusTag}
    </Space>;
  }
  if (field.type === "member") return <Select size="small" value={draft || undefined} allowClear showSearch optionFilterProp="label" disabled={saving} options={users.filter((user) => user.enabled).map((user) => ({ value: user.id, label: user.displayName?.trim() || user.username }))} onChange={(next) => { setDraft(next); void commit(next); }} style={{ width: "100%" }} />;
  if (field.key === "weeklyPlanId") return <Select size="small" value={draft || undefined} showSearch optionFilterProp="label" disabled={saving} options={weeklyPlans.map((plan) => ({ value: plan.id, label: plan.label }))} onChange={(next) => { setDraft(next); void commit(next); }} style={{ width: "100%" }} />;
  if (resource === "mps-system-settings" && field.key === "valueJson") return <Input size="small" value={draft == null ? "" : String(draft)} disabled={saving} onChange={(event) => setDraft(event.target.value)} onBlur={() => void commit()} onPressEnter={(event) => event.currentTarget.blur()} />;
  if (field.type === "number") return <InputNumber size="small" value={draft as any} min={0} disabled={saving} onChange={setDraft} onBlur={() => void commit()} onPressEnter={(event) => { event.currentTarget.blur(); }} style={{ width: "100%" }} />;
  return <Input size="small" value={draft == null ? "" : String(draft)} disabled={saving} onChange={(event) => setDraft(event.target.value)} onBlur={() => void commit()} onPressEnter={(event) => event.currentTarget.blur()} />;
}

/** 待报工任务的本次报工数量/生产日期是草稿输入，不写回任务行；提交时才 CREATE 实际报工记录。 */
/*
 * KN-MPS-UI-001：待报工行内填报的输入列来自统一权威定义（本次报工数量 / 生产日期 / 异常）。
 * 异常是可选人工文本，只有用户填写才写入本次报工事实；系统不会自动生成异常。
 */
type PendingDraft = { quantity?: number | null; date?: Dayjs | null; exceptionText?: string | null };
function PendingReportCell({ field, draft, onChange }: { field: PendingField; draft?: PendingDraft; onChange: (patch: PendingDraft) => void }) {
  const { editing } = useKdosTableEditMode();
  if (!editing) return <>{field.key === "exceptionText" ? (draft?.exceptionText ? String(draft.exceptionText) : "—") : draft?.quantity ? String(draft.quantity) : "—"}</>;
  if (field.key === "exceptionText") return <Input size="small" value={draft?.exceptionText ?? ""} placeholder="可选：人工确认的异常" onChange={(event) => onChange({ exceptionText: event.target.value })} style={{ width: "100%" }} />;
  if (field.type === "date") return <DatePicker size="small" value={draft?.date ?? dayjs()} allowClear onChange={(next) => onChange({ date: next })} style={{ width: "100%" }} />;
  return <InputNumber size="small" min={0} precision={4} value={draft?.quantity ?? null} placeholder="本次报工" onChange={(next) => onChange({ quantity: next == null ? null : Number(next) })} style={{ width: "100%" }} />;
}

/** 提交入口放在编辑模式工具栏，不新增独立“操作”列；未进入编辑模式时不显示。 */
function PendingReportSubmit({ count, submitting, onSubmit }: { count: number; submitting: boolean; onSubmit: () => void }) {
  const { editing } = useKdosTableEditMode();
  if (!editing) return null;
  return <Button type="primary" loading={submitting} disabled={submitting} onClick={onSubmit}>提交报工{count ? `（${count}）` : ""}</Button>;
}

/**
 * KN-MPS-EXEC-001：工序分组必须由 canonical process registry 动态生成（结构来自工序定义，字段只是组内可见列）。
 * 之前“字段不存在就不建组”的做法会让权限组只勾选部分字段时整个工序名消失；现在始终生成 10 个工序组，
 * 顺序严格按 process.order，组内只渲染当前用户可读的列：周期 / 交期 / 状态 / 生产进度。
 * 每个工序异常不再单列，异常统一到整表唯一的「异常」列（exceptionSummary）。
 * KN-MPS-UI-001：主表只显示管理字段；*ReportedQuantity / *ReportCount / *DispatchedQuantity 属于
 * 辅助计算字段，即使 metadata 里因为兼容仍存在，也不得自动落入 leading columns。
 */
const MASTER_PLAN_SUPPORT_FIELD_SUFFIXES = ["ReportedQuantity", "ReportCount", "DispatchedQuantity"];
export function isMasterPlanSupportField(key: string) {
  return MASTER_PLAN_SUPPORT_FIELD_SUFFIXES.some((suffix) => key.endsWith(suffix));
}

/**
 * KN-MPS-UI-001：辅助计划一级分组的**唯一正式定义**（标题、顺序、语义只有一份来源，周计划与月计划共用）。
 * 结构与标题由该定义决定，与字段权限解耦：字段权限只决定组内哪些字段可读，
 * 绝不允许“少一个子字段读权限 → 整个一级分组标题消失”。
 * 组内字段顺序同样取自定义，保证同一分组在周计划/月计划中的子列顺序一致。
 */
export { auxiliaryPlanGroups } from "@kdos/contracts";
/** 辅助计划分组占用的字段键（用于保证它们绝不落入普通 leading columns）。 */
const auxiliaryPlanFieldKeys = new Set(auxiliaryPlanGroups.flatMap((group) => group.fields));

/**
 * KN-MPS-WO-001：3天生产工单的「生产日期」是一个日期范围列（RangePicker 一次编辑两个原子字段），
 * 表格不显示 生产开始日期/生产结束日期 两个网页列，也不显示服务端合并列与来源周计划 UUID。
 */
function workOrderColumns(
  fields: TablePermissionFieldDefinition[],
  renderCell: ((value: unknown, field: TablePermissionFieldDefinition, row: any) => React.ReactNode) | undefined,
  onSaveRange: (row: any, values: { productionStartDate: string | null; productionEndDate: string | null }) => void
) {
  const columns: any[] = [];
  for (const field of fields) {
    if (WORK_ORDER_MERGED_FIELDS.has(field.key) && field.key !== "productionStartDate") continue;
    if (field.key === "productionStartDate") {
      columns.push({
        title: "生产日期", dataIndex: "productionStartDate", width: 230,
        render: (_: unknown, row: any) => <ProductionDateCell row={row} onSaveRange={onSaveRange} />
      });
      continue;
    }
    const width = ["orderNumber", "itemName", "remark", "processingRemark"].includes(field.key) ? 220 : field.type === "attachment" ? 110 : Math.max(105, Math.min(240, field.label.length * 18 + 54));
    columns.push({ title: field.label, dataIndex: field.key, width, render: (value: unknown, row: any) => renderCell ? renderCell(value, field, row) : display(value, field, row) });
  }
  return columns;
}

/** 生产日期单元格：只读时显示范围文本；编辑模式提供 RangePicker，一次 PATCH 两个字段（带 expectedVersion）。 */
export function ProductionDateCell({ row, onSaveRange }: { row: any; onSaveRange: (row: any, values: { productionStartDate: string | null; productionEndDate: string | null }) => void }) {
  const { editing } = useKdosTableEditMode();
  const start = row?.productionStartDate ? dayjs(String(row.productionStartDate)) : null;
  const end = row?.productionEndDate ? dayjs(String(row.productionEndDate)) : null;
  if (!editing) return <>{formatProductionDateRange(row?.productionStartDate, row?.productionEndDate)}</>;
  return <DatePicker.RangePicker size="small" allowEmpty={[true, true]} value={[start, end]} style={{ width: "100%" }}
    onChange={(range) => {
      const nextStart = range?.[0] ? range[0].format("YYYY-MM-DD") : null;
      const nextEnd = range?.[1] ? range[1].format("YYYY-MM-DD") : null;
      onSaveRange(row, { productionStartDate: nextStart, productionEndDate: nextEnd });
    }} />;
}

/** 生产日期范围展示：同日显示单日，否则显示「开始 ～ 结束」，都为空显示 —。 */
export function formatProductionDateRange(start: unknown, end: unknown) {
  const from = start ? dayjs(String(start)).format("YYYY-MM-DD") : null;
  const to = end ? dayjs(String(end)).format("YYYY-MM-DD") : null;
  if (!from && !to) return "—";
  if (from && !to) return from;
  if (!from && to) return to;
  return from === to ? from : `${from} ～ ${to}`;
}

/** KN-MPS-WO-001：同步结果反馈文案（不满足于“同步成功”，必须给出 scanned/created/updated/unchanged）。 */
export function formatWorkOrderSyncResult(result: { created: number; updated: number; unchanged: number; skipped?: number }) {
  return `同步完成：新增 ${result.created} 条，更新 ${result.updated} 条，未变化 ${result.unchanged} 条${result.skipped ? `，跳过 ${result.skipped} 条` : ""}`;
}

function masterPlanColumnWidth(field: TablePermissionFieldDefinition, density: "default" | "compact") {
  const normalWidth = Math.max(105, Math.min(240, field.label.length * 18 + 54));
  if (density !== "compact") return normalWidth;
  if (field.key === "orderNumber") return 132;
  if (field.key === "e10CloseStatus") return 148;
  if (field.key === "itemCode") return 120;
  if (field.key === "itemName") return 150;
  if (["remark", "processingRemark"].includes(field.key)) return 180;
  if (field.type === "date") return 112;
  if (field.type === "number") return 88;
  if (field.type === "boolean") return 82;
  if (field.type === "dictionary") return 100;
  return Math.max(96, Math.min(180, field.label.length * 14 + 32));
}

function compactCellValue(value: unknown, rendered: unknown, field: TablePermissionFieldDefinition, density: "default" | "compact") {
  if (density !== "compact" || field.type !== "text" || typeof value !== "string" || typeof rendered !== "string" || value.length <= 14) return rendered;
  return <Tooltip title={value}><span className="kdos-compact-cell-text">{rendered}</span></Tooltip>;
}

function groupedColumns(resource: string, fields: TablePermissionFieldDefinition[], renderCell?: (value: unknown, field: TablePermissionFieldDefinition, row: any) => React.ReactNode, processes: ProcessOption[] = fallbackProcessGroups, onSaveRange?: (row: any, values: { productionStartDate: string | null; productionEndDate: string | null }) => void, density: "default" | "compact" = "compact") {
  const column = (field: TablePermissionFieldDefinition) => ({
    title: field.label.includes("·") ? field.label.split("·")[1] : field.label,
    dataIndex: field.key,
    width: masterPlanColumnWidth(field, density),
    ellipsis: density === "compact" && field.type === "text" ? { showTitle: false } as const : undefined,
    render: (value: unknown, row: any) => compactCellValue(value, renderCell ? renderCell(value, field, row) : display(value, field, row), field, density)
  });
  const progressColumn = (field: TablePermissionFieldDefinition, process: ProcessOption, resourceCode: string) => ({
    title: "生产进度",
    dataIndex: field.key,
    width: density === "compact" ? 105 : 120,
    className: processColorClass(process.code),
    onCell: (row: any) => ({ className: progressCellClass(row?.[field.key]), style: progressCellStyle(row?.[field.key]) }),
    render: (value: unknown, row: any) => <MasterPlanProgressCell process={process} row={row} value={value} resource={resourceCode} />
  });
  const exceptionColumn = (field: TablePermissionFieldDefinition) => ({
    title: "异常",
    dataIndex: field.key,
    width: 280,
    ellipsis: { showTitle: false } as const,
    render: (value: unknown) => value
      ? <Tooltip title={String(value)}><span className="kdos-exception-summary">{String(value)}</span></Tooltip>
      : "—"
  });
  if (resource === WORK_ORDER_RESOURCE) return workOrderColumns(fields, renderCell, onSaveRange ?? (() => undefined));
  if (!["mps-monthly-plans", "mps-weekly-plans"].includes(resource)) return fields.map(column);
  const grouped = new Set<string>();
  const groups: any[] = [];
  /* 辅助计划分组：结构与标题来自唯一正式定义（周/月一致），组内只渲染当前用户可读字段。 */
  for (const key of auxiliaryPlanFieldKeys) grouped.add(key);
  for (const [groupIndex, group] of auxiliaryPlanGroups.entries()) {
    const children = group.fields
      .map((key) => fields.find((field) => field.key === key))
      .filter((field): field is TablePermissionFieldDefinition => Boolean(field))
      .map((field) => ({ ...column(field), onHeaderCell: () => ({ className: "kdos-auxiliary-group-sub" }) }));
    /* 权限组未授予该分组任何字段读权限时，仍保留一级分组标题（结构由正式定义决定），组内占位不泄露数据。 */
    const safeChildren = children.length ? children : [{
      title: "无可见字段", dataIndex: `__auxiliary-${group.key}-placeholder`, width: 90,
      render: () => "—",
      onHeaderCell: () => ({ className: "kdos-auxiliary-group-sub" })
    }];
    groups.push({
      title: group.title,
      key: `auxiliary-${group.key}`,
      kdosGroupOrder: groupIndex,
      className: "kdos-auxiliary-group",
      onHeaderCell: () => ({ className: "kdos-auxiliary-group-head" }),
      children: safeChildren
    });
  }
  for (const process of [...processes].sort((left, right) => left.order - right.order)) {
    const color = processColor(process.order);
    /* 工序组结构永远生成（与字段权限解耦）；组内只放可读字段：周期 / 交期 / 状态 / 生产进度。 */
    const children = fields
      .filter((field) => ["CycleDays", "DueDate", "Status", "ProductionProgress"].some((suffix) => field.key === `${process.code}${suffix}`))
      .map((field) => {
        const base = field.key.endsWith("ProductionProgress") ? progressColumn(field, process, resource) : column(field);
        return {
          ...base,
          ...(field.key.endsWith("ProductionProgress") ? {} : { render: (value: unknown, row: any) => {
            const selected = row?.[`${process.code}Status`] != null;
            if (!selected && ["CycleDays", "DueDate", "Status"].some((suffix) => field.key === `${process.code}${suffix}`)) return "不适用";
            if (selected && field.key === `${process.code}DueDate` && value == null) return <Tooltip title="缺少必要的事业部标准周期，无法计算该工序的最迟理论交期">未配置周期</Tooltip>;
            if (selected && field.key === `${process.code}CycleDays` && value == null) return "未维护";
            return compactCellValue(value, renderCell ? renderCell(value, field, row) : display(value, field, row), field, density);
          } }),
          onHeaderCell: () => ({ className: `${processColorClass(process.code)} kdos-process-sub`, style: { background: color.sub, color: color.text } })
        };
      });
    children.forEach((child) => grouped.add(child.dataIndex as string));
    /* 权限组未授予该工序任何字段读权限时，仍保留工序名称（结构由 canonical registry 决定），组内占位不泄露数据。 */
    const safeChildren = children.length ? children : [{
      title: "无可见字段", dataIndex: `__process-${process.code}-placeholder`, width: 90,
      render: () => "—",
      onHeaderCell: () => ({ className: `${processColorClass(process.code)} kdos-process-sub`, style: { background: color.sub, color: color.text } })
    }];
    groups.push({
      title: process.name,
      key: `process-${process.code}`,
      kdosGroupOrder: auxiliaryPlanGroups.length + process.order - 1,
      className: processColorClass(process.code),
      onHeaderCell: () => ({ className: `${processColorClass(process.code)} kdos-process-head`, style: { background: color.header, color: color.text } }),
      children: safeChildren
    });
  }
  /* KN-MPS-EXEC-001：所有 *Exception 字段（10 个工序异常 + 技术/五金/木作/外协异常）不再单列展示，
     其内容已统一汇总到整表唯一的「异常」列；字段本体仍保留在 metadata 中供筛选/导出/兼容使用。 */
  for (const field of fields) if (field.key.endsWith("Exception")) grouped.add(field.key);
  const leading = fields
    .filter((field) => !grouped.has(field.key) && field.key !== "exceptionSummary" && !isMasterPlanSupportField(field.key))
    .map(column);
  const exceptionField = fields.find((field) => field.key === "exceptionSummary");
  return [...leading, ...groups, ...(exceptionField ? [exceptionColumn(exceptionField)] : [])];
}

/** 生产进度单元格样式：>=100%（ratio>=1）时只高亮该单元格为完成绿，其余工序字段保持工序浅色。 */
export function progressCellClass(value: unknown) {
  const ratio = value == null || value === "" ? null : Number(value);
  return ratio != null && Number.isFinite(ratio) && ratio >= 1 ? "kdos-progress-cell kdos-progress-satisfied" : "kdos-progress-cell";
}
export function progressCellStyle(value: unknown) {
  const ratio = value == null || value === "" ? null : Number(value);
  return ratio != null && Number.isFinite(ratio) && ratio >= 1 ? { background: "#e7f6ec", color: "#1f6b3a", fontWeight: 600 } : undefined;
}
/** 生产进度展示格式由 @tracker/shared 统一提供，Excel 与前端不再各自复制口径。 */
export const formatProductionProgress = sharedFormatProductionProgress;

/**
 * 生产进度单元格：主表只占一列，Hover 显示需求数量 / 累计报工 / 报工次数 / 生产进度。
 * KN-MPS-UI-001：不再显示「报工次数」；月计划分母是整个订单/月度总需求（requiredQuantity），
 * 已下达周计划数量（月计划唯一字段 dispatchedWeeklyQuantity）只作为辅助信息展示，不参与进度计算。
 */
export function MasterPlanProgressCell({ process, row, value, resource }: { process: ProcessOption; row: any; value: unknown; resource: string }) {
  const monthly = resource === "mps-monthly-plans";
  /* 月计划的分母是整个订单/月度总需求（requiredQuantity）；已下达周计划数量只作为辅助信息展示。 */
  const demand = monthly ? row?.requiredQuantity : row?.plannedQuantity;
  const dispatched = row?.dispatchedWeeklyQuantity;
  const reported = row?.[`${process.code}ReportedQuantity`];
  const text = formatProductionProgress(value);
  const show = (input: unknown, fallback = "—") => input == null || input === "" ? fallback : String(input);
  return <Tooltip title={<div className="kdos-progress-tooltip">
    <div>{monthly ? "月度总需求" : "需求数量"}：{show(demand)}</div>
    {monthly && <div>已下达周计划数量：{show(dispatched)}</div>}
    <div>累计报工：{show(reported)}</div>
    <div>生产进度：{text}</div>
  </div>}>
    <span className={progressCellClass(value)} style={progressCellStyle(value)}>{text}</span>
  </Tooltip>;
}

function RowActions({ metadata, row, onEdit, onSync, onRefreshExecution, onReport, onViewWeekly, lifecycleItems = [] }: { lifecycleItems?: Array<{key:string;label:string;onClick:()=>void}>; metadata: Metadata; row: any; onEdit: () => void; onSync?: () => void; onRefreshExecution?: () => void; onReport?: () => void; onViewWeekly?: () => void }) {
  const { editing } = useKdosTableEditMode();
  const items = [
    ...lifecycleItems,
    onViewWeekly ? { key: "viewWeekly", label: "查看周计划", onClick: onViewWeekly } : null,
    editing && metadata.actions.update && row.canUpdate !== false && !row.pendingTask ? { key: "edit", label: "编辑", onClick: onEdit } : null,
    editing && row.pendingTask && metadata.actions.create && onReport ? { key: "report", label: "报工", onClick: onReport } : null,
    editing && onSync ? { key: "sync", label: "立即同步", onClick: onSync } : null,
    onRefreshExecution ? { key: "refreshExecution", label: "预览工序配置差异", onClick: onRefreshExecution } : null
  ].filter(Boolean) as Array<{ key: string; label: string; danger?: boolean; onClick: () => void }>;
  if (!items.length) return null;
  return <Dropdown trigger={["click"]} menu={{ items }} placement="bottomRight">
    <Button type="text" size="small" icon={<MoreOutlined />} aria-label="更多操作" title="更多操作" />
  </Dropdown>;
}

export function MasterPlanResourcePage({ resource }: { resource: string }) {
  const { message: appMessage, modal: appModal } = AntApp.useApp();
  const info = definitionMap.get(resource as any);
  const queryClient = useQueryClient(); const navigate = useNavigate(); const [searchParams] = useSearchParams(); const basePlanId = resource === "mps-weekly-plans" ? searchParams.get("basePlanId") ?? undefined : undefined;
  const [tableQuery, setTableQuery] = useState(initialQuery); const [view, setView] = useState("ALL");
  const isPendingView = resource === "mps-process-reports" && view === "PENDING";
  const [pendingDrafts, setPendingDrafts] = useState<Record<string, PendingDraft>>({});
  const [pendingSubmitting, setPendingSubmitting] = useState(false);
  const pendingSubmitLock = useRef(false);
  const sessionSubject = (() => { try { return JSON.parse(localStorage.getItem("sessionUser") ?? "{}").sub ?? "anonymous"; } catch { return "anonymous"; } })();
  const [lifecycle, setLifecycle] = useState<{id:string; operation:MpsLifecycleOperation}|null>(null);
  const [form] = Form.useForm(); const [modal, setModal] = useState<{ mode: "create" | "edit"; historicalCorrection?: boolean; row?: any } | null>(null);
  const saveLock = useRef(false); const [saving, setSaving] = useState(false); const [saveError, setSaveError] = useState<string | null>(null);
  const [batchForm] = Form.useForm();
  const [batchSelection, setBatchSelection] = useState<KdosTableSelection<any> | null>(null);
  const [batchField, setBatchField] = useState<TablePermissionFieldDefinition | null>(null);
  const [batchSaving, setBatchSaving] = useState(false);
  const [baseSyncConfirmOpen, setBaseSyncConfirmOpen] = useState(false);
  const [processConfigPreview, setProcessConfigPreview] = useState<any | null>(null);
  const [processConfigBatchPreview, setProcessConfigBatchPreview] = useState<any | null>(null);
  const [processConfigLoading, setProcessConfigLoading] = useState(false);
  const [allocationTransferTracking,setAllocationTransferTracking]=useState<Record<string,AllocationTransferTracking>>({});
  const [importPreview, setImportPreview] = useState<{ total: number; mode?: "CREATE"|"UPDATE"; matchedCount?:number; orderCount?: number; fileTotalRows?:number; validRows?:number; importBatchId?:string; ignoredIdentity?:boolean; repeatedFile?:boolean; quantitySource?:string; counts?: {created:number;updated:number;unchanged:number;errors:number;matched?:number;conflicts?:number}; rows?: Array<{row:number;id?:string|null;expectedVersion?:number|null;values?:Record<string,unknown>;classification?:string;fields?:Array<{key?:string;label:string;before:unknown;after:unknown}>}>; conflicts?:Array<{row:number;before:string;after:string;overridden:boolean}>; byDivision?:Array<{name:string;count:number}>; bySalesperson?:Array<{name:string;count:number}>; recipients?:Array<{userId:string;displayName:string;count:number;identities:string[]}>; recipientErrors?:string[]; errors: Array<{ row: number; reason: string }>; previewId?: string | null; blockedReason?: string } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const metadata = useQuery({ queryKey: ["mps-meta", sessionSubject, resource], queryFn: () => api<Metadata>(`/master-plan-system/resources/${resource}/meta`), staleTime: 60_000 });
  const [quantityDemand,setQuantityDemand]=useState<string|null>(null);
  const [demandLink,setDemandLink]=useState<string|null>(null);
  const lifecycleReady = metadata.data?.lifecycle?.schemaReady === true && metadata.data.lifecycle.serviceReady === true && metadata.data.lifecycle.previewAvailable === true;
  const organizations = useQuery({ queryKey: ["mps-organization-options", sessionSubject, resource], queryFn: () => api<OrganizationSelectOption[]>(`/master-plan-system/references/organizations?resource=${encodeURIComponent(resource)}`), staleTime: 300_000, enabled: Boolean(metadata.data?.fields.some((field) => field.type === "department")) });
  const users = useQuery({ queryKey: ["mps-directory-users"], queryFn: () => api<AuditDirectoryUser[]>("/directory/users"), staleTime: 300_000 });
  const weeklyPlans = useQuery({ queryKey: ["mps-weekly-plan-options", sessionSubject], queryFn: () => api<Array<{ id: string; label: string }>>("/master-plan-system/references/weekly-plans"), staleTime: 60_000, enabled: ["mps-weekly-process-plans", "mps-material-reports", "mps-process-reports"].includes(resource) && Boolean(metadata.data) });
  const rows = useQuery({ queryKey: ["mps-rows", sessionSubject, resource, tableQuery, view, basePlanId], queryFn: () => api<{ rows: any[]; total: number }>(pageUrl(resource, tableQuery, view, basePlanId)), placeholderData: (previous) => previous, enabled: Boolean(metadata.data), staleTime: 60_000 });
  const allocationTransferTrackingEntries=useMemo(()=>Object.values(allocationTransferTracking),[allocationTransferTracking]);
  const allocationTransferStatusQueries=useQueries({queries:allocationTransferTrackingEntries.map(transfer=>({
    queryKey:["mps-allocation-division-transfer-status",sessionSubject,transfer.allocationId,transfer.requestId],
    queryFn:async()=>{
      try{return await api<{allocationId:string;status:string;message:string|null}>(`/master-plan-system/resources/mps-order-allocations/${transfer.allocationId}/division-transfer/${transfer.requestId}`);}
      catch(error){
        if(error instanceof ApiError&&error.status===404)return {allocationId:transfer.allocationId,status:"VERIFYING",message:"尚未查到已提交记录，正在核实请求结果。"};
        if(error instanceof ApiError)return {allocationId:transfer.allocationId,status:transfer.status==="VERIFYING"?"VERIFYING":"STATUS_UNAVAILABLE",message:`同步状态暂不可读取：${error.message}`};
        throw error;
      }
    },
    refetchInterval:(query:Query<{allocationId:string;status:string;message:string|null},Error>)=>["PARTIAL","SUCCESS","COMPLETED","FAILED"].includes(query.state.data?.status??"")?false:3000,
    staleTime:0
  }))});
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: ["mps-rows", sessionSubject, resource] }), [queryClient, resource, sessionSubject]);
  /* 报工保存后事业部周计划/月度计划展示的执行汇总必须立即失效，不能等 60 秒缓存过期。 */
  const refreshExecutionPlans = useCallback(async () => {
    await Promise.all(reportDependentResources.map((code) => queryClient.invalidateQueries({ queryKey: ["mps-rows", sessionSubject, code] })));
  }, [queryClient, sessionSubject]);
  const applyReconciliationFeedback = useCallback((reconciliation: Reconciliation | undefined, successText: string) => {
    if (reconciliation?.status === "FAILED") { appMessage.warning(reconciliation.message ?? `${successText}，但执行状态同步失败。`); return; }
    if (reconciliation && reconciliation.status !== "SUCCESS") { appMessage.info(reconciliation.message ?? `${successText}，执行状态正在同步，请稍后刷新查看。`); return; }
    appMessage.success(successText);
  }, [appMessage]);
  const refreshRelatedPlans = useCallback(async () => {
    await Promise.all(["mps-base-plans", "mps-weekly-plans"].map((code) => queryClient.invalidateQueries({ queryKey: ["mps-rows", sessionSubject, code] })));
  }, [queryClient, sessionSubject]);
  const refreshAllocationPlans = useCallback(async () => {
    await Promise.all(["mps-group-plans", "mps-monthly-plans", "mps-base-plans", "mps-weekly-plans"].map((code) => queryClient.invalidateQueries({ queryKey: ["mps-rows", sessionSubject, code] })));
  }, [queryClient, sessionSubject]);
  useEffect(()=>{
    allocationTransferStatusQueries.forEach((query,index)=>{
      const transfer=allocationTransferTrackingEntries[index],status=query.data;
      if(!transfer||!status)return;
      setAllocationTransferTracking(current=>{
        const previous=current[transfer.allocationId];
        if(!previous||previous.requestId!==transfer.requestId||previous.status===status.status&&previous.message===status.message)return current;
        return {...current,[transfer.allocationId]:{...previous,status:status.status,message:status.message}};
      });
      if(status.status!=="VERIFYING"&&status.status!==transfer.status){void refresh();void refreshAllocationPlans();}
    });
  },[allocationTransferStatusQueries,allocationTransferTrackingEntries,refresh,refreshAllocationPlans]);
  const refreshWeeklyExecutionResources = useCallback(async () => {
    await Promise.all(weeklyExecutionRefreshResources.map((code) => queryClient.invalidateQueries({ queryKey: ["mps-rows", sessionSubject, code] })));
  }, [queryClient, sessionSubject]);
  /* 基础计划 -> 周计划必须通过稳定 base_plan_id 定位，禁止按订单号/品项/交期模糊搜索。 */
  const viewWeeklyPlan = useCallback((row: any) => {
    const basePlanId = row?.id ? String(row.id) : "";
    if (!basePlanId || !(row?.weeklyPlanId || row?.weeklyPlanState === "已进入周计划")) { message.info("该基础计划尚未生成周计划"); return; }
    navigate(`/master-plan-system/mps-weekly-plans?basePlanId=${encodeURIComponent(basePlanId)}`);
  }, [navigate]);
  const clearWeeklyPlanFilter = useCallback(() => navigate("/master-plan-system/mps-weekly-plans"), [navigate]);
  const saveInline = useCallback(async (row: any, field: TablePermissionFieldDefinition, value: unknown) => {
    try {
      if(resource==="mps-order-allocations" && field.key==="divisionId") {
        const preview=await api<AllocationDivisionTransferPreview>(`/master-plan-system/resources/mps-order-allocations/${row.id}/division-transfer/preview`,{method:"POST",body:JSON.stringify({targetDivisionId:value,expectedVersion:row.version})});
        if(!preview.canTransfer)throw new Error(preview.reasons?.length?preview.reasons.join("；"):"该记录当前不满足安全变更条件");
        const divisionName=(id:string)=>organizations.data?.find(option=>option.id===id)?.pathLabel??id;
        const grouped=Number(preview.allocationCount??1)>1;
        if(grouped){
          const confirmed=await new Promise<boolean>(resolve=>appModal.confirm({
            title:"整组变更承接事业部",
            content:<Space direction="vertical"><span>同订单品项的 {preview.allocationCount} 条分配共享一套计划，将全部转入{divisionName(preview.targetDivisionId)}。</span>
              <span>分配数量：{preview.allocations?.map(source=>source.allocatedQuantity).join(" + ")}；合计：{preview.totalAllocatedQuantity}。</span>
              {preview.allocations?.filter(source=>source.targetSupplierName!==undefined).map(source=><span key={source.id}>供应商名称：{source.supplierName||"（空）"} → {source.targetSupplierName}</span>)}
              <span>已有月度、基础及后续计划将一并转移，数量保持不变。仅转移其中一条需要另行拆分需求。</span></Space>,
            okText:"确认整组转移",cancelText:"取消",onOk:()=>{resolve(true);},onCancel:()=>{resolve(false);}
          }));
          if(!confirmed){void refresh();return false;}
        }
        const requestId=globalThis.crypto.randomUUID();
        const reason=`手工修正承接事业部：${divisionName(preview.currentDivisionId)}→${divisionName(preview.targetDivisionId)}`;
        try {
          const result=await api<{status:string;message:string|null}>(`/master-plan-system/resources/mps-order-allocations/${row.id}/division-transfer/confirm`,{method:"POST",body:JSON.stringify({targetDivisionId:preview.targetDivisionId,expectedVersion:preview.version,previewFingerprint:preview.previewFingerprint,reason,idempotencyKey:requestId,...(grouped?{confirmSourceGroup:true}:{})})});
          setAllocationTransferTracking(current=>({...current,[row.id]:{allocationId:row.id,requestId,status:result.status||"PENDING",message:result.message??"事业部变更已提交，后续计划正在同步。"}}));
          void refresh();void refreshAllocationPlans();
          return;
        } catch(error) {
          const status=(error as ApiError)?.status;
          if(status===0||status>=500){
            setAllocationTransferTracking(current=>({...current,[row.id]:{allocationId:row.id,requestId,status:"VERIFYING",message:"请求响应不明确，正在核实结果；请勿重复修改该记录。"}}));
            appMessage.info("请求响应不明确，正在核实事业部变更结果；请勿重复修改该记录。");
            void refresh();
            return;
          }
          setAllocationTransferTracking(current=>{const next={...current};if(next[row.id]?.requestId===requestId)delete next[row.id];return next;});
          throw error;
        }
      }
      const updated = await api<{ version: number; values: Record<string, unknown>; reconciliation?: Reconciliation }>(`/master-plan-system/resources/${resource}/${row.id}`, { method: "PATCH", body: JSON.stringify({ [field.key]: value, expectedVersion: row.version }) });
      const confirmedValue = updated.values[field.key];
      if(resource==="mps-order-allocations") {
        await refresh();await refreshAllocationPlans();
        applyReconciliationFeedback(updated.reconciliation,`${field.label}已保存`);return;
      }
      if (resource === "mps-base-plans") {
        await refreshRelatedPlans();
        if (updated.reconciliation?.status === "FAILED") message.warning(updated.reconciliation.message ?? "基础计划已保存，但周计划生成失败。");
        else if (updated.reconciliation && updated.reconciliation.status !== "SUCCESS") message.info(updated.reconciliation.message ?? "基础计划已保存，周计划正在生成。");
        else message.success(`${field.label}已保存；周计划状态已刷新`);
      } else if (reportResources.has(resource)) {
        queryClient.setQueriesData<{ rows: any[]; total: number }>({ queryKey: ["mps-rows", sessionSubject, resource] }, (current) => current ? { ...current, rows: current.rows.map((entry) => entry.id === row.id ? { ...entry, [field.key]: confirmedValue, version: Number(updated.version) } : entry) } : current);
        await refreshExecutionPlans();
        await refresh();
        applyReconciliationFeedback(updated.reconciliation, `${field.label}已保存；事业部计划已刷新`);
      } else {
        queryClient.setQueriesData<{ rows: any[]; total: number }>({ queryKey: ["mps-rows", sessionSubject, resource] }, (current) => current ? { ...current, rows: current.rows.map((entry) => entry.id === row.id ? { ...entry, [field.key]: confirmedValue, version: Number(updated.version), ...(field.type === "department" ? { divisionName: organizations.data?.find((option) => option.id === confirmedValue)?.pathLabel ?? null } : {}) } : entry) } : current);
        message.success(`${field.label}已保存`);
      }
    } catch (error) { message.error((error as Error).message || `${field.label}保存失败`); throw error; }
  }, [appMessage, appModal, applyReconciliationFeedback, organizations.data, queryClient, refresh, refreshAllocationPlans, refreshExecutionPlans, refreshRelatedPlans, resource, sessionSubject]);
  /**
   * KN-MPS-WO-001：生产日期一次 PATCH 两个原子字段（productionStartDate + productionEndDate），
   * 仍带 expectedVersion 乐观锁；服务端负责「同时为空或同时有值 + 开始不晚于结束」的最终校验。
   */
  const saveInlineFields = useCallback(async (row: any, values: Record<string, unknown>) => {
    try {
      const updated = await api<{ version: number; values: Record<string, unknown> }>(`/master-plan-system/resources/${resource}/${row.id}`, { method: "PATCH", body: JSON.stringify({ ...values, expectedVersion: row.version }) });
      queryClient.setQueriesData<{ rows: any[]; total: number }>({ queryKey: ["mps-rows", sessionSubject, resource] }, (current) => current ? { ...current, rows: current.rows.map((entry) => entry.id === row.id ? { ...entry, ...updated.values, version: Number(updated.version) } : entry) } : current);
      message.success("生产日期已保存");
    } catch (error) { message.error((error as Error).message || "生产日期保存失败"); throw error; }
  }, [queryClient, resource, sessionSubject]);
  /** KN-MPS-WO-001：从周计划同步（只能用户主动点击，非定时任务）。 */
  const [syncingWorkOrders, setSyncingWorkOrders] = useState(false);
  const syncWorkOrders = useCallback(async () => {
    if (syncingWorkOrders) return;
    setSyncingWorkOrders(true);
    try {
      const result = await api<{ scanned: number; created: number; updated: number; unchanged: number; skipped?: number }>(`/master-plan-system/resources/${WORK_ORDER_RESOURCE}/sync-from-weekly`, { method: "POST" });
      await refresh();
      message.success(formatWorkOrderSyncResult(result));
    } catch (error) { message.error((error as Error).message || "同步失败"); }
    finally { setSyncingWorkOrders(false); }
  }, [refresh, syncingWorkOrders]);
  const editableFields = (metadata.data?.fields ?? []).filter((field) => field.editable && hasFieldPermission(resource, field.key, "update")
    && !(resource==="mps-order-allocations"&&field.key==="divisionId"));
  const formFields = modal?.mode === "create" ? (metadata.data?.createFields ?? []) : editableFields;
  const openCreate = () => { form.resetFields(); setSaveError(null); if (resource === "mps-weekly-process-plans") form.setFieldValue("reportDate", dayjs()); setModal({ mode: "create" }); };
  const openReport = (row: any) => { form.resetFields(); setSaveError(null); form.setFieldsValue({ weeklyPlanId: row.weeklyPlanId, processCode: row.processCode, productionDate: dayjs() }); setModal({ mode: "create", row }); };
  const openEdit = (row: any, historicalCorrection = false) => {
    form.resetFields();
    setSaveError(null);
    form.setFieldsValue(Object.fromEntries(editableFields.map((field) => [field.key, field.type === "date" && row[field.key] ? dayjs(row[field.key]) : row[field.key]])));
    setModal({ mode: "edit", row, historicalCorrection });
  };
  const save = async () => {
    if (saveLock.current) return;
    saveLock.current = true; setSaving(true); setSaveError(null);
    try {
      const values = await form.validateFields();
      const payload = Object.fromEntries(Object.entries(values).map(([key, value]: [string, any]) => [key, value?.format ? value.format("YYYY-MM-DD") : value]));
      const edited = modal?.mode === "edit";
      const saved = edited
        ? await api<{ reconciliation?: Reconciliation }>(`/master-plan-system/resources/${resource}/${modal!.row.id}${modal?.historicalCorrection ? "/correct-history" : ""}`, { method: modal?.historicalCorrection ? "POST" : "PATCH", body: JSON.stringify({ ...payload, expectedVersion: modal!.row.version }) })
        : await api<{ reconciliation?: Reconciliation }>(`/master-plan-system/resources/${resource}`, { method: "POST", body: JSON.stringify(payload) });
      setModal(null);
      if (resource === "mps-base-plans") {
        await refreshRelatedPlans();
        if (saved?.reconciliation?.status === "FAILED") message.warning(saved.reconciliation.message ?? "基础计划已保存，但周计划生成失败。");
        else if (saved?.reconciliation && saved.reconciliation.status !== "SUCCESS") message.info(saved.reconciliation.message ?? "基础计划已保存，周计划正在生成。");
        else message.success(edited ? "修改成功；周计划状态已刷新" : "新增成功；周计划状态已刷新");
      } else if (reportResources.has(resource)) {
        await refreshExecutionPlans();
        await refresh();
        applyReconciliationFeedback(saved?.reconciliation, edited ? "修改成功；事业部计划已刷新" : "报工成功；事业部计划已刷新");
      } else {
        message.success(edited ? "修改成功" : "新增成功"); refresh();
      }
    } catch (error) {
      const validation = error as { errorFields?: Array<{ name: Array<string | number>; errors: string[] }>; message?: string };
      const reason = validation.errorFields?.[0]?.errors?.[0] ?? validation.message ?? "保存失败，请检查填写内容后重试";
      if (validation.errorFields?.[0]?.name) form.scrollToField(validation.errorFields[0].name, { behavior: "smooth", block: "center" });
      setSaveError(reason); message.error(reason);
    } finally {
      saveLock.current = false; setSaving(false);
    }
  };
  const saveBatch = async () => {
    if (!batchSelection || !batchField) return;
    const values = await batchForm.validateFields();
    const raw = values.value; const value = raw?.format ? raw.format("YYYY-MM-DD") : raw;
    setBatchSaving(true);
    try {
      const result = await api<{ succeeded: number; failed: number; items: Array<{ id: string; success: boolean; reason?: string }> }>(`/master-plan-system/resources/${resource}/batch`, {
        method: "PATCH",
        body: JSON.stringify({ records: batchSelection.selectedRows.map((row) => ({ id: row.id, expectedVersion: row.version })), fieldKey: batchField.key, value, idempotencyKey: crypto.randomUUID() })
      });
      if (result.failed) {
        Modal.warning({ title: `批量修改完成：成功 ${result.succeeded} 条，失败 ${result.failed} 条`, content: <div>{result.items.filter((item) => !item.success).slice(0, 20).map((item) => <div key={item.id}>{item.id}：{item.reason}</div>)}</div> });
      } else {
        message.success(`批量修改成功，共 ${result.succeeded} 条`);
        batchSelection.clearSelection(); setBatchSelection(null); batchForm.resetFields(); setBatchField(null);
      }
      refresh();
    } finally { setBatchSaving(false); }
  };
  const syncMutation = useMutation({ mutationFn: (syncKey: string) => api<{ count: number; skipped?: boolean; reason?: string }>(`/master-plan-system/sync/${syncKey}`, { method: "POST" }) });
  const processConfigConfirmMutation = useMutation({ mutationFn: (input: { weeklyPlanId: string; expectedVersion: number; previewHash: string }) => api<{ weeklyPlanId: string; version: number }>(`/master-plan-system/resources/mps-weekly-plans/${input.weeklyPlanId}/process-config/confirm`, { method: "POST", body: JSON.stringify({ expectedVersion: input.expectedVersion, previewHash: input.previewHash }) }) });
  const processConfigBatchConfirmMutation = useMutation({ mutationFn: (plans: Array<{ weeklyPlanId: string; expectedVersion: number; previewHash: string }>) => api<{ succeeded: number; failed: number; items: Array<{ weeklyPlanId: string; reason: string }> }>("/master-plan-system/resources/mps-weekly-plans/process-config/batch-confirm", { method: "POST", body: JSON.stringify({ plans }) }) });
  const refreshBaseToWeeklyResources = useCallback(async () => {
    await Promise.all(baseToWeeklyRefreshResources.map((code) => queryClient.invalidateQueries({ queryKey: ["mps-rows", sessionSubject, code] })));
  }, [queryClient, sessionSubject]);
  const runManualSync = useCallback(async (syncKey: string) => {
    try {
      const result = await syncMutation.mutateAsync(syncKey);
      if (result.skipped) { message.info(result.reason ?? "该对账已停用"); return; }
      if (syncKey === "base-to-weekly") {
        message.success(result.count > 0 ? `同步到周计划完成，共处理 ${result.count} 条变更` : "同步完成，没有需要更新的数据");
        await refreshBaseToWeeklyResources();
      } else {
        message.success(`同步完成，共处理 ${result.count} 条变更`);
        await refresh();
        void queryClient.invalidateQueries({ queryKey: ["mps-rows"] });
      }
    } catch (error) {
      message.error(syncKey === "base-to-weekly" ? `同步到周计划失败：${(error as Error).message}` : (error as Error).message);
    }
  }, [refresh, refreshBaseToWeeklyResources, queryClient, syncMutation]);
  const previewWeeklyProcessConfig = async (row: any) => {
    if (!row?.id || processConfigLoading) return;
    setProcessConfigLoading(true);
    try {
      const preview = await api<any>(`/master-plan-system/resources/mps-weekly-plans/${row.id}/process-config/preview`, { method: "POST" });
      setProcessConfigPreview(preview);
    } catch (error) { message.error(`预览工序配置失败：${(error as Error).message}`); }
    finally { setProcessConfigLoading(false); }
  };
  const confirmWeeklyProcessConfig = async () => {
    if (!processConfigPreview || processConfigConfirmMutation.isPending || !processConfigPreview.canConfirm) return;
    try {
      await processConfigConfirmMutation.mutateAsync({ weeklyPlanId: processConfigPreview.weeklyPlanId, expectedVersion: processConfigPreview.expectedVersion, previewHash: processConfigPreview.previewHash });
      await refreshWeeklyExecutionResources();
      setProcessConfigPreview(null);
      message.success("已按预览更新周计划工序配置");
    } catch (error) { message.error(`确认工序配置失败：${(error as Error).message}，请重新预览`); }
  };
  const previewWeeklyProcessConfigBatch = async (selection: KdosTableSelection<any>) => {
    const weeklyPlanIds = selection.selectedRows.map((row) => String(row.id)).filter(Boolean);
    if (!weeklyPlanIds.length) return;
    setProcessConfigLoading(true);
    try {
      setProcessConfigBatchPreview(await api<any>("/master-plan-system/resources/mps-weekly-plans/process-config/batch-preview", { method: "POST", body: JSON.stringify({ weeklyPlanIds }) }));
    } catch (error) { message.error(`批量预览工序配置失败：${(error as Error).message}`); }
    finally { setProcessConfigLoading(false); }
  };
  const confirmWeeklyProcessConfigBatch = async () => {
    const plans = processConfigBatchPreview?.plans?.filter((plan: any) => plan.canConfirm && (plan.changes.added.length + plan.changes.removed.length + plan.changes.changed.length > 0)) ?? [];
    if (!plans.length || processConfigBatchConfirmMutation.isPending) return;
    try {
      const result = await processConfigBatchConfirmMutation.mutateAsync(plans.map((plan: any) => ({ weeklyPlanId: plan.weeklyPlanId, expectedVersion: plan.expectedVersion, previewHash: plan.previewHash })));
      await refreshWeeklyExecutionResources();
      setProcessConfigBatchPreview(null);
      const skipped = result.failed + (processConfigBatchPreview.skipCount ?? 0);
      if (result.failed) Modal.warning({ title: `批量应用完成：更新 ${result.succeeded} 条，跳过/失败 ${skipped} 条`, content: <div>{result.items?.slice(0, 20).map((item: any) => <div key={item.weeklyPlanId}>{item.weeklyPlanId}：{item.reason}</div>)}</div> });
      else message.success(`批量应用完成：更新 ${result.succeeded} 条，跳过 ${skipped} 条`);
    } catch (error) { message.error(`批量应用工序配置失败：${(error as Error).message}`); }
  };
  const download = async (path: string, filename: string) => {
    const blob = await api<Blob>(path); const url = URL.createObjectURL(blob); const anchor = document.createElement("a");
    anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
  };
  const downloadImportTemplate = async (mode: "CREATE" | "UPDATE") => {
    const params = new URLSearchParams({ mode, view: isPendingView ? "PENDING" : view });
    if (mode === "UPDATE") {
      if (tableQuery.search) params.set("search", tableQuery.search);
      if (Object.values(tableQuery.filters).some((value) => value.trim())) params.set("filters", JSON.stringify(tableQuery.filters));
      if (tableQuery.filterGroup?.rules?.length || tableQuery.filterGroup?.groups?.length) params.set("filterGroup", JSON.stringify(tableQuery.filterGroup));
      if (tableQuery.sortField) params.set("sortField", tableQuery.sortField);
      if (tableQuery.sortOrder) params.set("sortOrder", tableQuery.sortOrder);
      if (basePlanId) params.set("basePlanId", basePlanId);
    }
    const suffix = mode === "UPDATE" ? "-更新模板" : "-新增模板";
    await download(`/master-plan-system/resources/${resource}/import-template?${params}`, `${info?.label ?? resource}${isPendingView ? "-待报工" : ""}${suffix}.xlsx`);
  };
  const previewImport = async (file: File, mode: "CREATE"|"UPDATE" = "CREATE") => {
    const body = new FormData(); body.append("file", file); setImporting(true); setImportError(null); setImportPreview(null);
    const params = new URLSearchParams();
    if (resource === "mps-order-allocations") params.set("mode", mode);
    if (resource === "mps-order-allocations" && mode === "CREATE" && overrideAllocationDivision) params.set("view", "OVERRIDE_DIVISION");
    else if (isPendingView) params.set("view", "PENDING");
    const query=params.size?`?${params.toString()}`:"";
    try { setImportPreview(await api(`/master-plan-system/resources/${resource}/import-preview${query}`, { method: "POST", body })); }
    catch (error) { setImportError(`导入失败\n\n${(error as Error).message}`); }
    finally { setImporting(false); }
    return false;
  };
  const [overrideAllocationDivision,setOverrideAllocationDivision]=useState(false);
  const confirmImport = async () => {
    if (!importPreview?.previewId) return; setImporting(true); setImportError(null);
    try {
      const result = await api<{ created: number; updated: number; reconciliation?: Reconciliation }>(`/master-plan-system/resources/${resource}/import-confirm`, { method: "POST", body: JSON.stringify({ previewId: importPreview.previewId }) });
      setImportPreview(null); await refresh();
      if (reportResources.has(resource)) { await refreshExecutionPlans(); applyReconciliationFeedback(result.reconciliation, `导入完成，新增 ${result.created ?? 0} 条，更新 ${result.updated ?? 0} 条；事业部计划已刷新`); }
      else if (resource === "mps-order-allocations") { await refreshAllocationPlans(); applyReconciliationFeedback(result.reconciliation, `导入完成，新增 ${result.created ?? 0} 条，更新 ${result.updated ?? 0} 条；关联计划正在核对`); }
      else message.success(`导入完成，新增 ${result.created ?? 0} 条，更新 ${result.updated ?? 0} 条`);
    } catch (error) { setImportError(`导入失败，本次数据未提交。\n\n失败原因：\n${(error as Error).message}\n\n本次整批数据均未写入。`); }
    finally { setImporting(false); }
  };
  const businessFields = (metadata.data?.fields ?? []).filter((field) => !auditFields.has(field.key));
  const columns = useMemo(() => groupedColumns(resource, businessFields, (value, field, row) => <InlineMasterPlanCell resource={resource} field={field} row={row} value={value} organizations={organizations.data ?? []} users={users.data ?? []} weeklyPlans={weeklyPlans.data ?? []} transferTracking={resource==="mps-order-allocations"?allocationTransferTracking[String(row.id)]:undefined} onSave={saveInline} />, metadata.data?.processes ?? fallbackProcessGroups, (row, values) => void saveInlineFields(row, values)), [allocationTransferTracking, businessFields, resource, organizations.data, users.data, weeklyPlans.data, saveInline, saveInlineFields, metadata.data?.processes]);
  /* 待报工视图列严格来自唯一权威定义 pendingFields（事业部→订单编号→品项编码→品项名称→工序→计划数量→累计报工→剩余数量→本次报工数量→生产日期），
     不新增“操作”列；本次报工数量/生产日期是草稿输入，提交时 CREATE 实际报工记录。 */
  const pendingFields = useMemo(() => metadata.data?.pendingFields ?? [], [metadata.data?.pendingFields]);
  const pendingColumns = useMemo(() => pendingFields.map((field) => field.input
    ? { title: field.label, key: field.key, width: 150, render: (_: unknown, row: any) => <PendingReportCell field={field} draft={pendingDrafts[row.id]} onChange={(patch) => setPendingDrafts((current) => ({ ...current, [row.id]: { ...current[row.id], ...patch } }))} /> }
    : { title: field.label, key: field.key, dataIndex: field.key, width: Math.max(105, Math.min(240, field.label.length * 18 + 54)), render: (value: unknown, row: any) => display(value, field, row) }
  ), [pendingFields, pendingDrafts]);
  const activeColumns = isPendingView ? pendingColumns : columns;
  const pendingSubmittable = (rows.data?.rows ?? []).filter((row) => Number(pendingDrafts[row.id]?.quantity) > 0);
  /*
   * KN-MPS-UI-REPORT-001：报工成功与页面刷新是两个不同结果。
   * 顺序必须是「提交 → 立即给出成功反馈 → 只清理已成功的输入 → 恢复 loading → 最后刷新」，
   * 刷新（或缓存失效）失败绝不能把已经写入的报工表现成“报工失败”。
  */
  const submitPendingReports = async () => {
    if (pendingSubmitLock.current || pendingSubmitting) return;
    if (!pendingSubmittable.length) {
      appMessage.warning("请至少填写一条大于0的报工数量");
      return;
    }
    pendingSubmitLock.current = true;
    setPendingSubmitting(true);
    const successfulIds = new Set<string>();
    const failures: string[] = [];
    let created = 0;
    let reconciliation: Reconciliation | undefined;
    try {
      for (const row of pendingSubmittable) {
        const draft = pendingDrafts[row.id]!;
        try {
          const response = await api<{ reconciliation?: Reconciliation }>("/master-plan-system/resources/mps-process-reports", {
            method: "POST",
            body: JSON.stringify({
              weeklyPlanId: row.weeklyPlanId, processCode: row.processCode,
              productionDate: dayjs(draft.date ?? dayjs()).format("YYYY-MM-DD"),
              productionQuantity: Number(draft.quantity),
              /* KN-MPS-UI-001：异常是可选人工事实；留空则不写入异常。 */
              ...(String(draft.exceptionText ?? "").trim() ? { exceptionText: String(draft.exceptionText).trim() } : {})
            })
          });
          successfulIds.add(row.id); created += 1; reconciliation = response?.reconciliation ?? reconciliation;
        } catch (error) {
          failures.push(`${row.orderNumber ?? ""} / ${row.itemCode ?? ""} / ${row.processCode ?? ""}：${(error as Error).message}`);
        }
      }
      /* 4. POST 结束后立即反馈（不等待任何刷新）。全部失败时绝不出现“报工成功”。 */
      if (!created) {
        appMessage.error(`报工提交失败：${failures.slice(0, 3).join("；")}`);
      } else if (failures.length) {
        appMessage.warning(`已成功提交 ${created} 条报工，${failures.length} 条提交失败：${failures.slice(0, 3).join("；")}`);
      } else {
        const base = created === 1 ? "报工成功" : `已成功提交 ${created} 条报工`;
        applyReconciliationFeedback(reconciliation, `${base}；事业部计划已刷新`);
      }
      /* 5. 只清理成功提交的输入；失败记录保留原数量，供用户修改后重试。 */
      if (successfulIds.size) setPendingDrafts((current) => {
        const next = { ...current };
        for (const id of successfulIds) delete next[id];
        return next;
      });
    } catch (error) {
      /* 意外异常（例如反馈层异常）也不得让已成功的输入残留、更不得伪装成“报工失败”。 */
      if (successfulIds.size) setPendingDrafts((current) => {
        const next = { ...current };
        for (const id of successfulIds) delete next[id];
        return next;
      });
      appMessage.warning(created > 0
        ? `已成功提交 ${created} 条报工，但界面提示异常，请刷新页面确认。`
        : `报工提交异常：${(error as Error).message}`);
    } finally {
      /* 6. 无论 POST / 反馈 / 清理是否异常，loading 都必须恢复。 */
      pendingSubmitLock.current = false;
      setPendingSubmitting(false);
    }
    /* 7. 刷新与报工结果解耦：刷新失败只提示刷新问题，不否定已保存的报工。 */
    try {
      await refresh();
      await refreshExecutionPlans();
    } catch {
      appMessage.warning(created > 0 ? "报工已保存，但页面数据刷新失败，请手动刷新页面" : "页面数据刷新失败，请手动刷新页面");
    }
  };
  if (!info) return null;
  const canViewWeekly = resource === "mps-base-plans" && Boolean(metadata.data?.actions.viewWeekly);
  /* KN-MPS-WO-001：3天生产工单不生成最右侧行操作列（新增/删除均不适用，编辑靠编辑模式 + 单元格控件）。 */
  const hasRowActions = !isPendingView && resource !== WORK_ORDER_RESOURCE && Boolean(metadata.data) && (metadata.data?.quantities?.canRead || metadata.data?.demandLinks?.canRead || canViewWeekly || metadata.data!.actions.update || (resource === "mps-process-reports" && metadata.data!.actions.create));
  const withActions = hasRowActions ? [...activeColumns, {
    title: null, key: "__rowActions", width: 52, fixed: "right" as const, className: "kdos-row-actions-column",
    onHeaderCell: () => ({ className: "kdos-row-actions-column" }),
    render: (_: unknown, row: any) => <RowActions metadata={metadata.data!} row={row} onEdit={() => openEdit(row)}
      lifecycleItems={[...(metadata.data?.quantities?.schemaReady && metadata.data.quantities.canRead?[{key:"demand-quantity",label:"需求数量与分配",onClick:()=>setQuantityDemand(row.id)}]:[]),...(metadata.data?.demandLinks?.schemaReady && metadata.data?.demandLinks?.canRead ? [{key:"demand-link",label:"需求关联",onClick:()=>setDemandLink(row.id)}]:[]),...(resource === "mps-process-reports" && lifecycleReady && metadata.data?.lifecycle?.historicalCorrectionAvailable === true && metadata.data?.actions.update && row.canUpdate !== false && hasResourcePermission("mps-plan-correct-facts", "update")
        ? [{key:"correct-history",label:"历史报工纠错",onClick:()=>openEdit(row,true)}]
        : (mpsLifecycleResources as readonly string[]).includes(resource) && lifecycleReady && metadata.data?.actions.update && row.canUpdate !== false
        ? (Object.entries(mpsLifecycleOperations) as Array<[MpsLifecycleOperation, typeof mpsLifecycleOperations[MpsLifecycleOperation]]>)
          .filter(([operation,op]) => metadata.data?.lifecycle?.operations?.[operation]?.previewAvailable === true && hasResourcePermission(op.capability, "update"))
          .map(([operation,op]) => ({key:`lifecycle-${operation}`,label:op.label,onClick:()=>setLifecycle({id:row.id,operation})})) : [])]}
      onReport={resource === "mps-process-reports" ? () => openReport(row) : undefined}
      onViewWeekly={canViewWeekly && (row.weeklyPlanId || row.weeklyPlanState === "已进入周计划") ? () => viewWeeklyPlan(row) : undefined}
      onSync={resource === "mps-sync-configs" ? () => void runManualSync(row.syncKey) : undefined}
      onRefreshExecution={resource === "mps-weekly-plans" && metadata.data?.actions.update && hasResourcePermission("mps-weekly-plans", "update")
        && hasResourcePermission("mps-division-process-configs", "read") && hasResourcePermission("mps-item-process-routes", "read") && row.canUpdate !== false
        ? () => void previewWeeklyProcessConfig(row) : undefined} />
  }] : activeColumns;
  const viewTabs = ["mps-group-plans", "mps-monthly-plans"].includes(resource) ? <Tabs activeKey={view} onChange={setView} items={[{ key: "ALL", label: "全部" }, { key: "INCOMPLETE", label: "未完成" }, { key: "COMPLETE", label: "已完成" }]} />
    : resource === "mps-process-reports" ? <Tabs activeKey={view === "PENDING" ? "PENDING" : "ACTUAL"} onChange={setView} items={[{ key: "ACTUAL", label: "实际报工" }, { key: "PENDING", label: "待报工任务" }]} /> : undefined;
  const canSyncBaseToWeekly = resource === "mps-base-plans" && hasResourcePermission("mps-sync-configs", "update");
  const confirmBaseToWeeklySync = () => {
    setBaseSyncConfirmOpen(true);
  };
  const executeBaseToWeeklySync = async () => {
    await runManualSync("base-to-weekly");
    setBaseSyncConfirmOpen(false);
  };
  return <div>
    <PageHeader title={info.label} actions={<Space>
      {resource !== "mps-base-plans" && metadata.data?.actions.import && <Dropdown trigger={["click"]} menu={{
        items: [
          { key: "CREATE", label: "新增数据模板", disabled: !metadata.data?.actions.createTemplate },
          ...(resource === "mps-order-allocations" ? [] : [{ key: "UPDATE", label: "更新已有数据模板", disabled: !metadata.data?.actions.updateTemplate || isPendingView }])
        ],
        onClick: ({ key }) => void downloadImportTemplate(key as "CREATE" | "UPDATE").catch((error) => message.error((error as Error).message))
      }}><Button icon={<DownloadOutlined />}>下载导入模板</Button></Dropdown>}
      {resource === "mps-order-allocations" && metadata.data?.actions.import && <Space><Switch checked={overrideAllocationDivision} onChange={setOverrideAllocationDivision}/><span>导入时覆盖事业部分配冲突</span></Space>}
      {metadata.data?.actions.import && (resource === "mps-order-allocations" ? <Dropdown trigger={["click"]} menu={{items:[
        {key:"CREATE",label:<Upload accept=".xlsx" maxCount={1} showUploadList={false} beforeUpload={file=>previewImport(file,"CREATE")}><span>新增数据</span></Upload>,disabled:!metadata.data?.actions.create},
        {key:"UPDATE",label:<Upload accept=".xlsx" maxCount={1} showUploadList={false} beforeUpload={file=>previewImport(file,"UPDATE")}><span>更新已有数据</span></Upload>,disabled:!metadata.data?.actions.update||!metadata.data?.actions.batchUpdate}
      ]}}><Button loading={importing} icon={<UploadOutlined />}>导入</Button></Dropdown>
        : <Upload accept=".xlsx" maxCount={1} showUploadList={false} beforeUpload={file=>previewImport(file,"CREATE")}><Button loading={importing} icon={<UploadOutlined />}>导入</Button></Upload>)}
      {canSyncBaseToWeekly && <Button icon={<SyncOutlined />} loading={syncMutation.isPending} disabled={syncMutation.isPending} onClick={confirmBaseToWeeklySync}>同步到周计划</Button>}
      {resource === WORK_ORDER_RESOURCE && metadata.data?.actions.update && <Button type="primary" icon={<SyncOutlined />} loading={syncingWorkOrders} onClick={() => void syncWorkOrders()}>从周计划同步</Button>}
      {metadata.data?.actions.create && hasResourcePermission(resource, "create") && <Button type="primary" onClick={openCreate}>新增</Button>}
    </Space>} />
    {basePlanId && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="仅显示该事业部基础计划生成的周计划" action={<Button size="small" onClick={clearWeeklyPlanFilter}>清除定位</Button>} />}
    {viewTabs}
    <KdosDataTable resource={resource} exportWorkflow={resource === "mps-order-allocations" ? "RANGE_FIELDS_WITH_DATA_ID" : "STANDARD"} viewKey={isPendingView ? "PENDING" : undefined} editable={isPendingView ? Boolean(metadata.data?.actions.reportProcess) : Boolean(metadata.data?.actions.update)} rowKey="id" loading={metadata.isLoading || rows.isLoading}
      filterFields={isPendingView ? pendingFields : metadata.data?.fields}
      advancedFilterFields={isPendingView ? pendingFields.filter((field) => !field.input) : undefined}
      printContext={{ view: isPendingView ? "PENDING" : "ACTUAL", ...(basePlanId ? { basePlanId } : {}) }}
      toolbar={isPendingView ? <PendingReportSubmit count={pendingSubmittable.length} submitting={pendingSubmitting} onSubmit={() => void submitPendingReports()} /> : undefined}
      dataSource={rows.data?.rows} columns={withActions} serverData={{ total: rows.data?.total ?? 0, onQueryChange: setTableQuery }}
      deleteAction={!isPendingView && metadata.data?.actions.delete ? {
        permitted: true,
        confirmTitle: (count) => `确认从订单分配表移除选中的 ${count} 条记录？`,
        confirmContent: resource === "mps-order-allocations" ? "记录将归档并从当前列表移除；关联月计划、周计划和导入追溯信息会保留，计划投影会按有效分配重新计算。" : undefined,
        canDelete: (row) => row.canDelete !== false && !row.pendingTask,
        onDelete: async (selectedRows) => {
          let reconciliation: Reconciliation | undefined;
          const result = await deleteTableRowsSequentially(selectedRows, (row) => row.id, async (row) => {
            const deleted = await api<{ reconciliation?: Reconciliation }>(`/master-plan-system/resources/${resource}/${row.id}?expectedVersion=${row.version}`, { method: "DELETE" });
            reconciliation = deleted?.reconciliation ?? reconciliation;
          });
          await refresh();
          if (resource === "mps-order-allocations" && result.deletedKeys?.length) await refreshAllocationPlans();
          if (reportResources.has(resource) && result.deletedKeys?.length) await refreshExecutionPlans();
          if (!result.failures?.length) {
            result.message = reportResources.has(resource)
              ? reconciliation?.status === "FAILED" ? reconciliation.message ?? "数据已删除，但事业部计划刷新失败"
                : reconciliation && reconciliation.status !== "SUCCESS" ? reconciliation.message ?? "数据已删除，事业部计划正在刷新"
                  : `已删除 ${result.deletedKeys?.length ?? 0} 条数据；事业部计划已刷新`
              : resource === "mps-order-allocations"
                ? `已归档 ${result.deletedKeys?.length ?? 0} 条订单分配记录；关联计划历史已保留，计划投影正在重算。`
                : `已删除 ${result.deletedKeys?.length ?? 0} 条数据`;
            if (reportResources.has(resource) && reconciliation?.status !== "SUCCESS") result.feedback = "warning";
          }
          return result;
        }
      } : undefined}
      selectionActions={(selection) => <Space>
        {resource === "mps-weekly-plans" && metadata.data?.actions.update && hasResourcePermission("mps-division-process-configs", "read") && hasResourcePermission("mps-item-process-routes", "read") && <Button loading={processConfigLoading} onClick={() => void previewWeeklyProcessConfigBatch(selection)}>批量检查并应用工序</Button>}
        {selection.editing && metadata.data?.actions.batchUpdate && <Button type="primary" onClick={() => { batchForm.resetFields(); setBatchField(null); setBatchSelection(selection); }}>批量修改</Button>}
      </Space>}
      scroll={{ x: "max-content" }} />
    <Modal title="确认同步到周计划？" open={baseSyncConfirmOpen} onCancel={() => { if (!syncMutation.isPending) setBaseSyncConfirmOpen(false); }} onOk={() => void executeBaseToWeeklySync()}
      okText="确认同步" cancelText="取消" confirmLoading={syncMutation.isPending}>
      <p>将把所有满足周计划准入条件的事业部基础计划同步到事业部周计划，并重新计算相关工序执行状态。</p>
      <p>该操作不是只同步当前筛选结果。</p>
      <p>是否继续？</p>
    </Modal>
    <Modal title="工序配置差异预览" open={Boolean(processConfigPreview)} onCancel={() => { if (!processConfigConfirmMutation.isPending) setProcessConfigPreview(null); }} onOk={() => void confirmWeeklyProcessConfig()}
      okText="确认更新工序" cancelText="取消" confirmLoading={processConfigConfirmMutation.isPending} okButtonProps={{ disabled: !processConfigPreview?.canConfirm }} width={760}>
      {processConfigPreview?.locked && <Alert type="warning" showIcon message="该周计划已有有效工序报工，工序集合、顺序和标准周期已锁定。" style={{ marginBottom: 12 }} />}
      {processConfigPreview && <>
        <p>工艺来源：{processConfigPreview.source}。确认后按当前配置更新该周计划工序；计划数量和历史报工不变。</p>
        {processConfigPreview.changes?.added?.map((row: any) => <div key={`add-${row.processCode}`}>新增：{row.sequence}. {row.processName}（事业部周期 {row.cycleDays ?? "未维护"} 天）</div>)}
        {processConfigPreview.changes?.removed?.map((row: any) => <div key={`remove-${row.processCode}`}>移除：{row.sequence}. {row.processName}</div>)}
        {processConfigPreview.changes?.changed?.map((row: any) => <div key={`change-${row.after.processCode}`}>调整：{row.before.processName} 顺序 {row.before.sequence}→{row.after.sequence}，周期 {row.before.cycleDays ?? "未维护"}→{row.after.cycleDays ?? "未维护"} 天</div>)}
        {!processConfigPreview.changes?.added?.length && !processConfigPreview.changes?.removed?.length && !processConfigPreview.changes?.changed?.length && <Tag color="success">没有配置差异</Tag>}
        <p style={{ marginTop: 12 }}>只有确认此预览中的差异后，才会更新未锁定周计划。</p>
      </>}
    </Modal>
    <Modal title="批量工序配置检查" open={Boolean(processConfigBatchPreview)} onCancel={() => { if (!processConfigBatchConfirmMutation.isPending) setProcessConfigBatchPreview(null); }} onOk={() => void confirmWeeklyProcessConfigBatch()}
      okText={`确认应用 ${processConfigBatchPreview?.updateCount ?? 0} 条`} cancelText="取消" confirmLoading={processConfigBatchConfirmMutation.isPending} okButtonProps={{ disabled: !processConfigBatchPreview?.updateCount }} width={760}>
      {processConfigBatchPreview && <>
        <Alert type="info" showIcon message={`已检查 ${processConfigBatchPreview.total} 条周计划：预计更新 ${processConfigBatchPreview.updateCount} 条，跳过 ${processConfigBatchPreview.skipCount} 条。`} description={`跳过原因：已开工锁定 ${processConfigBatchPreview.skipReasons.locked} 条；无差异 ${processConfigBatchPreview.skipReasons.noDifference} 条；无权限或预览异常 ${processConfigBatchPreview.skipReasons.inaccessibleOrChanged} 条。`} />
        <p style={{ marginTop: 12 }}>主要差异（涉及周计划数）：{processConfigBatchPreview.mainDifferences.length ? processConfigBatchPreview.mainDifferences.map((row: any) => `${row.processName}：新增 ${row.added}、移除 ${row.removed}、调整 ${row.changed}`).join("；") : "无"}</p>
        <p>确认后仅更新预览中的未开工周计划；已开工计划及历史报工不变。若预览期间记录发生变化，该记录会跳过并报告。</p>
      </>}
    </Modal>
    <Modal title={modal?.historicalCorrection ? "历史报工纠错" : modal?.mode === "create" ? `新增${info.label}` : `编辑${info.label}`} open={Boolean(modal)} onCancel={() => { if (!saving) setModal(null); }} onOk={() => void save()} confirmLoading={saving} width={760} destroyOnHidden>
      <Form form={form} layout="vertical" style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: "0 16px", maxHeight: "62vh", overflowY: "auto" }}>
        {saveError && <Alert type="error" showIcon message={saveError} style={{ gridColumn: "1 / -1" }} />}
        {modal?.historicalCorrection && <Form.Item name="correctionReason" label="纠错原因" rules={[{required:true,whitespace:true,message:"请填写纠错原因"}]} style={{gridColumn:"1 / -1"}}><Input.TextArea maxLength={1000} /></Form.Item>}
        {formFields.map((field) => <Form.Item key={field.key} name={field.key} label={field.label} valuePropName={field.type === "boolean" ? "checked" : "value"} rules={field.required ? [{ required: true, message: `请填写${field.label}` }] : undefined}><FieldInput resource={resource} field={field} organizations={organizations.data ?? []} users={users.data ?? []} weeklyPlans={weeklyPlans.data ?? []} /></Form.Item>)}
      </Form>
    </Modal>
    <Modal title={importPreview ? importPreview.mode === "UPDATE" ? "更新预览" : "导入预览" : "导入失败"} open={Boolean(importPreview || importError)} onCancel={() => { setImportPreview(null); setImportError(null); }} onOk={() => void confirmImport()}
      width={1000} okText={importPreview?.mode === "UPDATE" ? "确认更新" : "确认导入"} cancelText="取消" confirmLoading={importing} okButtonProps={{ disabled: !importPreview?.previewId || Boolean(importPreview?.errors.length) }}>
      {importError && <Alert type="error" showIcon message="导入失败" description={<span style={{ whiteSpace: "pre-line" }}>{importError.replace(/^导入失败\n\n/, "")}</span>} style={{ marginBottom: 12 }} />}
      {importPreview && <>
      <p>{importPreview.mode === "UPDATE" ? `上传 ${importPreview.total} 行，成功匹配 ${importPreview.matchedCount ?? importPreview.counts?.matched ?? 0} 条；有变化 ${importPreview.counts?.updated ?? 0} 条、无变化 ${importPreview.counts?.unchanged ?? 0} 条、并发冲突 ${importPreview.counts?.conflicts ?? 0} 条、校验失败 ${importPreview.counts?.errors ?? 0} 条。` : `共解析 ${importPreview?.total ?? 0} 条${importPreview.orderCount!=null?`，${importPreview.orderCount}个订单`:""}${importPreview.counts ? `；新增 ${importPreview.counts.created}、更新 ${importPreview.counts.updated}、无变化 ${importPreview.counts.unchanged}` : ""}。`}确认后整批事务提交。</p>
      {importPreview.rows?.some((row) => row.id && row.values) && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="更新预览已按记录ID识别，不会按订单号或品号猜测记录。更新模板空白单元格不修改原值；【清空】表示请求清空。" description={importPreview.rows.filter((row) => row.values && Object.values(row.values).some((value) => value === null)).map((row) => `第${row.row}行：清空 ${Object.entries(row.values ?? {}).filter(([, value]) => value === null).map(([key]) => metadata.data?.fields.find((field) => field.key === key)?.label ?? key).join("、")}`).join("；") || "本次预览未检测到显式清空"} />}
      {importPreview.importBatchId&&<p>导入批次：{importPreview.importBatchId}；文件数据行 {importPreview.fileTotalRows??importPreview.total} 条，有效行 {importPreview.validRows??importPreview.total} 条。本批全部按新增处理，保留每条原始行。</p>}
      {importPreview.quantitySource&&<p>数量来源：{importPreview.quantitySource==="ERP_UNALLOCATED"?"ERP未分配数量 → 已分配数量（忽略ERP已分配数量）":"KDOS已分配数量"}</p>}
      {importPreview.ignoredIdentity&&<Alert type="info" message="源文件记录ID和版本不用于更新历史数据；新增记录将生成新的系统ID。"/>}
      {importPreview.repeatedFile&&<Alert type="info" message="检测到该文件内容曾在其他批次导入。本次确认后仍将作为新的独立批次新增全部记录。"/>}
      {importPreview.counts&&<Space wrap><Tag>新增 {importPreview.counts.created}</Tag><Tag>变更 {importPreview.counts.updated}</Tag><Tag>无变化 {importPreview.counts.unchanged}</Tag><Tag color="error">异常 {importPreview.counts.errors}</Tag></Space>}
      {importPreview.byDivision&&<p>承接事业部：{importPreview.byDivision.map(g=>`${(organizations.data??[]).find(o=>o.id===g.name)?.name??g.name} ${g.count}条`).join("；")}</p>}
      {importPreview.bySalesperson&&<p>业务员：{importPreview.bySalesperson.map(g=>`${g.name} ${g.count}条`).join("；")}</p>}
      {importPreview.conflicts?.length ? <Alert type="warning" showIcon message={`事业部分配冲突 ${importPreview.conflicts.length} 条`} description={<div style={{maxHeight:120,overflow:"auto"}}>{importPreview.conflicts.map(c=><div key={c.row}>第{c.row}行：{c.before} → {c.after}（{c.overridden?"确认后覆盖":"保留原分配"}）</div>)}</div>}/> : null}
      {resource === "mps-order-allocations" && importPreview.mode === "UPDATE" && importPreview.rows&&<div style={{maxHeight:300,overflow:"auto",marginTop:12}}><table style={{width:"100%",borderCollapse:"collapse"}}><thead><tr>{["data_id","字段","原值","更新后","校验状态"].map(label=><th key={label} style={{textAlign:"left",padding:8,borderBottom:"1px solid #ddd"}}>{label}</th>)}</tr></thead><tbody>{importPreview.rows.flatMap(row=>(row.fields?.length?row.fields:[{label:"—",before:"—",after:"—"}]).map((field,index)=><tr key={`${row.row}-${field.key??field.label}-${index}`}><td style={{padding:8,borderBottom:"1px solid #eee",fontFamily:"monospace"}}>{row.id}</td><td style={{padding:8,borderBottom:"1px solid #eee"}}>{field.label}</td><td style={{padding:8,borderBottom:"1px solid #eee"}}>{String(field.before??"空")}</td><td style={{padding:8,borderBottom:"1px solid #eee"}}>{String(field.after??"空")}</td><td style={{padding:8,borderBottom:"1px solid #eee"}}>{row.classification==="ERROR"?"失败":row.classification==="UNCHANGED"?"无变化":row.classification==="UPDATE"?"待更新":"待校验"}</td></tr>))}</tbody></table></div>}
      {resource === "mps-order-allocations" && importPreview.mode !== "UPDATE" && importPreview.rows&&<div style={{maxHeight:260,overflow:"auto",marginTop:12}}>{importPreview.rows.filter(r=>(r.fields?.length??0)>0).map(r=><div key={r.row}>第{r.row}行 · {r.classification==="NEW"?"新增":"变更"}：{(r.fields??[]).map(f=>`${f.label}：${String(f.before??"空")} → ${String(f.after??"空")}`).join("；")}</div>)}</div>}
      {importPreview.recipients&&<p>预计接收人（正式规则停用时不发送）：{importPreview.recipients.map(r=>`${r.displayName} ${r.count}条 [${r.identities.join("、")}]`).join("；")||"无"}</p>}
      {importPreview.recipientErrors?.length ? <Alert type="warning" message="接收人员配置异常" description={importPreview.recipientErrors.join("；")}/> : null}
      {importPreview?.blockedReason && <Alert type="warning" showIcon message={importPreview.blockedReason} />}
      {importPreview?.errors.length ? <><Alert type="error" showIcon message="导入校验失败" description={importPreview.errors.length > 100 ? `共发现 ${importPreview.errors.length} 条错误，当前显示前 100 条。` : `发现 ${importPreview.errors.length} 条错误`} style={{ marginBottom: 12 }} /><div style={{ maxHeight: 320, overflow: "auto" }}>{importPreview.errors.slice(0, 100).map((error) => <div key={`${error.row}-${error.reason}`}>第 {error.row} 行：{error.reason}</div>)}</div></> : !importPreview?.blockedReason && <Tag color="success">校验通过，可以确认导入</Tag>}
      </>}
    </Modal>
    <Modal title={<Space><span>批量修改</span><Tag>本次操作将修改 {batchSelection?.selectedRowKeys.length ?? 0} 条数据</Tag></Space>}
      open={Boolean(batchSelection)} onCancel={() => { setBatchSelection(null); batchForm.resetFields(); setBatchField(null); }}
      confirmLoading={batchSaving} onOk={() => void saveBatch().catch((error) => message.error((error as Error).message))}
      okButtonProps={{ disabled: !batchField }} okText="确定" cancelText="取消"
      footer={(_, { OkBtn, CancelBtn }) => <Flex justify="space-between" align="center"><Button type="link" href={`/audit?resource=${encodeURIComponent(resource)}&action=batch_updated`}>查看修改记录</Button><Space><CancelBtn /><OkBtn /></Space></Flex>}>
      <Tag color="blue">单次最多修改 50000 条数据</Tag>
      <p>图片、附件、定位、手写签名、选择数据、查询、分割线、文字识别、按钮字段不支持批量修改。</p>
      <Form form={batchForm} layout="vertical">
        <Form.Item label="请选择需要修改的字段" required>
          <Select value={batchField?.key} placeholder="请选择需要修改的字段" options={editableFields.map((field) => ({ label: field.label, value: field.key }))}
            onChange={(key) => { batchForm.resetFields(["value"]); setBatchField(editableFields.find((field) => field.key === key) ?? null); }} />
        </Form.Item>
        <Form.Item name="value" label="修改为" rules={[{ required: true, message: "请填写修改后的值" }]}>
          {batchField ? <FieldInput resource={resource} field={batchField} organizations={organizations.data ?? []} users={users.data ?? []} /> : <Input disabled placeholder="请先选择字段" />}
        </Form.Item>
      </Form>
    </Modal>
    {quantityDemand && metadata.data?.quantities?.schemaReady && <MasterPlanDemandQuantityDialog key={quantityDemand} resource={resource} id={quantityDemand} onClose={()=>setQuantityDemand(null)} onSaved={refresh}/>}
    {demandLink && metadata.data?.demandLinks?.schemaReady && <MasterPlanDemandLinkDialog key={demandLink} resource={resource} id={demandLink} onClose={()=>setDemandLink(null)} onSaved={async()=>{await refresh();}}/>}
    {lifecycle && lifecycleReady && <MasterPlanLifecycleDialog key={`${lifecycle.id}-${lifecycle.operation}`} resource={resource} id={lifecycle.id} operation={lifecycle.operation}
      onClose={() => setLifecycle(null)} onCompleted={async () => {
        await queryClient.invalidateQueries({queryKey:["mps-rows",sessionSubject]});
        appMessage.success("计划状态已更新，历史生产事实已保留");
      }} />}

  </div>;
}
