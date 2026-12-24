import { Injectable, NotFoundException } from "@nestjs/common";
import type { TablePermissionFieldDefinition } from "@kdos/contracts";

/** 资源稳定主键（平台默认 UUID id，可由资源显式覆盖）。 */
export type TableRecordKey = { field: string; type: "uuid" | "text" | "integer" | "bigint" };
export function recordKeyOf(source: { recordKey?: TableRecordKey } | null | undefined): TableRecordKey {
  return source?.recordKey ?? { field: "id", type: "uuid" };
}

/** Trusted resource defaults shared by list and Excel; user sorts keep their direction. */
export function registeredOrderBy(source: TableFilterSource, requested: string | undefined, direction: unknown, readable: (field: string) => boolean): string | undefined {
  const defaults = source.defaultSort;
  if (!defaults) return undefined;
  const field = defaults.field;
  const expression = requested ?? (readable(field) ? source.expressions?.[field] ?? (source.columns[field] ? `record.${source.columns[field]}` : undefined) : undefined) ?? `record.${source.columns.id ?? 'id'}`;
  const order = requested ? String(direction).toLowerCase() === 'desc' ? 'DESC' : 'ASC' : defaults.order === 'desc' ? 'DESC' : 'ASC';
  return [`${expression} ${order} NULLS LAST`, ...defaults.stableColumns.map(column => `record.${column} ASC`)].join(',');
}

/** KN-PRINT-001 打印取数参数：与列表共用同一套条件语义。 */
export type TablePrintRowQuery = {
  search: string;
  filterGroup?: unknown;
  sortField?: unknown;
  sortOrder?: unknown;
  /** 页面上下文（部门/状态/角色/视图等），由 resource 的服务端查询解释。 */
  context: Record<string, unknown>;
  /** 打印已选：稳定记录 ID。 */
  ids?: string[];
  /** 打印列 key（已通过 metadata 与字段权限校验）。 */
  fieldKeys: string[];
  page: number;
  pageSize: number;
  actor: TableFilterActor;
  /** read for list/print; export for the standard Excel export scope. */
  action?: string;
};

export type TableExportAuditSummary = {
  rowCount: number;
  rangeType: "FILTERED" | "SELECTED" | "ALL";
  fields: string[];
  includeDataId: boolean;
};

/** Explicit candidate contract for derived list resources whose values do not live in `table`. */
export type TableFilterCandidateQuery = {
  fieldKey: string;
  search: string;
  limit: number;
  actor: TableFilterActor;
  context: Record<string, unknown>;
  tableSearch: string;
  filterGroup: unknown;
};

/** 平台筛选 actor 视图：只暴露筛选所需的最小身份与数据范围信息。 */
export type TableFilterActor = {
  tenantId: string; userId: string | null; permissions: string[]; roles?: string[];
  requestId?: string;
  /** KN-PRINT-001：可信认证身份（来自 AuthGuard 后的 request.user），用于打印页眉等展示字段；不得用于权限判断。 */
  displayName?: string; username?: string;
  isSystemAdmin?: boolean; moduleAdminCodes?: string[];
  abnormalExpenseTestMode?: boolean;
  tableDataScopes?: Array<{ resource: string; scope: string; match?: string; actions?: string[]; rules?: Array<{ fieldKey?: string; operator?: string; value?: unknown }> }>;
  hasPermission?: (resource: string, action: string) => boolean;
  hasFieldPermission?: (resource: string, field: string, action: "read" | "update") => boolean;
};

