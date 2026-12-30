import { salesDeliveryFields, salesDeliveryResource } from './sales-deliveries';
export * from './sales-deliveries';
import { extraLogisticsArchiveResource, extraLogisticsArchiveFields } from './extra-logistics-archive';
import { extraLogisticsApprovalResource, extraLogisticsApprovalFields } from './extra-logistics-approval';
export * from './extra-logistics-approval';
import { extraLogisticsResource, extraLogisticsFields } from './extra-logistics';
export * from './extra-logistics';
import { abnormalExpenseBasicResources, abnormalExpenseConfigurationResources, abnormalExpenseNewBasicFields } from './abnormal-expense-basics';
export * from './abnormal-expense-policy';
export * from './abnormal-expense-basics';
import { responsibilityHistorySummaryFields, responsibilityHistoryDetailFields, responsibilityHistoryFactFields } from './abnormal-responsibility-history';
export * from './abnormal-responsibility-history';
import { abnormalCostResources, abnormalCostFields, retiredAbnormalCostResources, isRetiredAbnormalCostResource } from './abnormal-cost';
export * from './abnormal-cost';
export * from './extra-logistics-ai';
import { mpsDemandLinkCapability } from './master-plan-demand-links';
import { mpsLifecycleCapabilities, mpsLifecycleResources, mpsPlanLifecycleOptions } from "./master-plan-lifecycle";
export * from "./master-plan-lifecycle";
export * from "./table-print-layout";
import { logisticsFields } from "./logistics";
export * from "./logistics";
import { financeMovementFields } from './finance-movements';
export * from './finance-movements';
import { mpsOrderProgressOrderColumns, mpsOrderProgressItemColumns, mpsOrderProgressProcessFields } from "./master-plan-order-progress";
import { mpsDivisionOrderProgressColumns, mpsDivisionOrderProgressResource } from "./master-plan-division-order-progress";
export * from "./master-plan-division-order-progress";
import { auxiliaryPlanGroups, mpsDashboardOrderMetrics, mpsDashboardPlanMetrics, mpsDashboardGaps } from "./master-plan-dashboard";
import { financeOrderFields, financeMonthlyFields, financeMonthlyFilterFields, financeRankingFields } from './finance-orders';
export * from './finance-orders';
import { financeDepartmentOptions, financeSalesChannelOptions } from "./finance";
export * from "./knowledge";
export * from "./audit-actor";
import { isAuditActorField } from "./audit-actor";
import { knowledgeStatusOptions } from "./knowledge";
import { pmcRdProgressFields } from "./pmc-rd-progress";
export { pmcRdProgressFields } from "./pmc-rd-progress";
import { rdOrderBomReportFields } from "./rd-order-bom-report";
export * from "./rd-order-bom-report";
import { plmProgressFields } from "./rd-plm-progress";
export * from "./rd-plm-progress";
import { standardProcesses } from "@tracker/shared";

/** 设备状态填报日期窗口：含上海当天在内的连续自然日数量。 */
export const EQUIPMENT_STATUS_REPORT_DATE_WINDOW_DAYS = 10;

export const tablePermissionActions = ["read", "create", "copy", "update", "delete", "batch_print", "batch_update", "import", "export"] as const;
export type TablePermissionAction = typeof tablePermissionActions[number];

/** 用户可见的通用操作名称；权限键仍只使用稳定的英文 action。 */
export const tablePermissionActionLabels: Record<TablePermissionAction, string> = {
  read: "查看", create: "添加", copy: "复制", update: "编辑", delete: "删除",
  batch_print: "批量打印", batch_update: "批量修改", import: "导入", export: "导出"
};

/** 资源可以声明业务化的操作名称，但仍复用同一组 read/update 权限动作。 */
export const tableResourcePermissionActionLabels: Partial<Record<string, Partial<Record<TablePermissionAction, string>>>> = {
  ...Object.fromEntries([...mpsLifecycleCapabilities, mpsDemandLinkCapability].map(c=>[c.code,{read:`查看${c.label}预览`,update:c.label}])),
  "finance-e10-lines": { update: "刷新E10数据" },
  "pmc-rd-progress": { read: "查看研发进度报表" },
  "rd-order-bom-report": { read: "查看订单 BOM 报表", update: "编辑BOM日期", batch_update: "批量修改BOM日期", import: "导入更新BOM日期" },
  "rd-material-duplicates": {
    read: "一物多码查询",
    update: "一物多码全量计算"
  }
};

export function tablePermissionActionLabel(resource: string, action: TablePermissionAction) {
  return tableResourcePermissionActionLabels[resource]?.[action] ?? tablePermissionActionLabels[action];
}

export const presetPermissionGroupTypes = ["ADD_ONLY", "ADD_MANAGE_OWN", "ADD_VIEW_ALL", "MANAGE_ALL", "VIEW_ALL"] as const;
export type PresetPermissionGroupType = typeof presetPermissionGroupTypes[number];

/** Immutable server-side truth for KDOS system permission groups. Display names are deliberately not used as keys. */
export const presetTablePermissionMatrix: Record<PresetPermissionGroupType, Readonly<Record<TablePermissionAction, boolean>>> = {
  ADD_ONLY:       { read: false, create: true,  copy: false, update: false, delete: false, batch_print: false, batch_update: false, import: true,  export: false },
  ADD_MANAGE_OWN: { read: true,  create: true,  copy: true,  update: true,  delete: true,  batch_print: true,  batch_update: true,  import: true,  export: true  },
  ADD_VIEW_ALL:   { read: true,  create: true,  copy: false, update: false, delete: false, batch_print: true,  batch_update: false, import: true,  export: false },
  MANAGE_ALL:     { read: true,  create: true,  copy: true,  update: true,  delete: true,  batch_print: true,  batch_update: true,  import: true,  export: true  },
  VIEW_ALL:       { read: true,  create: false, copy: false, update: false, delete: false, batch_print: true,  batch_update: false, import: false, export: false }
};

/**
 * Formal dashboard/report tables may opt eligible preset groups into the shared
 * server-side export action without enabling exports globally for every table.
 * Export still requires resource read permission and is enforced by the API.
 */
export function presetTableActionAllowed(resource: string, groupType: PresetPermissionGroupType, action: TablePermissionAction) {
  const matrix = presetTablePermissionMatrix[groupType];
  if(isRetiredAbnormalCostResource(resource)&&!["read","export","batch_print"].includes(action))return false;
  if (matrix[action]) return true;
  return resource === "rd-order-bom-report" && action === "export" && matrix.read;
}

export const presetTablePermissionDataScope: Record<PresetPermissionGroupType, "NONE" | "OWN" | "ALL"> = {
  ADD_ONLY: "NONE", ADD_MANAGE_OWN: "OWN", ADD_VIEW_ALL: "ALL", MANAGE_ALL: "ALL", VIEW_ALL: "ALL"
};

/** Stable module identities used by administrator grants. Labels are display-only. */
export const administrableModuleRegistry = [
  { code: "cockpit", label: "公司驾驶舱" },
  { code: "project-task", label: "项目与任务" },
  { code: "planning", label: "PMC中心" },
  { code: "data", label: "数据中心" },
  { code: "finance", label: "财务中心" },
  { code: "marketing", label: "营销中心" },
  { code: "hr", label: "人力资源" },
  { code: "workflow", label: "流程审批" },
  { code: "abnormal-expense", label: "异常费用" },
  { code: "rd", label: "研发中心" },
  { code: "knowledge", label: "知识库" }
] as const;
export type AdministrableModuleCode = typeof administrableModuleRegistry[number]["code"];

/** New master-plan tables. These stable codes are deliberately independent from the retained legacy planning forms. */
export { reviewDueDateTemplateFilename, reviewDueDateTemplateNotes, reviewDueDateFields, reviewDueDateBusinessFields, reviewDueDateAuditFields, reviewDueDateCreateFields, reviewDueDateRequiredCreateKeys, reviewDueDateEditableKeys, reviewDueDateResource, reviewDueDateExportFilename } from './review-due-dates';
export type { ReviewDueDateHistoryRow, ReviewDueDateBulkImportRow, ReviewDueDateBulkImportRequest, ReviewDueDateBulkImportResponse } from './review-due-dates';
import { reviewDueDateFields } from './review-due-dates';
export const masterPlanResourceDefinitions = [
  { code: "mps-erp-orders", label: "ERP订单明细", area: "数据准备" },
  { code: "mps-customer-divisions", label: "客户事业部映射", area: "数据准备" },
  { code: "mps-order-allocations", label: "订单分配表", area: "数据准备" },
  { code: "mps-process-cycles", label: "历史品项周期表（含技术周期）", area: "数据准备" },
  { code: "mps-division-process-configs", label: "事业部工序配置", area: "数据准备" },
  { code: "mps-item-process-routes", label: "品项工艺路线", area: "数据准备" },
  { code: "mps-external-process-mappings", label: "事业部ERP工序映射", area: "数据准备" },
  { code: "mps-group-plans", label: "集团主计划", area: "计划管理" },
  { code: "mps-review-due-dates", label: "评审交期表", area: "计划管理" },
  { code: "mps-monthly-plans", label: "事业部月度计划", area: "计划管理" },
  { code: "mps-shipping-plans", label: "出货计划表", area: "计划管理" },
  { code: "mps-base-plans", label: "事业部基础计划表", area: "计划管理" },
  { code: "mps-weekly-plans", label: "事业部周计划", area: "计划管理" },
  { code: "mps-weekly-process-plans", label: "周计划工序明细", area: "计划管理" },
  /* KN-MPS-WO-001：3天生产工单（PMC中心 → 生产执行），只能由“从周计划同步”生成。 */
  { code: "mps-three-day-work-orders", label: "3天生产工单", area: "生产执行" },
  { code: "mps-technical-reports", label: "技术报工表", area: "生产执行" },
  { code: "mps-material-reports", label: "主材报工表", area: "生产执行" },
  { code: "mps-outsourcing-reports", label: "外协报工表", area: "生产执行" },
  { code: "mps-process-reports", label: "工序报工表", area: "生产执行" },
  { code: "mps-sync-configs", label: "同步配置", area: "系统运维" },
  { code: "mps-sync-logs", label: "同步日志", area: "系统运维" },
  { code: "mps-data-exceptions", label: "数据异常", area: "系统运维" },
  { code: "mps-system-settings", label: "系统参数", area: "系统运维" }
] as const;

export const supervisionLifecycleStatusOptions = [
  { value: "NOT_STARTED", label: "未开始" },
  { value: "IN_PROGRESS", label: "进行中" },
  { value: "COMPLETED", label: "已完成" },
  { value: "ABORTED", label: "已中止" }
] as const;
export const supervisionDisplayStatusOptions = [
  { value: "NORMAL", label: "正常推进" },
  { value: "OVERDUE", label: "已延期" },
  { value: "COMPLETED", label: "已完成" },
  { value: "ABORTED", label: "已中止" }
] as const;
export const supervisionSourceTypeOptions = [
  { value: "IMPORTANT_MEETING", label: "重要会议" },
  { value: "STRATEGIC_TASK", label: "战略任务" },
  { value: "LEADER_ASSIGNMENT", label: "领导交办" },
  { value: "SPECIAL_WORK", label: "专项工作" },
  { value: "OTHER", label: "其他" }
] as const;
export const supervisionPriorityOptions = [
  { value: "HIGH", label: "高" }, { value: "MEDIUM", label: "中" },
  { value: "LOW", label: "低" }
] as const;
export const supervisionProgressUpdateTypeOptions = [
  { value: "PROGRESS", label: "进度更新" }, { value: "RISK", label: "风险反馈" },
  { value: "DUE_DATE_CHANGE", label: "延期变更" }, { value: "COMPLETION", label: "完成说明" }
] as const;

/**
 * Single registry for every independently authorized table/report in KDOS.
 * New UI tables must be registered here before they are exposed by an API.
 */
export const tableResourceRegistry = [
  { code: "finance-customer-mappings", label: "客户对应表", module: "财务中心", moduleCode: "finance" },
  { code: "finance-e10-changes", label: "订单变更明细", module: "财务中心", moduleCode: "finance" },
  { code: "finance-e10-movements", label: "月度接单发生额", module: "财务中心", moduleCode: "finance" },
  { code: "finance-e10-movement-departments", label: "接单发生额事业部分析", module: "财务中心", moduleCode: "finance" },
  { code: "finance-e10-movement-customers", label: "接单发生额客户分析", module: "财务中心", moduleCode: "finance" },
  { code: "finance-e10-lines", label: "系统导出", module: "财务中心", moduleCode: "finance" },
  { code: "finance-e10-monthly", label: "月度数据", module: "财务中心", moduleCode: "finance" },
  { code: "finance-e10-dashboard", label: "统计大屏", module: "财务中心", moduleCode: "finance" },
  { code: "finance-e10-ranking", label: "客户年度金额排名", module: "财务中心", moduleCode: "finance" },
  { code: "knowledge-spaces", label: "知识空间", module: "知识库", moduleCode: "knowledge" },
  { code: "knowledge-pages", label: "知识页面", module: "知识库", moduleCode: "knowledge" },
  { code: "pmc-rd-progress", label: "研发进度", module: "PMC中心", moduleCode: "planning" },
  { code: mpsDivisionOrderProgressResource, label: "事业部订单生产进度报表", module: "PMC中心", moduleCode: "planning" },
  { code: "rd-plm-project-progress", label: "PLM项目进度", module: "研发中心", moduleCode: "rd" },
  { code: "rd-items", label: "物料数据", module: "研发中心", moduleCode: "rd" },
  { code: "rd-order-bom-report", label: "订单 BOM 报表", module: "研发中心", moduleCode: "rd" },
  { code: "rd-material-duplicates", label: "一物多码检测", module: "研发中心", moduleCode: "rd" },
  { code: "sales-summary-dashboard", label: "销售接单汇总大屏", module: "公司驾驶舱", moduleCode: "cockpit" },
  { code: "supervision-project-dashboard", label: "项目管理大屏", module: "项目与任务", moduleCode: "project-task" },
  { code: "supervision-employee-dashboard", label: "员工待办大屏", module: "项目与任务", moduleCode: "project-task" },
  { code: "supervision-owner-report", label: "责任人任务完成报表", module: "项目与任务", moduleCode: "project-task" },
  { code: "supervision-projects", label: "督办项目", module: "项目与任务", moduleCode: "project-task" },
  { code: "supervision-tasks", label: "督办任务", module: "项目与任务", moduleCode: "project-task" },
  { code: "supervision-task-progress", label: "任务进展记录", module: "项目与任务", moduleCode: "project-task" },
  { code: salesDeliveryResource, label: "销货表", module: "数据中心", moduleCode: "data" },
  { code: "sales-orders", label: "订单表", module: "数据中心", moduleCode: "data" },
  { code: "finished-goods-inbound", label: "入库表", module: "数据中心", moduleCode: "data" },
  { code: "finished-goods-outbound", label: "出库表", module: "数据中心", moduleCode: "data" },
  { code: "supplier-list", label: "供应商清单", module: "数据中心", moduleCode: "data" },
  { code: "business-customer-mapping", label: "业务人员与客户对应表", module: "营销中心", moduleCode: "marketing" },
  { code: "logistics-ledger", label: "物流台账", module: "营销中心", moduleCode: "marketing" },
  { code: "order-schedule", label: "订单排期", module: "营销中心", moduleCode: "marketing" },
  { code: "hr-departure-check", label: "离职人员检查", module: "人力资源", moduleCode: "hr" },
  { code: "equipment-register", label: "设备总台账", module: "PMC中心", moduleCode: "planning" },
  { code: "equipment-status-report", label: "设备状态填报", module: "PMC中心", moduleCode: "planning" },
  { code: "mps-order-progress-dashboard", label: "在制订单进度", module: "PMC中心", moduleCode: "planning" },
  { code: "mps-overview-dashboard", label: "主计划综合大屏", module: "PMC中心", moduleCode: "planning" },
  { code: "equipment-dashboard", label: "集团设备大屏", module: "PMC中心", moduleCode: "planning" },
  ...[...mpsLifecycleCapabilities, mpsDemandLinkCapability].map(({code,label})=>({code,label,module:"PMC中心" as const,moduleCode:"planning" as const})),
  ...masterPlanResourceDefinitions.map(({ code, label }) => ({ code, label, module: "PMC中心" as const, moduleCode: "planning" as const })),
  { code: extraLogisticsArchiveResource, label: "额外运杂费归档抄送", module: "异常费用", moduleCode: "abnormal-expense" },
  { code: extraLogisticsApprovalResource, label: "额外运杂费审批任务", module: "异常费用", moduleCode: "abnormal-expense" },
  { code: extraLogisticsResource, label: "额外运杂费", module: "异常费用", moduleCode: "abnormal-expense" },
  { code: "abnormal-responsibility-history", label: "历史责任统计", module: "异常费用", moduleCode: "abnormal-expense" },
  { code: "abnormal-responsibility-history-details", label: "历史责任明细", module: "异常费用", moduleCode: "abnormal-expense" },
  { code: "abnormal-responsibility-history-facts", label: "历史责任事实", module: "异常费用", moduleCode: "abnormal-expense" },
  ...[...abnormalExpenseBasicResources,...abnormalExpenseConfigurationResources].map(({code,label})=>({code,label,module:"异常费用" as const,moduleCode:"abnormal-expense" as const})),
  ...abnormalCostResources.filter(resource=>!abnormalExpenseBasicResources.some(basic=>basic.code===resource.code)).map(({code,label})=>({code,label,module:"流程审批" as const,moduleCode:"workflow" as const})),
  { code: "development-requests", label: "需求提报与审批", module: "流程审批", moduleCode: "workflow" },
  { code: "approval-flow-configs", label: "审批流程配置", module: "流程审批", moduleCode: "workflow" },
  { code: "dictionaries", label: "字典", module: "系统管理", moduleCode: "system" },
  { code: "processes", label: "工序", module: "系统管理", moduleCode: "system" },
  { code: "users", label: "用户", module: "系统管理", moduleCode: "system" },
  { code: "roles", label: "角色与权限", module: "系统管理", moduleCode: "system" },
  { code: "organization", label: "组织架构", module: "系统管理", moduleCode: "system" },
  { code: "contacts", label: "通讯录", module: "系统管理", moduleCode: "system" },
  { code: "imports", label: "导入记录", module: "系统管理", moduleCode: "system" },
  { code: "audit-logs", label: "审计日志", module: "系统管理", moduleCode: "system" },
  { code: "api-keys", label: "API Key", module: "系统管理", moduleCode: "system" },
  { code: "tplus-sales-orders", label: "T+ 销售订单同步", module: "系统管理", moduleCode: "system" },
  { code: "customer-data-import", label: "客户数据导入", module: "系统管理", moduleCode: "system" },
  { code: "notification-group-webhook", label: "群机器人管理", module: "系统管理", moduleCode: "system" },
  { code: "notification-recipient-group", label: "通知收件人组", module: "系统管理", moduleCode: "system" },
  { code: "notification-route", label: "消息路由", module: "系统管理", moduleCode: "system" }
] as const;

