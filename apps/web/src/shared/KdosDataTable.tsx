/* eslint-disable react-refresh/only-export-components -- table edit context and permission helpers are shared by cell components */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type HTMLAttributes, type Key, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Alert, App as AntApp, Button, Checkbox, Drawer, Dropdown, Flex, Input, Modal, Space, Spin, Table, Tag, Tooltip, Typography } from "antd";
import { DeleteOutlined, DownloadOutlined, DownOutlined, EditOutlined, EyeOutlined, LogoutOutlined, PrinterOutlined, ReloadOutlined, SafetyCertificateOutlined, SearchOutlined, UpOutlined } from "@ant-design/icons";
import type { ColumnType, ColumnsType, TableProps } from "antd/es/table";
import { isTableResourceModuleAdmin, isTableFieldFilterable, tablePermissionFieldsFor, tableResourceRegistry } from "@kdos/contracts";
import type { TablePermissionFieldDefinition, TableResourceCode } from "@kdos/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useAuditColumns } from "./audit-fields";
import { KdosAdvancedFilter, emptyFilterGroup, type AdvancedFilterGroup, type AdvancedFilterSection } from "./advanced-filter";
import type { AdvancedFilterRule } from "./advanced-filter";
import { KdosColumnMenu } from "./table-column-menu";
import { planPrint, printConfirmMessage, renderPrint, tablePrintAllowed, useTablePrintCapabilities, type TablePrintManifest } from "./table-print";
import { exportTable, tableExportAllowed, useTableExportCapabilities } from "./table-export";
import { describeTablePreferenceError, retryTablePreferenceMigration, saveTablePreference, tablePreferenceCacheScope, tablePreferenceQueryKey, tablePreferenceQueryOptions, type TableDisplayPreferences } from "./table-preferences";
import type { AdvancedFilterGroup as DetailFilterGroup } from "./advanced-filter";

type DataRecord = Record<string, any>;
/** Keep display/personal-layout keys stable while authorizing through a registered field. */
export type KdosDataColumn<RecordType> = ColumnType<RecordType> & {permissionField?:string;children?:KdosDataColumn<RecordType>[]};
function columnMetadata(definitions:TablePermissionFieldDefinition[],key:string,label:unknown,permissionField?:string){
  // Explicit mappings never fall back to a readable label when the key is invalid.
  if(permissionField!==undefined)return definitions.find(f=>f.key===permissionField);
  const exact=definitions.find(f=>f.key===key);if(exact)return exact;
  const matches=definitions.filter(f=>f.label===label);return matches.length===1?matches[0]:undefined;
}


type TableEditState = { editing: boolean; canEdit: boolean };
const KdosTableEditContext = createContext<TableEditState>({ editing: false, canEdit: false });

export function useKdosTableEditMode() {
  return useContext(KdosTableEditContext);
}

export function hasSessionResourcePermission(session: { permissions?: string[]; isSystemAdmin?: boolean; moduleAdminCodes?: string[] } | null | undefined, resource: string, action: string) {
  const permissions = session?.permissions ?? [];
  return session?.isSystemAdmin === true || permissions.includes("*")
    || isTableResourceModuleAdmin(resource,session?.moduleAdminCodes)
    || permissions.includes(`${resource}:*:${action}`);
}

export function hasResourcePermission(resource: string, action: string) {
  try {
    return hasSessionResourcePermission(JSON.parse(localStorage.getItem("sessionUser") ?? "{}"), resource, action);
  } catch {
    return false;
  }
}

export function hasFieldPermission(resource: string, field: string, action: "read" | "update") {
  try {
    const session = JSON.parse(localStorage.getItem("sessionUser") ?? "{}");
    return session.isSystemAdmin === true || session.permissions?.includes("*")
      || isTableResourceModuleAdmin(resource,session.moduleAdminCodes)
      || session.permissions?.includes(`${resource}:${field}:${action}`);
  } catch {
    return false;
  }
}

const pendingProcessReportDerivedFields = new Set(["cumulativeReportedQuantity", "remainingQuantity"]);
const pendingProcessReportNewDefaultFields = new Set(["divisionId"]);
const newRdOrderBomSummaryFields = new Set(["initialBomCompletionRate"]);
const rdBomSummaryDefaultHiddenFields = new Set(["sourceSyncStatus"]);

/**
 * 工序报工待报工视图的两个汇总字段由 API 按资源 read 权限裁剪，不配置独立字段权限。
 * 这个例外严格限定在该资源的 PENDING 视图；其他列/视图仍执行正式字段权限检查。
 */
export function hasKdosTableFieldReadPermission(resource: string, field: string, viewKey?: string) {
  /* The administrators endpoint has its own narrow list gate: system admins or module admins only.
   * Keep this exact-resource exception aligned with requireAdministratorViewer; ordinary table grants
   * (including wildcard permissions) do not authorize disclosure of the administrator roster. */
  if (resource === "administrators") {
    try {
      const session = JSON.parse(localStorage.getItem("sessionUser") ?? "{}") as { isSystemAdmin?: boolean; moduleAdminCodes?: unknown };
      return session.isSystemAdmin === true || (Array.isArray(session.moduleAdminCodes) && session.moduleAdminCodes.length > 0);
    } catch {
      return false;
    }
  }
  if (resource === "mps-process-reports" && viewKey === "PENDING" && pendingProcessReportDerivedFields.has(field)) {
    return hasResourcePermission(resource, "read");
  }
  /* The progress status is derived only from demand and verified net inbound; access follows both source fields. */
  if (resource === "mps-division-order-progress" && field === "productionStatus") {
    return hasFieldPermission(resource, "orderQuantity", "read") && hasFieldPermission(resource, "inboundQuantity", "read");
  }
  if ((resource === "extra-logistics-approval-tasks" || resource === "extra-logistics-archive-copies") && !hasResourcePermission(resource,"read")) {
    try { const session=JSON.parse(localStorage.getItem("sessionUser")??"{}");return Boolean(session.sub)&&tablePermissionFieldsFor(resource).some(definition=>definition.key===field); } catch { return false; }
  }
  return hasFieldPermission(resource, field, "read");
}

const registeredTableResources = new Set<string>(tableResourceRegistry.map((resource) => resource.code));
const emptyHeaderRules: AdvancedFilterRule[] = [];
export const kdosPageSizeOptions = [50, 100, 200, 500, 1000] as const;
export const kdosDefaultPageSize = 100;

type KdosResizableHeaderProps = HTMLAttributes<HTMLTableCellElement> & {
  "data-kdos-resizable"?: "true";
  "data-kdos-column-key"?: string;
  "data-kdos-column-width"?: number;
  "data-kdos-column-min-width"?: number;
};

type KdosResizeStart = (event: ReactMouseEvent<HTMLSpanElement>, key: string, width: number, minWidth: number) => void;

function KdosResizableHeaderCell({ onResizeStart, children, ...rawProps }: KdosResizableHeaderProps & { onResizeStart: KdosResizeStart }) {
  const { "data-kdos-resizable": resizable, "data-kdos-column-key": key, "data-kdos-column-width": width, "data-kdos-column-min-width": minWidth, style, ...props } = rawProps;
  if (resizable !== "true" || !key) return <th {...props} style={style}>{children}</th>;
  return <th {...props} data-kdos-resizable="true" data-kdos-column-key={key} data-kdos-column-width={width} data-kdos-column-min-width={minWidth} style={{ ...style, position: style?.position ?? "relative" }}>
    {children}
    <span
      className="kdos-table-column-resizer"
      data-testid={`kdos-column-resizer-${key}`}
      role="separator"
      aria-label={`调整${key}列宽`}
      title="拖动调整列宽"
      onMouseDown={(event) => onResizeStart(event, key, Number(width), Number(minWidth))}
    />
  </th>;
}

function sessionPreferenceScope() {
  try {
    const session = JSON.parse(localStorage.getItem("sessionUser") ?? "{}") as { sub?: unknown; tenantId?: unknown; tenantCode?: unknown };
    return {
      tenantKey: String(session.tenantId ?? session.tenantCode ?? "KAINAN"),
      userKey: String(session.sub ?? "anonymous")
    };
  } catch {
    return { tenantKey: "KAINAN", userKey: "anonymous" };
  }
}

function preferenceStorageKey(prefix: string, tenantKey: string, userKey: string, resource: string, viewKey?: string) {
  const view = viewKey ? `${resource}:${viewKey}` : resource;
  return `${prefix}:${encodeURIComponent(tenantKey)}:${encodeURIComponent(userKey)}:${encodeURIComponent(view)}`;
}

function legacyPreferenceStorageKey(prefix: string, userKey: string, resource: string, viewKey?: string) {
  const view = viewKey ? `${resource}:${viewKey}` : resource;
  return `${prefix}:${userKey}:${view}`;
}

