import { PlatformStreamingWorkbook } from './streaming-workbook';
import { PassThrough } from 'node:stream';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from "@nestjs/common";
import { DataSource } from "typeorm";
import ExcelJS from "exceljs";
import {
  isTableResourceModuleAdmin, formatAuditActor, isAuditActorField, isTablePrintFieldPrintable, isTablePrintFieldSafe, tablePermissionFieldsFor, tablePrintResourceCapabilityOf, tableResourceRegistry,
  orderedPrintHeaderGroups, type TablePermissionFieldDefinition, type TableResourceCode
} from "@kdos/contracts";
import { SqlFilterCompiler } from "../filtering/sql-filter.compiler";
import { TableFilterRegistry, recordKeyOf, registeredOrderBy, type TableFilterActor, type TableFilterSource, type TablePrintRowQuery } from "../filtering/table-filter.registry";
import type { TablePrintColumn, TablePrintDto, TablePrintHeaderGroup, TablePrintManifest, TablePrintOrientation } from "./print.contract";
import { AuditActorIdentityResolver } from "../audit/audit-actor-identity.resolver";

/**
 * 受控批大小：200 与平台分页硬上限一致（不引入新上限、不一次性占满内存，禁止 pageSize=1000000）。
 * 每个批次独立查询，因此总行数不受单次查询限制；超过安全批次数会明确报错而不是静默截断。
 */
export const PRINT_BATCH_SIZE = 200;
/** 前端确认阈值（>300 行需要确认）与超大数据二次警示阈值；都不是硬上限。 */
export const PRINT_CONFIRM_THRESHOLD = 300;
export const PRINT_LARGE_WARNING_THRESHOLD = 3000;
/** 单次渲染的安全批次数上限，用于避免无限循环；超限会明确报错而不是静默截断。 */
const MAX_BATCHES = 400;

export type TablePrintQuery = {
  search?: unknown;
  filterGroup?: unknown;
  sortField?: unknown;
  sortOrder?: unknown;
  /** 页面上下文（部门/状态/角色/视图等），由 resource 的服务端查询解释。 */
  context?: Record<string, unknown>;
  /** 打印模式：显式声明，禁止用 selectedIds 是否为空来猜。 */
  rangeType?: unknown;
  /** 打印/导出已选：稳定记录 ID（后端会重新取数并做权限过滤）。 */
  selectedIds?: unknown;
  /** 客户端只能收窄列集合；后端只做交集。 */
  columnKeys?: unknown;
  /** Only the order allocation resource may export its stable external identity. */
  includeDataId?: unknown;
};

@Injectable()
export class TablePrintService {
  exportFilenameFor(resource: string) { return this.registry.get(resource).exportFilename?.(); }
  private readonly logger = new Logger(TablePrintService.name);
  private readonly activeSnapshots = new Map<string, number>();

  constructor(private readonly registry: TableFilterRegistry, private readonly dataSource: DataSource,
    private readonly auditActors: AuditActorIdentityResolver = new AuditActorIdentityResolver(dataSource)) {}

  /** Metadata for one case packet. The domain supplies a fresh, scope-checked projection. */
  documentHeader(actor:TableFilterActor,resource:string) {
    this.assertPrintPermission(actor,resource);
    return { printedBy:this.printedByOf(actor), printedAt:new Date().toISOString() };
  }

  /** 打印能力清单：前端据此决定是否显示打印入口（后端仍会二次校验）。 */
  capabilities(actor: TableFilterActor) {
    return tableResourceRegistry.map((resource) => ({
      code: resource.code,
      label: resource.label,
      print: tablePrintResourceCapabilityOf(resource.code),
      allowed: this.hasPrintPermission(actor, resource.code)
    }));
  }

  /** 标准导出能力清单：不把“有按钮”当作授权，前端仅消费服务端结果。 */
  exportCapabilities(actor: TableFilterActor) {
    return tableResourceRegistry.map((resource) => ({
      code: resource.code,
      label: resource.label,
      supported: this.registry.has(resource.code),
      allowed: this.registry.has(resource.code) && this.hasExportPermission(actor, resource.code)
    }));
  }

  /** 打印清单：只做 count 与列/方向计算，不加载数据（超大数据先看真实条数再决定）。 */
  async manifest(resourceCode: string, query: TablePrintQuery, actor: TableFilterActor): Promise<TablePrintManifest> {
    const capability = tablePrintResourceCapabilityOf(resourceCode);
    if (capability.status !== "PRINTABLE") {
      throw new ForbiddenException(capability.reason ?? "该表不适用标准表格打印");
    }
    const { source: registeredSource, resource } = this.sourceFor(resourceCode);
    const source = { ...registeredSource, ...registeredSource.printVariant?.(query.context ?? {}) };
    this.assertPrintPermission(actor, resourceCode);
    source.authorize?.(actor);
    if (!this.canReadResource(actor, source)) throw new ForbiddenException("当前权限组没有此表的查看权限");
    const fields = this.printableFields(source, actor, query.columnKeys);
    if (!fields.length) throw new ForbiddenException("当前权限组没有可打印字段");
    const { rangeType, ids: selectedIds } = this.resolveRange(source, query);
    const total = rangeType === "SELECTED"
      ? await this.countSelected(source, actor, query, selectedIds, fields)
      : await this.countFiltered(source, actor, query, fields);
    const columns = this.columnsFor(source, fields);
    return {
      resource: resourceCode,
      title: resource.label,
      printable: true,
      total,
      columns,
      headerGroups: this.headerGroupsFor(source, columns),
      orientation: this.orientationFor(columns),
      batchSize: PRINT_BATCH_SIZE,
      confirmThreshold: PRINT_CONFIRM_THRESHOLD,
      largeWarningThreshold: PRINT_LARGE_WARNING_THRESHOLD
    };
  }