export type TableResourceCode = typeof tableResourceRegistry[number]["code"];

/**
 * KDOS 正式字段语义类型（KN-FILTER-001 Phase 0）。
 * 旧的 7 种类型不足以表达时间戳、关联、结构化与附件字段，导致筛选与显示只能靠字段名猜语义。
 * 新增类型必须与筛选编译器、候选值查询、显示格式一致；不允许按字段名或当前值猜类型。
 */
export type TablePermissionFieldType =
  | "text" | "number" | "date" | "datetime" | "boolean" | "dictionary" | "member" | "department" | "reference" | "structured" | "attachment";

/** 显示/输入格式：数值尺度与审计身份解析均由正式 metadata 声明。 */
export type TableFieldFormat = "plain" | "integer" | "decimal" | "percentage" | "durationMinutes" | "currency" | "auditActor";

/** 筛选值来源：普通列、虚拟列（子查询/表达式）、关联表、聚合值或专用自定义绑定。 */
export type TableFilterBindingKind = "column" | "virtual" | "relation" | "aggregate" | "custom";
export interface TableFilterBinding {
  kind: TableFilterBindingKind;
  /** 安全表达式或关联提示，仅服务端使用；客户端不得下发 SQL/列名。 */
  expression?: string;
  /** reference 字段的候选来源资源（必须在 tableResourceRegistry 内）。 */
  referenceResource?: string;
  valueField?: string;
  labelField?: string;
  note?: string;
}

export interface TablePermissionFieldDefinition {
  key: string;
  label: string;
  type: TablePermissionFieldType;
  editable: boolean;
  required?: boolean;
  /** 多值字段（数组/多选）必须显式声明，不能用类型推断。 */
  multiple?: boolean;
  format?: TableFieldFormat;
  /** Exact decimal input/filter operands stay strings; opt-in avoids rounding via JS number. */
  exactNumeric?: boolean;
  /**
   * 百分比字段的真实存储尺度（必须按数据库实际 CHECK/写入语义声明，禁止全局假设）：
   * - `ratio`（默认）：存储 0..1，界面按 0..100 输入并 /100 后提交（例：80% → 0.8）；
   * - `percent`：存储 0..100，界面原样输入（例：80 → 80）。
   */
  percentageScale?: "ratio" | "percent";
  /** Opt-in Excel cell format; percentage exports remain numeric with a real XLSX percent style. */
  excelFormat?: "percentage";
  /** KN-PRINT-001：是否允许进入打印投影。默认按类型判断（敏感字段、审计字段、structured/attachment 默认 false）。 */
  printable?: boolean;
  /** KN-PRINT-001：打印列标题（缺省使用 label）。 */
  printLabel?: string;
  /** 是否允许作为筛选条件；structured/attachment 默认不可筛选。 */
  filterable?: boolean;
  filterBinding?: TableFilterBinding;
  options?: Array<{ value: string; label: string }>;
}

/**
 * KN-MPS-UI-001 辅助计算字段（support projection）：
 * 只用于解释派生指标（例如生产进度 Tooltip 的「累计报工」），**不是业务字段**。
 * 它们不进入主表列、打印、Excel 导出/模板与字段权限编辑器；只在行投影中按需返回给界面做说明。
 * 判断口径：辅助字段绝不允许出现在 `tablePermissionFieldsFor(resource)` 里。
 */
export interface TableSupportFieldDefinition {
  key: string;
  label: string;
  type: TablePermissionFieldType;
  format?: TableFieldFormat;
}

export const auditPermissionFields: TablePermissionFieldDefinition[] = [
  { key: "createdBy", label: "创建人", type: "member", format: "auditActor", editable: false },
  { key: "createdAt", label: "创建时间", type: "datetime", editable: false, format: "plain" },
  /* updated_by 在多数正式表是 varchar，可能存放 system / migration / 同步任务标识，不能强制按成员解析。 */
  { key: "updatedBy", label: "更新人", type: "text", format: "auditActor", editable: false },
  { key: "updatedAt", label: "更新时间", type: "datetime", editable: false, format: "plain" }
];
type FieldExtra = Pick<TablePermissionFieldDefinition, "multiple" | "format" | "percentageScale" | "filterable" | "filterBinding" | "options">;
const fields = (items: Array<[string, string, TablePermissionFieldType?, boolean?, boolean?, FieldExtra?]>) => [
  ...items.map(([key, label, type = "text", editable = true, required = false, extra]) => ({ key, label, type, editable, required, ...(extra ?? {}) })),
  ...auditPermissionFields
];

export function organizationLevelLabel(level: number | null | undefined): string {
  if (level == null) return "未确认";
  if (level === 0) return "集团根节点";
  if (level > 99) return `${level}级部门`;
  const digits = "零一二三四五六七八九";
  const tens = Math.floor(level / 10);
  const units = level % 10;
  const label = tens ? `${tens === 1 ? "" : digits[tens]}十${units ? digits[units] : ""}` : digits[units];
  return `${label}级部门`;
}