function numericWidth(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function platformColumnMinWidth(field?: TablePermissionFieldDefinition) {
  switch (field?.type) {
    case "boolean": return 72;
    case "number": return 76;
    case "date": return 96;
    case "datetime": return 128;
    case "dictionary": return 96;
    case "member": return 112;
    case "department": return 128;
    case "attachment": return 112;
    case "structured": return 140;
    default: return 96;
  }
}

function platformColumnDefaultWidth(field?: TablePermissionFieldDefinition, label?: string) {
  switch (field?.type) {
    case "boolean": return 82;
    case "number": return 88;
    case "date": return 112;
    case "datetime": return 150;
    case "dictionary": return 100;
    case "member": return 130;
    case "department": return 150;
    case "attachment": return 120;
    case "structured": return 180;
    default: return Math.max(120, Math.min(220, (label?.length ?? 4) * 16 + 40));
  }
}

export function shouldResetServerTablePage(action: "paginate" | "sort" | "filter") {
  return action === "sort" || action === "filter";
}

export function canManageTablePermissions(resource?: string) {
  try {
    const session = JSON.parse(localStorage.getItem("sessionUser") ?? "{}");
    if (session.isSystemAdmin === true || session.permissions?.includes("*")) return true;
    return resource?isTableResourceModuleAdmin(resource,session.moduleAdminCodes):false;
  } catch {
    return false;
  }
}

export function TablePermissionButton({ resource, label = "权限管理" }: { resource: string; label?: string }) {
  if (!registeredTableResources.has(resource) || !canManageTablePermissions(resource)) return null;
  const currentPath = `${window.location.pathname}${window.location.search}`;
  const href = `/permissions/${encodeURIComponent(resource)}?from=${encodeURIComponent(currentPath)}`;
  return <Button href={href} icon={<SafetyCertificateOutlined />}>{label}</Button>;
}

export const kdosSystemFieldDefinitions = [
  { key: "createdBy", label: "创建人", width: 150 },
  { key: "createdAt", label: "创建时间", width: 175 },
  { key: "updatedBy", label: "更新人", width: 150 },
  { key: "updatedAt", label: "更新时间", width: 175 },
] as const;

function columnKey<RecordType>(column: ColumnType<RecordType>) {
  if (column.key != null) return String(column.key);
  if (Array.isArray(column.dataIndex)) return column.dataIndex.join(".");
  return column.dataIndex == null ? "" : String(column.dataIndex);
}

function valueAt(row: DataRecord, path: string) {
  return path.split(".").reduce<unknown>((value, key) => value && typeof value === "object" ? (value as DataRecord)[key] : undefined, row);
}

function comparable(value: unknown) {
  if (value == null) return "";
  if (typeof value === "number") return value;
  return String(value).toLocaleLowerCase();
}

function decorate<RecordType extends DataRecord>(columns: ColumnsType<RecordType>, menuMode: boolean): ColumnsType<RecordType> {
  return columns.map((raw) => {
    const column = raw as ColumnType<RecordType> & { children?: ColumnsType<RecordType> };
    if (column.children?.length) return { ...column, children: decorate(column.children, menuMode) };
    const key = columnKey(column);
    return {
      ...column,
      key: column.key ?? key,
      sorter: menuMode ? undefined : column.sorter ?? (key ? ((left: RecordType, right: RecordType) => {
        const a = comparable(valueAt(left, key)); const b = comparable(valueAt(right, key));
        return typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "zh-CN", { numeric: true });
      }) : undefined),
      sortOrder: menuMode ? undefined : column.sortOrder,
      showSorterTooltip: false
    };
  });
}

function flatten<RecordType>(columns: ColumnsType<RecordType>): Array<{ key: string; label: string;permissionField?:string }> {
  return columns.flatMap((raw) => {
    const column = raw as KdosDataColumn<RecordType>;
    if (column.children?.length) return flatten(column.children);
    const key = columnKey(column);
    return key && !key.startsWith("__") ? [{ key, label: typeof column.title === "string" ? column.title : key,permissionField:column.permissionField }] : [];
  });
}

function filterGroupHasRules(group?: AdvancedFilterGroup | null): boolean {
  return Boolean(group && (group.rules.length > 0 || group.groups?.some(filterGroupHasRules)));
}

/** Export leaves of the final visible/fixed column tree in screen order. */
export function displayedExportKeys<RecordType>(columns: ColumnsType<RecordType>): string[] {
  const keys = columns.flatMap(raw => {
    const column = raw as ColumnType<RecordType> & { children?: ColumnsType<RecordType>; exportFieldKey?: string };
    if (column.children?.length) return displayedExportKeys(column.children);
    const key = column.exportFieldKey ?? columnKey(column);
    return key && !key.startsWith("__") ? [key] : [];
  });
  return [...new Set(keys)];
}

function filterColumns<RecordType>(columns: ColumnsType<RecordType>, visible: Set<string>): ColumnsType<RecordType> {
  return columns.flatMap((raw) => {
    const column = raw as ColumnType<RecordType> & { children?: ColumnsType<RecordType> };
    if (column.children?.length) {
      const children = filterColumns(column.children, visible);
      return children.length ? [{ ...column, children }] : [];
    }
    const key = columnKey(column);
    return !key || key.startsWith("__") || visible.has(key) ? [column] : [];
  });
}

function orderColumns<RecordType>(columns: ColumnsType<RecordType>, orderedKeys: string[]): ColumnsType<RecordType> {
  const rank = new Map(orderedKeys.map((key, index) => [key, index]));
  const indexOf = (column: ColumnType<RecordType> & { children?: ColumnsType<RecordType> }): number => {
    if (column.children?.length) {
      const childRank = Math.min(...column.children.map((child) => indexOf(child as ColumnType<RecordType> & { children?: ColumnsType<RecordType> })));
      return childRank;
    }
    return rank.get(columnKey(column)) ?? Number.MAX_SAFE_INTEGER;
  };
  const sorted = [...columns].sort((left, right) => indexOf(left as ColumnType<RecordType> & { children?: ColumnsType<RecordType> }) - indexOf(right as ColumnType<RecordType> & { children?: ColumnsType<RecordType> }));
  const hasCanonicalGroupOrder = (column: (typeof columns)[number]) => Number.isFinite((column as ColumnType<RecordType> & { kdosGroupOrder?: number }).kdosGroupOrder);
  const groupSlotsBeforeFirst = columns.slice(0, columns.findIndex(hasCanonicalGroupOrder)).filter((column) => !hasCanonicalGroupOrder(column)).length;
  const canonicalGroups = columns.filter(hasCanonicalGroupOrder).sort((left, right) =>
    (left as ColumnType<RecordType> & { kdosGroupOrder: number }).kdosGroupOrder - (right as ColumnType<RecordType> & { kdosGroupOrder: number }).kdosGroupOrder);
  if (!canonicalGroups.length) return sorted;
  const ungrouped = sorted.filter((column) => !hasCanonicalGroupOrder(column));
  const insertion = Math.min(groupSlotsBeforeFirst, ungrouped.length);
  return [...ungrouped.slice(0, insertion), ...canonicalGroups, ...ungrouped.slice(insertion)];
}

/**
 * Ant Table 的 fixed 列必须在最终列模型两端连续排列。业务页提供的列还会在公共层追加审计列、
 * 应用个人视图和用户冻结，因此只能在所有 augmentation 完成后做一次稳定分组。
 * 分组内保持调用方原始顺序；分组列的 children 同样遵守该规则，但不拆散业务分组表头。
 */
export function orderKdosFixedColumns<RecordType>(columns: ColumnsType<RecordType>): ColumnsType<RecordType> {
  const left: ColumnsType<RecordType> = [];
  const normal: ColumnsType<RecordType> = [];
  const right: ColumnsType<RecordType> = [];
  for (const raw of columns) {
    const column = raw as ColumnType<RecordType> & { children?: ColumnsType<RecordType> };
    const next = column.children?.length ? { ...column, children: orderKdosFixedColumns(column.children) } : column;
    if (column.fixed === "right") right.push(next);
    else if (column.fixed === "left" || column.fixed === true) left.push(next);
    else normal.push(next);
  }
  return [...left, ...normal, ...right];
}

export type KdosFilterField = { key: string; label: string };

/* KN-FILTER-002：工具栏只保留快速搜索（Excel“查找”语义）。旧“筛选”抽屉（legacy Record<string,string>）已删除。 */
export function KdosTableQuickSearch({ search, onSearchChange, searchPlaceholder = "搜索当前表格" }: {
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;

}) {
  return <Input allowClear prefix={<SearchOutlined />} value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder={searchPlaceholder} style={{ width: 280 }} />;
}