  /** 生成打印 DTO：筛选结果=全部匹配记录（受控分批）；打印已选=按稳定 ID 重新取数。 */
  async render(resourceCode: string, query: TablePrintQuery, actor: TableFilterActor): Promise<TablePrintDto> {
    const manifest = await this.manifest(resourceCode, query, actor);
    const { source: registeredSource, resource } = this.sourceFor(resourceCode);
    const source = { ...registeredSource, ...registeredSource.printVariant?.(query.context ?? {}) };
    const fields = this.printableFields(source, actor, query.columnKeys);
    const columns = this.columnsFor(source, fields);
    const { rangeType, ids: selectedIds } = this.resolveRange(source, query);
    const rows: Array<Record<string, unknown>> = [];
    let batches = 0;
    if (rangeType === "SELECTED") {
      /* 打印已选：后端按稳定 ID 重新取数（权限/租户/范围/字段权限重新校验），顺序沿用当前正式排序。 */
      for (let offset = 0; offset < selectedIds.length; offset += PRINT_BATCH_SIZE) {
        const chunk = selectedIds.slice(offset, offset + PRINT_BATCH_SIZE);
        const page = await this.fetchPage(source, actor, query, fields, 1, PRINT_BATCH_SIZE, chunk);
        rows.push(...page.rows);
        batches += 1;
        if (batches > MAX_BATCHES) throw new BadRequestException("打印数据过多，请进一步筛选后再打印");
      }
    } else {
      let page = 1;
      for (;;) {
        const result = await this.fetchPage(source, actor, query, fields, page, PRINT_BATCH_SIZE);
        rows.push(...result.rows);
        batches += 1;
        if (rows.length >= result.total || result.rows.length < PRINT_BATCH_SIZE) break;
        if (batches >= MAX_BATCHES) throw new BadRequestException(`打印数据超过 ${MAX_BATCHES * PRINT_BATCH_SIZE} 行，请进一步筛选后再打印`);
        page += 1;
      }
    }
    const keyField = recordKeyOf(source).field;
    const resolved = await this.resolveLabels(source, rows, fields, keyField, actor);
    const formatted = rows.map((row) => {
      const output: Record<string, string> = {};
      for (const field of fields) {
        const value = resolved.get(String(row[keyField]))?.[field.key] ?? row[field.key];
        output[field.key] = source.printDisplayValue?.(field, value, row) ?? this.formatValue(field, value);
      }
      return output;
    });
    this.logger.log(`打印 ${resourceCode}：rangeType=${rangeType} requestedCount=${selectedIds.length || "-"} printedCount=${formatted.length} 批次=${batches}`);
    return {
      title: resource.label,
      resource: resourceCode,
      columns,
      headerGroups: this.headerGroupsFor(source, columns),
      rows: formatted,
      meta: {
        resource: resourceCode,
        title: resource.label,
        rangeType,
        total: manifest.total,
        requestedCount: rangeType === "SELECTED" ? selectedIds.length : undefined,
        printedCount: formatted.length,
        orientation: manifest.orientation,
        filtered: Boolean(this.hasFilterGroup(query.filterGroup)),
        searched: String(query.search ?? "").trim() !== "",
        printedAt: new Date().toISOString(),
        /* KN-PRINT-001：打印人必须是可信认证身份的姓名，禁止显示 userId/UUID。 */
        printedBy: this.printedByOf(actor),
        batchSize: PRINT_BATCH_SIZE,
        batches
      }
    };
  }