/** Server-validated field identities used by the per-table permission editor. */
export const tablePermissionFieldRegistry: Partial<Record<TableResourceCode, TablePermissionFieldDefinition[]>> = {
  [extraLogisticsArchiveResource]: extraLogisticsArchiveFields,
  [extraLogisticsApprovalResource]: [...extraLogisticsApprovalFields,...auditPermissionFields],
  [extraLogisticsResource]: [...extraLogisticsFields,...auditPermissionFields],
  "abnormal-responsibility-history": responsibilityHistorySummaryFields,
  "abnormal-responsibility-history-details": [...responsibilityHistoryDetailFields,...auditPermissionFields],
  "abnormal-responsibility-history-facts": responsibilityHistoryFactFields,
  ...Object.fromEntries(abnormalCostResources.map(r=>[r.code,[...abnormalCostFields[r.code].map(field=>isRetiredAbnormalCostResource(r.code)?{...field,editable:false}:field),...auditPermissionFields]])),
  ...Object.fromEntries(Object.entries(abnormalExpenseNewBasicFields).map(([code,fields])=>[code,[...fields,...auditPermissionFields]])),
  "notification-recipient-group": [],
  "mps-review-due-dates": reviewDueDateFields,
  "knowledge-spaces": fields([
    ["code", "空间编码", "text", true, true], ["name", "空间名称", "text", true, true], ["description", "说明"],
    ["icon", "图标"], ["sortOrder", "排序", "number", true, false, { format: "integer" }],
    ["status", "状态", "dictionary", true, false, { options: [{ value: "ACTIVE", label: "启用" }, { value: "ARCHIVED", label: "归档" }] }],
    ["access", "空间成员", "structured", true, false, { filterable: false }]
  ]),
  "knowledge-pages": fields([
    ["contentMode", "内容模式", "dictionary", false, false, { options: [{ value: "RICH_TEXT", label: "在线文章" }, { value: "FILE", label: "文件" }] }],
    ["description", "页面说明", "text", true, false],
    ["title", "标题", "text", true, true],
    ["spaceId", "知识空间", "reference", true, true, { filterBinding: { kind: "relation", referenceResource: "knowledge-spaces", valueField: "id", labelField: "name" } }],
    ["parentId", "父页面", "reference", true, false, { filterBinding: { kind: "relation", referenceResource: "knowledge-pages", valueField: "id", labelField: "title" } }],
    ["slug", "页面路径", "text", false], ["sortOrder", "排序", "number", true, false, { format: "integer" }],
    ["tags", "标签", "text", true, false, { multiple: true, filterBinding: { kind: "virtual" } }],
    ["content", "正文", "structured", true, false, { filterable: false }],
    ["contentText", "正文纯文本", "text", false, false, { filterable: false }],
    ["access", "特殊权限", "structured", true, false, { filterable: false }],
    ["attachmentIds", "附件", "attachment", true, false, { filterable: false }],
    ["status", "状态", "dictionary", true, false, { options: knowledgeStatusOptions }],
    ["publishedVersion", "发布版本", "number", false, false, { format: "integer" }],
    ["publishedBy", "发布人", "member", false], ["publishedAt", "发布时间", "datetime", false]
  ]),
  "pmc-rd-progress": [...pmcRdProgressFields, ...auditPermissionFields],
  [mpsDivisionOrderProgressResource]: mpsDivisionOrderProgressColumns.map(([key,label]) => ({ key, label,
    type: key === "productionStatus" ? "dictionary" as const : /Date$/.test(key) ? "date" as const : /Quantity$|orderQuantity/.test(key) ? "number" as const : "text" as const,
    editable: false,
    ...(key === "productionStatus" ? { options: [{ value: "已完成", label: "已完成" }, { value: "未完成", label: "未完成" }] } : {}),
    ...(["drawing", "materialReady", "cutting"].includes(key) ? { filterable: false } : {}) })),
  "rd-order-bom-report": rdOrderBomReportFields,
  "rd-plm-project-progress": plmProgressFields,
  "rd-items": fields([
    ["itemCode", "品号", "text", false], ["itemName", "品名", "text", false], ["specification", "规格", "text", false],
    ["remark", "备注", "text", false], ["isGroupItem", "归类品", "boolean", false], ["sourceCreatedAt", "创建日期", "datetime", false],
    ["sourceLastModifiedAt", "最后修改日期", "datetime", false], ["sourceModifiedAt", "修改日期", "datetime", false],
    ["createdByName", "创建人", "text", false], ["lastModifiedByName", "最后修改人", "text", false], ["modifiedByName", "修改人", "text", false],
    ["status", "状态", "text", false]
  ]),
  "rd-material-duplicates": [
    { key: "kind", label: "分类", type: "dictionary", editable: false }, { key: "score", label: "匹配分", type: "number", editable: false },
    { key: "reason", label: "判断依据", type: "text", editable: false }, { key: "warnings", label: "核查提示", type: "text", editable: false },
    { key: "records", label: "物料记录", type: "structured", editable: false, filterable: false }
  ],
  "sales-summary-dashboard": fields([["customer", "客户", "text", false], ["orderCount", "订单数", "number", false], ["orderQuantity", "订单数量", "number", false], ["completedQuantity", "完成数量", "number", false], ["balanceQuantity", "欠数", "number", false], ["completionRate", "完成比例", "number", false]]),
  "supervision-project-dashboard": [
    { key: "projectCode", label: "项目编号", type: "text", editable: false },
    { key: "projectName", label: "项目名称", type: "text", editable: false },
    { key: "displayStatus", label: "项目状态", type: "dictionary", editable: false, options: [...supervisionDisplayStatusOptions] },
    { key: "ownerId", label: "项目负责人", type: "member", editable: false },
    { key: "departmentId", label: "主责部门", type: "department", editable: false },
    { key: "plannedStartDate", label: "计划开始日期", type: "date", editable: false },
    { key: "dueDate", label: "预计交付日期", type: "date", editable: false },
    { key: "progress", label: "当前进度", type: "number", editable: false, format: "percentage", percentageScale: "percent" },
    { key: "riskType", label: "风险类型", type: "text", editable: false },
    { key: "taskCount", label: "任务数", type: "number", editable: false, format: "integer" }
  ],
  "supervision-employee-dashboard": [
    { key: "taskCode", label: "任务编号", type: "text", editable: false },
    { key: "projectId", label: "督办项目", type: "reference", editable: false, filterBinding: { kind: "relation", referenceResource: "supervision-projects", valueField: "id", labelField: "project_code,project_name" } },
    { key: "projectName", label: "项目名称", type: "text", editable: false },
    { key: "projectStatus", label: "项目状态", type: "dictionary", editable: false, options: [...supervisionDisplayStatusOptions] },
    { key: "taskName", label: "任务名称", type: "text", editable: false },
    { key: "priority", label: "优先级", type: "dictionary", editable: false, options: [...supervisionPriorityOptions] },
    { key: "ownerId", label: "任务负责人", type: "member", editable: false },
    { key: "dueDate", label: "预计交付日期", type: "date", editable: false },
    { key: "displayStatus", label: "延期状态", type: "dictionary", editable: false, options: [...supervisionDisplayStatusOptions] }
  ],
  "supervision-owner-report": [
    { key: "projectName", label: "项目名称", type: "text", editable: false },
    { key: "ownerId", label: "责任人", type: "member", editable: false },
    { key: "departmentId", label: "主责部门", type: "department", editable: false },
    { key: "totalTasks", label: "总任务数", type: "number", editable: false, format: "integer" },
    { key: "onTimeCompleted", label: "按期完成任务数", type: "number", editable: false, format: "integer" },
    { key: "lateCompleted", label: "逾期完成任务数", type: "number", editable: false, format: "integer" },
    { key: "currentlyOverdue", label: "当前延期未完成任务数", type: "number", editable: false, format: "integer" },
    { key: "overdueTasks", label: "延期任务数", type: "number", editable: false, format: "integer" },
    { key: "notDueIncomplete", label: "未到期未完成任务数", type: "number", editable: false, format: "integer" },
    { key: "aborted", label: "已中止任务数", type: "number", editable: false, format: "integer" },
    { key: "onTimeRate", label: "按期完成比例", type: "number", editable: false, format: "percentage", percentageScale: "percent" },
    { key: "averageDelayDays", label: "平均延期天数", type: "number", editable: false, format: "decimal" }
  ],
  "supervision-projects": fields([
    ["projectCode", "项目编号", "text", false], ["projectName", "项目名称", "text", true, true],
    ["projectDescription", "项目描述", "text", true, true], ["sourceType", "来源类型", "dictionary", true, true, { options: [...supervisionSourceTypeOptions] }], ["sourceName", "来源名称"], ["sourceDate", "来源日期", "date"],
    ["ownerId", "项目负责人", "member", true, true], ["supervisorId", "督办人", "member", true, true], ["departmentId", "主责部门", "department", true, true],
    ["participantIds", "参与人", "member", true, true, { multiple: true }], ["priority", "优先级", "dictionary", true, true, { options: [...supervisionPriorityOptions] }],
    ["plannedStartDate", "计划开始日期", "date", true, true], ["dueDate", "预计交付日期", "date", true, true], ["actualDeliveryDate", "实际交付日期", "date", true],
    ["lifecycleStatus", "生命周期状态", "dictionary", false, false, { options: [...supervisionLifecycleStatusOptions] }],
    ["displayStatus", "当前状态", "dictionary", false, false, { options: [...supervisionDisplayStatusOptions] }],
    ["progress", "当前进度", "number", false, false, { format: "percentage", percentageScale: "percent" }],
    ["acceptanceCriteria", "完成/验收标准", "text", true, true], ["completionSummary", "完成说明", "text", false], ["stopReason", "中止原因", "text", false],
    ["attachments", "附件", "attachment", true], ["completedAt", "实际完成时间", "datetime", false]
  ]),
  "supervision-tasks": fields([
    ["taskCode", "任务编号", "text", false],
    ["projectId", "所属督办项目", "reference", false, true, { filterBinding: { kind: "relation", referenceResource: "supervision-projects", valueField: "id", labelField: "project_code,project_name" } }],
    ["projectName", "项目名称", "text", false], ["taskName", "任务名称", "text", true, true], ["description", "任务说明", "text", true, true],
    ["ownerId", "任务负责人", "member", true, true], ["collaboratorIds", "参与人", "member", true, true, { multiple: true }], ["departmentId", "主责部门", "department", true, true],
    ["priority", "优先级", "dictionary", true, true, { options: [...supervisionPriorityOptions] }], ["plannedStartDate", "计划开始日期", "date", true, true], ["dueDate", "预计交付日期", "date", true, true], ["actualDeliveryDate", "实际交付日期", "date", true],
    ["lifecycleStatus", "生命周期状态", "dictionary", false, false, { options: [...supervisionLifecycleStatusOptions] }], ["displayStatus", "当前状态", "dictionary", false, false, { options: [...supervisionDisplayStatusOptions] }],
    ["progress", "当前进度", "number", true, true, { format: "percentage", percentageScale: "percent" }], ["acceptanceCriteria", "任务完成标准", "text", true, true],
    ["latestProgress", "最新进展", "text", false], ["nextFollowupDate", "下次跟进日期", "date"], ["completedAt", "实际完成时间", "datetime", false],
    ["stopReason", "中止原因", "text", false], ["attachments", "附件", "attachment", true]
  ]),
  "supervision-task-progress": fields([
    ["taskId", "所属任务", "reference", false, true, { filterBinding: { kind: "relation", referenceResource: "supervision-tasks", valueField: "id", labelField: "task_code,task_name" } }],
    ["projectId", "所属督办项目", "reference", false, true, { filterBinding: { kind: "relation", referenceResource: "supervision-projects", valueField: "id", labelField: "project_code,project_name" } }],
    ["updateType", "更新类型", "dictionary", false, true, { options: [...supervisionProgressUpdateTypeOptions] }],
    ["progress", "当前完成百分比", "number", false, false, { format: "percentage", percentageScale: "percent" }], ["summary", "本次进展说明", "text", false, true],
    ["riskIssue", "风险/问题", "text", false], ["nextAction", "下一步行动", "text", false], ["nextFollowupDate", "下次跟进日期", "date", false],
    ["proposedDueDate", "申请调整后的截止日期", "date", false], ["changeReason", "变更原因", "text", false], ["attachments", "附件", "attachment", false]
  ]),
  /* 数据中心三张表 metadata 必须与实体列/页面列一致（KN-FILTER-001 第四轮校正）。 */
  [salesDeliveryResource]: [...salesDeliveryFields,...auditPermissionFields],
  "sales-orders": fields([
    ["sourceSystem", "来源系统", "text", false], ["sourceDatabase", "来源数据库/账套", "text", false], ["sourceKey", "来源主键", "text", false],
    ["documentDate", "单据日期", "date"], ["orderDate", "订单日期", "date"], ["orderNumber", "订单编号", "text", true, true],
    ["documentName", "单据名称"], ["closeStatus", "关闭状态"], ["customerCode", "客户代码"],
    ["shipToCustomerCode", "送货客户代码"], ["invoiceCustomerCode", "开票客户代码"], ["employeeName", "业务员"],
    ["taxIncluded", "含税标识"], ["currencyCode", "币种"], ["exchangeRate", "汇率", "number", true, false, { format: "decimal" }],
    ["sequenceNumber", "序号", "number", true, false, { format: "integer" }], ["itemNumber", "品项编码", "text", true, true],
    ["itemName", "品项名称"], ["specification", "规格"], ["unitName", "业务单位"],
    ["businessQuantity", "订单数量", "number", true, false, { format: "decimal" }], ["priceQuantity", "计价数量", "number", true, false, { format: "decimal" }],
    ["price", "单价", "number", true, false, { format: "decimal" }], ["rmbPrice", "人民币单价", "number", true, false, { format: "decimal" }],
    ["rmbTaxIncludedAmount", "人民币含税价", "number", true, false, { format: "currency" }],
    ["deliveredBusinessQuantity", "已交数量", "number", true, false, { format: "decimal" }],
    ["plannedDeliveryDate", "计划交期", "date"], ["taxRate", "税率", "number", true, false, { format: "decimal" }],
    ["amountExcludingTaxBc", "本币未税金额", "number", true, false, { format: "currency" }],
    ["taxBc", "本币税额", "number", true, false, { format: "currency" }],
    ["creatorUserId", "制单人编号"], ["creatorUserName", "制单人"], ["adminUnitName", "管理单位"],
    ["ownerDepartment", "责任部门"], ["ownerEmployee", "责任业务"], ["ownerDivision", "责任事业部"],
    ["reviewDueDate", "评审交期", "date"], ["quantity", "数量", "number", true, false, { format: "decimal" }], ["remark", "备注"]
  ]),
  "finished-goods-inbound": fields([
    ["sourceSystem", "来源系统", "text", false], ["sourceDatabase", "来源数据库/账套", "text", false], ["sourceKey", "来源主键", "text", false],
    ["categoryNumber", "分类编号"], ["documentNumber", "入库单单号", "text", true, true], ["documentFullName", "单据全称"],
    ["documentDate", "单据日期", "date"], ["inboundDate", "入库日期", "date"], ["lineNumber", "序号", "number", true, false, { format: "integer" }],
    ["workOrderNumber", "工单单号"], ["salesOrderNumber", "销售单号"], ["inventoryCode", "产品品号", "text", true, true],
    ["quickCode", "快捷码"], ["inventoryName", "品名"], ["specification", "规格"], ["unit", "业务单位"],
    ["receivedQuantity", "入库数量", "number", true, false, { format: "decimal" }], ["warehouseCode", "仓库编码"], ["warehouse", "仓库名称"],
    ["inboundCategory", "入库类别"], ["workshopCode", "车间编码"], ["workshop", "车间"], ["handlerCode", "经手人编码"], ["handler", "经手人"],
    ["businessType", "业务类型"], ["voucherWord", "单据字"], ["category", "类别"], ["creator", "制单人"], ["auditor", "审核人"],
    ["relationInfo", "关联信息"], ["unitPrice", "单价", "number", true, false, { format: "decimal" }],
    ["totalAmount", "金额", "number", true, false, { format: "currency" }], ["remark", "备注"]
  ]),
  "finished-goods-outbound": fields([
    ["sourceSystem", "来源系统", "text", false], ["sourceDatabase", "来源数据库/账套", "text", false], ["sourceKey", "来源主键", "text", false],
    ["documentDate", "单据日期", "date"], ["documentNumber", "出库单号", "text", true, true], ["documentStatus", "单据状态"],
    ["directionValue", "出入库方向值", "number", true, false, { format: "integer" }], ["voucherType", "单据类型"], ["businessType", "业务类型"],
    ["customerCode", "客户代码"], ["customerName", "客户名称"], ["salesOrderNumber", "销售订单号"],
    ["itemNumber", "品项编码", "text", true, true], ["itemName", "品项名称"], ["specification", "规格型号"],
    ["quantity", "出库数量", "number", true, false, { format: "decimal" }], ["unit", "计量单位"],
    ["unitPrice", "单价", "number", true, false, { format: "decimal" }], ["totalAmount", "金额", "number", true, false, { format: "currency" }],
    ["warehouseCode", "仓库编码"], ["warehouse", "仓库名称"], ["sourceDocumentNumber", "来源单号"],
    ["creator", "制单人"], ["auditor", "审核人"], ["remark", "备注"]
  ]),
  "finance-e10-changes": financeMovementFields("finance-e10-changes"),
  "finance-e10-movements": financeMovementFields("finance-e10-movements"),
  "finance-e10-movement-departments": financeMovementFields("finance-e10-movement-departments"),
  "finance-e10-movement-customers": financeMovementFields("finance-e10-movement-customers"),
  "finance-e10-lines": financeOrderFields,
  "finance-e10-monthly": financeMonthlyFilterFields,
  "finance-e10-dashboard": financeMonthlyFilterFields,
  "finance-e10-ranking": financeRankingFields,
  "finance-customer-mappings": fields([
    ["customerCode", "客户编号", "text", false],
    ["departmentCategory", "部门类别", "dictionary", true, false, { options: financeDepartmentOptions }],
    ["salesChannel", "内外区分", "dictionary", true, false, { options: financeSalesChannelOptions }]
  ]),
  "supplier-list": fields([
    ["sourceSystem", "来源系统", "text", false], ["sourceDatabase", "来源数据库", "text", false], ["sourceAccountName", "来源账套", "text", false],
    ["sourceId", "来源主键", "text", false], ["code", "供应商编码", "text", false, true], ["name", "供应商名称", "text", false, true],
    ["abbreviation", "供应商简称", "text", false], ["shorthand", "助记码", "text", false], ["categoryCode", "分类编码", "text", false],
    ["categoryName", "供应商分类", "text", false], ["partnerTypeLabel", "往来单位类型", "text", false], ["representative", "法人代表", "text", false],
    ["contact", "联系人", "text", false], ["mobilePhone", "手机", "text", false], ["telephone", "电话", "text", false],
    ["fax", "传真", "text", false], ["email", "邮箱", "text", false], ["address", "地址", "text", false],
    ["enabled", "状态", "boolean", false], ["sourceUpdatedAt", "T+更新时间", "date", false]
  ]),
  "logistics-ledger": logisticsFields,
  "business-customer-mapping": fields([
    ["departmentId", "部门", "department"], ["department", "部门（文本，历史兼容）", "text", false],
    ["departmentPath", "组织路径", "text", false, false, { filterable: false, filterBinding: { kind: "virtual", note: "由组织架构解析的完整路径，仅展示" } }],
    ["section", "课室"], ["customerCode", "客户"],
    ["salespersonUserIds", "业务员", "member", true, false, { multiple: true }],
    ["salespersonNames", "业务员姓名", "text", false, false, { filterable: false, filterBinding: { kind: "aggregate", note: "由成员姓名解析，仅展示" } }]
  ]),
  /* completion_ratio 在 KDOS 有 CHECK 0..100（导入校验 0..100），因此明确按 percent 尺度声明。 */
  "order-schedule": fields([
    ["customerCode", "客户代码"], ["departmentId", "部门", "department", false], ["department", "部门（文本，历史兼容）", "text", false],
    ["departmentPath", "组织路径", "text", false, false, { filterable: false, filterBinding: { kind: "virtual", note: "由组织架构解析的完整路径，仅展示" } }],
    ["section", "课室", "text", false], ["salespersonUserIds", "业务员", "member", false, false, { multiple: true }], ["orderNumber", "订单编号"], ["itemNumber", "品项编码"], ["itemName", "品项名称"], ["customerDueDate", "客户交期", "date"], ["orderTotalQuantity", "订单总数量", "number"], ["productionUnit", "生产单位"], ["completionRatio", "订单完成比例", "number", true, false, { format: "percentage", percentageScale: "percent" }], ["status", "状态", "dictionary", true, false, { options: [{ value: "NORMAL", label: "正常" }, { value: "VOID", label: "作废" }] }]]),
  "hr-departure-check": fields([["account", "账号"], ["name", "姓名"], ["status", "状态", "dictionary", false]]),
  "equipment-register": fields([["divisionId", "事业部", "department"], ["usageDepartmentId", "使用部门", "department"], ["equipmentCode", "设备编号", "text", false], ["equipmentName", "设备名称"], ["purchaseDate", "购买日期", "date"], ["plannedStartupMinutes", "设备计划开机时间", "number", true, false, { format: "durationMinutes" }], ["monitored", "纳入状态填报", "boolean"], ["responsibleUserIds", "责任人", "member", true, false, { multiple: true }]]),
  "equipment-status-report": fields([["equipmentId", "设备（关联台账）", "reference", true, false, { filterBinding: { kind: "column", referenceResource: "equipment-register", valueField: "id", labelField: "equipmentCode" } }], ["equipmentCode", "设备编号", "text", false], ["equipmentName", "设备名称", "text", false], ["divisionId", "事业部", "department", false], ["usageDepartmentId", "使用部门", "department", false], ["responsibleUserIds", "责任人", "member", false, false, { multiple: true }], ["reportDate", "填报日期", "date"], ["plannedRuntimeMinutes", "计划运行时间", "number", true, true, { format: "durationMinutes" }], ["runtimeMinutes", "实际运行时长", "number", true, false, { format: "durationMinutes" }], ["utilizationRate", "稼动率", "number", false, false, { format: "percentage", percentageScale: "percent", filterable: false }], ["faultMinutes", "故障时长", "number", true, false, { format: "durationMinutes" }], ["faultReason", "故障原因", "dictionary"]]),
  "mps-order-progress-dashboard": fields([
    ...Array.from(new Map([...mpsOrderProgressOrderColumns, ...mpsOrderProgressItemColumns].map(([key,label])=>[key,label])).entries()).map(([key,label])=>[key,label,key==="divisionId"?"department":/Date$/.test(key)?"date":/Quantity$|Rate$|Progress$|Count$/.test(key)?"number":"text",false] as [string,string,"department"|"date"|"number"|"text",boolean]),
    ["bomConfiguration","一级BOM工序匹配","text",false],
    ["deliveryNumber","交期编码","text",false], ["drawingDueDate","图纸交期","date",false],
    ["hardwareDueDate","五金交期","date",false], ["woodDueDate","木作交期","date",false], ["outsourcingDueDate","外协交期","date",false],
    ["hardwareActualInboundDate","五金实际到位日期","date",false], ["woodActualInboundDate","木作实际到位日期","date",false], ["outsourcingActualInboundDate","外协实际入库日期","date",false],
    ...mpsOrderProgressProcessFields.map(([key,label,type])=>[key,label,type,false] as [string,string,"number"|"text"|"date",boolean])
  ]).filter(field=>!auditPermissionFields.some(a=>a.key===field.key)).map(field=>/Rate$|ProductionProgress$/.test(field.key)?{...field,format:"percentage" as const,percentageScale:"ratio" as const}:field),
  "mps-overview-dashboard": fields([
    ["e10CloseStatus","E10结束状态","text",false],
    ["divisionId", "事业部", "department", false], ["customerCode", "客户编码", "text", false],
    ["orderNumber", "订单号", "text", false], ["itemCode", "品号", "text", false], ["itemName", "品名", "text", false],
    ["orderDate", "订单日期", "date", false], ["deliveryDate", "交付日期", "date", false], ["plannedQuantity", "计划数量", "number", false],
    ...[...mpsDashboardOrderMetrics, ...mpsDashboardPlanMetrics].map(([key, label]) => [key, label, "number", false] as [string, string, "number", boolean]),
    ...mpsDashboardGaps.map(g => [g.metric, g.title, "number", false] as [string, string, "number", boolean]),
    ["deliveryNumber", "交期编码", "text", false], ["reportedQuantity", "累计实际报工", "number", false],
    ["weeklyPlanState", "周计划准备分布", "text", false], ["weeklyPlanMissingFields", "周计划缺少项", "text", false],
    ["weeklyPlanGenerationIssue", "周计划生成提示", "text", false], ["latestCustomerDueDate", "最迟客户交期", "date", false],
    ["riskType", "风险类型", "text", false], ["exceptionSummary", "异常", "text", false], ["productionDate", "生产日期", "date", false],
    ...auxiliaryPlanGroups.map(g => [`${g.key}Status`, `${g.title}状态分布`, "text", false] as [string, string, "text", boolean]),
    ...standardProcesses.flatMap(p => [
      [`${p.code}RequiredQuantity`, `${p.name}需求数量`, "number", false],
      [`${p.code}ReportedQuantity`, `${p.name}累计实际报工`, "number", false],
      [`${p.code}ProductionProgress`, `${p.name}生产进度`, "number", false],
      [`${p.code}Status`, `${p.name}状态分布`, "text", false]
    ] as Array<[string, string, "number" | "text", boolean]>)
  ]).filter(field => !auditPermissionFields.some(audit => audit.key === field.key)).map(field => /Rate$|ProductionProgress$/.test(field.key) ? { ...field, format: "percentage" as const, percentageScale: "ratio" as const } : field),
  "equipment-dashboard": fields([["divisionId", "事业部", "department", false], ["departmentId", "使用部门", "department", false], ["equipmentId", "设备", "reference", false, false, { filterable: false, filterBinding: { kind: "column", referenceResource: "equipment-register", valueField: "id", labelField: "equipmentCode" } }], ["equipmentCode", "设备编号", "text", false], ["equipmentName", "设备名称", "text", false], ["totalEquipment", "设备总数", "number", false], ["reportedEquipment", "已填报设备", "number", false], ["missingEquipment", "未填报设备", "number", false], ["expectedEquipmentCount", "应填设备", "number", false], ["filledEquipmentCount", "已填设备", "number", false], ["unfilledEquipmentCount", "未填设备", "number", false], ["reportingRate", "填报率", "number", false, false, { format: "percentage", percentageScale: "percent" }], ["plannedRuntimeMinutes", "计划运行时间", "number", false, false, { format: "durationMinutes" }], ["runtimeMinutes", "实际运行时长", "number", false, false, { format: "durationMinutes" }], ["utilizationRate", "稼动率", "number", false, false, { format: "percentage", percentageScale: "percent" }], ["faultMinutes", "故障时长", "number", false, false, { format: "durationMinutes" }], ["responsibleUserIds", "责任人", "member", false, false, { multiple: true }], ["equipmentCount", "监控设备", "number", false], ["normalCount", "正常运行", "number", false], ["faultCount", "存在故障", "number", false], ["idleCount", "未运行", "number", false], ["unreportedCount", "未填报", "number", false], ["runtimeDailyAverageMinutes", "实际运行日均", "number", false, false, { format: "durationMinutes" }], ["faultDailyAverageMinutes", "故障日均", "number", false, false, { format: "durationMinutes" }]]),
  "mps-erp-orders": fields([["sourceAccountName", "来源账套", "text", false], ["salespersonName", "业务员", "text", false], ["customerCode", "客户编码", "text", false], ["orderNumber", "订单编号", "text", false], ["orderType", "订单类型", "text", false], ["orderDate", "下单日期", "date", false], ["customerDueDate", "客户交期", "date", false], ["preproductionReviewDate", "产前评审日期", "date", false], ["expectedShippingDate", "预计出货日期", "date", false], ["itemCode", "品项编码", "text", false], ["itemName", "品项名称", "text", false], ["unit", "单位", "text", false], ["orderQuantity", "订单数量", "number", false], ["taxIncludedUnitPrice", "含税单价", "number", false], ["taxIncludedAmount", "含税金额", "number", false], ["orderStatus", "订单状态", "text", false]]),
  "mps-customer-divisions": fields([["customerCode", "客户编码", "text", true, true], ["primaryDivisionId", "主责事业部", "department", true, true], ["enabled", "启用", "boolean"], ["remark", "备注"]]),
  "mps-order-allocations": fields([["salespersonName", "业务员"], ["customerCode", "客户代码"], ["orderNumber", "订单单号", "text", true, true], ["orderDate", "下单日期", "date"], ["expectedShippingDate", "预计发货日期", "date"], ["orderSequence", "订单序号"], ["itemCode", "品号", "text", true, true], ["itemName", "品名"], ["specification", "规格"], ["unit", "单位"], ["orderQuantity", "订单数量", "number"], ["allocatedQuantity", "已分配数量", "number", true, true], ["approvalDate", "审核日期", "date"], ["orderStatus", "订单状态"], ["supplierCode", "供应商代码"], ["supplierName", "供应商名称"], ["planNumber", "计划单号"], ["currency", "交易币种"], ["financialExchangeRate", "财务汇率", "number"], ["settlementRatio", "结算比例", "number"], ["scheduledQuantity", "排产数量", "number"], ["divisionId", "承接事业部", "department", true, true], ["remark", "备注"], ["importBatchId", "导入批次ID", "text", false], ["sourceWorksheet", "来源工作表", "text", false], ["sourceRowNumber", "原始行号", "number", false, false, {format:"integer"}], ["importedAt", "导入时间", "datetime", false], ["importedBy", "导入操作人", "member", false]]),
  /* 历史品项周期只保留技术周期维护；旧工序周期字段留在数据库但不再用于路线/周计划生成。 */
  "mps-process-cycles": fields([["itemCode", "品项编码", "text", true, true], ["itemName", "品项名称"], ["technicalDays", "技术周期", "number"]]),
  "mps-division-process-configs": fields([["divisionId", "事业部", "department", true, true], ["processCode", "工序", "dictionary", true, true], ["cycleDays", "标准周期天数", "number", true, false, { format: "integer" }], ["defaultEnabled", "默认工序", "boolean", true, true], ["sequence", "执行顺序", "number", true, true, { format: "integer" }]]),
  "mps-external-process-mappings": fields([
    ["divisionId", "事业部", "department", true, true],
    ["sourceKey", "来源账套", "dictionary", true, true, { options: [{ value: "tplus-kejia", label: "科加智能" }] }],
    ["sourceProcessCode", "ERP工序编码", "text", true, true], ["sourceProcessName", "ERP工序名称", "text", true, true],
    ["mappingMode", "匹配方式", "dictionary", true, true, { options: [{ value: "MATCH", label: "绑定KDOS工序" }, { value: "IGNORE", label: "不参与内部报工" }] }],
    ["processCode", "KDOS工序", "dictionary", true, false], ["enabled", "启用", "boolean", true, true]
  ]),
  "mps-item-process-routes": fields([["itemCode", "品项编码", "text", true, true], ["processCode", "工序", "dictionary", true, true], ["sequence", "执行顺序", "number", true, true, { format: "integer" }]]),
  "mps-group-plans": fields([["sourceAccounts", "来源账套", "text", false, false, { filterBinding: { kind: "aggregate", note: "由多个来源账套聚合拼接，按包含匹配筛选" } }], ["orderNumber", "订单编号", "text", false], ["orderType", "订单类型", "text", false], ["customerCode", "客户编码", "text", false], ["orderDate", "下单日期", "date", false], ["customerDueDate", "客户交期", "date", false], ["preproductionReviewDate", "产前评审日期", "date", false], ["orderAmount", "订单金额", "number", false, false, { format: "currency" }], ["requiredQuantity", "需求数量", "number", false], ["primaryDivisionId", "主责事业部", "department", false], ["completedQuantity", "完成数量", "number", false], ["pendingQuantity", "待完成数量", "number", false], ["completionRate", "完成比例", "number", false, false, { format: "percentage" }]]),
  /* KN-MPS-UI-001：月计划基础数量区域固定为 需求数量 → 已下达周计划数量 → 累计入库数量 → 欠数；全表只有一个「已下达周计划数量」。 */
  "mps-monthly-plans": fields([["divisionId", "承接事业部", "department", false], ["customerCode", "客户编码", "text", false], ["orderNumber", "订单编号", "text", false], ["itemCode", "品项编码", "text", false], ["itemName", "品项名称", "text", false], ["orderDate", "下单日期", "date", false], ["customerDueDate", "客户交期", "date", false], ["preproductionReviewDate", "产前评审日期", "date", false], ["latestCustomerDueDate", "最迟客户交期", "date"], ["modelAge", "新旧款", "dictionary", true, false], ["productAttribute", "产品属性"], ["surfaceNature", "表面性质"], ["specialItem", "特殊事项"], ["requiredQuantity", "需求数量", "number", false], ["dispatchedWeeklyQuantity", "已下达周计划数量", "number", false, false, { format: "decimal", filterBinding: { kind: "virtual", note: "当前月计划范围内所有关联周计划 planned_quantity 之和（辅助管理指标，绝不参与生产进度分母）" } }], ["cumulativeInboundQuantity", "累计入库数量", "number", false], ["pendingQuantity", "欠数", "number", false], ["completionRate", "完成比例", "number", false], ["manufacturingMethod", "生产方式", "dictionary"], ["plannedPageCount", "计划页数", "number"], ["orderExceptionInfo", "订单异常信息"], ["inspectionRequired", "是否验货", "boolean"], ["inspectionQuantity", "验货数量", "number"], ["remark", "备注"], ["orderWeekCount", "下单周数", "number", false]]),
  "mps-shipping-plans": fields([["customerCode", "客户编码", "text", true, true], ["orderNumber", "订单编号", "text", true, true], ["itemCode", "品项编码", "text", true, true], ["itemName", "品项名称", "text", true, false], ["deliveryNumber", "交期编码", "text", false, false], ["orderDate", "下单日期", "date"], ["latestCustomerDueDate", "最迟客户交期", "date", true, true], ["plannedQuantity", "计划数量", "number", true, true], ["divisionId", "承接事业部", "department", false, true], ["modelAge", "新旧款", "dictionary", true, false], ["enteredWeeklyPlan", "已进入周计划", "boolean", false]]),
  /* KN-MPS-WO-001：毛坯完成日期 / 包装完成日期为人工维护、可空、非准入条件的正式字段。 */
  "mps-base-plans": fields([["divisionId", "承接事业部", "department", false], ["customerCode", "客户编码"], ["orderNumber", "订单编号", "text", true, true], ["itemCode", "品项编码", "text", true, true], ["itemName", "品项名称"], ["deliveryNumber", "交期编码", "text", false, false], ["orderDate", "下单日期", "date"], ["latestCustomerDueDate", "最迟客户交期", "date", true, true], ["plannedQuantity", "计划数量", "number", true, true], ["latestReviewDueDate", "最迟评审交期", "date", true, true], ["modelAge", "新旧款", "dictionary", true, false], ["productAttribute", "产品属性", "dictionary", true, true], ["surfaceNature", "表面性质", "dictionary", true, true], ["manufacturingMethod", "生产方式", "dictionary", true, true], ["blankCompletionDate", "毛坯完成日期", "date"], ["packagingCompletionDate", "包装完成日期", "date"], ["weeklyPlanState", "周计划状态", "text", false], ["weeklyPlanMissingFields", "周计划缺少项", "text", false], ["weeklyPlanGenerationIssue", "周计划生成提示", "text", false]]),
  "mps-weekly-plans": fields([["divisionId", "承接事业部", "department", false], ["customerCode", "客户编码"], ["orderNumber", "订单编号", "text", true, true], ["itemCode", "品项编码", "text", true, true], ["itemName", "品项名称"], ["deliveryNumber", "交期编码", "text", false, false], ["orderDate", "下单日期", "date"], ["latestCustomerDueDate", "最迟客户交期", "date", true, true], ["latestReviewDueDate", "最迟评审交期", "date", true, true], ["modelAge", "新旧款", "dictionary", true, false], ["productAttribute", "产品属性", "dictionary", true, false], ["surfaceNature", "表面性质", "dictionary", true, false], ["plannedQuantity", "计划数量", "number", true, true], ["allocatedInboundQuantity", "分摊入库数量", "number"], ["pendingQuantity", "欠数", "number", false], ["manufacturingMethod", "生产方式", "dictionary"], ["drawingDueDate", "图纸交期", "date", false], ["hardwareDueDate", "五金交期", "date", false], ["woodDueDate", "木作交期", "date", false], ["blankCompletionDate", "毛坯完成日期", "date", false], ["packagingCompletionDate", "包装完成日期", "date", false], ["orderExceptionInfo", "订单异常信息"], ["inspectionRequired", "是否验货", "boolean"], ["inspectionQuantity", "验货数量", "number"], ["remark", "备注"]]),
  /* KN-MPS-UI-001：工序任务的 exception_text 只是系统/计划提示，不再具有「生产异常事实」语义（异常唯一来源是报工表）。 */
  /*
   * KN-MPS-WO-001：3天生产工单。
   * - 来源字段（source-owned）：同步自事业部周计划，网页/API/Excel 普通写入一律不得修改；
   * - 人工字段（user-owned）：生产开始/结束日期、备注、加工备注，重复同步绝不覆盖；
   * - 业务列顺序按用户确认（客户代码 → … → 加工备注），不含交期编码、不含独立操作列；
   * - productionDateRange 仅用于「生产日期」合并展示/打印，Excel 仍导出两列日期。
   */
  "mps-three-day-work-orders": fields([
    ["customerCode", "客户代码", "text", false], ["orderNumber", "订单编号", "text", false], ["orderDate", "下单日期", "date", false],
    ["modelAge", "新/旧款", "dictionary", false], ["itemCode", "品项编码", "text", false], ["itemName", "品项名称", "text", false],
    ["imageRefs", "简图", "attachment", false], ["requiredQuantity", "需求数量", "number", false, false, { format: "decimal" }],
    ["blankCompletionDate", "毛坯完成日期", "date", false], ["packagingCompletionDate", "包装完成日期", "date", false],
    ["manufacturingMethod", "生产方式", "dictionary", false],
    ["productionStartDate", "生产开始日期", "date", true], ["productionEndDate", "生产结束日期", "date", true],
    ["productionDateRange", "生产日期", "text", false, false, { filterable: false }],
    ["remark", "备注", "text", true], ["processingRemark", "加工备注", "text", true],
    /* 平台一致性：承接事业部（数据范围/字段权限）+ 来源周计划（同步身份 UUID，不导出不打印）。 */
    ["divisionId", "承接事业部", "department", false],
    ["weeklyPlanId", "来源周计划", "reference", false, false, { filterable: false, filterBinding: { kind: "relation", referenceResource: "mps-weekly-plans", valueField: "id" } }]
  ]),
  "mps-weekly-process-plans": fields([["weeklyPlanId", "所属事业部周计划", "reference", false, true, { filterBinding: { kind: "relation", referenceResource: "mps-weekly-plans", valueField: "id" } }], ["processCode", "工序", "dictionary", false, true], ["cycleDays", "周期天数", "number", false], ["dueDate", "最迟理论交期", "date", false], ["reportDate", "报工日期", "date", true, true], ["dailyReportedQuantity", "当日报工", "number", false], ["status", "状态", "dictionary", false], ["exceptionText", "计划提示", "text", false]]),
  "mps-technical-reports": fields([["divisionId", "事业部", "department", false], ["orderNumber", "订单编号", "text", false], ["itemCode", "品项编码", "text", false], ["itemName", "品项名称", "text", false], ["deliveryNumber", "交期编码", "text", false], ["responsibleUserId", "责任人", "member"], ["drawingDueDate", "图纸交期", "date", false], ["status", "状态", "dictionary"], ["exceptionText", "异常"]]),
  "mps-material-reports": fields([["divisionId", "事业部", "department", false], ["weeklyPlanId", "所属事业部周计划", "reference", true, true, { filterBinding: { kind: "relation", referenceResource: "mps-weekly-plans", valueField: "id" } }], ["orderNumber", "订单编号", "text", false], ["itemCode", "品项编码", "text", false], ["itemName", "品项名称", "text", false], ["deliveryNumber", "交期编码", "text", false], ["materialName", "主材", "dictionary", true, true], ["received", "已入库", "boolean"], ["actualInboundDate", "实际入库日期", "date"], ["exceptionText", "异常"]]),
  "mps-outsourcing-reports": fields([["divisionId", "事业部", "department", false], ["orderNumber", "订单编号", "text", false], ["itemCode", "品项编码", "text", false], ["itemName", "品项名称", "text", false], ["deliveryNumber", "交期编码", "text", false], ["purchaseOrderNumber", "采购单号"], ["supplierId", "供应商", "reference", true, false, { filterBinding: { kind: "relation", referenceResource: "supplier-list", valueField: "id", labelField: "code,name" } }], ["outsourcingMethod", "外协方式", "dictionary"], ["outsourcingDueDate", "外协交期", "date"], ["cycleDays", "周期天数", "number"], ["received", "已入库", "boolean"], ["actualInboundDate", "实际入库日期", "date"], ["status", "状态", "dictionary", false], ["exceptionText", "异常"]]),
  /* KN-MPS-UI-001：工序报工新增人工「异常」文本（可选），异常事实绑定到每一次报工，不是工序任务。 */
  /** MPS1B: order/item/division remain saved context; plannedQuantity is live, snapshotPlannedQuantity is frozen. */
  "mps-process-reports": fields([["divisionId", "事业部", "department", false], ["weeklyPlanId", "所属事业部周计划", "reference", true, true, { filterBinding: { kind: "relation", referenceResource: "mps-weekly-plans", valueField: "id" } }], ["orderNumber", "订单编号", "text", false], ["itemCode", "品项编码", "text", false], ["itemName", "品项名称", "text", false], ["deliveryNumber", "交期编码", "text", false], ["processCode", "工序", "dictionary", true, true], ["productionDate", "生产日期", "date", true, true], ["plannedQuantity", "当前计划数量", "number", false], ["snapshotPlannedQuantity", "保存上下文计划数量", "number", false], ["reportContextStatus", "历史上下文依据", "text", false], ["currentItemName", "当前品项名称", "text", false], ["currentCustomerDueDate", "当前客户交期", "date", false], ["currentReviewDueDate", "当前评审交期", "date", false], ["productionQuantity", "报工数量", "number", true, true], ["exceptionText", "异常"]]),
  "mps-sync-configs": fields([["syncKey", "同步编码", "text", false], ["name", "同步任务", "text", false], ["enabled", "启用", "boolean"], ["intervalMinutes", "间隔分钟", "number"], ["lastStartedAt", "最近开始", "date", false], ["lastSuccessAt", "最近成功", "date", false], ["lastFailureAt", "最近失败", "date", false], ["lastSyncCount", "最近同步数量", "number", false], ["status", "状态", "dictionary", false], ["errorMessage", "错误信息", "text", false], ["watermarkAt", "增量水位", "datetime"]]),
  /* KN-MPS-LIVE-002：metrics 复用同步日志记录扫描/准入/阻断计数（不改第二套日志体系），只读展示。 */
  "mps-sync-logs": fields([["syncKey", "同步编码", "text", false], ["runType", "运行类型", "dictionary", false], ["status", "状态", "dictionary", false], ["startedAt", "开始时间", "datetime", false], ["completedAt", "完成时间", "datetime", false], ["syncCount", "同步数量", "number", false], ["metrics", "同步计数", "structured", false, false, { filterable: false, filterBinding: { kind: "custom", note: "jsonb 同步计数，仅原样展示" } }], ["errorMessage", "错误信息", "text", false], ["idempotencyKey", "幂等标识", "text", false]]),
  "mps-data-exceptions": fields([["resource", "来源表", "text", false], ["businessKey", "业务键", "text", false], ["exceptionType", "异常类型", "dictionary", false], ["severity", "级别", "dictionary", false], ["message", "异常说明", "text", false], ["active", "未解决", "boolean", false], ["resolvedAt", "解决时间", "date", false]]),
  "mps-system-settings": fields([["settingKey", "参数编码", "text", false], ["name", "参数名称", "text", false], ["valueJson", "参数值", "structured", true, false, { filterable: false, filterBinding: { kind: "custom", note: "jsonb 参数值只按原样展示/写入，不参与结构化筛选" } }], ["description", "说明", "text", false]]),
  "development-requests": fields([["requestNumber", "需求编号", "text", false], ["title", "标题"], ["category", "类别", "dictionary"], ["description", "需求说明"], ["businessValue", "业务价值"], ["urgency", "紧急程度", "dictionary"], ["desiredDate", "期望完成日期", "date"], ["status", "状态", "dictionary", false], ["requesterId", "申请人", "member", false], ["requesterManagerId", "申请主管", "member", false], ["handlerId", "处理人", "member", false], ["handlerManagerId", "处理主管", "member", false], ["estimatedWorkdays", "预计工作日", "number", true, false, { format: "decimal" }], ["plannedCompletionDate", "计划完成日期", "date", false]]),
  "approval-flow-configs": fields([
    ["flowKey", "流程编码", "text", false], ["name", "流程名称"], ["enabled", "启用", "boolean"],
    ["allowDraft", "允许保存草稿", "boolean"], ["allowWithdraw", "允许撤回", "boolean"],
    ["returnMode", "退回方式", "dictionary", true, false, { options: [{ value: "ANY_PREVIOUS", label: "可退回任一前序环节" }, { value: "PREVIOUS_ONLY", label: "只能退回紧邻上一环节" }] }],
    ["rejectTargetMode", "拒绝后去向", "dictionary", true, false, { options: [{ value: "DRAFT", label: "拒绝后回到创建草稿" }, { value: "PREVIOUS", label: "拒绝后回到紧邻上一环节" }] }],
    ["approvalCommentRequired", "审批意见必填", "boolean"],
    /* 角色名快照/节点文案为 jsonb，没有确定的结构化筛选语义：显式 filterable=false，禁止 CAST JSON 万能筛选。 */
    ["adminRoleNames", "管理角色", "structured", false, false, { filterable: false, filterBinding: { kind: "custom", note: "jsonb 角色名数组，仅原样展示" } }],
    ["nodeLabels", "节点文案", "structured", false, false, { filterable: false, filterBinding: { kind: "custom", note: "jsonb 节点文案映射，仅原样展示" } }]
  ]),
  /* dictionary_values 只有 value（中文选项即显示文本，没有独立 label 列），因此按真实 schema 登记。 */
  "dictionaries": fields([["typeCode", "字典类型编码"], ["typeName", "字典类型"], ["value", "字典值"], ["sortOrder", "排序", "number"], ["enabled", "启用", "boolean"]]),
  "processes": fields([["code", "工序编码"], ["name", "工序名称"], ["sortOrder", "排序", "number"], ["enableRequiredDays", "所需天数", "boolean"], ["enableDueDate", "交期", "boolean"], ["enableStatus", "状态", "boolean"], ["enableException", "异常", "boolean"], ["enabled", "启用", "boolean"]]),
  "users": fields([
    ["username", "账号"], ["displayName", "姓名"], ["employeeNo", "工号"], ["wechatUserId", "企业微信成员 ID", "text", false],
    ["position", "职位"], ["alias", "别名"], ["gender", "性别"], ["mobile", "手机"], ["email", "邮箱"],
    ["division", "部门"], ["enabled", "状态", "boolean"], ["lastLoginAt", "最近登录", "datetime", false],
    /* 用户与角色是真实关系：按角色 ID 的数组包含语义筛选（user_roles），不做角色名字符串匹配。 */
    ["roleIds", "角色", "dictionary", false, false, { multiple: true, filterBinding: { kind: "relation", note: "user_roles 真实关系（jsonb 数组），按角色 ID 包含匹配" } }],
    ["roles", "角色名称", "text", false, false, { filterable: false, filterBinding: { kind: "aggregate", note: "由角色关系解析的展示用名称，仅展示" } }],
    /* 多路径 jsonb（企业微信多部门）：没有可靠的单值筛选语义，显式 filterable=false，不影响 users 其它字段筛选。 */
    ["departmentPaths", "所属部门路径", "structured", false, false, { filterable: false, filterBinding: { kind: "custom", note: "多路径 jsonb 数组，仅展示；部门条件使用页面上下文（选中部门）在服务端过滤" } }]
  ]),
  "roles": fields([["name", "角色名称"], ["description", "角色描述"], ["roleGroupId", "角色组", "dictionary"]]),
  "organization": fields([
    ["name", "部门名称", "text", false], ["level", "部门层级", "dictionary", false],
    ["parentName", "上级部门", "text", false], ["pathLabel", "部门完整路径", "text", false],
    ["leaderNames", "部门负责人", "text", false, false, { filterBinding: { kind: "aggregate", note: "部门负责人名称" } }],
    ["approverLabel", "权限审批人", "text", false, false, { filterBinding: { kind: "virtual", note: "权限审批人显示名称及状态" } }],
    ["memberCount", "直属在职人数", "number", false, false, { format: "integer" }],
    ["subtreeMemberCount", "含下级部门在职人数", "number", false, false, { format: "integer" }],
    ["enabled", "部门状态", "boolean", false], ["wechatDepartmentId", "部门 ID", "text", false],
    ["syncedAt", "最近同步时间", "datetime", false],
    ["parentId", "上级部门 ID", "department", false], ["division", "所属事业部", "text", false],
    ["leaderUserIds", "部门负责人员", "member", false, false, { multiple: true }],
    ["approvalUserId", "首位权限审批人", "member", true]
  ]),
  "contacts": fields([
    ["employeeNo", "工号"], ["name", "姓名"], ["position", "职位"], ["telephone", "电话"],
    ["wechatUserId", "企业微信成员 ID", "text", false],
    /* 多路径 jsonb 结构：不做模糊 CAST 筛选，显式 filterable=false（不影响整表其他字段筛选）。 */
    ["departmentPaths", "部门路径", "structured", false, false, { filterable: false, filterBinding: { kind: "custom", note: "企业微信多路径 jsonb 数组，仅原样展示" } }],
    ["directLeaders", "直属上级", "structured", false, false, { filterable: false, filterBinding: { kind: "custom", note: "企业微信直属上级 jsonb 数组，仅原样展示" } }],
    ["importedAt", "同步时间", "datetime", false],
    ["enabled", "状态", "boolean", false]
  ]),
  "imports": fields([["fileName", "文件名"], ["resource", "导入表单"], ["status", "状态", "dictionary", false], ["successCount", "成功数", "number", false], ["failureCount", "失败数", "number", false]]),
  /* 审计日志的 actorName 是写入时的操作者快照文本，不是可解析成员关系，按真实语义登记为 text。 */
  "audit-logs": fields([["actorName", "操作人", "text", false], ["resource", "表单", "text", false], ["action", "操作", "text", false], ["recordId", "记录 ID", "text", false], ["source", "来源", "text", false], ["requestId", "请求ID", "text", false]]),
  /* scopes 是 jsonb 权限范围数组，只按原样展示/写入，不参与结构化筛选（禁止 CAST JSON 模糊匹配）。 */
  "api-keys": fields([
    ["name", "名称"],
    ["userId", "绑定用户 ID", "text", false], ["roleId", "绑定角色 ID", "text", false],
    ["scopes", "权限范围", "structured", true, false, { filterable: false, filterBinding: { kind: "custom", note: "API Key 权限范围为 jsonb 数组，只按原样展示" } }],
    ["enabled", "启用", "boolean"], ["expiresAt", "到期时间", "datetime"], ["lastUsedAt", "最近使用", "datetime", false]
  ]),
  "tplus-sales-orders": fields([["source", "数据源", "dictionary", false], ["customerCode", "客户代码", "text", false], ["orderNumber", "订单编号", "text", false], ["orderDate", "订单日期", "date", false]]),
  "customer-data-import": fields([["source", "数据源", "dictionary"], ["customerCode", "客户代码"], ["status", "状态", "dictionary", false]])
};