export type KdosDataTableProps<RecordType extends DataRecord> = Omit<TableProps<RecordType>, "columns" | "dataSource"> & {
  exportFilename?: () => string;
  /** Allocation-only export workflow with explicit range, field picker and stable data_id. */
  exportWorkflow?: "STANDARD" | "RANGE_FIELDS_WITH_DATA_ID";
  resource: string;
  columns: KdosDataColumn<RecordType>[];
  dataSource?: readonly RecordType[];
  /** Visual density; standard business tables use compact by default, special views may opt into default. */
  density?: KdosTableDensity;
  systemFields?: boolean;
  toolbar?: ReactNode;
  /** Customize the platform permission caption without changing its authorization. */
  permissionButtonLabel?: string;
  searchPlaceholder?: string;
  /** Pages with an existing search control share its value with list/export/print. */
  searchValue?: string;
  onSearchValueChange?: (value: string) => void;
  /** Hide quick search for reports whose complete conditions live in the advanced panel. */
  quickSearch?: boolean;
  advancedFilterSection?: AdvancedFilterSection;
  /** AND report conditions into platform export/print; the page query builder supplies the same context for rows. */
  contextFilterGroup?: AdvancedFilterGroup;
  shellClassName?: string;
  /** Minimal read-only list without search, filter or field-view controls. */
  simple?: boolean;
  /** Tables always start in browse mode. When enabled, authorized users can explicitly enter edit mode. */
  editable?: boolean;
  /** Optional view discriminator so different views of one resource keep separate column and page-size preferences. */
  viewKey?: string;
  /** Default visibility for users without a saved layout; users can reveal these fields. */
  defaultHiddenFields?: readonly string[];
  /** Newly released default columns join a saved layout unless the user has already set their visibility. */
  newDefaultVisibleFields?: readonly string[];
  /** Optional first-open server sort for reports; user-selected table sorting takes precedence. */
  initialSort?: { field: string; order: "asc" | "desc" };
  /** Optional narrower set of columns eligible for advanced filtering; full field metadata still governs display and permissions. */
  advancedFilterFields?: TablePermissionFieldDefinition[];
  /** 正式字段 metadata：提供后启用类型化高级筛选（操作符与值控件全部由 metadata 决定）。 */
  filterFields?: TablePermissionFieldDefinition[];
  /** KN-FILTER-001：页面自带列表接口时，把已应用的 FilterGroup 交给页面自行下发到后端。 */
  onFilterGroupChange?: (group: AdvancedFilterGroup) => void;
  /** KN-PRINT-001：打印用的页面业务上下文（部门/状态/角色/视图），后端会强制 AND 到打印查询。 */
  printContext?: Record<string, unknown>;
  /** Standard record selection is enabled by default for registered business tables. */
  selectable?: boolean;
  /** Optional actions that consume the table's stable, cross-page selection. */
  selectionActions?: (selection: KdosTableSelection<RecordType>) => ReactNode;
  /** Actions that need the current filter/view snapshot and may be available with no selection. */
  toolbarActions?: (selection: KdosTableSelection<RecordType>) => ReactNode;
  /** Optional per-row business actions; callers must gate visibility by permission and APIs must recheck authorization. */
  rowActions?: (record: RecordType) => ReactNode;
  /** Standard destructive action: select records, use the top toolbar, confirm, then call formal application APIs. */
  deleteAction?: KdosTableDeleteAction<RecordType>;
  /** Called on a business row double click; the context is the applied server query and visual page position. */
  onRecordDoubleClick?: (record: RecordType, context: KdosRecordDoubleClickContext) => void;
  /** Explicit exception for embedded/fixed-viewport tables that need their own vertical scroll area. */
  internalVerticalScroll?: boolean;
  /** Server-backed paging/search/filtering for ERP-sized tables. */
  serverData?: {
    /** Reset paging when an external report filter changes, preserving table preferences. */
    resetKey?: string;
    total: number;
    onQueryChange: (query: { page: number; pageSize: number; search: string; filters: Record<string, string>; filterGroup?: AdvancedFilterGroup; sortField?: string; sortOrder?: "asc" | "desc" }) => void;
  };
};

export type KdosRecordDoubleClickContext = {
  page: number;
  pageSize: number;
  rowIndex: number;
  total: number;
  search: string;
  filters: Record<string, string>;
  filterGroup: DetailFilterGroup;
  sortField?: string;
  sortOrder?: "asc" | "desc";
};

export type KdosTableDensity = "default" | "compact";

export type KdosTableSelection<RecordType extends DataRecord> = {
  selectedRowKeys: Key[];
  selectedRows: RecordType[];
  total: number;
  editing: boolean;
  canEdit: boolean;
  clearSelection: () => void;
  replaceSelection: (rows: RecordType[]) => void;
  query: { search: string; filterGroup: AdvancedFilterGroup; sortField?: string; sortOrder?: "asc" | "desc"; context?: Record<string, unknown> };
};

export type KdosTableDeleteFailure = { key: Key; reason: string };

export type KdosTableDeleteResult = {
  /** Stable keys successfully deleted. Omit when every requested record succeeded. */
  deletedKeys?: Key[];
  failures?: KdosTableDeleteFailure[];
  message?: string;
  feedback?: "success" | "warning";
};

export type KdosTableDeleteAction<RecordType extends DataRecord> = {
  /** Must come from the current resource's server-authorized delete operation state. */
  permitted: boolean;
  canDelete?: (row: RecordType) => boolean;
  onDelete: (rows: RecordType[]) => Promise<void | KdosTableDeleteResult>;
  label?: string;
  confirmTitle?: (count: number, rows: RecordType[]) => ReactNode;
  confirmContent?: ReactNode;
};

/**
 * Compatibility path for resources that only expose a formal single-record delete command.
 * Every row still passes through its Application Service/API; partial failures are explicit.
 */
export async function deleteTableRowsSequentially<RecordType extends DataRecord>(
  rows: RecordType[],
  rowKey: (row: RecordType) => Key,
  deleteOne: (row: RecordType) => Promise<void>
): Promise<KdosTableDeleteResult> {
  const deletedKeys: Key[] = [];
  const failures: KdosTableDeleteFailure[] = [];
  for (const row of rows) {
    const key = rowKey(row);
    try {
      await deleteOne(row);
      deletedKeys.push(key);
    } catch (error) {
      failures.push({ key, reason: error instanceof Error ? error.message : "删除失败" });
    }
  }
  return { deletedKeys, failures };
}

function recordKey<RecordType extends DataRecord>(row: RecordType, rowKey: TableProps<RecordType>["rowKey"]): Key {
  if (typeof rowKey === "function") return rowKey(row);
  return row[String(rowKey ?? "id")] as Key;
}