  /**
   * KN-EXPORT-001：平台统一 XLSX 导出。导出与列表/打印共用 resource registry、FilterGroup、
   * 搜索、排序、字段权限、数据范围和 label 解析；只把输出格式换成 Excel，不在业务模块复制查询。
   */
  async exportXlsx(resourceCode: string, query: TablePrintQuery, actor: TableFilterActor): Promise<Buffer> {
    const registered = this.sourceFor(resourceCode);
    const resource = registered.resource;
    const source = { ...registered.source, ...registered.source.exportVariant?.(query.context ?? {}) };
    this.assertExportPermission(actor, resourceCode);
    source.authorize?.(actor);
    if (!this.canReadResource(actor, source)) throw new ForbiddenException("当前权限组没有此表的查看权限");
    const fields = this.exportableFields(source, actor, query.columnKeys);
    if (!fields.length) throw new ForbiddenException("当前权限组没有可导出字段");
    const includeDataId = query.includeDataId === true;
    if (query.includeDataId != null && typeof query.includeDataId !== "boolean") throw new BadRequestException("data_id 导出选项无效");
    if (includeDataId && resourceCode !== "mps-order-allocations") throw new BadRequestException("该表不支持导出 data_id");
    const { rangeType, ids: selectedIds } = this.resolveRange(source, query, true);

    const keyField = recordKeyOf(source).field;
    const rows: Array<Record<string, unknown>> = [];
    let page = 1;
    let total = 0;
    if (source.snapshotWorkbook) {
      const { limit, build } = source.snapshotWorkbook;
      if (rangeType === "ALL" || (rangeType === "FILTERED" && this.normalizeKeys(query.selectedIds).size)) {
        throw new BadRequestException("导出范围无效，请刷新页面后重试");
      }
      if (selectedIds.length > limit) throw new BadRequestException(`一次最多导出 ${limit} 条，请减少勾选后重试`);
      const active = this.activeSnapshots.get(resourceCode) ?? 0;
      if (active >= 2) throw new ConflictException("当前导出任务较多，请稍后重试");
      this.activeSnapshots.set(resourceCode, active + 1);
      try {
        const selected = rangeType === "SELECTED";
        const request = selected ? { ...query, search: undefined, filterGroup: undefined } : query;
        const snapshot = await this.queryRows(source, actor, request, fields, 1, limit + 1, selected ? selectedIds : undefined, "export");
        if (selected) {
          const returned = new Set(snapshot.rows.map(row => String(row[keyField])));
          if (snapshot.total !== selectedIds.length || returned.size !== selectedIds.length || selectedIds.some(id => !returned.has(id))) {
            throw new ConflictException("部分已选记录已失效或超出可导出范围，请刷新后重新选择");
          }
        }
        if (snapshot.total > limit) throw new BadRequestException(`导出最多 ${limit} 条，请缩小筛选范围后重试`);
        if (snapshot.rows.length !== snapshot.total) throw new ConflictException("导出结果不完整，请刷新页面后重试");
        const labels = await this.resolveLabels(source, snapshot.rows, fields, keyField, actor);
        const result = await build(fields, snapshot.rows, (field, row) => {
          const value = labels.get(String(row[keyField]))?.[field.key] ?? row[field.key];
          return source.exportDisplayValue?.(field, value, row) ?? (value == null ? "" : this.formatValue(field, value));
        }, actor);
        await source.recordExport?.({ rowCount: snapshot.total, rangeType, fields: fields.map(field => field.key), includeDataId }, actor);
        return result;
      } finally {
        const remaining = (this.activeSnapshots.get(resourceCode) ?? 1) - 1;
        if (remaining > 0) this.activeSnapshots.set(resourceCode, remaining);
        else this.activeSnapshots.delete(resourceCode);
      }
    }
    if (rangeType === "SELECTED") {
      /* 选择优先：搜索和筛选只描述页面视图，不得扩大或剔除已选集合；上下文及服务端权限仍强制执行。 */
      if (selectedIds.length > MAX_BATCHES * PRINT_BATCH_SIZE) throw new BadRequestException("已选记录过多，请分批选择后导出");
      const selectedQuery = { ...query, search: undefined, filterGroup: undefined };
      for (let offset = 0; offset < selectedIds.length; offset += PRINT_BATCH_SIZE) {
        const chunk = selectedIds.slice(offset, offset + PRINT_BATCH_SIZE);
        const result = await this.queryRows(source, actor, selectedQuery, fields, 1, PRINT_BATCH_SIZE, chunk, "export");
        const returnedIds = result.rows.map(row => String(row[keyField] ?? ""));
        const exactIds = returnedIds.length === chunk.length && new Set(returnedIds).size === chunk.length
          && chunk.every(id => returnedIds.includes(id));
        if (result.total !== chunk.length || !exactIds) {
          throw new ConflictException("部分选中记录已失效或超出当前可导出范围，请刷新后重新选择");
        }
        total += result.total;
        rows.push(...result.rows);
      }
    } else {
      const exportQuery = rangeType === "ALL" ? { ...query, search: undefined, filterGroup: undefined } : query;
      for (;;) {
        const result = await this.queryRows(source, actor, exportQuery, fields, page, PRINT_BATCH_SIZE, undefined, "export");
        total = result.total;
        rows.push(...result.rows);
        if (rows.length >= total || result.rows.length < PRINT_BATCH_SIZE) break;
        if (page >= Math.ceil((source.exportMaxRows ?? MAX_BATCHES * PRINT_BATCH_SIZE) / PRINT_BATCH_SIZE)) throw new BadRequestException(`导出数据超过 ${source.exportMaxRows ?? MAX_BATCHES * PRINT_BATCH_SIZE} 行，请进一步筛选后再导出`);
        page += 1;
      }
    }

    const resolved = await this.resolveLabels(source, rows, fields, keyField, actor);
    // Validated large sources use the platform's streaming XLSX writer to avoid millions of resident cells.
    const large=(source.exportMaxRows??0)>MAX_BATCHES*PRINT_BATCH_SIZE;
    const stream=new PassThrough();const chunks:Buffer[]=[];
    stream.on('data',chunk=>chunks.push(Buffer.from(chunk)));
    const ended=large?new Promise<void>((resolve,reject)=>{stream.on('end',resolve);stream.on('error',reject);}):undefined;
    const workbook=large?new PlatformStreamingWorkbook({stream,useSharedStrings:false}):new ExcelJS.Workbook();
    workbook.creator = "KDOS 平台";
    const sheet = workbook.addWorksheet(resource.label.slice(0, 31),{views:[{state:'frozen',ySplit:1}]});
    sheet.columns = [
      ...fields.map((field) => ({ header: field.label, key: field.key, width: Math.max(12, this.widthFor(field) * 1.5) })),
      ...(includeDataId ? [{ header: "data_id", key: "data_id", width: 38 }, { header: "版本", key: "version", width: 12, hidden: true }] : [])
    ];
    for (const field of fields) {
      if (field.excelFormat === "percentage") sheet.getColumn(field.key).numFmt = "0.00%";
    }
    for (const row of rows) {
      const output: Record<string, string | number> = {};
      for (const field of fields) {
        const value = resolved.get(String(row[keyField] ?? ""))?.[field.key] ?? row[field.key];
        if (field.excelFormat === "percentage") {
          if (value == null || value === "") output[field.key] = "";
          else {
            const numeric = Number(value);
            if (!Number.isFinite(numeric)) throw new BadRequestException(`字段 ${field.label} 不是有效百分比数值`);
            output[field.key] = field.percentageScale === "percent" ? Number((numeric / 100).toFixed(10)) : numeric;
          }
        } else {
          output[field.key] = source.exportDisplayValue?.(field, value, row) ?? (source.exportNullAsBlank && value == null ? "" : source.exportExactNumbers && field.type === "number" && value != null ? String(value) : this.formatValue(field, value));
        }
      }
      if (includeDataId) {
        const dataId = String(row[keyField] ?? "");
        const version = Number(row.version);
        if (!dataId || !Number.isInteger(version) || version < 1) throw new ConflictException("订单分配导出缺少稳定记录身份或版本，请刷新后重试");
        output.data_id = dataId;
        output.version = String(version);
      }
      const added=sheet.addRow(output);if(large)added.commit();
    }
    if (includeDataId) sheet.getColumn(fields.length + 2).hidden = true;
    if(!large)sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.autoFilter = { from: "A1", to: `${this.columnLetter(Math.max(fields.length, 1))}1` };
    let result: Buffer;
    if(workbook instanceof ExcelJS.stream.xlsx.WorkbookWriter){await workbook.commit();await ended;result=Buffer.concat(chunks);}
    else { stream.destroy(); result=Buffer.from(await workbook.xlsx.writeBuffer()); }
    await source.recordExport?.({ rowCount: rows.length, rangeType, fields: fields.map(field=>field.key), includeDataId }, actor);
    return result;
  }