/* 工序定义唯一来源：@tracker/shared 的 canonical registry（KN-PROC-001），本文件不再维护第二份名单。 */
const standardMpsProcesses = standardProcesses.map((process) => [process.code, process.name] as const);

const mpsProcessPermissionFields: TablePermissionFieldDefinition[] = standardMpsProcesses.flatMap(([code, label]) => [
  { key: `${code}CycleDays`, label: `${label}·所需周期`, type: "number" as const, editable: false },
  { key: `${code}DueDate`, label: `${label}·最迟理论交期`, type: "date" as const, editable: false },
  { key: `${code}Status`, label: `${label}·状态`, type: "dictionary" as const, editable: false }
]);

/**
 * KN-MPS-EXEC-001：每个标准工序的「生产进度」只读派生字段（唯一事实来源 mps_process_reports 累计报工）。
 * 内部按 ratio 存储（0.8=80%、1.05=105%），与平台 percentage 规范一致；需求为 0/NULL 时为 NULL（界面显示 —）。
 * KN-MPS-UI-001：每个工序的主表列固定为「周期 | 交期 | 状态 | 生产进度」；本任务只为生产进度注册正式字段，
 * 累计报工改为 support projection、报工次数与每工序已下达数量直接删除，都不再是业务字段。
 */
const mpsProcessProgressFields: TablePermissionFieldDefinition[] = standardMpsProcesses.flatMap(([code, label]) => [
  { key: `${code}ProductionProgress`, label: `${label}·生产进度`, type: "number" as const, editable: false, format: "percentage" as const }
]);

