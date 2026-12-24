import { PassThrough } from "node:stream";
import { setImmediate as yieldToLoop } from "node:timers/promises";
import { PlatformStreamingWorkbook } from "../../common/printing/streaming-workbook";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import type { TablePermissionFieldDefinition } from "@kdos/contracts";
import type { TableFilterSource } from "../../common/filtering/table-filter.registry";
import { hasMasterPlanFieldPermission, type MasterPlanActor } from "./master-plan.types";

export const BASE_EXPORT_LIMIT = 5000;
const resource = "mps-base-plans";
const marker = "BASE_UPDATE_V1";
// Separate headers make older API versions reject these files rather than importing the displayed snapshot.
const identity = ["更新记录ID", "更新版本", "更新校验"];
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64");
const normalized = (value: string) => value.replace(/\r\n?/g, "\n").trim();
const writable = (field: TablePermissionFieldDefinition, actor: MasterPlanActor) => field.editable
  && hasMasterPlanFieldPermission(actor, resource, field.key, "read")
  && hasMasterPlanFieldPermission(actor, resource, field.key, "update");

export const basePlanExport: NonNullable<TableFilterSource["snapshotWorkbook"]> = {
  limit: BASE_EXPORT_LIMIT,
  async build(fields, rows, display, actor) {
    const principal: MasterPlanActor = { ...actor, username: actor.username ?? "", tableDataScopes: actor.tableDataScopes ?? [], requestId: "", source: "web" };
    const stream = new PassThrough();
    const chunks: Buffer[] = [];
    stream.on("data", chunk => chunks.push(Buffer.from(chunk)));
    const book = new PlatformStreamingWorkbook({ stream, useStyles: true, useSharedStrings: false });
    const sheet = book.addWorksheet("事业部基础计划表", { views: [{ state: "frozen", ySplit: 1 }] });
    const schema = book.addWorksheet("_字段定义", { state: "veryHidden" });
    schema.addRow(["resource", resource, "UPDATE", marker]);
    schema.addRow(["key", "column", "label", "BLANK_UNCHANGED_CLEAR_TOKEN"]);
    const editable = fields.map(field => Boolean(writable(field, principal)));
    sheet.columns = [
      ...fields.map(field => ({ header: field.label, width: Math.max(16, field.label.length * 2 + 6) })),
      ...identity.map(header => ({ header, width: 16, hidden: true }))
    ];
    fields.forEach((field, index) => {
      schema.addRow([field.key, index + 1, field.label, editable[index] ? "UPDATE" : "READ"]);
      const cell = sheet.getCell(1, index + 1);
      cell.font = { bold: true };
      cell.note = editable[index] ? "仅限获权行。空白不修改，输入【清空】申请清空。请保留隐藏列并整行排序。" : "只读列";
    });
    const keys = fields.map(field => field.key);
    let count = 0;
    for (const row of rows) {
      const allowed = row.canUpdate === true && editable.some(Boolean);
      const id = allowed ? String(row.id ?? "") : "";
      const version = allowed ? String(row.version ?? "") : "";
      if (allowed && (!id || !/^[1-9]\d*$/.test(version))) throw new ConflictException("缺少记录标识或版本，请刷新后重试");
      const values = fields.map(field => display(field, row));
      if (values.some(value => value.length > 32767)) throw new BadRequestException("单元格内容超过 Excel 长度限制，请缩小导出范围");
      const original = values.map(value => fingerprint(normalized(value)));
      const check = fingerprint([marker, keys, editable, id, version, original]);
      sheet.addRow([...values, id, version, JSON.stringify([check, ...original])]).commit();
      if (++count % 100 === 0) await yieldToLoop();
    }
    // Include hidden columns so Excel sorts identity and values together.
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: fields.length + identity.length } };
    await book.commit();
    return Buffer.concat(chunks);
  }
};

/** Detect changed cells only. Fingerprints are NOT authorization. Preview and confirm recheck permissions, scope and version. */
export function prepareBaseUpdates(sheet: ExcelJS.Worksheet, schema: ExcelJS.Worksheet | undefined,
  headers: Map<string, number>, fields: TablePermissionFieldDefinition[], actor: MasterPlanActor) {
  if (schema?.getCell("D1").text !== marker && !identity.some(label => headers.has(label))) return;
  const invalid = (row?: number): never => {
    throw new BadRequestException(`${row ? `第 ${row} 行` : ""}导出文件结构或更新信息已变化，请重新导出并保留隐藏列`);
  };
  if (sheet.rowCount > BASE_EXPORT_LIMIT + 1) throw new BadRequestException("导出文件最多允许更新 5000 行");
  if (!schema || schema.getCell("D1").text !== marker || schema.getCell("C1").text !== "UPDATE"
      || schema.getCell("D2").text !== "BLANK_UNCHANGED_CLEAR_TOKEN" || identity.some(label => !headers.has(label))
      || headers.size !== schema.rowCount - 2 + identity.length || schema.rowCount > fields.length + 2) return invalid();
  const columns = Array.from({ length: schema.rowCount - 2 }, (_, i) => {
    const key = schema.getCell(i + 3, 1).text;
    const field = fields.find(entry => entry.key === key);
    if (!field || schema.getCell(i + 3, 3).text !== field.label || !headers.has(field.label)) return invalid();
    return { field, index: headers.get(field.label)!, editable: schema.getCell(i + 3, 4).text === "UPDATE" };
  });
  const keys = columns.map(column => column.field.key);
  const editable = columns.map(column => column.editable);
  if (!keys.length || new Set(keys).size !== keys.length) return invalid();
  const changes = new Set<number>();
  const seen = new Set<string>();
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const [id, version, info] = identity.map(label => {
      const cell = row.getCell(headers.get(label)!);
      if (cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Error) return invalid(number);
      return cell.text.trim();
    });
    let data: unknown;
    try { data = JSON.parse(info ?? ""); } catch { return invalid(number); }
    if (!Array.isArray(data) || data.length !== keys.length + 1 || data[0] !== fingerprint([marker, keys, editable, id, version, data.slice(1)])) return invalid(number);
    if (id && seen.has(id)) return invalid(number);
    if (id) seen.add(id);
    columns.forEach(({ field, index, editable: canEdit }, i) => {
      const cell = row.getCell(index);
      if (cell.type === ExcelJS.ValueType.Formula || cell.type === ExcelJS.ValueType.Error) {
        throw new BadRequestException(`第 ${number} 行${field.label}不能包含公式或错误值`);
      }
      const raw = cell.value instanceof Date ? cell.value.toISOString().slice(0, 10) : normalized(cell.text);
      if (!raw || data[i + 1] === fingerprint(raw)) {
        cell.value = null;
        return;
      }
      if (!id || !version || !canEdit || !writable(field, actor)) {
        throw new BadRequestException(`第 ${number} 行${field.label}不允许更新，请核对权限或重新导出`);
      }
      changes.add(number);
    });
  });
  if (!changes.size) throw new BadRequestException("没有检测到可更新的变更，空白单元格表示不修改");
  headers.set("记录ID", headers.get("更新记录ID")!);
  headers.set("版本", headers.get("更新版本")!);
  return changes;
}