  /** 打印人展示值：displayName → username → "—"（userId 仅用于审计与内部识别，不上纸）。 */
  private printedByOf(actor: TableFilterActor) {
    const display = String(actor.displayName ?? "").trim();
    if (display) return display;
    const username = String(actor.username ?? "").trim();
    return username || "—";
  }

  private sourceFor(resourceCode: string) {
    const resource = tableResourceRegistry.find((entry) => entry.code === resourceCode);
    if (!resource) throw new BadRequestException("表单资源不存在");
    const source = this.registry.get(resourceCode);
    return { resource, source };
  }

  private hasPrintPermission(actor: TableFilterActor, resource: string) {
    const permissions = actor.permissions ?? [];
    return actor.isSystemAdmin === true || permissions.includes("*")
      || permissions.includes(`${resource}:*:batch_print`) || permissions.includes(`${resource}:*:*`);
  }

  private hasExportPermission(actor: TableFilterActor, resource: string) {
    const permissions = actor.permissions ?? [];
    return actor.isSystemAdmin === true || permissions.includes("*")
      || isTableResourceModuleAdmin(resource,actor.moduleAdminCodes)
      || permissions.includes(`${resource}:*:export`) || permissions.includes(`${resource}:*:*`);
  }

  private assertExportPermission(actor: TableFilterActor, resource: string) {
    if (!this.hasExportPermission(actor, resource)) throw new ForbiddenException("没有该表导出权限");
  }

  private assertPrintPermission(actor: TableFilterActor, resource: string) {
    if (!this.hasPrintPermission(actor, resource)) throw new ForbiddenException("没有该表打印权限");
  }

  private canReadResource(actor: TableFilterActor, source: TableFilterSource) {
    if (actor.isSystemAdmin === true || (actor.permissions ?? []).includes("*")) return true;
    const permissions = actor.permissions ?? [];
    return isTableResourceModuleAdmin(source.code,actor.moduleAdminCodes)
      || permissions.includes(`${source.code}:*:read`);
  }

  private canReadField(actor: TableFilterActor, resource: string, key: string) {
    const permissions = actor.permissions ?? [];
    return actor.isSystemAdmin === true || permissions.includes("*")
      || isTableResourceModuleAdmin(resource,actor.moduleAdminCodes)
      || permissions.includes(`${resource}:${key}:read`);
  }