export type TableFilterSource = {
  /** Server-computed boolean action metadata, only for list responses. Never a business/export/filter field. */
  rowCapabilityKeys?: ReadonlyArray<'canUpdate' | 'canDelete' | 'canEditExpectedDate' | 'canEditPmcRequiredDate'>;
  /** SQL booleans to select alongside paged records from a relational source. */
  rowCapabilityExpressions?: (actor: TableFilterActor, params: unknown[]) => Record<string, string>;
  /** Optional business filename; the source owns the period and naming policy. */
  exportFilename?: () => string;
  /** Server-only columns provide stable ties without exposing technical identity fields. */
  defaultSort?: { field: string; order: 'asc' | 'desc'; stableColumns: string[] };
  /** 资源 code（tableResourceRegistry 内的稳定值）。 */
  code: string;
  /** Explicit, bounded export limit for validated large record sources; default remains 80000. */
  exportMaxRows?: number;
  /** Opt-in single-snapshot export. The provider must enforce the bound before materializing rows. */
  snapshotWorkbook?: {
    limit: number;
    build: (fields: TablePermissionFieldDefinition[], rows: Record<string, unknown>[],
      display: (field: TablePermissionFieldDefinition, row: Record<string, unknown>) => string,
      actor: TableFilterActor) => Promise<Buffer>;
  };
  /** Optional Application boundary for audit of resource-specific export identity columns. */
  recordExport?: (summary: TableExportAuditSummary, actor: TableFilterActor) => Promise<void>;
  /** Template exports may preserve source NULL as an empty cell. Default remains the platform placeholder. */
  exportNullAsBlank?: boolean;
  /** Verified financial source strings retain all numeric digits in template exports. */
  exportExactNumbers?: boolean;
  /** Server-owned presentation for an alternate view (for example pending production tasks). */
  exportVariant?: (context: Record<string, unknown>) => Partial<Pick<TableFilterSource, "fields" | "columns">> | undefined;
  /** Shared server-owned business view metadata for printing (never accepts client field definitions). */
  printVariant?: TableFilterSource["exportVariant"];
  printDisplayValue?: TableFilterSource["exportDisplayValue"];
  /** Derived display columns may depend on another official read permission. */
  fieldReadPermission?: (actor: TableFilterActor, key: string) => boolean;
  exportDisplayValue?: (field: TablePermissionFieldDefinition, value: unknown, row: Record<string, unknown>) => string | undefined;
  /** 物理表名。 */
  table: string;
  /** field key → 列名（不含别名）。 */
  columns: Record<string, string>;
  /**
   * 该资源的租户列名。默认 `tenant_id`；ERP 镜像表（sales_orders 等）与审计日志没有租户列时显式传 `null`，
   * 此时租户隔离由资源权限与数据范围承担，平台不得伪造租户条件。
   */
  tenantColumn?: string | null;
  /** field key → 完整 SQL 表达式（用于虚拟列/关联列）；优先于 columns。 */
  expressions?: Record<string, string>;
  /** 前端展示列与正式字段键不同的资源（如 divisionName→divisionId）的受控排序绑定。 */
  sortAliases?: Record<string, { expression: string; permissionField: string }>;
  /**
   * 可选查询执行器：资源所在的物理库与平台默认 DataSource 不同时使用
   * （例如 KDOS 库 `marketing.*` 的营销资源）。不提供时使用平台默认 DataSource。
   */
  runQuery?: (sql: string, params: unknown[]) => Promise<any[]>;
  /** 该资源自己的成员候选来源（跨库资源必须提供，例如 KDOS 营销表的业务员）。 */
  memberCandidates?: (search: string, limit: number, actor?: TableFilterActor) => Promise<Array<{ value: string; label: string }>>;
  /** 字典/关系型字段自己的候选来源（例如 users.roleIds 来自正式 roles 表）。 */
  dictionaryCandidates?: (fieldKey: string, search: string, limit: number) => Promise<Array<{ value: string; label: string }>>;
  /** 该资源自己的部门候选来源（跨库资源必须提供）。 */
  departmentCandidates?: (search: string, limit: number) => Promise<Array<{ value: string; label: string }>>;
  /**
   * 资源级授权：平台 rows/candidate 入口在读取前必须调用（例如系统管理资源仅系统管理员 + 模块管理员）。
   * 未提供时按字段读权限判定，与各模块现有 read 权限保持一致。
   */
  authorize?: (actor: TableFilterActor) => void;
  /** Dynamic read capability; buildScope must still enforce the row boundary. */
  canReadResource?: (actor: TableFilterActor) => boolean;
  /** 快速搜索使用的列（默认取 text/数字/日期/字典类字段列）。 */
  searchColumns?: string[];
  /** 资源自己的索引匹配搜索谓词；必须在这里检查参与搜索的字段权限。 */
  buildSearch?: (search: string, actor: TableFilterActor, params: unknown[]) => string | Promise<string>;
  /** 列表快速搜索中的展示/派生表达式，必须绑定一个正式可读字段。 */
  searchAliases?: Array<{ expression: string; permissionField: string }>;
  /**
   * KN-PRINT-001：该资源的正式稳定主键（打印已选按此重取，不假设所有 resource 都是 UUID）。
   * 默认 `{ field: "id", type: "uuid" }`；非 UUID 主键的资源必须显式声明。
   */
  recordKey?: TableRecordKey;
  /**
   * KN-PRINT-001：该资源自己的打印取数实现（可正确处理 ACTUAL/PENDING 视图与页面上下文）。
   * 未提供时打印服务使用注册表的通用 SQL（同一列绑定与平台编译器）。
   */
  /** Optional controlled provider for aggregate record lists; uses the same query contract as exports. */
  listRows?: (query: TablePrintRowQuery) => Promise<{ rows: Array<Record<string, unknown>>; total: number }>;
  /** Optional typed candidates for a derived list whose candidate values cannot be read from `table`. */
  candidateValues?: (query: TableFilterCandidateQuery) => Promise<{ options: Array<{ value: string; label: string }>; hasMore: boolean }>;
  printRows?: (query: TablePrintRowQuery) => Promise<{ rows: Array<Record<string, unknown>>; total: number }>;
  /** KN-PRINT-001：批量 label 解析器（member/department/reference/dictionary），禁止 N+1。 */
  printResolvers?: Record<string, (rows: Array<Record<string, unknown>>, actor?: TableFilterActor) => Promise<Map<string, unknown>>>;
  /** KN-PRINT-001：可选的打印分组表头（有业务意义的分组，例如工序/时间）。 */
  printHeaderGroups?: Array<{ label: string; columns: string[] }>;
  /** 该资源的字段定义（默认取 tablePermissionFieldsFor）。 */
  fields: TablePermissionFieldDefinition[];
  /** 生成带租户与数据范围的 WHERE 片段（params 顺序追加）。 */
  buildScope: (actor: TableFilterActor, params: unknown[], action?: string) => string | Promise<string>;
  /** 页面上下文由服务端资源注册表解释并强制 AND；未知键不得被客户端当作 SQL 发送。 */
  buildContext?: (context: Record<string, unknown>, params: unknown[], actor?: TableFilterActor) => string | Promise<string>;
  /** 同一 resource 的上下文视图可选择另一真实行来源（如待报工任务）。 */
  candidateVariant?: (context: Record<string, unknown>) => Partial<Pick<TableFilterSource, "table" | "columns" | "fields" | "buildScope" | "searchColumns" | "listRows">> | undefined;
};