/**
 * KN-MPS-UI-001 辅助计算字段（support projection，不是业务字段）：
 * 累计报工只用于解释生产进度（Tooltip），绝不进入主表列、打印、导出、Excel 模板与字段权限编辑器。
 * 报工次数已按业务确认彻底删除；每工序「已下达周计划数量」重复设计已收敛为月计划唯一的 dispatchedWeeklyQuantity。
 */
/** Display/filter projections are not historical identity or authorization-scope columns. */
export const mpsReportContextProjectionFieldKeys = ["snapshotPlannedQuantity", "reportContextStatus", "currentItemName", "currentCustomerDueDate", "currentReviewDueDate"] as const;

const mpsProcessReportedSupportFields: TableSupportFieldDefinition[] = standardMpsProcesses.flatMap(([code, label]) => [
  { key: `${code}ReportedQuantity`, label: `${label}·累计报工`, type: "number" as const, format: "decimal" as const }
]);

/** 辅助计算字段登记表：只有明确登记在这里的字段才允许作为行投影辅助值返回，且永远不会成为业务字段。 */
const tableSupportFieldRegistry: Partial<Record<TableResourceCode, TableSupportFieldDefinition[]>> = {
  "mps-weekly-plans": mpsProcessReportedSupportFields,
  "mps-monthly-plans": mpsProcessReportedSupportFields
};

export const tableSupportFieldsFor = (resource: TableResourceCode) => tableSupportFieldRegistry[resource] ?? [];