  /** 打印列 = 正式 metadata ∩ 字段读权限 ∩ 客户端可收窄集合；客户端无法扩大字段。 */
  private printableFields(source: TableFilterSource, actor: TableFilterActor, columnKeys: unknown) {
    if (columnKeys != null && !Array.isArray(columnKeys) && typeof columnKeys !== "string") throw new BadRequestException("打印字段格式无效");
    const requested = [...this.normalizeKeys(columnKeys)];
    if (columnKeys != null && !requested.length) throw new BadRequestException("请至少选择一个打印字段");
    const known = new Map(source.fields.map(field => [field.key, field]));
    const ordered = columnKeys == null ? source.fields : requested.flatMap(key => known.has(key) ? [known.get(key)!] : []);
    return ordered
      .filter(field => isTablePrintFieldPrintable(field))
      .filter(field => source.fieldReadPermission?.(actor, field.key) ?? this.canReadField(actor, source.code, field.key))
      .filter(field => this.supportsValue(field, source));
  }

  private exportableFields(source: TableFilterSource, actor: TableFilterActor, columnKeys: unknown) {
    const requested = [...this.normalizeKeys(columnKeys)];
    const known = new Map(source.fields.map(field => [field.key, field]));
    // Explicit empty columns must never expand into every field.
    const ordered = columnKeys == null ? source.fields : requested.flatMap(key => known.has(key) ? [known.get(key)!] : []);
    return ordered
      .filter(field => isTablePrintFieldSafe(field.key) && field.printable !== false && !["id", "tenantId", "version", "sourceKey", "sourceOrderLineId", "importBatchId"].includes(field.key))
      .filter(field => source.fieldReadPermission?.(actor, field.key) ?? this.canReadField(actor, source.code, field.key))
      .filter(field => this.supportsValue(field, source));
  }

  /** 没有列/表达式绑定、也没有批解析器的字段不进入打印（例如纯前端派生的展示字段）。 */
  private supportsValue(field: TablePermissionFieldDefinition, source: TableFilterSource) {
    if (source.columns[field.key] || source.expressions?.[field.key]) return true;
    if (source.printResolvers?.[field.key]) return true;
    return false;
  }

  private normalizeKeys(value: unknown) {
    if (value == null || value === "") return new Set<string>();
    const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
    return new Set(list.map((entry) => String(entry).trim()).filter(Boolean));
  }

  /** 显式解析行范围：SELECTED 必须带合法稳定 ID，否则 400，绝不退化为 FILTERED。 */
  private resolveRange(source: TableFilterSource, query: TablePrintQuery): { rangeType: "FILTERED" | "SELECTED"; ids: string[] };
  private resolveRange(source: TableFilterSource, query: TablePrintQuery, allowAll: true): { rangeType: "FILTERED" | "SELECTED" | "ALL"; ids: string[] };
  private resolveRange(source: TableFilterSource, query: TablePrintQuery, allowAll = false) {
    const raw = query.rangeType == null || String(query.rangeType).trim() === "" ? "FILTERED" : String(query.rangeType).toUpperCase();
    if (raw !== "FILTERED" && raw !== "SELECTED" && !(allowAll && raw === "ALL")) throw new BadRequestException("数据范围只能是 FILTERED、SELECTED 或 ALL");
    if (raw === "FILTERED") return { rangeType: "FILTERED" as const, ids: [] as string[] };
    if (raw === "ALL") {
      if (query.selectedIds != null && this.normalizeKeys(query.selectedIds).size) throw new BadRequestException("全部数据导出不能携带已选记录");
      return { rangeType: "ALL" as const, ids: [] as string[] };
    }
    const ids = this.normalizeSelectedIds(source, query.selectedIds);
    if (!ids.length) throw new BadRequestException("已选范围必须提供有效的记录 ID");
    return { rangeType: "SELECTED" as const, ids };
  }

  /** 按资源正式主键类型校验稳定 ID（不假设所有 resource 都是 UUID）。 */
  private normalizeSelectedIds(source: TableFilterSource, value: unknown): string[] {
    const key = recordKeyOf(source);
    const list = value == null || value === "" ? [] : Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
    const ids = list.flatMap((entry) => String(entry).split(",")).map((entry) => entry.trim()).filter(Boolean);
    if (ids.some(id => !this.isValidKey(key.type, id))) throw new BadRequestException("已选记录 ID 格式无效，请刷新后重新选择");
    return [...new Set(ids)];
  }

  private isValidKey(type: "uuid" | "text" | "integer" | "bigint", value: string) {
    if (!value) return false;
    if (type === "uuid") return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
    if (type === "integer" || type === "bigint") return /^-?\d{1,19}$/.test(value);
    return value.length <= 200;
  }

  private hasFilterGroup(filterGroup: unknown) {
    return filterGroup != null && String(filterGroup).trim() !== "";
  }

  private columnsFor(source: TableFilterSource, fields: TablePermissionFieldDefinition[]): TablePrintColumn[] {
    return fields.map((field) => ({
      key: field.key,
      label: field.printLabel ?? field.label,
      align: field.type === "number" || field.type === "boolean" ? "right" : "left",
      width: this.widthFor(field)
    }));
  }

  private widthFor(field: TablePermissionFieldDefinition) {
    if (field.type === "date" || field.type === "datetime") return 10;
    if (field.type === "boolean" || field.format === "integer") return 6;
    if (field.type === "number") return 9;
    if (field.key === "itemName" || field.key === "remark" || field.key === "description" || field.key === "title") return 22;
    if (field.type === "member" || field.type === "department" || field.type === "reference") return 14;
    return 12;
  }