/**
 * KN-FILTER-001 平台筛选数据源注册表。
 * 每个接入的模块在启动时注册自己的资源（表、字段列映射、租户+数据范围构造），
 * 平台 candidate / export / filter 能力据此工作；模块不得各自复制筛选编译器。
 */
@Injectable()
export class TableFilterRegistry {
  private readonly sources = new Map<string, TableFilterSource>();

  register(source: TableFilterSource) {
    this.sources.set(source.code, source);
  }

  has(code: string) { return this.sources.has(code); }

  get(code: string) {
    const source = this.sources.get(code);
    if (!source) throw new NotFoundException(`该表暂未接入统一筛选平台：${code}`);
    return source;
  }

  codes() { return [...this.sources.keys()]; }

  /**
   * 启动闸门：contracts 声明的 REGISTERED_AND_FILTERABLE 资源集合必须与运行时注册表完全一致。
   * 少注册 = 前端能力声明说谎（UI 显示筛选但服务端忽略）；多注册 = 未纳入契约审计。
   */
  assertDeclaredCodes(declared: string[]) {
    const registered = new Set(this.sources.keys());
    const declaredSet = new Set(declared);
    const missing = [...declaredSet].filter((code) => !registered.has(code));
    const extra = [...registered].filter((code) => !declaredSet.has(code));
    if (missing.length || extra.length) {
      throw new Error(`KN-FILTER-001 筛选能力声明与运行时注册表不一致：未注册=${missing.join(",") || "无"}；未声明=${extra.join(",") || "无"}`);
    }
  }
}