/** 周/月计划整表唯一异常列：汇总所有正式执行异常来源（含来源标签、去重、稳定顺序）。 */
const mpsExceptionSummaryField: TablePermissionFieldDefinition[] = [
  { key: "exceptionSummary", label: "异常", type: "text" as const, editable: false }
];
const weeklyAuxiliaryPermissionFields: TablePermissionFieldDefinition[] = [
  { key: "technicalCycleDays", label: "技术/图纸计划·所需周期", type: "number", editable: false },
  { key: "technicalStatus", label: "技术/图纸计划·状态", type: "dictionary", editable: false },
  { key: "hardwareCycleDays", label: "五金主材计划·所需周期", type: "number", editable: false },
  { key: "hardwareStatus", label: "五金主材计划·状态", type: "dictionary", editable: false },
  { key: "woodCycleDays", label: "木作主材计划·所需周期", type: "number", editable: false },
  { key: "woodStatus", label: "木作主材计划·状态", type: "dictionary", editable: false },
  { key: "outsourcingCycleDays", label: "外协计划·所需周期", type: "number", editable: false },
  { key: "outsourcingDueDate", label: "外协计划·交期", type: "date", editable: false },
  { key: "outsourcingStatus", label: "外协计划·状态", type: "dictionary", editable: false },
  { key: "outsourcingActualInboundDate", label: "外协计划·实际入库日期", type: "date", editable: false }
];
const monthlyAuxiliaryPermissionFields: TablePermissionFieldDefinition[] = [
  { key: "technicalCycleDays", label: "技术/图纸计划·所需周期", type: "number", editable: false },
  { key: "drawingDueDate", label: "技术/图纸计划·图纸交期", type: "date", editable: false },
  { key: "technicalStatus", label: "技术/图纸计划·状态", type: "dictionary", editable: false },
  { key: "hardwareCycleDays", label: "五金主材计划·所需周期", type: "number", editable: false },
  { key: "hardwareDueDate", label: "五金主材计划·交期", type: "date", editable: false },
  { key: "hardwareStatus", label: "五金主材计划·状态", type: "dictionary", editable: false },
  { key: "woodCycleDays", label: "木作主材计划·所需周期", type: "number", editable: false },
  { key: "woodDueDate", label: "木作主材计划·交期", type: "date", editable: false },
  { key: "woodStatus", label: "木作主材计划·状态", type: "dictionary", editable: false },
  ...weeklyAuxiliaryPermissionFields.filter((field) => field.key.startsWith("outsourcing"))
];
for (const resource of ["mps-monthly-plans", "mps-weekly-plans"] as const) {
  const current = tablePermissionFieldRegistry[resource] ?? auditPermissionFields;
  tablePermissionFieldRegistry[resource] = [
    ...current.slice(0, -auditPermissionFields.length),
    ...(resource === "mps-weekly-plans" ? weeklyAuxiliaryPermissionFields : monthlyAuxiliaryPermissionFields),
    ...mpsProcessPermissionFields,
    ...mpsProcessProgressFields,
    ...mpsExceptionSummaryField,
    ...auditPermissionFields
  ];
}

for (const capability of [...mpsLifecycleCapabilities, mpsDemandLinkCapability]) tablePermissionFieldRegistry[capability.code] = [];
for (const resource of mpsLifecycleResources) tablePermissionFieldRegistry[resource] = [
  ...(tablePermissionFieldRegistry[resource] ?? []),
  {key:'lifecycleStatus',label:'计划生命周期',type:'dictionary',editable:false,options:mpsPlanLifecycleOptions}
];

export const e10CloseResources = [
  "mps-order-allocations","mps-group-plans","mps-monthly-plans","mps-shipping-plans",
  "mps-base-plans","mps-weekly-plans","mps-three-day-work-orders","mps-weekly-process-plans",
  "mps-technical-reports","mps-material-reports","mps-outsourcing-reports","mps-process-reports"
] as const;
export const e10CloseOptions = ["指定结束","部分指定结束","未指定结束","待核实"].map(value=>({value,label:value}));
for (const code of e10CloseResources) {
  const list = tablePermissionFieldRegistry[code]!;
  const anchor = code==="mps-group-plans"?"orderNumber":code==="mps-weekly-process-plans"?"weeklyPlanId":"itemCode";
  list.splice(list.findIndex(f=>f.key===anchor)+1,0,{
    key:"e10CloseStatus",label:"E10结束状态",type:"dictionary",editable:false,options:e10CloseOptions
  });
}

export const tablePermissionFieldsFor = (resource: TableResourceCode) => tablePermissionFieldRegistry[resource] ?? auditPermissionFields;

/*
 * KN-MPS-WO-001：3天生产工单的打印/导出投影。
 * - 打印只输出合并的「生产日期」范围列（productionDateRange），不再拆成两个难读的业务列；
 * - 来源周计划 UUID（weeklyPlanId）是系统技术身份，不打印（Excel 侧另有导出排除）。
 */
for (const field of tablePermissionFieldRegistry["mps-three-day-work-orders"] ?? []) {
  if (field.key === "productionStartDate" || field.key === "productionEndDate" || field.key === "weeklyPlanId") field.printable = false;
}

/**
 * KN-FILTER-001：全项目唯一筛选操作符 registry。
 * 服务端编译器与前端高级筛选 UI 共用这一份定义；客户端只能提交 field + operator + operand，
 * 字段类型永远由服务端 metadata 决定，不得由客户端声明或按名称猜测。
 */
export type TableFilterOperator =
  | "eq" | "neq" | "in" | "not_in" | "contains" | "not_contains" | "starts_with"
  | "is_empty" | "is_not_empty" | "gt" | "gte" | "lt" | "lte" | "between"
  | "dynamic"
  | "contains_any" | "contains_all" | "not_contains_any" | "count_eq" | "count_gte" | "count_lte"
  | "is_true" | "is_false" | "has_attachment" | "has_no_attachment";

/** KN-TABLE-COLUMN-MENU-001：旧 flat group 保持有效；groups 支持高级筛选与列头筛选 AND 合并。 */
export type TableFilterRule = {
  field: string; operator: TableFilterOperator;
  value?: unknown; values?: unknown[]; min?: unknown; max?: unknown; dynamic?: string;
};
export type TableFilterGroup = { logic: "AND" | "OR"; rules: TableFilterRule[]; groups?: TableFilterGroup[] };

export interface TableFilterOperatorDefinition {
  operator: TableFilterOperator;
  label: string;
  operand: "none" | "single" | "list" | "range" | "dynamic";
}

const TEXT_OPERATORS: TableFilterOperatorDefinition[] = [
  { operator: "eq", label: "等于", operand: "single" },
  { operator: "neq", label: "不等于", operand: "single" },
  { operator: "in", label: "等于任意一个", operand: "list" },
  { operator: "not_in", label: "不等于任意一个", operand: "list" },
  { operator: "contains", label: "包含", operand: "single" },
  { operator: "not_contains", label: "不包含", operand: "single" },
  { operator: "starts_with", label: "开头是", operand: "single" },
  { operator: "is_empty", label: "为空", operand: "none" },
  { operator: "is_not_empty", label: "不为空", operand: "none" }
];
const CHOICE_OPERATORS: TableFilterOperatorDefinition[] = [
  { operator: "eq", label: "等于", operand: "single" },
  { operator: "neq", label: "不等于", operand: "single" },
  { operator: "in", label: "等于任意一个", operand: "list" },
  { operator: "not_in", label: "不等于任意一个", operand: "list" },
  { operator: "is_empty", label: "为空", operand: "none" },
  { operator: "is_not_empty", label: "不为空", operand: "none" }
];
const NUMBER_OPERATORS: TableFilterOperatorDefinition[] = [
  { operator: "eq", label: "等于", operand: "single" },
  { operator: "neq", label: "不等于", operand: "single" },
  { operator: "gt", label: "大于", operand: "single" },
  { operator: "gte", label: "大于等于", operand: "single" },
  { operator: "lt", label: "小于", operand: "single" },
  { operator: "lte", label: "小于等于", operand: "single" },
  { operator: "between", label: "介于", operand: "range" },
  { operator: "in", label: "等于任意一个", operand: "list" },
  { operator: "not_in", label: "不等于任意一个", operand: "list" },
  { operator: "is_empty", label: "为空", operand: "none" },
  { operator: "is_not_empty", label: "不为空", operand: "none" }
];
const DATE_OPERATORS: TableFilterOperatorDefinition[] = [
  { operator: "eq", label: "等于", operand: "single" },
  { operator: "neq", label: "不等于", operand: "single" },
  { operator: "gt", label: "大于", operand: "single" },
  { operator: "lt", label: "小于", operand: "single" },
  { operator: "gte", label: "大于等于", operand: "single" },
  { operator: "lte", label: "小于等于", operand: "single" },
  { operator: "between", label: "选择范围", operand: "range" },
  { operator: "dynamic", label: "动态筛选", operand: "dynamic" },
  { operator: "is_empty", label: "为空", operand: "none" },
  { operator: "is_not_empty", label: "不为空", operand: "none" }
];
const BOOLEAN_OPERATORS: TableFilterOperatorDefinition[] = [
  { operator: "is_true", label: "是", operand: "none" },
  { operator: "is_false", label: "否", operand: "none" },
  { operator: "is_empty", label: "为空", operand: "none" },
  { operator: "is_not_empty", label: "不为空", operand: "none" }
];
const MULTIPLE_OPERATORS: TableFilterOperatorDefinition[] = [
  { operator: "contains_any", label: "包含任意一个", operand: "list" },
  { operator: "contains_all", label: "包含全部", operand: "list" },
  { operator: "not_contains_any", label: "不包含任何", operand: "list" },
  { operator: "count_eq", label: "数量等于", operand: "single" },
  { operator: "count_gte", label: "数量大于等于", operand: "single" },
  { operator: "count_lte", label: "数量小于等于", operand: "single" },
  { operator: "is_empty", label: "为空", operand: "none" },
  { operator: "is_not_empty", label: "不为空", operand: "none" }
];
const ATTACHMENT_OPERATORS: TableFilterOperatorDefinition[] = [
  { operator: "has_attachment", label: "有附件", operand: "none" },
  { operator: "has_no_attachment", label: "无附件", operand: "none" }
];

/**
 * 动态日期关键字（用户最终确认集合，唯一正式定义）：服务端按 Asia/Shanghai 计算区间，
 * 客户端只提交关键字，不得下发具体日期范围。
 */
export const tableFilterDynamicDateOptions = [
  { value: "YESTERDAY", label: "昨天" },
  { value: "TODAY", label: "今天" },
  { value: "TOMORROW", label: "明天" },
  { value: "NEXT_1_WEEK", label: "未来1周" },
  { value: "NEXT_2_WEEKS", label: "未来2周" },
  { value: "LAST_MONTH", label: "上月" },
  { value: "THIS_MONTH", label: "本月" },
  { value: "NEXT_MONTH", label: "下月" },
  { value: "LAST_YEAR", label: "去年" },
  { value: "THIS_YEAR", label: "今年" },
  { value: "NEXT_YEAR", label: "明年" }
] as const;
export const tableFilterDynamicDateKeys = tableFilterDynamicDateOptions.map((option) => option.value);
export type TableFilterDynamicDateKey = typeof tableFilterDynamicDateKeys[number];

export function tableFilterOperatorsFor(field: Pick<TablePermissionFieldDefinition, "type" | "multiple">): TableFilterOperatorDefinition[] {
  if (field.type === "attachment") return ATTACHMENT_OPERATORS;
  if (field.type === "structured") return [];
  if (field.multiple) return MULTIPLE_OPERATORS;
  switch (field.type) {
    case "number": return NUMBER_OPERATORS;
    case "date":
    case "datetime": return DATE_OPERATORS;
    case "boolean": return BOOLEAN_OPERATORS;
    case "dictionary":
    case "member":
    case "department":
    case "reference": return CHOICE_OPERATORS;
    default: return TEXT_OPERATORS;
  }
}

export function isTableFieldFilterable(field: TablePermissionFieldDefinition) {
  if (field.type === "structured") return field.filterable === true;
  if (field.type === "attachment") return true;
  return field.filterable !== false && tableFilterOperatorsFor(field).length > 0;
}

const DATE_UI_OPERATORS: TableFilterOperator[] = ["eq", "neq", "gt", "lt", "gte", "lte", "between", "dynamic", "is_empty", "is_not_empty"];
const CHOICE_UI_OPERATORS: TableFilterOperator[] = ["eq", "neq", "in", "not_in", "is_empty", "is_not_empty"];

/**
 * KN-FILTER-001 第四轮：正式高级筛选 UI 的操作符白名单。
 * 内部编译器保留更强能力（供后续/服务端使用），但正式界面严格只暴露已确认的操作符：
 * 不暴露 starts_with、count_eq/count_gte/count_lte、数值 in/not_in 等未确认项；日期时间共用一套。
 */
export function tableFilterUiOperatorsFor(field: TablePermissionFieldDefinition): TableFilterOperatorDefinition[] {
  const operators = tableFilterOperatorsFor(field);
  if (!operators.length) return operators;
  const allowed = isAuditActorField(field) ? CHOICE_UI_OPERATORS : field.multiple
    ? ["contains_any", "contains_all", "not_contains_any", "is_empty", "is_not_empty"]
    : {
      text: ["eq", "neq", "in", "not_in", "contains", "not_contains", "is_empty", "is_not_empty"],
      number: ["eq", "neq", "gte", "lte", "between", "is_empty", "is_not_empty"],
      date: DATE_UI_OPERATORS, datetime: DATE_UI_OPERATORS,
      boolean: ["is_true", "is_false", "is_empty", "is_not_empty"],
      dictionary: CHOICE_UI_OPERATORS, member: CHOICE_UI_OPERATORS, department: CHOICE_UI_OPERATORS, reference: CHOICE_UI_OPERATORS,
      /* 附件字段的“有/无附件”即正式的空/非空语义（编译器按 jsonb 数组长度判定）。 */
      attachment: ["has_attachment", "has_no_attachment"],
      structured: []
    }[field.type as Exclude<TablePermissionFieldType, "structured">] ?? [];
  const whitelist = new Set<TableFilterOperator>(allowed as TableFilterOperator[]);
  return operators.filter((definition) => whitelist.has(definition.operator));
}

/**
 * 关联候选标签的唯一来源：按目标资源声明标签列（逗号分隔可多列）。
 * 关联字段必须显式声明 labelField 或命中此表，缺失时 metadata 审计直接失败，禁止猜测字段。
 */
export const tableReferenceLabelFields: Record<string, string> = {
  "mps-weekly-plans": "order_number,item_code,delivery_number",
  "supplier-list": "code,name",
  "equipment-register": "equipment_code,equipment_name",
  "supervision-projects": "project_code,project_name",
  "supervision-tasks": "task_code,task_name"
};

export function referenceLabelFieldsFor(referenceResource: string, labelField?: string) {
  return (labelField ?? tableReferenceLabelFields[referenceResource] ?? "").split(",").map((column) => column.trim()).filter(Boolean);
}

/**
 * KN-FILTER-001 第四轮：44 个正式 resource 的类型化筛选能力登记。
 * 这是“筛选能力”的唯一声明来源，供审计与启动闸门使用；不得出现 UNKNOWN / 未处理。
 *
 * - REGISTERED_AND_FILTERABLE：已注册进平台 `TableFilterRegistry`，服务端 list 真正接收 FilterGroup；
 * - REGISTERED_NOT_FILTERABLE：已注册候选/数据源，但业务上没有任何可筛选字段（当前为空集）；
 * - NOT_APPLICABLE：不是可查询的业务记录表（聚合大屏、上传即算即走、纯任务表），不提供类型化筛选；
 * - BLOCKED：本轮尚未接入，必须写明真实原因，属于未完成项而非不明状态。
 */
export type TableFilterResourceStatus = "REGISTERED_AND_FILTERABLE" | "REGISTERED_NOT_FILTERABLE" | "NOT_APPLICABLE" | "BLOCKED";

export interface TableFilterResourceCapability {
  status: TableFilterResourceStatus;
  /** BLOCKED / NOT_APPLICABLE 必须写明原因，禁止留空。 */
  reason?: string;
}

const mpsFilterCapabilities = Object.fromEntries(
  [
    "mps-review-due-dates",
    "mps-erp-orders", "mps-customer-divisions", "mps-order-allocations", "mps-process-cycles", "mps-division-process-configs", "mps-item-process-routes", "mps-external-process-mappings", "mps-group-plans",
    "mps-monthly-plans", "mps-shipping-plans", "mps-base-plans", "mps-weekly-plans", "mps-weekly-process-plans",
    "mps-technical-reports", "mps-material-reports", "mps-outsourcing-reports", "mps-process-reports",
    "mps-three-day-work-orders",
    "mps-sync-configs", "mps-sync-logs", "mps-data-exceptions", "mps-system-settings"
  ].map((code) => [code, { status: "REGISTERED_AND_FILTERABLE" as const }])
);