  private columnLetter(value: number) {
    let number = Math.max(1, Math.floor(value)); let result = "";
    while (number > 0) { const remainder = (number - 1) % 26; result = String.fromCharCode(65 + remainder) + result; number = Math.floor((number - 1) / 26); }
    return result;
  }

  /** A4 自动方向：宽表优先横向，列少优先纵向（平台统一判断，各页面不自行猜）。 */
  private orientationFor(columns: TablePrintColumn[]): TablePrintOrientation {
    const total = columns.reduce((sum, column) => sum + column.width, 0);
    return total > 130 ? "landscape" : "portrait";
  }

  private headerGroupsFor(source: TableFilterSource, columns: TablePrintColumn[]): TablePrintHeaderGroup[] {
    return orderedPrintHeaderGroups(columns.map(column => column.key), source.printHeaderGroups ?? []);
  }

  private async countFiltered(source: TableFilterSource, actor: TableFilterActor, query: TablePrintQuery, fields: TablePermissionFieldDefinition[]) {
    const result = await this.queryRows(source, actor, query, fields, 1, 1);
    return result.total;
  }

  /** 打印已选的计数同样必须带上页面上下文/搜索/FilterGroup（例如 users 的部门/状态、主计划视图）。 */
  private async countSelected(source: TableFilterSource, actor: TableFilterActor, query: TablePrintQuery, ids: string[], fields: TablePermissionFieldDefinition[]) {
    const result = await this.queryRows(source, actor, query, fields, 1, 1, ids);
    return result.total;
  }

  private async fetchPage(source: TableFilterSource, actor: TableFilterActor, query: TablePrintQuery, fields: TablePermissionFieldDefinition[], page: number, pageSize: number, ids?: string[]) {
    return this.queryRows(source, actor, query, fields, page, pageSize, ids);
  }

  /** 统一数据入口：模块 provider 优先（能正确处理 ACTUAL/PENDING、users 上下文等），否则用注册表的通用 SQL。 */
  private async queryRows(
    source: TableFilterSource, actor: TableFilterActor, query: TablePrintQuery,
    fields: TablePermissionFieldDefinition[], page: number, pageSize: number, ids?: string[], action = "read"
  ) {
    const sortKey = String(query.sortField ?? "");
    const sortPermissionField = source.sortAliases?.[sortKey]?.permissionField ?? sortKey;
    if (sortKey && !source.fields.some((field) => field.key === sortPermissionField)) throw new BadRequestException("排序字段无效");
    if (sortKey && !(source.fieldReadPermission?.(actor, sortPermissionField) ?? this.canReadField(actor, source.code, sortPermissionField))) throw new ForbiddenException("当前权限组不能按该字段排序");
    const rowQuery: TablePrintRowQuery = {
      search: String(query.search ?? "").trim(),
      filterGroup: query.filterGroup,
      sortField: query.sortField,
      sortOrder: query.sortOrder,
      context: query.context ?? {},
      ids,
      fieldKeys: fields.map((field) => field.key),
      page,
      pageSize,
      actor,
      action
    };
    if (source.printRows) return source.printRows(rowQuery);
    return this.genericRows(source, rowQuery);
  }

