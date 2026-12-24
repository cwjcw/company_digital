import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { AdvancedFilterGroup } from "./advanced-filter";

export type TableExportRequest = {
  filename?: string;
  resource: string;
  /** Explicit row range; selected exports never fall back to the current view. */
  rangeType: "FILTERED" | "SELECTED" | "ALL";
  /** Stable record IDs, preserved across server pages and revalidated by the API. */
  selectedIds?: string[];
  search?: string;
  filterGroup?: AdvancedFilterGroup | null;
  sortField?: string;
  sortOrder?: "asc" | "desc";
  context?: Record<string, unknown>;
  columnKeys?: string[];
  includeDataId?: boolean;
};

export type TableExportCapability = { code: string; supported: boolean; allowed: boolean };

export function useTableExportCapabilities() {
  return useQuery({
    queryKey: ["table-export-capabilities"],
    queryFn: () => api<TableExportCapability[]>("/table-exports/capabilities"),
    staleTime: 300_000
  });
}

export function tableExportAllowed(capabilities: TableExportCapability[] | undefined, resource: string) {
  if (!Array.isArray(capabilities)) return false;
  const entry = capabilities.find((candidate) => candidate.code === resource);
  return Boolean(entry?.supported && entry.allowed);
}

export async function exportTable(request: TableExportRequest) {
  const rangeType = request.rangeType;
  if (rangeType !== "FILTERED" && rangeType !== "SELECTED" && rangeType !== "ALL") throw new Error("导出模式无效");
  if (rangeType === "SELECTED" && !request.selectedIds?.length) throw new Error("请先选择要导出的记录");
  if (rangeType !== "SELECTED" && request.selectedIds?.length) throw new Error("当前导出范围不能携带选中记录");
  const path = `/table-exports/${encodeURIComponent(request.resource)}`;
  const timeout = request.resource === "mps-base-plans" && typeof AbortSignal.timeout === "function"
    ? { signal: AbortSignal.timeout(60_000) } : undefined;
  const blob = rangeType === "SELECTED"
    ? await api<Blob>(path, { ...timeout, method: "POST", body: JSON.stringify({
      rangeType, selectedIds: [...new Set(request.selectedIds!.map(String))], sortField: request.sortField,
      sortOrder: request.sortOrder, context: request.context ?? {}, columnKeys: request.columnKeys,
      includeDataId: request.includeDataId
    }) })
    : await api<Blob>(`${path}?${new URLSearchParams({
      rangeType,
      ...(request.search?.trim() ? { search: request.search.trim() } : {}),
      ...(request.filterGroup && (request.filterGroup.rules.length || request.filterGroup.groups?.length) ? { filterGroup: JSON.stringify(request.filterGroup) } : {}),
      ...(request.sortField ? { sortField: request.sortField } : {}),
      ...(request.sortOrder ? { sortOrder: request.sortOrder } : {}),
      ...(request.context && Object.keys(request.context).length ? { context: JSON.stringify(request.context) } : {}),
      ...(request.columnKeys ? { columnKeys: request.columnKeys.join(",") } : {}),
      ...(request.includeDataId != null ? { includeDataId: String(request.includeDataId) } : {})
    })}`, timeout);
  if (!(blob instanceof Blob) || blob.size === 0) throw new Error("导出文件为空");
  if (request.resource === "mps-base-plans" && !(await hasWorkbookHeader(blob))) {
    throw new Error("未收到有效的 Excel 文件，请刷新后重新导出");
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = request.filename ?? `${request.resource}.xlsx`; link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), request.resource === "mps-base-plans" ? 30_000 : 0);
  return blob;
}

function hasWorkbookHeader(blob: Blob) {
  return new Promise<boolean>(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result === "PK");
    reader.onerror = () => resolve(false);
    reader.readAsText(blob.slice(0, 2));
  });
}