export const tableFilterResourceCapabilities: Record<string, TableFilterResourceCapability> = {
  [extraLogisticsArchiveResource]: { status: "REGISTERED_AND_FILTERABLE" },
  [extraLogisticsApprovalResource]: { status: "REGISTERED_AND_FILTERABLE" },
  [extraLogisticsResource]: { status: "REGISTERED_AND_FILTERABLE" },
  "abnormal-responsibility-history": { status: "NOT_APPLICABLE", reason: "按已选择主体批量计算双指标，明细使用独立历史责任明细资源。" },
  "abnormal-responsibility-history-details": { status: "REGISTERED_AND_FILTERABLE" },
  "abnormal-responsibility-history-facts": { status: "NOT_APPLICABLE", reason: "获权历史单据下按已选择责任主体读取的事实子记录，不提供脱离主体上下文的独立表格查询。" },
  ...Object.fromEntries([...abnormalExpenseBasicResources,...abnormalExpenseConfigurationResources].map(r=>[r.code,{status:"REGISTERED_AND_FILTERABLE" as const}])),
  ...Object.fromEntries(abnormalCostResources.map(r=>[r.code,{status:"REGISTERED_AND_FILTERABLE" as const}])),
  ...Object.fromEntries([...mpsLifecycleCapabilities, mpsDemandLinkCapability].map(c=>[c.code,{status:"NOT_APPLICABLE" as const,reason:"计划专用命令能力，数据范围由原计划资源校验，不是第二套业务表。"}])),
  "notification-group-webhook": { status: "NOT_APPLICABLE", reason: "群机器人管理是带权限控制的系统配置页，不展示可供标准业务表筛选的记录集。" },
  "notification-recipient-group": { status: "NOT_APPLICABLE", reason: "通知收件人组是带权限控制的系统配置页，不展示可供标准业务表筛选的记录集。" },
  "notification-route": { status: "NOT_APPLICABLE", reason: "消息路由是通知目标配置页，不对应标准业务数据表的筛选结果集。" },
  "knowledge-spaces": { status: "REGISTERED_AND_FILTERABLE" },
  "knowledge-pages": { status: "REGISTERED_AND_FILTERABLE" },
  ...mpsFilterCapabilities,
  "supervision-projects": { status: "REGISTERED_AND_FILTERABLE" },
  "supervision-tasks": { status: "REGISTERED_AND_FILTERABLE" },
  "supervision-task-progress": { status: "REGISTERED_AND_FILTERABLE" },
  "supervision-project-dashboard": { status: "NOT_APPLICABLE", reason: "项目管理大屏由实时 KPI、风险清单与甘特聚合组成，明细复用督办项目正式资源，不存在第二份独立业务记录集。" },
  "supervision-employee-dashboard": { status: "NOT_APPLICABLE", reason: "员工待办大屏按当前认证用户实时聚合本周任务，明细复用督办任务正式资源，不存在独立持久记录集。" },
  "supervision-owner-report": { status: "NOT_APPLICABLE", reason: "责任人完成报表按统计周期实时聚合督办任务，汇总行不是持久业务记录，明细由同一 Query Service 下钻。" },
  /* 数据中心：订单、成品入库/出库为真实业务记录表，本轮接入平台 FilterCompiler。 */
  [salesDeliveryResource]: { status: "REGISTERED_AND_FILTERABLE" },
  "sales-orders": { status: "REGISTERED_AND_FILTERABLE" },
  "finished-goods-inbound": { status: "REGISTERED_AND_FILTERABLE" },
  "finished-goods-outbound": { status: "REGISTERED_AND_FILTERABLE" },
  /* 设备：台账与状态填报为真实业务记录表，本轮接入平台 FilterCompiler。 */
  "equipment-register": { status: "REGISTERED_AND_FILTERABLE" },
  "equipment-status-report": { status: "REGISTERED_AND_FILTERABLE" },
  /* 系统管理：审计日志是真实记录表，本轮接入平台 FilterCompiler。 */
  "audit-logs": { status: "REGISTERED_AND_FILTERABLE" },
  /* 数据中心：供应商清单为 T+ 同步投影，本轮接入平台 FilterCompiler。 */
  "supplier-list": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-e10-changes": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-e10-movements": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-e10-movement-departments": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-e10-movement-customers": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-e10-lines": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-e10-monthly": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-e10-dashboard": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-e10-ranking": { status: "REGISTERED_AND_FILTERABLE" },
  "finance-customer-mappings": { status: "REGISTERED_AND_FILTERABLE" },
  /* 聚合大屏：只读聚合视图，没有可筛选的业务记录行。 */
  "sales-summary-dashboard": { status: "NOT_APPLICABLE", reason: "销售接单汇总大屏为按周期聚合的只读大屏，没有独立业务记录行，筛选语义不适用。" },
  "mps-order-progress-dashboard": { status: "NOT_APPLICABLE", reason: "在制订单进度为订单/品号分层聚合报表，使用独立分页查询和受控顶部筛选，不对应单一记录表。" },
  [mpsDivisionOrderProgressResource]: { status: "REGISTERED_AND_FILTERABLE" },
  "mps-overview-dashboard": { status: "NOT_APPLICABLE", reason: "主计划综合大屏为多资源聚合驾驶舱，不存在单一记录表，不直接使用标准 TableFilter rows 接口。" },
  "equipment-dashboard": { status: "NOT_APPLICABLE", reason: "集团设备大屏为按事业部/周期聚合的只读指标视图，没有独立业务记录行。" },
  /* 上传即算即走 / 纯任务型资源：没有可持久化查询的业务记录表。 */
  "hr-departure-check": { status: "NOT_APPLICABLE", reason: "离职人员检查是上传花名册后即时比对的工具页，结果不落业务表，没有可筛选的持久记录集。" },
  imports: { status: "NOT_APPLICABLE", reason: "导入记录是后台任务表，页面用于追溯同步任务状态，不是业务记录表。" },
  "tplus-sales-orders": { status: "NOT_APPLICABLE", reason: "T+ 销售订单同步为集成任务视图，源数据语义由集成适配器维护，不作为可筛选业务记录表。" },
  "customer-data-import": { status: "NOT_APPLICABLE", reason: "客户数据导入为一次性导入任务，结果写入客户主数据，没有独立可筛选记录表。" },
  /* 本轮尚未接入：真实业务表，但需要按资源核实数据范围语义后再接入平台编译器。 */
    "business-customer-mapping": { status: "REGISTERED_AND_FILTERABLE" },
    "order-schedule": { status: "REGISTERED_AND_FILTERABLE" },
    "logistics-ledger": { status: "REGISTERED_AND_FILTERABLE" },
    "development-requests": { status: "REGISTERED_AND_FILTERABLE" },
    "approval-flow-configs": { status: "REGISTERED_AND_FILTERABLE" },
  dictionaries: { status: "REGISTERED_AND_FILTERABLE" },
  processes: { status: "REGISTERED_AND_FILTERABLE" },
  users: { status: "REGISTERED_AND_FILTERABLE" },
  roles: { status: "NOT_APPLICABLE", reason: "角色管理采用角色树配置模式（左侧角色组+角色树），不存在以角色记录为行的标准 KdosDataTable；页面右侧表格展示的是所选角色的用户成员（users 上下文视图），不是 role records。因此角色 resource 不适用标准表格高级筛选，其成员视图按 users 资源接入。" },
  organization: { status: "REGISTERED_AND_FILTERABLE" },
  contacts: { status: "REGISTERED_AND_FILTERABLE" },
  "api-keys": { status: "REGISTERED_AND_FILTERABLE" },
  "pmc-rd-progress": { status: "REGISTERED_AND_FILTERABLE" },
  "rd-items": { status: "REGISTERED_AND_FILTERABLE" },
  "rd-material-duplicates": { status: "REGISTERED_AND_FILTERABLE" },
  "rd-plm-project-progress": { status: "NOT_APPLICABLE", reason: "PLM原子快照大屏，明细全量只读项目列表，无独立标准记录筛选。" },
  "rd-order-bom-report": { status: "REGISTERED_AND_FILTERABLE" }
};

/**
 * KN-PRINT-001 打印能力登记：每个正式 resource 必须有明确的打印状态（不允许 UNKNOWN / BLOCKED）。
 * PRINTABLE：存在标准记录型 KdosDataTable 且打印有真实业务意义；
 * NOT_APPLICABLE：聚合大屏、树形配置、一次性导入、纯任务型等非记录型页面（必须写明中文产品理由）。
 */
export type TablePrintResourceStatus = "PRINTABLE" | "NOT_APPLICABLE";
export interface TablePrintResourceCapability { status: TablePrintResourceStatus; reason?: string }

const printNotApplicable: Record<string, string> = {
  "abnormal-responsibility-history": "历史责任双指标为上下文批量聚合；具体责任单据使用独立历史明细打印。",
  "abnormal-responsibility-history-facts": "责任事实是获权历史单据的主体子记录，仅随授权历史快照读取，不提供独立批量打印。",
  "rd-plm-project-progress": "PLM快照大屏不生成标准打印，明细使用受控服务端Excel。",
  ...Object.fromEntries([...mpsLifecycleCapabilities, mpsDemandLinkCapability].map(c=>[c.code,"计划专用命令能力，不提供独立打印。"])),
  "notification-group-webhook": "群机器人管理属于系统配置页面，Webhook 凭据为敏感信息，不提供标准业务打印。",
  "notification-recipient-group": "通知收件人组属于通知系统配置页面，不提供标准业务打印。",
  "notification-route": "消息路由属于通知系统配置页面，不是标准业务记录表，不提供打印。",
    "mps-review-due-dates": "评审交期表是独立业务记录，支持权限控制下的专用新增/编辑、勾选删除和Excel导入导出；不参与其他计划数据联动，不提供标准打印。",
  "knowledge-spaces": "知识空间是管理边界，没有独立业务打印需求。",
  "sales-summary-dashboard": "销售接单汇总大屏是按周期聚合的只读指标大屏，不是记录列表，没有可打印的业务记录行。",
  "supervision-project-dashboard": "项目管理大屏是实时 KPI、风险和甘特聚合视图，项目明细通过督办项目资源打印。",
  "supervision-employee-dashboard": "员工待办大屏是当前用户的实时工作视图，任务明细通过督办任务资源打印。",
  "supervision-owner-report": "责任人完成报表是按用户和周期实时聚合结果，本阶段不生成独立打印快照，具体任务通过一致下钻查看。",
  "mps-order-progress-dashboard": "在制订单进度为分层聚合报表，本轮提供两类独立Excel导出，不生成打印快照。",
  [mpsDivisionOrderProgressResource]: "事业部订单生产进度为只读实时聚合报表，使用专用分页和Excel服务，不提供标准打印快照。",
  "mps-overview-dashboard": "主计划综合大屏为多资源聚合视图，正式业务明细复用原资源，不提供大屏打印。",
  "equipment-dashboard": "集团设备大屏是聚合指标视图，不是记录列表，打印无业务意义。",
  "hr-departure-check": "离职人员检查是上传花名册后即时比对的结果页，数据不落库，没有可打印的持久记录集合。",
  imports: "导入记录是后台任务追溯页面，不是业务记录表，打印无业务意义。",
  "tplus-sales-orders": "T+ 销售订单同步是集成任务视图，业务数据以正式订单表为准，本页不单独打印。",
  "customer-data-import": "客户数据导入是一次性导入任务，结果写入客户主数据，本页不单独打印。",
  roles: "角色管理是角色树配置模式，右侧列表展示的是所选角色的用户成员（users 上下文视图），角色 resource 自身没有记录型表格可打印。",
  "api-keys": "API Key 管理是安全配置页面（密钥/hash 属敏感信息，不得进入任何打印内容），无业务打印需求。",
  "mps-sync-configs": "同步配置是系统运维参数表，属于技术配置而非业务记录，不提供业务打印。",
  "mps-system-settings": "系统参数是技术配置项（含 jsonb 参数值），不提供业务打印。"
};

export const tablePrintResourceCapabilities: Record<string, TablePrintResourceCapability> = Object.fromEntries(
  tableResourceRegistry.map((resource) => [
    resource.code,
    printNotApplicable[resource.code]
      ? { status: "NOT_APPLICABLE" as const, reason: printNotApplicable[resource.code] }
      : { status: "PRINTABLE" as const }
  ])
);

export function tablePrintResourceCapabilityOf(code: string): TablePrintResourceCapability {
  return tablePrintResourceCapabilities[code] ?? { status: "NOT_APPLICABLE", reason: `未登记的打印能力：${code}` };
}

/** KN-FORM-EXCEL-001: resource-level Excel round-trip capability audit. */
export type TableExcelCapabilityStatus = "SHARED_SUPPORTED" | "SPECIALIZED" | "NOT_APPLICABLE" | "GAP";
export type TableExcelResourceCapability = {
  status: TableExcelCapabilityStatus;
  normalExport: "SHARED" | "SPECIALIZED" | "NOT_APPLICABLE";
  createTemplate: "SUPPORTED" | "SPECIALIZED" | "NOT_APPLICABLE" | "GAP";
  updateTemplate: "SUPPORTED" | "SPECIALIZED" | "NOT_APPLICABLE" | "GAP";
  excelCreate: "SUPPORTED" | "SPECIALIZED" | "NOT_APPLICABLE" | "GAP";
  excelUpdate: "SUPPORTED" | "SPECIALIZED" | "NOT_APPLICABLE" | "GAP";
  identityVersionContract: "ID_VERSION" | "SPECIALIZED_IDENTITY" | "NOT_APPLICABLE" | "GAP";
  reason?: string;
};