  /** 通用 SQL 打印查询：复用注册表列绑定 + 平台编译器（无第二套 FilterCompiler）。 */
  private async genericRows(source: TableFilterSource, query: TablePrintRowQuery) {
    const params: unknown[] = [query.actor.tenantId];
    const clauses = [this.scopedWhere(source, await source.buildScope(query.actor, params, query.action ?? "read")), await source.buildContext?.(query.context, params, query.actor) ?? "1=1"];
    if (query.search && source.buildSearch) {
      clauses.push(await source.buildSearch(query.search, query.actor, params));
    } else if (query.search) {
      const searchKeys = source.searchColumns?.length
        ? source.searchColumns
        : tablePermissionFieldsFor(source.code as TableResourceCode)
          .filter((field) => ["text", "number", "dictionary", "reference", "member", "department"].includes(field.type))
          .map((field) => field.key);
      const searchable = searchKeys.filter((key) => this.canReadField(query.actor, source.code, key)).map((key) => source.columns[key]).filter(Boolean) as string[];
      if (searchable.length) {
        params.push(`%${query.search}%`);
        clauses.push(`(${searchable.map((column) => `COALESCE(record.${column}::text,'') ILIKE $${params.length}`).join(" OR ")})`);
      }
    }
    const fields = tablePermissionFieldsFor(source.code as TableResourceCode);
    if (this.hasFilterGroup(query.filterGroup)) {
      const compiler = new SqlFilterCompiler(
        fields, this.expressions(source),
        (key: string) => query.fieldKeys.includes(key) || this.canReadField(query.actor, source.code, key),
        (column: string) => column
      );
      clauses.push(compiler.compile(query.filterGroup, params));
    }
    const key = recordKeyOf(source);
    if (query.ids?.length) {
      params.push(query.ids);
      const keyColumn = source.columns[key.field] ?? key.field;
      const cast = key.type === "uuid" ? "uuid" : key.type === "bigint" ? "bigint" : key.type === "integer" ? "integer" : "text";
      clauses.push(`record.${keyColumn} = ANY($${params.length}::${cast}[])`);
    }
    const where = clauses.filter((clause) => clause && clause !== "1=1").join(" AND ") || "1=1";
    const selected = [
      `record.${source.columns[recordKeyOf(source).field] ?? recordKeyOf(source).field} AS "${recordKeyOf(source).field}"`,
      ...Object.entries(source.columns).filter(([key]) => query.fieldKeys.includes(key)).map(([key, column]) => `record.${column} AS "${key}"`),
      ...Object.entries(source.expressions ?? {}).filter(([key]) => query.fieldKeys.includes(key) && !source.columns[key]).map(([key, expression]) => `${expression} AS "${key}"`)
    ];
    const sortColumn = query.sortField ? (source.sortAliases?.[String(query.sortField)]?.expression ?? (source.columns[String(query.sortField)] ? `record.${source.columns[String(query.sortField)]}` : source.expressions?.[String(query.sortField)])) : undefined;
    const keyColumn = source.columns[recordKeyOf(source).field];
    const orderBy = registeredOrderBy(source, sortColumn, query.sortOrder, key => this.canReadField(query.actor, source.code, key)) ?? (sortColumn
      ? `${sortColumn} ${String(query.sortOrder).toLowerCase() === "desc" ? "DESC" : "ASC"} NULLS LAST`
      : keyColumn ? `record.${keyColumn}` : "record.ctid");
    const run = source.runQuery ?? ((sql: string, values: unknown[]) => this.dataSource.query(sql, values));
    const [{ count }] = await run(`SELECT count(*)::integer count FROM ${source.table} record WHERE ${where}`, params) as Array<{ count: number }>;
    const paged = [...params, query.pageSize, (query.page - 1) * query.pageSize];
    const rows = await run(
      `SELECT ${selected.join(",")} FROM ${source.table} record WHERE ${where} ORDER BY ${orderBy} LIMIT $${paged.length - 1} OFFSET $${paged.length}`,
      paged
    );
    return { rows, total: Number(count) };
  }

  private scopedWhere(source: TableFilterSource, scope: string) {
    const tenant = source.tenantColumn === undefined ? "tenant_id" : source.tenantColumn;
    const clauses = tenant ? [`record.${tenant}=$1`, scope] : [scope];
    const where = clauses.filter((clause) => clause && clause !== "1=1").join(" AND ") || "1=1";
    if (where.includes("$1")) return where;
    return `$1::text IS NOT NULL AND (${where === "1=1" ? "1=1" : where})`;
  }

  private expressions(source: TableFilterSource) {
    return {
      ...Object.fromEntries(Object.entries(source.columns).map(([key, column]) => [key, `record.${column}`])),
      ...(source.expressions ?? {})
    };
  }

  /** 批量 label 解析（dictionary/member/department/reference），禁止 N+1。 */
  private async resolveLabels(source: TableFilterSource, rows: Array<Record<string, unknown>>, fields: TablePermissionFieldDefinition[], keyField = "id", actor?: TableFilterActor) {
    const resolved = new Map<string, Record<string, unknown>>();
    const auditFields = fields.filter(isAuditActorField);
    if (auditFields.length) {
      const values = rows.flatMap((row) => auditFields.flatMap((field) => row[field.key] == null ? [] : [String(row[field.key])]));
      const labels = await this.auditActors.resolve(values);
      for (const row of rows) {
        const formatted: Record<string, unknown> = {};
        for (const field of auditFields) if (row[field.key] != null) formatted[field.key] = labels.get(String(row[field.key]));
        resolved.set(String(row[keyField] ?? ""), formatted);
      }
    }
    const labelFields = fields.filter((field) => !isAuditActorField(field) &&
      (["dictionary", "member", "department", "reference"].includes(field.type) || source.printResolvers?.[field.key]));
    const resolvers: Array<Promise<void>> = [];
    for (const field of labelFields) {
      const resolver = source.printResolvers?.[field.key] ?? this.defaultResolver(field, source);
      if (!resolver) continue;
      resolvers.push(resolver(rows, actor).then((values) => {
        for (const row of rows) {
          const id = String(row[keyField] ?? "");
          const value = values.get(id);
          if (value === undefined) continue;
          resolved.set(id, { ...(resolved.get(id) ?? {}), [field.key]: value });
        }
      }));
    }
    await Promise.all(resolvers);
    return resolved;
  }

  private defaultResolver(field: TablePermissionFieldDefinition, source: TableFilterSource) {
    const expression = source.columns[field.key] ?? source.expressions?.[field.key];
    if (!expression) return null;
    /* 单次批量查询：收集本批所有行的原始值后一次性解析（不是每行一次）。 */
    return async (rows: Array<Record<string, unknown>>) => {
      const values = new Map<string, unknown[]>();
      for (const row of rows) {
        const raw = row[field.key];
        const list = Array.isArray(raw) ? raw : raw == null || raw === "" ? [] : [raw];
        if (list.length) values.set(String(row.id ?? ""), list);
      }
      const output = new Map<string, unknown>();
      if (!values.size) return output;
      if (field.options?.length) {
        const labels = new Map(field.options.map((option) => [String(option.value), option.label]));
        for (const [id, list] of values) output.set(id, list.map((value) => labels.get(String(value)) ?? String(value)));
        return output;
      }
      const keys = [...new Set([...values.values()].flat().map((value) => String(value)).filter(Boolean))];
      const lookup = await this.lookupLabels(field, keys);
      for (const [id, list] of values) output.set(id, list.map((value) => lookup.get(String(value)) ?? "").filter(Boolean));
      return output;
    };
  }