export function KdosDataTable<RecordType extends DataRecord>({
  resource, columns, dataSource, systemFields = true, toolbar, permissionButtonLabel, searchPlaceholder = "搜索当前表格", searchValue, onSearchValueChange, shellClassName, className, density = "compact", editable = false, simple = false, viewKey, exportFilename, exportWorkflow = "STANDARD",
  advancedFilterFields, initialSort, defaultHiddenFields, newDefaultVisibleFields,
  filterFields, onFilterGroupChange, printContext, quickSearch = true, advancedFilterSection, contextFilterGroup, selectable, selectionActions, toolbarActions, deleteAction, rowActions, onRecordDoubleClick,
  internalVerticalScroll = false,
  pagination, scroll, serverData, ...tableProps
}: KdosDataTableProps<RecordType>) {
  /*
   * KN-FILTER-001：字段 metadata 默认取契约中的正式定义（所有 44 个 resource 都有）。
   * 页面无需逐个传 filterFields；特殊视图（例如主计划 PENDING）可以显式覆盖。
   */
  const resolvedFilterFields = filterFields ?? tablePermissionFieldsFor(resource as TableResourceCode);
  const systemAuditColumns = useAuditColumns() as ColumnsType<RecordType>;
  const { tenantKey, userKey } = sessionPreferenceScope();
  const queryClient = useQueryClient();
  const displayPreferenceKey = tablePreferenceQueryKey(resource, viewKey, "DISPLAY");
  const displayPreference = useQuery({
    ...tablePreferenceQueryOptions<TableDisplayPreferences>(resource, viewKey, "DISPLAY"),
    enabled: !simple
  });
  const preferenceIssue = displayPreference.data?.migrationError
    ?? (displayPreference.isError ? describeTablePreferenceError(displayPreference.error) : undefined);
  const reloadDisplaySettings = () => {
    retryTablePreferenceMigration(resource, viewKey, "DISPLAY");
    void displayPreference.refetch();
  };
  const pageSizeStorageKey = preferenceStorageKey("kdos-form-page-size", tenantKey, userKey, resource, viewKey);
  const legacyPageSizeStorageKey = legacyPreferenceStorageKey("kdos-form-page-size", userKey, resource, viewKey);
  const [localSearch, setLocalSearch] = useState("");
  const search = searchValue ?? localSearch;
  const setSearch = onSearchValueChange ?? setLocalSearch;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [sortField, setSortField] = useState(initialSort?.field ?? "");
  const [sortOrder, setSortOrder] = useState<"ascend" | "descend" | undefined>(initialSort?.order === "desc" ? "descend" : initialSort?.order === "asc" ? "ascend" : undefined);
  /* 类型化高级筛选：草稿在面板内维护，只有点击“筛选/清空”才写入 applied 并触发服务端查询。 */
  const [filterGroup, setFilterGroup] = useState<AdvancedFilterGroup>(emptyFilterGroup());
  const [headerFilters, setHeaderFilters] = useState<Record<string, AdvancedFilterRule[]>>({});
  const headerGroup = useMemo<AdvancedFilterGroup>(() => ({ logic: "AND", rules: [], groups: Object.values(headerFilters)
    .filter((rules) => rules.length).map((rules) => ({ logic: "OR", rules })) }), [headerFilters]);
  const tableFilterGroup = useMemo<AdvancedFilterGroup>(() => headerGroup.groups?.length
    ? { logic: "AND", rules: [], groups: [filterGroup, headerGroup] } : filterGroup, [filterGroup, headerGroup]);
  const effectiveFilterGroup = useMemo<AdvancedFilterGroup>(() => contextFilterGroup
    ? { logic: "AND", rules: [], groups: [tableFilterGroup, contextFilterGroup] } : tableFilterGroup, [tableFilterGroup, contextFilterGroup]);
  const headerFilterCount = Object.values(headerFilters).filter((rules) => rules.length).length;
  /* KN-FILTER-001 capability：只有已接入平台筛选的资源才显示正式高级筛选，避免“可填写但服务端忽略”。 */
  const filterCapabilities = useQuery({
    queryKey: ["table-filter-resources"],
    queryFn: () => api<Array<{ code: string; filterableFields: string[] }>>("/table-filters/resources"),
    staleTime: 300_000,
    enabled: Boolean(resolvedFilterFields?.length) && !simple
  });
  const registeredFilterCodes = Array.isArray(filterCapabilities.data) ? filterCapabilities.data : [];
  const typedFilteringSupported = Boolean(resolvedFilterFields?.length) && registeredFilterCodes.some((entry: { code: string }) => entry.code === resource);
  /* 只有真正可筛选（filterable 且类型支持操作符）的字段才进入高级筛选，structure/attachment 等不会出现假筛选项。 */
  const supportedFilterFields = typedFilteringSupported ? (advancedFilterFields ?? resolvedFilterFields).filter((field) => isTableFieldFilterable(field)) : undefined;
  const [selectedRowKeys, setSelectedRowKeys] = useState<Key[]>([]);
  /* KN-PRINT-001：统一打印入口（能力 + batch_print 权限由后端给出，前端只控制显示）。 */
  const { message: printMessage } = AntApp.useApp();
  const { message: exportMessage, modal: exportModal } = AntApp.useApp();
  const { message: deleteMessage, modal: deleteModal } = AntApp.useApp();
  const [printing, setPrinting] = useState(false);
  const printCapabilities = useTablePrintCapabilities();
  const printingSupported = tablePrintAllowed(printCapabilities.data, resource);
  const exportCapabilities = useTableExportCapabilities();
  const exportingSupported = tableExportAllowed(exportCapabilities.data, resource);
  const [exporting, setExporting] = useState(false);
  const [pendingExport, setPendingExport] = useState<{ rangeType: "FILTERED" | "SELECTED" | "ALL"; selectedIds?: string[] } | null>(null);
  const [exportFieldKeys, setExportFieldKeys] = useState<string[]>([]);
  const [includeDataId, setIncludeDataId] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [pendingPrint, setPendingPrint] = useState<{ manifest: TablePrintManifest; rangeType: "FILTERED" | "SELECTED"; selectedIds?: string[] } | null>(null);
  /* KN-PRINT-001：单一主打印入口——有选中记录就是「打印已选（N）」（SELECTED 优先），否则「打印筛选结果」。 */
  const selectedCount = selectedRowKeys.length;
  const printRangeType: "FILTERED" | "SELECTED" = selectedCount > 0 ? "SELECTED" : "FILTERED";
  const printRequest = (rangeType: "FILTERED" | "SELECTED", selectedIds?: string[]) => ({
    resource,
    rangeType,
    search,
    filterGroup: effectiveFilterGroup,
    sortField: sortField || undefined,
    sortOrder: (sortOrder === "descend" ? "desc" : sortOrder === "ascend" ? "asc" : undefined) as "asc" | "desc" | undefined,
    context: printContext ?? {},
    selectedIds: rangeType === "SELECTED" ? selectedIds : undefined,
    viewKey
  });
  /** 打印筛选结果 / 打印已选：先 count（不加载数据）→ 需要时确认 → 生成 Print DTO → 打开打印预览。 */
  const runPrint = async () => {
    if (printing) return;
    const rangeType = printRangeType;
    const selectedIds = rangeType === "SELECTED" ? selectedRowKeys.map(String) : undefined;
    setPrinting(true);
    try {
      const { manifest, requiresConfirm } = await planPrint(printRequest(rangeType, selectedIds));
      if (manifest.total === 0) {
        printMessage.info(rangeType === "SELECTED" ? "当前选中记录已无可打印数据。" : "当前没有可打印数据。");
        return;
      }
      if (requiresConfirm) { setPendingPrint({ manifest, rangeType, selectedIds }); return; }
      await renderPrint(printRequest(rangeType, selectedIds));
    } catch (error) {
      printMessage.error(error instanceof Error ? error.message : "打印失败，请稍后重试");
    } finally {
      setPrinting(false);
    }
  };
  const confirmPrint = async () => {
    if (!pendingPrint) return;
    const { rangeType, selectedIds } = pendingPrint;
    setPendingPrint(null);
    setPrinting(true);
    try {
      await renderPrint(printRequest(rangeType, selectedIds));
    } catch (error) {
      printMessage.error(error instanceof Error ? error.message : "打印失败，请稍后重试");
    } finally {
      setPrinting(false);
    }
  };
  const openExportFields = (rangeType: "FILTERED" | "SELECTED" | "ALL", selectedIds?: string[]) => {
    const allowed = new Set(availableFieldKeys);
    setExportFieldKeys(displayedExportKeys(renderedColumns).filter(key => allowed.has(key)));
    setIncludeDataId(true);
    setPendingExport({ rangeType, ...(selectedIds?.length ? { selectedIds } : {}) });
  };
  const basePlanExport = resource === "mps-base-plans";
  const exportInFlight = useRef(false);
  const runExport = () => {
    if (exporting || exportInFlight.current) return;
    const selectedIds = [...new Set(selectedRowKeys.map(String))];
    if (basePlanExport && selectedIds.length > 5000) {
      exportMessage.error("一次最多导出 5000 条，请减少勾选后重试");
      return;
    }
    const rangeType = selectedIds.length ? "SELECTED" as const : "FILTERED" as const;
    if (exportWorkflow === "RANGE_FIELDS_WITH_DATA_ID") {
      openExportFields(rangeType, selectedIds);
      return;
    }
    const request = { resource, rangeType, ...(rangeType === "SELECTED" ? { selectedIds } : {}),
      search, filterGroup: effectiveFilterGroup, sortField: sortField || undefined,
      sortOrder: sortOrder === "descend" ? "desc" as const : sortOrder === "ascend" ? "asc" as const : undefined,
      context: basePlanExport && rangeType === "FILTERED" ? { ...printContext, filters } : printContext, columnKeys: displayedExportKeys(renderedColumns),
      filename: exportFilename?.() ?? (basePlanExport ? "事业部基础计划表.xlsx" : undefined) };
    const submitExport = async () => {
      if (exportInFlight.current) return;
      exportInFlight.current = true;
      setExporting(true);
      try {
        await exportTable(request);
        const scope = rangeType === "SELECTED" ? `已选 ${selectedIds.length} 条记录` : "当前筛选结果";
        exportMessage.success(basePlanExport ? `已开始下载${scope}。有更新权限的记录可修改后通过「导入」预览。`
          : rangeType === "SELECTED" ? `已选 ${selectedIds.length} 条记录导出已开始` : "当前视图导出已开始");
      } catch (error) {
        const detail = error instanceof Error ? error.message : "导出失败，请稍后重试";
        exportMessage.error(basePlanExport && ((error as { status?: number })?.status === 504 || /504|timeout|超时/i.test(detail)) ? (rangeType === "SELECTED" ? "导出超时，请减少勾选后重试" : "导出超时，请缩小筛选范围后重试") : detail);
      } finally {
        exportInFlight.current = false;
        setExporting(false);
      }
    };
    if (rangeType === "SELECTED") {
      exportModal.confirm({
        title: "确认导出已选记录",
        content: `本次仅导出已选中的 ${selectedIds.length} 条记录；当前筛选结果中的未选记录不会导出。`,
        okText: `导出已选（${selectedIds.length}）`, cancelText: "取消", onOk: submitExport
      });
      return;
    }
    void submitExport();
  };
  const submitPickedExport = async () => {
    if (!pendingExport || exporting) return;
    if (!exportFieldKeys.length) { exportMessage.error("请至少选择一个业务字段"); return; }
    const range = pendingExport;
    setExporting(true);
    try {
      await exportTable({
        resource, rangeType: range.rangeType,
        ...(range.rangeType === "SELECTED" ? { selectedIds: range.selectedIds ?? [] } : {}),
        ...(range.rangeType === "FILTERED" ? { search, filterGroup: effectiveFilterGroup } : {}),
        sortField: sortField || undefined,
        sortOrder: sortOrder === "descend" ? "desc" : sortOrder === "ascend" ? "asc" : undefined,
        context: printContext, columnKeys: exportFieldKeys, includeDataId,
        filename: exportFilename?.()
      });
      exportMessage.success(range.rangeType === "SELECTED" ? `已选 ${range.selectedIds?.length ?? 0} 条记录导出完成`
        : range.rangeType === "ALL" ? "全部有权数据导出完成" : "筛选后的数据导出完成");
      setPendingExport(null);
    } catch (error) {
      exportMessage.error(error instanceof Error ? error.message : "导出失败，请稍后重试");
    } finally { setExporting(false); }
  };
  const selectedRecords = useRef(new Map<Key, RecordType>());
  const serverMode = Boolean(serverData);
  const requestedPagination = pagination && typeof pagination === "object" ? pagination : undefined;
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => {
    const saved = Number(localStorage.getItem(pageSizeStorageKey) ?? localStorage.getItem(legacyPageSizeStorageKey));
    const requested = Number(requestedPagination?.pageSize);
    return kdosPageSizeOptions.includes(saved as (typeof kdosPageSizeOptions)[number])
      ? saved
      : kdosPageSizeOptions.includes(requested as (typeof kdosPageSizeOptions)[number]) ? requested : kdosDefaultPageSize;
  });
  const canEdit = editable && hasResourcePermission(resource, "update");
  useEffect(() => {
    setEditing(false); setCurrentPage(1); setSortField(initialSort?.field ?? "");
    setSortOrder(initialSort?.order === "desc" ? "descend" : initialSort?.order === "asc" ? "ascend" : undefined);
    setSelectedRowKeys([]); selectedRecords.current.clear();
  }, [resource, viewKey, initialSort?.field, initialSort?.order]);
  const contextFilterKey = JSON.stringify(contextFilterGroup ?? emptyFilterGroup());
  useEffect(() => { setCurrentPage(1); }, [filters, search, tableFilterGroup, contextFilterKey, serverData?.resetKey]);
  useEffect(() => { setFilterGroup(emptyFilterGroup()); setHeaderFilters({}); }, [resource, viewKey]);
  const filterGroupCallback = useRef(onFilterGroupChange);
  useEffect(() => { filterGroupCallback.current = onFilterGroupChange; }, [onFilterGroupChange]);
  useEffect(() => { filterGroupCallback.current?.(effectiveFilterGroup); }, [effectiveFilterGroup]);
  const allColumns = useMemo(() => {
    const business = decorate(columns, !simple);
    if (!systemFields) return business;
    const systemKeys = new Set(kdosSystemFieldDefinitions.map((field) => field.key as string));
    const withoutClientAuditColumns = business.filter((column) => !systemKeys.has(columnKey(column)));
    return [...withoutClientAuditColumns, ...systemAuditColumns] as ColumnsType<RecordType>;
  }, [columns, simple, systemFields, systemAuditColumns]);
  const fields = useMemo(() => flatten(allColumns), [allColumns]);
  const fieldPermissionSignature = (() => {
    try {
      const session = JSON.parse(localStorage.getItem("sessionUser") ?? "{}");
      return JSON.stringify([session.permissions ?? [], session.isSystemAdmin === true, session.moduleAdminCodes ?? []]);
    } catch { return ""; }
  })();
  const availableFieldKeys = useMemo(() => fields.map((field) => {
    const metadata = columnMetadata(resolvedFilterFields,field.key,field.label,field.permissionField);
    return metadata && hasKdosTableFieldReadPermission(resource, metadata.key, viewKey) ? field.key : null;
  }).filter((key): key is string => key !== null), [fields, resolvedFilterFields, resource, viewKey, fieldPermissionSignature]); // eslint-disable-line react-hooks/exhaustive-deps -- sessionUser permission changes must invalidate this memo.
  const availableFieldSignature = JSON.stringify(availableFieldKeys);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const columnWidthsRef = useRef(columnWidths);
  const [visibleKeys, setVisibleKeys] = useState<string[]>([]);
  const [orderedKeys, setOrderedKeys] = useState<string[]>([]);
  const [pinnedKeys, setPinnedKeys] = useState<string[]>([]);
  const preferenceIdentity = `${tenantKey}:${userKey}:${resource}:${viewKey ?? ""}`;
  const [loadedPreferenceIdentity, setLoadedPreferenceIdentity] = useState("");
  const preferenceLoaded = simple || loadedPreferenceIdentity === preferenceIdentity;
  const [preferenceDirty, setPreferenceDirty] = useState(false);
  const [preferenceSaving, setPreferenceSaving] = useState(false);
  const { message: tableMessage } = AntApp.useApp();
  const appliedPreferenceIdentity = useRef("");
  useEffect(() => {
    if (simple) return;
    if (displayPreference.isLoading) return;
    const allowed = new Set(JSON.parse(availableFieldSignature) as string[]);
    const saved = displayPreference.data?.config;
    /* Background failures/refetches must not discard a usable layout or an unsaved draft.
       Permission changes still remove revoked keys immediately. */
    if (appliedPreferenceIdentity.current === preferenceIdentity && (preferenceDirty || displayPreference.isError)) {
      const clip = (keys: string[]) => { const next = keys.filter(key => allowed.has(key)); return next.length === keys.length ? keys : next; };
      setVisibleKeys(clip); setOrderedKeys(clip); setPinnedKeys(clip);
      setColumnWidths(current => Object.keys(current).every(key => allowed.has(key)) ? current : Object.fromEntries(Object.entries(current).filter(([key]) => allowed.has(key))));
      return;
    }
    const savedOrdered = Array.isArray(saved?.orderedFieldKeys) ? saved.orderedFieldKeys.filter((key): key is string => typeof key === "string") : [];
    const savedVisible = Array.isArray(saved?.visibleFieldKeys) ? [...new Set(saved.visibleFieldKeys.filter((key): key is string => typeof key === "string"))] : null;
    const ordered = savedOrdered.filter((key) => allowed.has(key));
    const mergedOrder = [...ordered, ...[...allowed].filter((key) => !ordered.includes(key))];
    /* Existing PENDING layouts predate divisionId. Surface this newly available context first,
     * while an explicitly stored key still preserves a user's order or hidden choice. */
    if (resource === "mps-process-reports" && viewKey === "PENDING") {
      for (const key of pendingProcessReportNewDefaultFields) {
        if (allowed.has(key) && !savedOrdered.includes(key)) {
          const index = mergedOrder.indexOf(key);
          if (index >= 0) mergedOrder.splice(index, 1);
          mergedOrder.unshift(key);
        }
      }
    }
    const isRdBomSummary = resource === "rd-order-bom-report" && ["rd-bom-orders", "rd-bom-divisions"].includes(viewKey ?? "");
    const visible = savedVisible
      ? [...new Set(savedVisible.filter((key) => allowed.has(key)))]
      : [...allowed].filter((key) => (!isRdBomSummary || !rdBomSummaryDefaultHiddenFields.has(key)) && !defaultHiddenFields?.includes(key));
    if (savedVisible) {
      for (const key of newDefaultVisibleFields ?? []) {
        if (allowed.has(key) && !savedOrdered.includes(key) && !visible.includes(key)) visible.push(key);
      }
    }
    if (resource === "mps-process-reports" && viewKey === "PENDING" && savedVisible) {
      /*
       * Older layouts were saved while these derived fields were unavailable to the field selector.
       * Such keys are absent from both arrays. A key present in order but absent from visibility is
       * an explicit user hide and remains hidden. Newly available context fields are handled separately.
       */
      for (const key of pendingProcessReportDerivedFields) {
        if (allowed.has(key) && !savedOrdered.includes(key) && !savedVisible.includes(key)) visible.push(key);
      }
      for (const key of pendingProcessReportNewDefaultFields) {
        if (allowed.has(key) && !savedOrdered.includes(key) && !savedVisible.includes(key)) visible.unshift(key);
      }
    }
    if (resource === "rd-order-bom-report" && viewKey === "rd-bom-orders" && savedVisible) {
      /* Newly added summary metrics join existing layouts unless the user explicitly saved them hidden. */
      for (const key of newRdOrderBomSummaryFields) {
        if (allowed.has(key) && !savedOrdered.includes(key) && !savedVisible.includes(key)) visible.push(key);
      }
    }
    if (resource === "rd-order-bom-report" && viewKey === "rd-bom-detail" && savedVisible
      && allowed.has("pmcRequiredDate") && !savedOrdered.includes("pmcRequiredDate") && !savedVisible.includes("pmcRequiredDate")) {
      /* A newly introduced maintenance field joins legacy layouts; a key in saved order but
         absent from saved visibility remains an explicit user hide. */
      visible.push("pmcRequiredDate");
    }
    const widths = saved?.columnWidths && typeof saved.columnWidths === "object" && !Array.isArray(saved.columnWidths)
      ? Object.fromEntries(Object.entries(saved.columnWidths).filter(([key, value]) => allowed.has(key) && typeof value === "number" && Number.isFinite(value) && value >= 40 && value <= 2000)) as Record<string, number>
      : {};
    setVisibleKeys(visible); setOrderedKeys(mergedOrder); setColumnWidths(widths);
    columnWidthsRef.current = widths;
    const pinned = (Array.isArray(saved?.pinnedFieldKeys) ? saved.pinnedFieldKeys : [])
      .filter((key): key is string => typeof key === "string" && allowed.has(key) && visible.includes(key));
    if (resource === "mps-process-reports" && viewKey === "PENDING" && pinned.length > 0) {
      for (const key of pendingProcessReportNewDefaultFields) {
        if (allowed.has(key) && visible.includes(key) && !savedOrdered.includes(key) && !pinned.includes(key)) pinned.unshift(key);
      }
    }
    setPinnedKeys(pinned);
    appliedPreferenceIdentity.current = preferenceIdentity;
    setPreferenceDirty(false); setLoadedPreferenceIdentity(preferenceIdentity);
  }, [simple, displayPreference.isLoading, displayPreference.isError, displayPreference.dataUpdatedAt, displayPreference.data, availableFieldSignature, preferenceIdentity, preferenceDirty, resource, viewKey, defaultHiddenFields, newDefaultVisibleFields]);
  useEffect(() => { setPreferenceDirty(false); }, [preferenceIdentity]);
  const startColumnResize = useCallback<KdosResizeStart>((event, key, width, minWidth) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = Math.max(width, minWidth);
    document.body.classList.add("kdos-column-resizing");
    const move = (nextEvent: MouseEvent) => {
      const nextWidth = Math.max(minWidth, Math.round(startWidth + nextEvent.clientX - startX));
      setColumnWidths((current) => {
        if (current[key] === nextWidth) return current;
        const next = { ...current, [key]: nextWidth };
        columnWidthsRef.current = next;
        return next;
      });
    };
  const stop = () => {
      document.body.classList.remove("kdos-column-resizing");
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
      setPreferenceDirty(true);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
  }, []);
  const effectiveVisible = simple ? availableFieldKeys : visibleKeys.filter((key) => availableFieldKeys.includes(key));
  const moveDisplayField = (key: string, delta: -1 | 1) => {
    const current = orderedKeys.filter((item) => availableFieldKeys.includes(item));
    const index = current.indexOf(key), target = index + delta;
    if (index < 0 || target < 0 || target >= current.length) return;
    [current[index], current[target]] = [current[target]!, current[index]!];
    setOrderedKeys(current); setPreferenceDirty(true);
  };
  const saveDisplaySettings = async () => {
    if (!preferenceDirty || preferenceSaving || !preferenceLoaded || preferenceIssue) return;
    setPreferenceSaving(true);
    const config: TableDisplayPreferences = { version: 1, visibleFieldKeys: visibleKeys.filter((key) => availableFieldKeys.includes(key)),
      orderedFieldKeys: orderedKeys.filter((key) => availableFieldKeys.includes(key)), columnWidths, pinnedFieldKeys: pinnedKeys.filter((key) => visibleKeys.includes(key)) };
    try {
      await queryClient.cancelQueries({ queryKey: displayPreferenceKey, exact: true });
      if (appliedPreferenceIdentity.current !== preferenceIdentity || tablePreferenceCacheScope() !== displayPreferenceKey[1]) return;
      const result = await saveTablePreference(resource, viewKey, "DISPLAY", config);
      queryClient.setQueryData(displayPreferenceKey, { config: result.config });
      if (appliedPreferenceIdentity.current === preferenceIdentity) { setPreferenceDirty(false); tableMessage.success?.("已保存为我的表格设置"); }
    } catch (error) { tableMessage.error?.(error instanceof Error ? `保存失败：${error.message}` : "保存失败，请稍后重试"); }
    finally { setPreferenceSaving(false); }
  };
  const resetDisplaySettings = async () => {
    if (preferenceSaving || !preferenceLoaded || preferenceIssue) return;
    setPreferenceSaving(true);
    try {
      await queryClient.cancelQueries({ queryKey: displayPreferenceKey, exact: true });
      if (appliedPreferenceIdentity.current !== preferenceIdentity || tablePreferenceCacheScope() !== displayPreferenceKey[1]) return;
      await saveTablePreference(resource, viewKey, "DISPLAY", null);
      queryClient.setQueryData(displayPreferenceKey, { config: null });
      if (appliedPreferenceIdentity.current !== preferenceIdentity) return;
      setVisibleKeys(availableFieldKeys.filter(key => !defaultHiddenFields?.includes(key))); setOrderedKeys([...availableFieldKeys]); setColumnWidths({}); columnWidthsRef.current = {}; setPinnedKeys([]);
      setPreferenceDirty(false); tableMessage.success?.("已恢复默认字段设置");
    } catch (error) { setPreferenceDirty(true); tableMessage.error?.(error instanceof Error ? `恢复默认失败：${error.message}` : "恢复默认失败，请稍后重试"); }
    finally { setPreferenceSaving(false); }
  };
  const visible = useMemo(() => new Set(effectiveVisible), [effectiveVisible]);
  const renderedColumns = useMemo(() => {
    const wrap = (items: ColumnsType<RecordType>): ColumnsType<RecordType> => items.map((raw) => {
      const column = raw as KdosDataColumn<RecordType>;
      if (column.children?.length) return { ...column, children: wrap(column.children) };
      const key = columnKey(column);
      const field = columnMetadata(resolvedFilterFields,key,column.title,column.permissionField);
      const resizable = Boolean(key && !key.startsWith("__") && column.dataIndex != null);
      const explicitWidth = numericWidth(column.width);
      const explicitMinWidth = numericWidth(column.minWidth);
      /*
       * __* / 操作列等平台技术列没有业务字段 metadata，且通常不可拖拽。它们的显式 width
       * 就是正式紧凑宽度，不能再被普通业务字段的默认 96px minWidth 放大。
       * 优先级：显式 minWidth > 技术列显式 width > 业务字段类型 minWidth。
       */
      const technicalColumn = key.startsWith("__") || column.dataIndex == null;
      const minWidth = Math.max(explicitMinWidth ?? (technicalColumn ? explicitWidth : undefined) ?? platformColumnMinWidth(field), 1);
      const defaultWidth = explicitWidth ?? platformColumnDefaultWidth(field, typeof column.title === "string" ? column.title : undefined);
      const width = Math.max(columnWidths[key] ?? defaultWidth, minWidth);
      const baseColumn = {
        ...column,
        exportFieldKey: field?.key ?? key,
        width,
        minWidth,
        onHeaderCell: (headerColumn: ColumnType<RecordType>) => ({
          ...(column.onHeaderCell?.(headerColumn as never) ?? {}),
          ...(resizable ? {
            "data-kdos-resizable": "true",
            "data-kdos-column-key": key,
            "data-kdos-column-width": width,
            "data-kdos-column-min-width": minWidth
          } : {})
        })
      } as ColumnType<RecordType>;
      if (!field || key.startsWith("__") || column.dataIndex == null || simple || !hasKdosTableFieldReadPermission(resource, field.key, viewKey)) return baseColumn;
      const systemFixed = Boolean(column.fixed);
      const pinned = pinnedKeys.includes(key);
      return { ...baseColumn, fixed: column.fixed ?? (pinned ? "left" : undefined),
        title: <KdosColumnMenu title={typeof column.title === "function" ? field.label : column.title ?? field.label}
          resource={resource} field={field} systemFixed={systemFixed} pinned={pinned}
          sortOrder={sortField === key ? sortOrder : undefined} filtered={Boolean(headerFilters[field.key]?.length)} rules={headerFilters[field.key] ?? emptyHeaderRules}
          filterable={Boolean(supportedFilterFields?.some((candidate) => candidate.key === field.key))}
          tableSearch={search} advancedGroup={contextFilterGroup ? { logic: "AND", rules: [], groups: [filterGroup, contextFilterGroup] } : filterGroup} headerGroup={headerGroup} context={printContext}
          onSort={(order) => { setSortField(order ? key : ""); setSortOrder(order); setCurrentPage(1); }}
          onPin={() => { setPinnedKeys((current) => pinned ? current.filter((item) => item !== key) : [...current, key]); setPreferenceDirty(true); }}
          onHide={() => { setVisibleKeys(effectiveVisible.filter((item) => item !== key)); setPinnedKeys((current) => current.filter((item) => item !== key)); setPreferenceDirty(true); }}
          onFilter={(rules) => setHeaderFilters((current) => ({ ...current, [field.key]: rules }))} /> };
    });
    return orderKdosFixedColumns(orderColumns(filterColumns(wrap(allColumns), visible), orderedKeys));
  }, [allColumns, visible, resolvedFilterFields, supportedFilterFields, simple, pinnedKeys, resource, viewKey, sortField, sortOrder, headerFilters, search, filterGroup, headerGroup, contextFilterGroup, printContext, effectiveVisible, columnWidths, orderedKeys]);
  const tableColumns = rowActions ? [...renderedColumns, {
    key: "__rowActions", title: "操作", width: 112, fixed: "right" as const,
    render: (_value: unknown, record: RecordType) => rowActions(record)
  }] : renderedColumns;
  const displayedExportKeyOrder = displayedExportKeys(renderedColumns);
  const exportFieldOptions = [...displayedExportKeyOrder, ...orderedKeys, ...fields.map(field=>field.key)]
    .filter((key,index,all)=>all.indexOf(key)===index && availableFieldKeys.includes(key))
    .map(key=>({key,label:fields.find(field=>field.key===key)?.label??key}));
  const exportAllFieldKeys=exportFieldOptions.map(field=>field.key);
  const exportHasAllFields=exportAllFieldKeys.length>0&&exportAllFieldKeys.every(key=>exportFieldKeys.includes(key));
  const exportHasSomeFields=exportFieldKeys.length>0&&!exportHasAllFields;
  const hasAppliedExportFilter=Boolean(search.trim()||Object.values(filters).some(value=>value.trim())||filterGroupHasRules(effectiveFilterGroup));
  const searchableKeys = useMemo(() => fields.map((field) => field.key), [fields]);
  const clientRows = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase();
    const activeFilters = Object.entries(filters).filter(([, value]) => value.trim());
    const matching = (dataSource ?? []).filter((row) => {
      if (keyword && !searchableKeys.some((key) => String(valueAt(row, key) ?? "").toLocaleLowerCase().includes(keyword))) return false;
      if (!activeFilters.every(([key, value]) => String(valueAt(row, key) ?? "").toLocaleLowerCase().includes(value.trim().toLocaleLowerCase()))) return false;
      return Boolean(onFilterGroupChange) || Object.entries(headerFilters).every(([key, rules]) => !rules.length || rules.some((rule) => {
        const value = valueAt(row, key);
        if (rule.operator === "is_empty") return value == null || value === "" || (Array.isArray(value) && !value.length);
        if (rule.operator === "in") return rule.values?.map(String).includes(String(value)) ?? false;
        if (rule.operator === "contains_any") return Array.isArray(value) && value.some((entry) => rule.values?.map(String).includes(String(entry)));
        if (rule.operator === "eq") return String(value) === String(rule.value);
        return true;
      }));
    });
    if (!sortField || !sortOrder) return matching;
    return [...matching].sort((left, right) => {
      const a = comparable(valueAt(left, sortField)); const b = comparable(valueAt(right, sortField));
      const result = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), "zh-CN", { numeric: true });
      return sortOrder === "descend" ? -result : result;
    });
  }, [dataSource, filters, search, searchableKeys, headerFilters, sortField, sortOrder, onFilterGroupChange]);
  const rows = serverData ? (dataSource ?? []) : clientRows;
  const serverQueryCallback = useRef(serverData?.onQueryChange);
  useEffect(() => { serverQueryCallback.current = serverData?.onQueryChange; }, [serverData?.onQueryChange]);
  useEffect(() => {
    if (!serverMode) return;
    const timer = window.setTimeout(() => serverQueryCallback.current?.({
      page: currentPage, pageSize, search: search.trim(), filters, filterGroup: tableFilterGroup, sortField: sortField || undefined,
      sortOrder: sortOrder === "descend" ? "desc" : sortOrder === "ascend" ? "asc" : undefined
    }), 250);
    return () => window.clearTimeout(timer);
  }, [serverMode, currentPage, filters, tableFilterGroup, pageSize, search, sortField, sortOrder]);
  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil((serverData?.total ?? rows.length) / pageSize));
    if (currentPage > lastPage) setCurrentPage(lastPage);
  }, [currentPage, pageSize, rows.length, serverData?.total]);
  const isRegisteredForm = registeredTableResources.has(resource);
  const selectionEnabled = selectable ?? (Boolean(deleteAction?.permitted) || (isRegisteredForm && !simple));
  const clearSelection = () => { setSelectedRowKeys([]); selectedRecords.current.clear(); };
  const replaceSelection = (selectedRows: RecordType[]) => {
    const next = new Map<Key, RecordType>();
    for (const row of selectedRows) next.set(recordKey(row, tableProps.rowKey), row);
    selectedRecords.current = next;
    setSelectedRowKeys([...next.keys()]);
  };
  const selectionState: KdosTableSelection<RecordType> = {
    selectedRowKeys,
    selectedRows: selectedRowKeys.flatMap((key) => {
      const row = selectedRecords.current.get(key);
      return row ? [row] : [];
    }),
    total: serverData?.total ?? clientRows.length,
    editing: editing && canEdit,
    canEdit,
    clearSelection,
    replaceSelection,
    query: { search, filterGroup: effectiveFilterGroup, ...(sortField ? { sortField } : {}), ...(sortOrder ? { sortOrder: sortOrder === "descend" ? "desc" as const : "asc" as const } : {}), ...(printContext ? { context: printContext } : {}) }
  };
  const selectedRows = selectionState.selectedRows;
  const selectedRowsResolved = selectedRows.length === selectedRowKeys.length;
  const selectedRowsDeletable = selectedRowsResolved && selectedRows.every((row) => deleteAction?.canDelete?.(row) !== false);
  const deleteDisabledReason = !selectedRowKeys.length
    ? "请先勾选要删除的记录"
    : !selectedRowsResolved
      ? "部分选中记录已失效，请刷新后重新选择"
      : !selectedRowsDeletable
        ? "选中记录中包含无删除权限的数据"
        : undefined;
  const removeDeletedSelection = (keys: Key[]) => {
    const removed = new Set(keys.map(String));
    for (const key of selectedRecords.current.keys()) if (removed.has(String(key))) selectedRecords.current.delete(key);
    setSelectedRowKeys((current) => current.filter((key) => !removed.has(String(key))));
  };
  const confirmDelete = () => {
    if (!deleteAction || deleting || deleteDisabledReason) return;
    const rowsToDelete = [...selectedRows];
    const count = rowsToDelete.length;
    deleteModal.confirm({
      title: deleteAction.confirmTitle?.(count, rowsToDelete) ?? `确认删除选中的 ${count} 条数据？`,
      content: deleteAction.confirmContent ?? "删除后不可恢复。",
      okText: deleteAction.label ?? "删除",
      cancelText: "取消",
      okButtonProps: { danger: true },
      onOk: async () => {
        setDeleting(true);
        try {
          const result = await deleteAction.onDelete(rowsToDelete);
          const failures = result?.failures ?? [];
          const deletedKeys = result?.deletedKeys ?? (failures.length ? [] : rowsToDelete.map((row) => recordKey(row, tableProps.rowKey)));
          removeDeletedSelection(deletedKeys);
          if (failures.length) {
            const reasons = failures.slice(0, 3).map((failure) => `${String(failure.key)}：${failure.reason}`).join("；");
            deleteMessage.warning(result?.message ?? `删除完成：成功 ${deletedKeys.length} 条，失败 ${failures.length} 条。${reasons}`);
          } else if (result?.feedback === "warning") {
            deleteMessage.warning(result.message ?? `已删除 ${deletedKeys.length} 条数据`);
          } else {
            deleteMessage.success(result?.message ?? `已删除 ${deletedKeys.length} 条数据`);
          }
        } catch (error) {
          deleteMessage.error(error instanceof Error ? error.message : "删除失败，请稍后重试");
          throw error;
        } finally {
          setDeleting(false);
        }
      }
    });
  };
  const internalRowSelection: TableProps<RecordType>["rowSelection"] = selectionEnabled ? {
    selectedRowKeys,
    preserveSelectedRowKeys: true,
    fixed: true,
    columnWidth: 48,
    onSelect: (record, selected) => {
      const key = recordKey(record, tableProps.rowKey);
      if (selected) selectedRecords.current.set(key, record); else selectedRecords.current.delete(key);
      setSelectedRowKeys((current) => selected ? (current.includes(key) ? current : [...current, key]) : current.filter((item) => item !== key));
    },
    onSelectAll: (selected, _selectedRows, changedRows) => {
      const changedKeys = new Set(changedRows.map((row) => recordKey(row, tableProps.rowKey)));
      for (const row of changedRows) {
        const key = recordKey(row, tableProps.rowKey);
        if (selected) selectedRecords.current.set(key, row); else selectedRecords.current.delete(key);
      }
      setSelectedRowKeys((current) => selected
        ? [...current, ...[...changedKeys].filter((key) => !current.includes(key))]
        : current.filter((key) => !changedKeys.has(key)));
    }
  } : undefined;

  /**
   * KN-PRINT-001：页面自定义 rowSelection（例如用户管理/营销）时，平台选择状态必须同步，
   * 否则「打印已选」会读不到选择而退化成打印全部。这里统一包装成唯一的选择语义。
   */
  const effectiveRowSelection: TableProps<RecordType>["rowSelection"] | undefined = tableProps.rowSelection
    ? {
      preserveSelectedRowKeys: true,
      ...tableProps.rowSelection,
      onChange: (keys, selectedRows, info) => {
        setSelectedRowKeys(keys.map(String));
        selectedRecords.current.clear();
        for (const row of selectedRows) selectedRecords.current.set(recordKey(row, tableProps.rowKey), row);
        (tableProps.rowSelection as { onChange?: (keys: Key[], rows: RecordType[], info: { type: string }) => void } | undefined)?.onChange?.(
          keys.map(String), selectedRows, info as { type: string }
        );
      }
    }
    : internalRowSelection;
  const resolvedPagination = pagination === false && !isRegisteredForm ? false : {
    ...requestedPagination,
    current: currentPage,
    pageSize,
    total: serverData?.total ?? requestedPagination?.total,
    pageSizeOptions: [...kdosPageSizeOptions],
    showSizeChanger: true,
    showQuickJumper: true,
    showTotal: (total: number) => `共 ${total} 条`,
    position: ["bottomRight" as const],
    onChange: (page: number, nextPageSize: number) => {
      const sizeChanged = nextPageSize !== pageSize;
      setPageSize(nextPageSize);
      setCurrentPage(sizeChanged ? 1 : page);
      localStorage.setItem(pageSizeStorageKey, String(nextPageSize));
      requestedPagination?.onChange?.(sizeChanged ? 1 : page, nextPageSize);
    }
  };
  const rowEventHandlers: TableProps<RecordType>["onRow"] = (record, index) => {
    const supplied = tableProps.onRow?.(record, index) ?? {};
    const originalDoubleClick = supplied.onDoubleClick;
    return {
      ...supplied,
      ...(onRecordDoubleClick ? { className: [supplied.className, "kdos-record-detail-row"].filter(Boolean).join(" ") } : {}),
      onDoubleClick: (event) => {
        originalDoubleClick?.(event);
        if (event.defaultPrevented || !onRecordDoubleClick || !serverMode) return;
        const target = event.target;
        if (target instanceof Element && target.closest("button, input, textarea, .ant-select, .ant-dropdown, a")) return;
        onRecordDoubleClick(record, {
          page: currentPage, pageSize, rowIndex: index ?? 0, total: serverData?.total ?? rows.length,
          search: search.trim(), filters, filterGroup: effectiveFilterGroup,
          sortField: sortField || undefined,
          sortOrder: sortOrder === "descend" ? "desc" : sortOrder === "ascend" ? "asc" : undefined
        });
      }
    };
  };
  const suppliedTableComponents = tableProps.components as { header?: Record<string, unknown> } | undefined;
  const tableComponents = useMemo(() => {
    const existing = suppliedTableComponents;
    return {
      ...existing,
      header: {
        ...(existing?.header ?? {}),
        cell: (props: KdosResizableHeaderProps) => <KdosResizableHeaderCell {...props} onResizeStart={startColumnResize} />
      }
    };
  }, [suppliedTableComponents, startColumnResize]);

  return <KdosTableEditContext.Provider value={{ editing: editing && canEdit, canEdit }}><>
    <Modal open={Boolean(pendingPrint)} title="确认打印" okText="继续打印" cancelText="取消" confirmLoading={printing}
      onOk={() => void confirmPrint()} onCancel={() => setPendingPrint(null)}>
      {pendingPrint ? printConfirmMessage(pendingPrint.manifest) : null}
    </Modal>
    {exportWorkflow === "RANGE_FIELDS_WITH_DATA_ID" && <Modal open={Boolean(pendingExport)} title="导出 Excel" okText="导出" cancelText="取消"
      confirmLoading={exporting} okButtonProps={{ disabled: exportFieldKeys.length === 0 }} onOk={() => void submitPickedExport()} onCancel={() => setPendingExport(null)}>
      <Typography.Paragraph>请选择导出字段</Typography.Paragraph>
      <Checkbox indeterminate={exportHasSomeFields} checked={exportHasAllFields}
        onChange={(event)=>setExportFieldKeys(event.target.checked?exportAllFieldKeys:[])}>全选 / 取消全选</Checkbox>
      <Checkbox.Group value={exportFieldKeys} onChange={(values)=>setExportFieldKeys(values.map(String))}
        options={exportFieldOptions.map(field=>({label:field.label,value:field.key}))}
        style={{display:"grid",gridTemplateColumns:"repeat(2,minmax(0,1fr))",gap:"8px 12px",maxHeight:360,overflowY:"auto",padding:"10px 0"}} />
      <div style={{borderTop:"1px solid #f0f0f0",paddingTop:12,marginTop:8}}>
        <Checkbox checked={includeDataId} onChange={event=>setIncludeDataId(event.target.checked)}>同时导出 data_id</Checkbox>
      </div>
    </Modal>}
    <section className={["kdos-data-table-shell", density === "compact" ? "kdos-data-table-shell-compact" : "", internalVerticalScroll ? "kdos-data-table-shell-internal" : "", shellClassName].filter(Boolean).join(" ")} data-resource={resource} data-density={density} data-edit-mode={editing && canEdit ? "editing" : "readonly"}>
    {!simple && <Flex className="kdos-data-table-toolbar" justify="space-between" align="center" gap={12} wrap>
      <Space wrap>
        {canEdit && <Tooltip title={editing ? "退出编辑模式" : "进入编辑模式"}>
          <Button color="primary" variant={editing ? "solid" : "outlined"}
            icon={editing ? <LogoutOutlined /> : <EditOutlined />}
            aria-label={editing ? "退出编辑模式" : "进入编辑模式"} aria-pressed={editing}
            onClick={() => setEditing((value) => !value)}>
            {editing ? "退出" : "编辑"}
          </Button>
        </Tooltip>}
        {editing && canEdit && <Tag color="processing" title="文本、数字字段在失焦/回车/Tab 时保存；选择类字段选择后保存">编辑模式 · 修改后自动保存</Tag>}
        {toolbar}
        {toolbarActions?.(selectionState)}
      </Space>
      <Space wrap>
        {quickSearch && <KdosTableQuickSearch search={search} onSearchChange={setSearch} searchPlaceholder={searchPlaceholder} />}
        {typedFilteringSupported ? <KdosAdvancedFilter resource={resource} fields={supportedFilterFields ?? []} value={filterGroup}
          section={advancedFilterSection} headerFilterCount={headerFilterCount} onClearHeaderFilters={() => setHeaderFilters({})}
          onApply={(group) => { setFilters({}); setFilterGroup(group); }} />
          : resolvedFilterFields?.length && !filterCapabilities.isLoading
            ? <Button disabled title="该表暂未接入统一筛选平台，请使用顶部搜索">高级筛选（暂不支持）</Button>
            : null}
        {exportingSupported && (exportWorkflow === "RANGE_FIELDS_WITH_DATA_ID" ? selectedCount > 0
          ? <Button icon={<DownloadOutlined />} loading={exporting} onClick={runExport}>导出</Button>
          : <Dropdown trigger={["click"]} menu={{
            items: [
              { key: "FILTERED", label: "筛选后的数据", disabled: !hasAppliedExportFilter },
              { key: "ALL", label: "全部数据" }
            ],
            onClick: ({ key }) => openExportFields(key === "ALL" ? "ALL" : "FILTERED")
          }}><Button icon={<DownloadOutlined />} loading={exporting}>导出</Button></Dropdown>
          : <Button icon={<DownloadOutlined />} loading={exporting} onClick={runExport}
              title={basePlanExport ? "勾选时只导出已选记录，未勾选时导出全部筛选结果，最多 5000 条" : undefined}>
            {basePlanExport && exporting ? "正在导出…" : selectedCount > 0 ? `导出已选（${selectedCount}）` : basePlanExport ? "导出" : "导出当前视图"}
          </Button>)}
        {deleteAction?.permitted && <Button danger icon={<DeleteOutlined />} loading={deleting} disabled={Boolean(deleteDisabledReason)}
          aria-label={deleteAction.label ?? "删除"} title={deleteDisabledReason} onClick={confirmDelete}>{deleteAction.label ?? "删除"}</Button>}
        {printingSupported && <Button icon={<PrinterOutlined />} loading={printing} onClick={() => void runPrint()}>
          {selectedCount > 0 ? `打印已选（${selectedCount}）` : "打印筛选结果"}
        </Button>}
        <Button icon={<EyeOutlined />} onClick={() => setDrawerOpen(true)} disabled={!preferenceLoaded}>字段显示{preferenceDirty ? " · 未保存" : ""}</Button>
        <TablePermissionButton resource={resource} label={permissionButtonLabel} />
      </Space>
    </Flex>}
    {!simple && selectedRowKeys.length > 0 && <Flex className="kdos-data-table-selection-toolbar" justify="space-between" align="center" gap={12} wrap>
      <Space wrap>
        <Typography.Text strong>已选 {selectedRowKeys.length}/{selectionState.total}</Typography.Text>
        <Button type="link" onClick={clearSelection}>清空选择</Button>
      </Space>
      {selectionActions?.(selectionState)}
    </Flex>}
    {!simple && preferenceIssue && <Alert type="warning" showIcon role="alert" style={{ marginBottom: 12 }}
      message={preferenceIssue.message}
      description={`${displayPreference.data ? "继续使用已加载的个人布局" : "当前暂用全部有权限字段"}；当前调整会保留，配置恢复前暂停保存。`}
      action={<Button size="small" loading={displayPreference.isFetching} onClick={reloadDisplaySettings}>重新加载个人设置</Button>} />}
    <Table<RecordType>
      {...tableProps}
      components={tableComponents as TableProps<RecordType>["components"]}
      className={["kdos-data-table", density === "compact" ? "kdos-data-table-compact" : "", className].filter(Boolean).join(" ")}
      rowKey={tableProps.rowKey ?? "id"}
      onRow={rowEventHandlers}
      rowSelection={effectiveRowSelection}
      dataSource={rows}
      columns={preferenceLoaded ? tableColumns : []}
      loading={Boolean(tableProps.loading) || (!simple && !preferenceLoaded)}
      pagination={resolvedPagination}
      scroll={internalVerticalScroll ? (scroll ?? { x: "max-content", y: "calc(100vh - 310px)" }) : { ...(scroll ?? { x: "max-content" }), y: undefined }}
      sticky={internalVerticalScroll ? true : { offsetHeader: 0 }}
      onChange={(paginationState, tableFilters, sorter, extra) => {
        if (serverMode && extra.action === "sort") {
          const active = (Array.isArray(sorter) ? sorter[0] : sorter) as { field?: React.Key; columnKey?: React.Key; order?: "ascend" | "descend" };
          setSortField(String(active?.field ?? active?.columnKey ?? ""));
          setSortOrder(active?.order);
        }
        if (serverMode && shouldResetServerTablePage(extra.action)) {
          setCurrentPage(1);
        }
        tableProps.onChange?.(paginationState, tableFilters, sorter, extra);
      }}
    />
    {!simple && <Drawer title="字段显示与个人视图" width={440} open={drawerOpen} onClose={() => setDrawerOpen(false)}
      extra={<Space><Button icon={<ReloadOutlined />} loading={preferenceSaving} disabled={!preferenceLoaded || Boolean(preferenceIssue)} onClick={() => void resetDisplaySettings()}>恢复默认</Button>
        <Button type="primary" loading={preferenceSaving} disabled={!preferenceDirty || !preferenceLoaded || Boolean(preferenceIssue)} onClick={() => void saveDisplaySettings()}>保存我的设置</Button></Space>}>
      <Typography.Paragraph type="secondary">勾选、排序、列宽和固定列为当前调整；点击“保存我的设置”后会跨浏览器自动恢复。仅列出当前有读取权限的字段。</Typography.Paragraph>
      {preferenceIssue && <Typography.Paragraph type="danger">{preferenceIssue.message} 当前调整已保留，请关闭面板后重新加载个人设置。</Typography.Paragraph>}
      {!preferenceLoaded ? <Spin /> : <Flex vertical gap={8}>
        {orderedKeys.filter((key) => availableFieldKeys.includes(key)).map((key, index) => {
          const field = fields.find((candidate) => candidate.key === key);
          if (!field) return null;
          return <Flex key={key} align="center" gap={8}>
            <Checkbox checked={effectiveVisible.includes(key)} onChange={(event) => {
              const next = event.target.checked ? [...effectiveVisible, key] : effectiveVisible.filter((item) => item !== key);
              setVisibleKeys(next); setPinnedKeys((current) => current.filter((item) => next.includes(item))); setPreferenceDirty(true);
            }}>{field.label}</Checkbox>
            <Button size="small" aria-label={`${field.label}上移`} icon={<UpOutlined />} disabled={index === 0} onClick={() => moveDisplayField(key, -1)} />
            <Button size="small" aria-label={`${field.label}下移`} icon={<DownOutlined />} disabled={index === availableFieldKeys.length - 1} onClick={() => moveDisplayField(key, 1)} />
          </Flex>;
        })}
      </Flex>}
    </Drawer>}
  </section></></KdosTableEditContext.Provider>;
}