const excelNotApplicableReasons: Record<string, string> = {
  ...Object.fromEntries(retiredAbnormalCostResources.map(code=>[code,"旧版异常费用已退役，原数据及附件只读留存；新增、修改和Excel写入统一使用新流程，旧模板及写入入口不再开放。"])),
  [salesDeliveryResource]: "销货/退货明细为ERP权威只读投影，只能由核验后的集成Application Commands维护，禁止手工新增、修改、删除或Excel导入。",
  [extraLogisticsArchiveResource]: "归档抄送是已完成正式流程的不可变只读快照，仅实际收件人或显式获权范围可读，不接受Excel或人工写入。",
  [extraLogisticsApprovalResource]: "审批任务由正式流程独占生成，人工操作通过带版本的审批命令执行，不允许Excel新增或覆盖任务。",
  "rd-plm-project-progress": "A1-PLM权威只读派生报表，仅服务端明细导出，不允许人工创建/编辑/导入。",
  ...Object.fromEntries([...mpsLifecycleCapabilities, mpsDemandLinkCapability].map(c => [c.code, "计划专用命令能力，没有独立业务记录或Excel导入导出。"])),
  "sales-orders": "ERP订单镜像由E10/T+作为权威来源，业务页面只读，不允许Excel回写。",
  "mps-erp-orders": "ERP订单明细由E10同步适配器维护，只读页面不允许Excel回写。",
  "mps-group-plans": "集团主计划由订单分配投影维护，不允许Excel新增或直接覆盖投影记录。",
  "mps-monthly-plans": "事业部月度计划由订单分配投影维护，不允许Excel新增或直接覆盖投影记录。",
  "mps-weekly-plans": "事业部周计划由基础计划投影维护，不允许Excel新增或直接覆盖投影记录。",
  "mps-sync-logs": "同步日志为不可变运行追溯信息，不允许Excel修改。",
  "mps-system-settings": "系统参数使用受控配置流程维护，不作为标准业务Excel写入资源。",
  "mps-sync-configs": "计划同步调度配置由受控任务管理流程维护，不开放通用Excel写入。",
  "finance-e10-changes": "E10订单金额变更是源系统投影和财务追溯事实，只读展示，不允许Excel回写。",
  "finance-e10-movements": "月度接单发生额由E10同步及财务投影计算，不允许Excel直接维护。",
  "finance-e10-movement-departments": "接单发生额事业部分析为财务聚合只读结果，不存在可更新业务行。",
  "finance-e10-movement-customers": "接单发生额客户分析为财务聚合只读结果，不存在可更新业务行。",
  "finance-e10-lines": "系统导出明细是E10只读镜像，不允许Excel回写源订单。",
  "finance-e10-monthly": "财务月度数据由E10同步及发生额重建逻辑维护，不允许Excel覆盖。",
  "finance-e10-dashboard": "财务大屏是聚合统计视图，不存在可更新业务行。",
  "finance-e10-ranking": "客户年度金额排名是财务聚合只读视图，不存在可更新业务行。",
  "pmc-rd-progress": "研发进度由T+来源数据同步投影生成，不允许人工Excel覆盖来源值。",
  "rd-order-bom-report": "订单BOM报表为订单分配和BOM构成的查询视图；研发预计日期仅可由获权人员编辑，支持共享服务端导出。",
  "rd-material-duplicates": "一物多码检测结果由全量计算产生，resource update 用于重新计算而非维护行字段。",
  "finished-goods-inbound": "入库事实由正式入库流程产生，不允许通过Excel覆盖库存事实。",
  "finished-goods-outbound": "出库事实由正式出库流程产生，不允许通过Excel覆盖库存事实。",
  "abnormal-responsibility-history": "历史责任双指标为只读计算结果，不接受Excel写入。",
  "abnormal-responsibility-history-details": "历史责任来自正式确认事实及受控核验，不开放Excel导入。",
  "abnormal-responsibility-history-facts": "历史责任主体事实由正式归档/核验命令维护，不提供独立Excel导入或模板。",
  "abnormal-cost-orders": "异常费用独立ERP只读订单表与系统固定行，禁止人工Excel覆盖。",
  "supplier-list": "供应商清单是T+同步只读投影，只允许集成适配器维护。",
  "audit-logs": "审计日志是不可变系统记录，不提供新增或更新导入。",
  "api-keys": "API Key属于安全凭据配置，不允许导出或Excel维护。",
  imports: "导入记录是系统任务追溯信息，不是可维护业务数据。",
  "tplus-sales-orders": "T+同步页面展示集成任务状态，不是可维护订单业务表。",
  "customer-data-import": "客户数据导入是一次性导入任务入口，不是持久业务表。",
  "hr-departure-check": "离职人员检查是即时计算结果，不形成可维护业务记录。",
  "sales-summary-dashboard": "销售大屏是聚合指标视图，明细不属于该resource。",
  "supervision-project-dashboard": "项目大屏是聚合视图，业务记录由督办项目资源维护。",
  "supervision-employee-dashboard": "员工待办大屏是聚合视图，业务记录由督办任务资源维护。",
  "supervision-owner-report": "责任人完成报表是聚合结果，不存在可更新记录。",
  "mps-order-progress-dashboard": "在制订单进度是分层聚合报表，不对应可更新记录表。",
  "mps-overview-dashboard": "主计划综合大屏由多个正式资源聚合，不是独立业务表。",
  "equipment-dashboard": "设备大屏是只读汇总视图，设备记录通过设备台账维护。",
  roles: "角色管理使用角色树与成员上下文，不以角色resource行进行Excel写入。",
  "notification-group-webhook": "群机器人凭据与目标配置使用专用安全管理流程，禁止Excel导入。",
  "notification-recipient-group": "通知收件人组由专用管理服务维护，尚未接入双向模板适配器。",
  "notification-route": "消息路由由专用管理服务维护，尚未接入双向模板适配器。"
};
const excelSpecializedResources = new Set([
  extraLogisticsResource,
  ...abnormalExpenseBasicResources.filter(r=>r.code!=="abnormal-cost-orders").map(r=>r.code),...abnormalExpenseConfigurationResources.map(r=>r.code),
  ...abnormalCostResources.filter(r=>r.code!=="abnormal-cost-orders").map(r=>r.code),
  "mps-review-due-dates", "mps-order-allocations", "mps-process-reports", "mps-data-exceptions",
  "mps-three-day-work-orders", "mps-technical-reports", "mps-weekly-process-plans", "mps-outsourcing-reports",
  "business-customer-mapping", "logistics-ledger", "order-schedule", "equipment-status-report",
  "rd-items", "knowledge-pages", "knowledge-spaces", "supervision-projects", "supervision-tasks",
  "supervision-task-progress", "development-requests", "approval-flow-configs", "finance-customer-mappings",
  "contacts", "users", "organization", "dictionaries", "processes", "notification-recipient-group", "notification-route"
]);
const excelSharedResources = new Set([
  "mps-customer-divisions", "mps-process-cycles", "mps-division-process-configs", "mps-item-process-routes",
  "mps-external-process-mappings", "mps-shipping-plans", "mps-base-plans", "mps-material-reports"
]);
const excelSpecializedReadOnlyResources: Record<string,string> = {
  [mpsDivisionOrderProgressResource]: "事业部订单生产进度报表复用只读订单、计划、报工、BOM及入库事实，专用服务端Excel导出继承读取/导出权限与过滤；不存在人工新增或更新模板。"
};

export const tableExcelResourceCapabilities: Record<string, TableExcelResourceCapability> = Object.fromEntries(
  tableResourceRegistry.map((resource) => {
    const code = resource.code as string;
    const notApplicable = excelNotApplicableReasons[code];
    const specializedReadOnly = excelSpecializedReadOnlyResources[code];
    const specialized = excelSpecializedResources.has(code);
    const shared = excelSharedResources.has(code);
    const capability: TableExcelResourceCapability = specializedReadOnly
      ? { status: "SPECIALIZED", normalExport: "SPECIALIZED", createTemplate: "NOT_APPLICABLE", updateTemplate: "NOT_APPLICABLE", excelCreate: "NOT_APPLICABLE", excelUpdate: "NOT_APPLICABLE", identityVersionContract: "NOT_APPLICABLE", reason: specializedReadOnly }
      : notApplicable
      ? { status: "NOT_APPLICABLE", normalExport: "SHARED", createTemplate: "NOT_APPLICABLE", updateTemplate: "NOT_APPLICABLE", excelCreate: "NOT_APPLICABLE", excelUpdate: "NOT_APPLICABLE", identityVersionContract: "NOT_APPLICABLE", reason: notApplicable }
      : specialized
        ? { status: "SPECIALIZED", normalExport: "SHARED", createTemplate: "SPECIALIZED", updateTemplate: "SPECIALIZED", excelCreate: "SPECIALIZED", excelUpdate: "SPECIALIZED", identityVersionContract: "SPECIALIZED_IDENTITY", reason: "该资源依赖业务专属身份、状态或写入规则，当前共享模板不覆盖；需在保留原Application Command的前提下单独接入并验收。" }
        : shared
          ? { status: "SHARED_SUPPORTED", normalExport: "SHARED", createTemplate: "SUPPORTED", updateTemplate: "SUPPORTED", excelCreate: "SUPPORTED", excelUpdate: "SUPPORTED", identityVersionContract: "ID_VERSION" }
          : { status: "GAP", normalExport: "SHARED", createTemplate: "GAP", updateTemplate: "GAP", excelCreate: "GAP", excelUpdate: "GAP", identityVersionContract: "GAP", reason: "未登记Excel写入适配器或只读例外；需完成资源能力分类后方可验收。" };
    return [code, capability];
  })
);

export function auditTableExcelCapabilities() {
  const known = new Set(tableResourceRegistry.map((resource) => resource.code as string));
  const errors: string[] = [];
  let shared = 0; let specialized = 0; let notApplicable = 0; let gaps = 0;
  for (const resource of tableResourceRegistry) {
    const capability = tableExcelResourceCapabilities[resource.code];
    if (!capability) { errors.push(`未登记Excel能力：${resource.code}`); continue; }
    if (capability.status === "SHARED_SUPPORTED") shared += 1;
    else if (capability.status === "SPECIALIZED") specialized += 1;
    else if (capability.status === "NOT_APPLICABLE") notApplicable += 1;
    else gaps += 1;
    if (capability.status !== "SHARED_SUPPORTED" && !capability.reason) errors.push(`Excel能力例外缺少原因：${resource.code}`);
    if (capability.status === "SHARED_SUPPORTED" && (capability.updateTemplate !== "SUPPORTED" || capability.excelUpdate !== "SUPPORTED" || capability.identityVersionContract !== "ID_VERSION")) {
      errors.push(`声明支持更新但缺少ID+版本合同：${resource.code}`);
    }
  }
  for (const code of Object.keys(tableExcelResourceCapabilities)) if (!known.has(code)) errors.push(`Excel能力登记未知resource：${code}`);
  return { total: tableResourceRegistry.length, shared, specialized, notApplicable, gaps, errors };
}

export function auditTablePrintCapabilities(): { total: number; printable: number; notApplicable: number; errors: string[] } {
  const errors: string[] = [];
  const known = new Set(tableResourceRegistry.map((resource) => resource.code as string));
  let printable = 0; let notApplicable = 0;
  for (const resource of tableResourceRegistry) {
    const capability = tablePrintResourceCapabilities[resource.code];
    if (!capability) { errors.push(`未声明打印能力：${resource.code}`); continue; }
    if (capability.status === "PRINTABLE") printable += 1;
    else {
      notApplicable += 1;
      if (!capability.reason || capability.reason.length < 10) errors.push(`NOT_APPLICABLE 缺少真实产品理由：${resource.code}`);
    }
  }
  for (const code of Object.keys(tablePrintResourceCapabilities)) {
    if (!known.has(code)) errors.push(`打印能力登记了未知 resource：${code}`);
  }
  return { total: tableResourceRegistry.length, printable, notApplicable, errors };
}

/** 敏感字段绝对禁止进入打印投影（即使 metadata 或客户端要求）。 */
export const tablePrintForbiddenFieldKeywords = ["password", "passwd", "secret", "token", "keyhash", "key_hash", "privatekey", "credential", "apikey", "api_key"];

export function isTablePrintFieldSafe(key: string) {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return !tablePrintForbiddenFieldKeywords.some((keyword) => normalized.includes(keyword.replace(/[^a-z0-9]/g, "")));
}

/** 审计字段默认不打印（除非 resource 显式声明 printable: true）。 */
export const tablePrintAuditFieldKeys = ["createdBy", "createdAt", "updatedBy", "updatedAt"];

export function isTablePrintFieldPrintable(field: TablePermissionFieldDefinition) {
  if (!isTablePrintFieldSafe(field.key)) return false;
  if (field.printable === false) return false;
  if (field.printable === true) return true;
  if (field.type === "structured" || field.type === "attachment") return false;
  if (tablePrintAuditFieldKeys.includes(field.key)) return false;
  return true;
}

export function tableFilterResourceCapabilityOf(code: string): TableFilterResourceCapability {
  return tableFilterResourceCapabilities[code] ?? { status: "BLOCKED", reason: `未登记筛选能力：${code}` };
}

/**
 * Phase 0 审计闸门：每个正式字段都必须声明可判定的语义类型；reference 必须给出候选来源；
 * structured 必须显式声明筛选策略。新增字段遗漏 metadata 时模块加载即失败，避免未来按名称猜类型。
 */
export function auditTableFieldMetadata(): { resources: number; fields: number; errors: string[] } {
  const errors: string[] = [];
  const knownResources = new Set(tableResourceRegistry.map((resource) => resource.code as string));
  const seenResources = new Set<string>();
  let fields = 0;
  for (const resource of tableResourceRegistry) {
    if (seenResources.has(resource.code)) errors.push(`重复 resource code：${resource.code}`);
    seenResources.add(resource.code);
    const definitions = tablePermissionFieldRegistry[resource.code as TableResourceCode] ?? auditPermissionFields;
    const seenKeys = new Set<string>();
    for (const field of definitions) {
      fields += 1;
      const where = `${resource.code}.${field.key}`;
      if (seenKeys.has(field.key)) errors.push(`重复字段：${where}`);
      seenKeys.add(field.key);
      if (!field.label) errors.push(`缺少显示名：${where}`);
      if (field.type === "reference" && !field.filterBinding?.referenceResource) errors.push(`reference 缺少候选来源：${where}`);
      if (field.filterBinding?.referenceResource && !knownResources.has(field.filterBinding.referenceResource)) errors.push(`reference 指向未知资源：${where} → ${field.filterBinding.referenceResource}`);
      /* 关联候选必须能确定标签：显式 labelField 或按目标资源声明的标签定义，禁止按资源猜字段。 */
      if (field.type === "reference" && field.filterBinding?.referenceResource && !referenceLabelFieldsFor(field.filterBinding.referenceResource, field.filterBinding.labelField).length) {
        errors.push(`reference 缺少标签定义：${where} → ${field.filterBinding.referenceResource}`);
      }
      if (field.type === "structured" && field.filterable === undefined) errors.push(`structured 必须声明 filterable：${where}`);
      if (field.multiple !== undefined && typeof field.multiple !== "boolean") errors.push(`multiple 必须为布尔：${where}`);
    }
    /* KN-MPS-UI-001：辅助计算字段（support projection）绝不能同时登记为业务字段，否则会重新泄露到主表/打印/导出/字段权限。 */
    for (const support of tableSupportFieldsFor(resource.code as TableResourceCode)) {
      if (seenKeys.has(support.key)) errors.push(`辅助计算字段不得作为业务字段登记：${resource.code}.${support.key}`);
      if (!support.label) errors.push(`辅助计算字段缺少显示名：${resource.code}.${support.key}`);
    }
  }
  return { resources: seenResources.size, fields, errors };
}

/**
 * KN-FILTER-001 第四轮闸门：每个正式 resource 必须声明确定状态（不允许 UNKNOWN / 未处理），
 * 且 BLOCKED / NOT_APPLICABLE 必须写明原因；不得登记未知 resource。
 */
export function auditTableFilterCapabilities(): { total: number; errors: string[] } {
  const errors: string[] = [];
  const knownResources = new Set(tableResourceRegistry.map((resource) => resource.code as string));
  for (const resource of tableResourceRegistry) {
    const capability = tableFilterResourceCapabilities[resource.code];
    if (!capability) { errors.push(`未声明筛选能力：${resource.code}`); continue; }
    if (!["REGISTERED_AND_FILTERABLE", "REGISTERED_NOT_FILTERABLE", "NOT_APPLICABLE", "BLOCKED"].includes(capability.status)) {
      errors.push(`筛选能力状态非法：${resource.code} → ${capability.status}`);
    }
    if (capability.status !== "REGISTERED_AND_FILTERABLE" && !capability.reason) errors.push(`缺少筛选能力原因：${resource.code}`);
  }
  for (const code of Object.keys(tableFilterResourceCapabilities)) {
    if (!knownResources.has(code)) errors.push(`筛选能力登记了未知 resource：${code}`);
  }
  return { total: tableResourceRegistry.length, errors };
}

const tableFieldAudit = auditTableFieldMetadata();
if (tableFieldAudit.errors.length) {
  throw new Error(`KDOS 正式字段 metadata 审计失败（KN-FILTER-001 Phase 0）：\n${tableFieldAudit.errors.slice(0, 20).join("\n")}`);
}

const tablePrintAudit = auditTablePrintCapabilities();
if (tablePrintAudit.errors.length) {
  throw new Error(`KDOS 打印能力登记审计失败（KN-PRINT-001）：\n${tablePrintAudit.errors.slice(0, 20).join("\n")}`);
}

const tableCapabilityAudit = auditTableFilterCapabilities();
if (tableCapabilityAudit.errors.length) {
  throw new Error(`KDOS 筛选能力登记审计失败（KN-FILTER-001 Round 4）：\n${tableCapabilityAudit.errors.slice(0, 20).join("\n")}`);
}

export * from "./equipment-dashboard";

export * from "./finance";

export * from "./master-plan-dashboard";
export * from "./master-plan-dashboard-navigation";

export * from "./master-plan-order-progress";

export * from "./master-plan-bom-process";

export * from "./master-plan-demand-links";

export * from "./master-plan-demand-quantity";

export * from "./master-plan-review-applications";

export * from './extra-logistics-archive';

/** Preserve only the four previously workflow-owned basic resources. This
 * compatibility does not grant authority over any new abnormal expense table. */
export const migratedAbnormalBasicResourceCodes:readonly string[]=['incident-severity-levels','abnormal-expense-categories','abnormal-cost-orders','abnormal-cost-bearing-rules'];
export function isTableResourceModuleAdmin(resource:string,moduleCodes:readonly string[]|undefined){
  const definition=tableResourceRegistry.find(entry=>entry.code===resource);
  return Boolean(definition&&(moduleCodes?.includes(definition.moduleCode)||migratedAbnormalBasicResourceCodes.includes(resource)&&moduleCodes?.includes('workflow')));
}

export { retiredAbnormalCostResources,isRetiredAbnormalCostResource } from './abnormal-cost';
export * from './classified-expense';
export * from './expense-materials';
export * from './expense-assist';
export * from './expense-intake';