  /** 一次查询解析一批 ID → 正式 label（成员/部门/引用）。 */
  private async lookupLabels(field: TablePermissionFieldDefinition, keys: string[]) {
    const lookup = new Map<string, string>();
    if (!keys.length) return lookup;
    if (field.type === "member") {
      const rows = await this.dataSource.query(`SELECT id, COALESCE(NULLIF(display_name,''),username) label FROM users WHERE id = ANY($1::uuid[])`, [keys]);
      for (const row of rows) lookup.set(String(row.id), String(row.label));
      return lookup;
    }
    if (field.type === "department") {
      const rows = await this.dataSource.query(`SELECT id, name label FROM organization_units WHERE id = ANY($1::uuid[])`, [keys]);
      for (const row of rows) lookup.set(String(row.id), String(row.label));
      return lookup;
    }
    if (field.type === "reference" && field.filterBinding?.referenceResource) {
      const target = this.registry.get(field.filterBinding.referenceResource);
      const labelColumns = (field.filterBinding.labelField ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
      const labelExpression = labelColumns.length
        ? (labelColumns.length > 1 ? `concat_ws(' ',${labelColumns.map((column) => `target.${column}`).join(",")})` : `target.${labelColumns[0]}`)
        : "target.id::text";
      const targetRun = target.runQuery ?? ((sql: string, values: unknown[]) => this.dataSource.query(sql, values));
      const rows = await targetRun(`SELECT target.id, COALESCE(${labelExpression},target.id::text) AS label FROM ${target.table} target WHERE target.id = ANY($1::uuid[])`, [keys]);
      for (const row of rows) lookup.set(String(row.id), String(row.label));
      return lookup;
    }
    /* 动态字典（如设备故障原因）：按值本身输出，字典 label 由 resolver 提供。 */
    for (const key of keys) lookup.set(key, key);
    return lookup;
  }

  /** 统一字段格式化：不允许把数据库原始值直接上纸。 */
  formatValue(field: TablePermissionFieldDefinition, value: unknown): string {
    if (value === null || value === undefined) return "—";
    if (Array.isArray(value)) {
      const parts = value.map((entry) => this.formatScalar(field, entry)).filter((entry) => entry && entry !== "—");
      return parts.length ? parts.join("、") : "—";
    }
    return this.formatScalar(field, value);
  }

  private formatScalar(field: TablePermissionFieldDefinition, value: unknown): string {
    if (value === null || value === undefined || value === "") return "—";
    if (isAuditActorField(field)) return formatAuditActor(value);
    if (field.type === "boolean") return value === true || value === "true" || value === "t" ? "是" : "否";
    if (field.type === "date") return this.formatDate(value);
    if (field.type === "datetime") return this.formatDateTime(value);
    if (field.type === "number") return this.formatNumber(field, value);
    return String(value);
  }

  private formatDate(value: unknown) {
    if (value instanceof Date) return this.toShanghaiDate(value);
    const text = String(value).slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : String(value);
  }

  /** 时间戳按系统正式时区（Asia/Shanghai）输出，不打印原始 UTC 字符串。 */
  private formatDateTime(value: unknown) {
    const date = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(date.getTime())) return String(value);
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
    }).formatToParts(date);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
    return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`;
  }

  private toShanghaiDate(date: Date) {
    const parts = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "01";
    return `${get("year")}-${get("month")}-${get("day")}`;
  }

  private formatNumber(field: TablePermissionFieldDefinition, value: unknown) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return String(value);
    if (field.format === "durationMinutes") {
      const minutes = Math.round(numeric);
      const hours = Math.floor(minutes / 60);
      return hours ? `${hours}小时${minutes % 60}分钟` : `${minutes}分钟`;
    }
    if (field.format === "percentage") {
      /* 按 metadata 的真实尺度：ratio（0..1）显示为百分比；percent（0..100）原样显示。 */
      const percent = field.percentageScale === "percent" ? numeric : numeric * 100;
      return `${this.trimNumber(percent)}%`;
    }
    if (field.format === "integer") return String(Math.round(numeric));
    if (field.format === "currency") return numeric.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return this.trimNumber(numeric);
  }

  private trimNumber(value: number) {
    return String(Math.round(value * 10000) / 10000);
  }

  /** 前端可得：能力 + 允许的打印动作。 */
  entryPoints(actor: TableFilterActor) {
    return tableResourceRegistry
      .filter((resource) => tablePrintResourceCapabilityOf(resource.code).status === "PRINTABLE")
      .map((resource) => ({ code: resource.code, label: resource.label, allowed: this.hasPrintPermission(actor, resource.code) }));
  }
}
