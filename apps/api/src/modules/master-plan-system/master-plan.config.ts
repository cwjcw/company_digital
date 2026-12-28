import { closeColumn } from "./e10-close-status";
import { weeklyLifecycleExecutableSql } from "./master-plan.lifecycle-sql";
import { mpsPlanLifecycleOptions, tablePermissionFieldsFor, tableSupportFieldsFor, type TablePermissionFieldDefinition, type TableResourceCode } from "@kdos/contracts";
import { modelAgeOptions, productAttributeOptions, standardProcesses, surfaceNatureOptions } from "@tracker/shared";

export type MasterPlanResource = {
  code: TableResourceCode; table: string; create: boolean; remove: boolean; defaultOrder: string;
  divisionField?: string; requiredOnCreate?: string[]; requiredOnUpdate?: string[]; requiredAlways?: string[]; weeklyAdmissionRequiredFields?: string[]; uniqueKeyFields?: string[];
  /** 身份字段：创建时必须提供，记录生成后禁止普通修改（例如实际报工的所属周计划与工序）。 */
  createOnlyFields?: string[];
  extraColumns?: Record<string, string>;
};

export const MASTER_PLAN_RESOURCES: MasterPlanResource[] = [
  { code: "mps-review-due-dates", table: "mps_review_due_dates", create: false, remove: true, defaultOrder: "inbound_date ASC,division_id,order_number,batch_number,drawing_number,id", uniqueKeyFields: ["divisionId", "orderNumber", "batchNumber", "drawingNumber"], extraColumns: { productReviewDueDate: "customer_due_date" } },
  { code: "mps-erp-orders", table: "mps_erp_order_lines", create: false, remove: false, defaultOrder: "order_date DESC,order_number,item_code" },
  { code: "mps-customer-divisions", table: "mps_customer_division_mappings", create: true, remove: true, defaultOrder: "customer_code", divisionField: "primaryDivisionId", requiredOnCreate: ["customerCode", "primaryDivisionId"], uniqueKeyFields: ["customerCode"] },
  { code: "mps-order-allocations", table: "mps_order_allocations", create: true, remove: true, defaultOrder: "order_date DESC,order_number,item_code,created_at DESC,id", divisionField: "divisionId", requiredOnCreate: ["orderNumber", "itemCode", "allocatedQuantity", "divisionId"], uniqueKeyFields: [] },
  { code: "mps-process-cycles", table: "mps_process_cycles", create: true, remove: true, defaultOrder: "item_code", requiredOnCreate: ["itemCode"], uniqueKeyFields: ["itemCode"] },
  { code: "mps-division-process-configs", table: "mps_division_process_configs", create: true, remove: true, defaultOrder: "division_id,sequence,process_code", divisionField: "divisionId", requiredOnCreate: ["divisionId", "processCode", "defaultEnabled", "sequence"], uniqueKeyFields: ["divisionId", "processCode"] },
  { code: "mps-external-process-mappings", table: "mps_external_process_mappings", create: true, remove: true, defaultOrder: "division_id,source_key,source_process_code", divisionField: "divisionId", requiredOnCreate: ["divisionId", "sourceKey", "sourceProcessCode", "sourceProcessName", "mappingMode", "enabled"], uniqueKeyFields: ["divisionId", "sourceKey", "sourceProcessCode"] },
  { code: "mps-item-process-routes", table: "mps_item_process_routes", create: true, remove: true, defaultOrder: "item_code,sequence,process_code", requiredOnCreate: ["itemCode", "processCode", "sequence"], uniqueKeyFields: ["itemCode", "processCode"] },
  { code: "mps-group-plans", table: "mps_group_plans", create: false, remove: false, defaultOrder: "order_date DESC,order_number", divisionField: "primaryDivisionId" },
  { code: "mps-monthly-plans", table: "mps_monthly_plans", create: false, remove: false, defaultOrder: "order_date DESC,order_number,item_code", divisionField: "divisionId" },
  { code: "mps-shipping-plans", createOnlyFields: ["divisionId"], table: "mps_shipping_plans", create: true, remove: true, defaultOrder: "latest_customer_due_date,order_number,item_code,delivery_number::numeric", divisionField: "divisionId", requiredOnCreate: ["customerCode", "orderNumber", "itemCode", "latestCustomerDueDate", "plannedQuantity", "divisionId"], requiredAlways: ["divisionId"], uniqueKeyFields: ["orderNumber", "itemCode", "deliveryNumber"], extraColumns: { monthlyPlanId: "monthly_plan_id" } },
  { code: "mps-base-plans", createOnlyFields: ["divisionId"], table: "mps_base_plans", create: true, remove: false, defaultOrder: "latest_customer_due_date,order_number,item_code,delivery_number::numeric", divisionField: "divisionId", requiredOnCreate: ["orderNumber", "itemCode", "latestCustomerDueDate", "plannedQuantity", "latestReviewDueDate", "productAttribute", "surfaceNature", "manufacturingMethod"], requiredOnUpdate: ["orderNumber", "itemCode", "plannedQuantity"], weeklyAdmissionRequiredFields: ["latestCustomerDueDate", "latestReviewDueDate", "productAttribute", "surfaceNature", "manufacturingMethod"], uniqueKeyFields: ["orderNumber", "itemCode", "deliveryNumber"] },
  { code: "mps-weekly-plans", table: "mps_weekly_plans", create: false, remove: false, defaultOrder: "latest_review_due_date,order_number,item_code,delivery_number::numeric", divisionField: "divisionId", requiredOnCreate: ["orderNumber", "itemCode", "latestCustomerDueDate", "latestReviewDueDate", "plannedQuantity"], uniqueKeyFields: ["orderNumber", "itemCode", "deliveryNumber"] },
  /*
   * KN-MPS-WO-001：3天生产工单。create=false（只能由“从周计划同步”生成，禁止普通新增/Excel 新增）、
   * remove=false（不做普通删除）；同步身份唯一键是 weeklyPlanId（绝不使用订单号+品项+交期定位）。
   */
  { code: "mps-three-day-work-orders", table: "mps_three_day_work_orders", create: false, remove: false, defaultOrder: "order_number,item_code,weekly_plan_id", divisionField: "divisionId", uniqueKeyFields: ["weeklyPlanId"] },
  { code: "mps-weekly-process-plans", table: "mps_weekly_process_plans", create: false, remove: false, defaultOrder: "report_date DESC,due_date,weekly_plan_id", uniqueKeyFields: ["weeklyPlanId", "processCode"], extraColumns: { processName: "process_name", sequence: "sequence" } },
  { code: "mps-technical-reports", table: "mps_technical_reports", create: false, remove: false, defaultOrder: "drawing_due_date,order_number,item_code,delivery_number::numeric", divisionField: "divisionId" },
  { code: "mps-material-reports", table: "mps_material_reports", createOnlyFields: ["weeklyPlanId"], create: true, remove: true, defaultOrder: "order_number,item_code,delivery_number::numeric,material_name", divisionField: "divisionId", requiredOnCreate: ["weeklyPlanId", "materialName"], uniqueKeyFields: ["weeklyPlanId", "materialName"] },
  { code: "mps-outsourcing-reports", table: "mps_outsourcing_reports", create: false, remove: false, defaultOrder: "outsourcing_due_date,order_number,item_code,delivery_number::numeric", divisionField: "divisionId" },
  { code: "mps-process-reports", table: "mps_process_reports", create: true, remove: true, defaultOrder: "production_date DESC,order_number,item_code,delivery_number::numeric", divisionField: "divisionId", requiredOnCreate: ["weeklyPlanId", "processCode", "productionDate", "productionQuantity"], createOnlyFields: ["weeklyPlanId", "processCode"], extraColumns: { processName: "process_name" } },
  { code: "mps-sync-configs", table: "mps_sync_configs", create: false, remove: false, defaultOrder: "name" },
  { code: "mps-sync-logs", table: "mps_sync_logs", create: false, remove: false, defaultOrder: "started_at DESC" },
  { code: "mps-data-exceptions", table: "mps_data_exceptions", create: false, remove: false, defaultOrder: "active DESC,severity DESC,updated_at DESC" },
  { code: "mps-system-settings", table: "mps_system_settings", create: false, remove: false, defaultOrder: "setting_key" }
];

export const MASTER_PLAN_RESOURCE_MAP = new Map(MASTER_PLAN_RESOURCES.map((resource) => [resource.code, resource]));
const commonOptions: Record<string, Array<{ value: string; label: string }>> = {
  lifecycleStatus: mpsPlanLifecycleOptions,
  manufacturingMethod: ["自制", "中心外购", "外协", "自制+外协"].map((value) => ({ value, label: value })),
  materialName: ["五金", "木作"].map((value) => ({ value, label: value })), outsourcingMethod: ["成品", "毛坯", "部件"].map((value) => ({ value, label: value })),
  modelAge: modelAgeOptions.map((value) => ({ value, label: value })), productAttribute: productAttributeOptions.map((value) => ({ value, label: value })), surfaceNature: surfaceNatureOptions.map((value) => ({ value, label: value })),
  /* 工序选项唯一来源：@tracker/shared canonical registry（含毛坯，顺序与正式工序一致）。 */
  processCode: standardProcesses.map((process) => ({ value: process.code, label: process.name }))
};
function optionsFor(resource: TableResourceCode, fieldKey: string) {
  if (fieldKey === "status" && resource === "mps-technical-reports") return ["已完成", "未完成", "延期"].map((value) => ({ value, label: value }));
  if (fieldKey === "status" && resource === "mps-outsourcing-reports") return ["未开始", "进行中", "延期", "已入库"].map((value) => ({ value, label: value }));
  return commonOptions[fieldKey] ?? [];
}
const camelToSnake = (value: string) => value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const processes = standardProcesses.map((process) => process.code);


/** Shared expressions: formal plan queries and read-only reports must use the same formulas. */
export const masterPlanProductionProgressSql = (reported: string, required: string) => `(CASE WHEN COALESCE(${required},0) > 0 THEN (${reported})::numeric / ${required} ELSE NULL END)`;
export const masterPlanProcessStatusSql = (status: string) => `CASE WHEN bool_or((${status})='延期') THEN '延期' WHEN bool_and((${status})='已完成') THEN '已完成' WHEN bool_or((${status})='进行中') THEN '进行中' ELSE '未开始' END`;
export const masterPlanAuxiliaryStatusSql = (status: string) => `CASE WHEN bool_or((${status})='延期') THEN '延期' WHEN bool_and((${status}) IN ('已完成','已入库')) THEN '已完成' WHEN bool_or((${status})='进行中') THEN '进行中' ELSE '未开始' END`;
export const masterPlanMaterialStatusSql = (received: string, inbound: string, due: string) => `CASE WHEN ${received} OR ${inbound} IS NOT NULL THEN '已完成' WHEN ${due}<CURRENT_DATE THEN '延期' ELSE '未开始' END`;
export const masterPlanDeliveryDateSql = (outstanding: string, latest: string, stored: string) => `COALESCE(${outstanding},${latest},${stored})`;
export const masterPlanHumanExceptionSources = [
  {table:"mps_technical_reports",label:"技术",condition:"true"},
  {table:"mps_material_reports",label:"五金主材",condition:"report.material_name='五金'"},
  {table:"mps_material_reports",label:"木作主材",condition:"report.material_name='木作'"},
  {table:"mps_outsourcing_reports",label:"外协",condition:"true"},
  ...[...standardProcesses].sort((a,b)=>a.order-b.order).map(p=>({table:"mps_process_reports",label:p.name,condition:`report.process_code='${p.code}'`}))
];
export const masterPlanExceptionPartSql = (label: string, texts: string) => {
  const prefix=label.startsWith("'")&&label.endsWith("'")?`${label.slice(0,-1)}：'`:`${label}||'：'`;
  return `NULLIF((${prefix}||(${texts})),'')`;
};

/** 周计划某工序的累计实际报工（按 tenant+weekly_plan_id+process_code 聚合，禁止 JOIN 重复累计）。 */
const weeklyReportSum = (code: string) =>
  `(SELECT COALESCE(sum(report.production_quantity),0) FROM mps_process_reports report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id AND report.division_id IS NOT DISTINCT FROM record.division_id AND report.process_code='${code}')`;
/** Historical facts survive disabled/missing tasks; never transfer them to a new division. */
const monthlyReportSum = (code: string) =>
  `(SELECT COALESCE(sum(report.production_quantity),0) FROM mps_weekly_plans weekly JOIN mps_process_reports report ON report.tenant_id=weekly.tenant_id AND report.weekly_plan_id=weekly.id AND report.division_id IS NOT DISTINCT FROM weekly.division_id WHERE weekly.tenant_id=record.tenant_id AND weekly.order_number=record.order_number AND weekly.item_code=record.item_code AND weekly.division_id IS NOT DISTINCT FROM record.division_id AND report.process_code='${code}')`;
/**
 * KN-MPS-EXEC-001 口径修正：月计划生产进度 = 整个订单/月度总需求完成率。
 * 分母固定使用月计划正式总需求 `record.required_quantity`；
 * 禁止使用 SUM(关联周计划 planned_quantity)（那只是“已下达周计划数量”，会高估完成率）。
 */
const monthlyReportedTotal = (code: string) => `(${monthlyReportSum(code)})::numeric`;
/**
 * KN-MPS-UI-001：月计划唯一的「已下达周计划数量」= 当前月计划范围内所有关联周计划 planned_quantity 之和。
 * 它与工序无关，因此只计算一次（不再是 10 个重复的 per-process 字段），且绝不参与生产进度分母。
 */
export const dispatchedWeeklyQuantitySql = `(SELECT COALESCE(sum(weekly.planned_quantity),0) FROM mps_weekly_plans weekly WHERE weekly.tenant_id=record.tenant_id AND weekly.order_number=record.order_number AND weekly.item_code=record.item_code AND weekly.division_id IS NOT DISTINCT FROM record.division_id)`;

/**
 * KN-MPS-UI-001：异常只来自人工报工事实，因此工序异常的来源是 `mps_process_reports.exception_text`。
 * `mps_weekly_process_plans.exception_text` 只是系统/计划提示，绝不参与统一异常汇总。
 */
const exceptionPart = (label: string, sql: string) => masterPlanExceptionPartSql(`'${label}'`,sql);

/**
 * 周计划统一异常：严格只读人工报工事实表 `mps_technical_reports` / `mps_material_reports` /
 * `mps_outsourcing_reports` / `mps_process_reports`，顺序固定为 技术 → 五金主材 → 木作主材 → 外协 → 10 个标准工序。
 * 系统提示、计划配置缺失、数据质量问题（例如 weekly_process_plans.exception_text / mps_data_exceptions）绝不进入异常。
 */
function weeklyExceptionSummary() {
  const weeklySource = (table: string, extra: string) =>
    `SELECT string_agg(DISTINCT report.exception_text,'、' ORDER BY report.exception_text) FROM ${table} report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id AND report.division_id IS NOT DISTINCT FROM record.division_id ${extra} AND btrim(COALESCE(report.exception_text,''))<>''`;
  const parts = masterPlanHumanExceptionSources.map(source => exceptionPart(source.label, weeklySource(source.table, `AND ${source.condition}`)));
  /* 必须以 ( 开头：列表查询对非括号表达式会自动加 record. 前缀，裸函数会被当成 schema 限定调用。 */
  return `(concat_ws('；',${parts.join(",")}))`;
}

/** 月计划统一异常：同样只读人工报工事实，跨当前月计划范围内所有关联周计划汇总（同一来源+文本只出现一次）。 */
function monthlyExceptionSummary() {
  const monthlyWhere = `weekly.tenant_id=record.tenant_id AND weekly.order_number=record.order_number AND weekly.item_code=record.item_code AND weekly.division_id IS NOT DISTINCT FROM record.division_id`;
  const joinedSource = (table: string, extra: string) =>
    `SELECT string_agg(DISTINCT report.exception_text,'、' ORDER BY report.exception_text) FROM mps_weekly_plans weekly JOIN ${table} report ON report.tenant_id=weekly.tenant_id AND report.weekly_plan_id=weekly.id WHERE ${monthlyWhere} AND report.division_id IS NOT DISTINCT FROM weekly.division_id ${extra} AND btrim(COALESCE(report.exception_text,''))<>''`;
  const parts = masterPlanHumanExceptionSources.map(source => exceptionPart(source.label, joinedSource(source.table, `AND ${source.condition}`)));
  /* 必须以 ( 开头：列表查询对非括号表达式会自动加 record. 前缀，裸函数会被当成 schema 限定调用。 */
  return `(concat_ws('；',${parts.join(",")}))`;
}

export function virtualColumns(resource: MasterPlanResource, withBlockedMonthly = false) {
  const output: Record<string, string> = {};
  for (const code of processes) {
    if (resource.code === "mps-weekly-plans") {
      const base = `FROM mps_weekly_process_plans process JOIN mps_weekly_plans weekly ON weekly.tenant_id=process.tenant_id AND weekly.id=process.weekly_plan_id WHERE process.tenant_id=record.tenant_id AND process.weekly_plan_id=record.id AND process.process_code='${code}' AND process.execution_enabled=true AND weekly.manufacturing_method IN ('自制','自制+外协')`;
      output[`${code}CycleDays`] = `(SELECT max(process.cycle_days) ${base})`;
      output[`${code}DueDate`] = `(SELECT min(process.due_date) ${base})`;
      output[`${code}Status`] = `(SELECT CASE WHEN count(*)=0 THEN NULL WHEN bool_or(process.status='延期') THEN '延期' WHEN bool_and(process.status='已完成') THEN '已完成' WHEN bool_or(process.status='进行中') THEN '进行中' ELSE '未开始' END ${base})`;
      /*
       * KN-MPS-EXEC-001：生产进度 = 累计实际报工 / 工序需求（周计划需求取正式 planned_quantity，与 PENDING 同源）。
       * KN-MPS-UI-001：累计报工改为辅助计算字段（support projection，仅供 Tooltip），不再是业务列。
       */
        output[`${code}ReportedQuantity`] = weeklyReportSum(code);
      output[`${code}ProductionProgress`] = masterPlanProductionProgressSql(weeklyReportSum(code), "record.planned_quantity");
    }
    if (resource.code === "mps-monthly-plans") {
      const joined = `FROM mps_weekly_plans weekly JOIN mps_weekly_process_plans process ON process.tenant_id=weekly.tenant_id AND process.weekly_plan_id=weekly.id WHERE weekly.tenant_id=record.tenant_id AND weekly.order_number=record.order_number AND weekly.item_code=record.item_code AND weekly.division_id IS NOT DISTINCT FROM record.division_id AND weekly.manufacturing_method IN ('自制','自制+外协') AND process.execution_enabled=true AND process.process_code='${code}'`;
      output[`${code}CycleDays`] = `(SELECT max(process.cycle_days) ${joined})`;
      output[`${code}DueDate`] = `(SELECT min(process.due_date) ${joined} AND process.status<>'已完成')`;
      output[`${code}Status`] = `(SELECT ${masterPlanProcessStatusSql("process.status")} ${joined})`;
      /* KN-MPS-EXEC-001：月计划生产进度 = SUM(累计实际报工) / 月计划正式总需求，禁止平均百分比。 */
      output[`${code}ReportedQuantity`] = monthlyReportSum(code);
      output[`${code}ProductionProgress`] = masterPlanProductionProgressSql(monthlyReportedTotal(code), "record.required_quantity");
    }
  }
  /* KN-MPS-UI-001：月计划全表唯一的「已下达周计划数量」（基础数量区域，与工序无关，不参与生产进度分母）。 */
  if (resource.code === "mps-monthly-plans") output.dispatchedWeeklyQuantity = dispatchedWeeklyQuantitySql;
  if (resource.code === "mps-weekly-plans") Object.assign(output, {
    technicalStatus: `(SELECT CASE WHEN count(*)=0 THEN NULL WHEN bool_or(report.status='延期') THEN '延期' WHEN bool_and(report.status='已完成') THEN '已完成' ELSE '未完成' END FROM mps_technical_reports report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id)`,
    hardwareStatus: `(SELECT CASE WHEN count(*)=0 THEN NULL WHEN bool_or(report.received OR report.actual_inbound_date IS NOT NULL) THEN '已完成' WHEN record.hardware_due_date<CURRENT_DATE THEN '延期' ELSE '未开始' END FROM mps_material_reports report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id AND report.material_name='五金')`,
    woodStatus: `(SELECT CASE WHEN count(*)=0 THEN NULL WHEN bool_or(report.received OR report.actual_inbound_date IS NOT NULL) THEN '已完成' WHEN record.wood_due_date<CURRENT_DATE THEN '延期' ELSE '未开始' END FROM mps_material_reports report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id AND report.material_name='木作')`,
    outsourcingStatus: `(SELECT CASE WHEN count(*)=0 THEN NULL WHEN bool_or(report.status='延期') THEN '延期' WHEN bool_and(report.status='已入库') THEN '已入库' WHEN bool_or(report.status='进行中') THEN '进行中' ELSE '未开始' END FROM mps_outsourcing_reports report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id)`,
    outsourcingCycleDays: `(SELECT max(report.cycle_days) FROM mps_outsourcing_reports report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id)`,
    outsourcingDueDate: `(SELECT min(report.outsourcing_due_date) FROM mps_outsourcing_reports report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id)`,
    outsourcingActualInboundDate: `(SELECT max(report.actual_inbound_date) FROM mps_outsourcing_reports report WHERE report.tenant_id=record.tenant_id AND report.weekly_plan_id=record.id)`
  });
  if (resource.code === "mps-weekly-plans") output.exceptionSummary = weeklyExceptionSummary();
  /*
   * KN-MPS-WO-001：毛坯/包装完成日期的唯一人工维护来源是基础计划，周计划只做只读投影（不复制存储），
   * 因此 base-to-weekly 保持 disabled 时基础计划的修改也能实时反映到周计划与后续同步。
   */
  if (resource.code === "mps-weekly-plans") Object.assign(output, {
    blankCompletionDate: `(SELECT base.blank_completion_date FROM mps_base_plans base WHERE base.tenant_id=record.tenant_id AND base.id=record.base_plan_id)`,
    packagingCompletionDate: `(SELECT base.packaging_completion_date FROM mps_base_plans base WHERE base.tenant_id=record.tenant_id AND base.id=record.base_plan_id)`
  });
  /* KN-MPS-WO-001：3天生产工单的「生产日期」是 productionStartDate + productionEndDate 的合并展示/打印列。 */
  if (resource.code === "mps-three-day-work-orders") Object.assign(output, {
    productionDateRange: `(CASE WHEN record.production_start_date IS NULL THEN NULL WHEN record.production_end_date IS NULL THEN to_char(record.production_start_date,'YYYY-MM-DD') WHEN record.production_start_date = record.production_end_date THEN to_char(record.production_start_date,'YYYY-MM-DD') ELSE to_char(record.production_start_date,'YYYY-MM-DD')||' ～ '||to_char(record.production_end_date,'YYYY-MM-DD') END)`
  });
  if (resource.code === "mps-monthly-plans") output.exceptionSummary = monthlyExceptionSummary();
  if (resource.code === "mps-base-plans") {
    const admission = weeklyAdmissionSql(resource, "record");
    const missing = weeklyAdmissionMissingSql(resource, "record");
    const generationBlock = weeklyGenerationBlockReasonSql(resource, "record", withBlockedMonthly);
    const linkedWeekly = "EXISTS(SELECT 1 FROM mps_weekly_plans weekly WHERE weekly.tenant_id=record.tenant_id AND weekly.base_plan_id=record.id)";
    const latestFailure = `EXISTS(SELECT 1 FROM mps_reconciliation_outbox event
      WHERE event.tenant_id=record.tenant_id AND event.resource='mps-base-plans' AND event.record_id=record.id
        AND event.sync_key='base-to-weekly' AND event.status='FAILED' AND event.last_error IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM mps_reconciliation_outbox newer
          WHERE newer.tenant_id=event.tenant_id AND newer.resource=event.resource AND newer.record_id=event.record_id
            AND newer.sync_key=event.sync_key AND (newer.created_at,newer.id)>(event.created_at,event.id)))`;
    Object.assign(output, {
      weeklyPlanState: `(CASE WHEN ${linkedWeekly} THEN '已进入周计划' WHEN ${generationBlock} IS NOT NULL THEN '生成受阻' WHEN NOT (${admission}) THEN '待完善' WHEN ${latestFailure} THEN '同步失败' ELSE '已具备条件，等待自动同步' END)`,
      weeklyPlanMissingFields: `(CASE WHEN ${linkedWeekly} OR ${admission} THEN NULL ELSE ${missing} END)`,
      weeklyPlanGenerationIssue: `(COALESCE(CASE WHEN NOT ${linkedWeekly} THEN ${generationBlock} END,CASE WHEN ${admission} THEN (
        SELECT event.last_error FROM mps_reconciliation_outbox event
        WHERE event.tenant_id=record.tenant_id AND event.resource='mps-base-plans' AND event.record_id=record.id
          AND event.sync_key='base-to-weekly' AND event.status='FAILED' AND event.last_error IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM mps_weekly_plans generated
            WHERE generated.tenant_id=record.tenant_id AND generated.base_plan_id=record.id
              AND generated.created_at>event.updated_at)
          AND NOT EXISTS(SELECT 1 FROM mps_reconciliation_outbox newer
            WHERE newer.tenant_id=event.tenant_id AND newer.resource=event.resource AND newer.record_id=event.record_id
              AND newer.sync_key=event.sync_key AND (newer.created_at,newer.id)>(event.created_at,event.id))
        ORDER BY event.created_at DESC,event.id DESC LIMIT 1
      ) END))`
    });
  }
  if (resource.code === "mps-monthly-plans") {
    const weeklyFrom = `FROM mps_weekly_plans weekly`;
    const weeklyWhere = `weekly.tenant_id=record.tenant_id AND weekly.order_number=record.order_number AND weekly.item_code=record.item_code AND weekly.division_id IS NOT DISTINCT FROM record.division_id`;
    const weekly = `${weeklyFrom} WHERE ${weeklyWhere}`;
    const statusAggregate = masterPlanAuxiliaryStatusSql;
    Object.assign(output, {
      latestCustomerDueDate: `(SELECT ${masterPlanDeliveryDateSql("min(weekly.latest_customer_due_date) FILTER (WHERE weekly.pending_quantity>0)", "max(weekly.latest_customer_due_date)", "record.latest_customer_due_date")} ${weekly})`,
      technicalCycleDays: `(SELECT max(weekly.technical_cycle_days) ${weekly})`,
      drawingDueDate: `(SELECT min(technical.drawing_due_date) ${weeklyFrom} JOIN mps_technical_reports technical ON technical.tenant_id=weekly.tenant_id AND technical.weekly_plan_id=weekly.id WHERE ${weeklyWhere} AND technical.status<>'已完成')`,
      technicalStatus: `(SELECT ${statusAggregate("technical.status")} ${weeklyFrom} JOIN mps_technical_reports technical ON technical.tenant_id=weekly.tenant_id AND technical.weekly_plan_id=weekly.id WHERE ${weeklyWhere})`,
      hardwareCycleDays: `(SELECT max(weekly.hardware_cycle_days) ${weekly})`,
      hardwareDueDate: `(SELECT min(weekly.hardware_due_date) ${weekly} AND weekly.pending_quantity>0)`,
      hardwareStatus: `(SELECT ${statusAggregate(masterPlanMaterialStatusSql("material.received", "material.actual_inbound_date", "weekly.hardware_due_date"))} ${weeklyFrom} JOIN mps_material_reports material ON material.tenant_id=weekly.tenant_id AND material.weekly_plan_id=weekly.id AND material.material_name='五金' WHERE ${weeklyWhere})`,
      woodCycleDays: `(SELECT max(weekly.wood_cycle_days) ${weekly})`,
      woodDueDate: `(SELECT min(weekly.wood_due_date) ${weekly} AND weekly.pending_quantity>0)`,
      woodStatus: `(SELECT ${statusAggregate(masterPlanMaterialStatusSql("material.received", "material.actual_inbound_date", "weekly.wood_due_date"))} ${weeklyFrom} JOIN mps_material_reports material ON material.tenant_id=weekly.tenant_id AND material.weekly_plan_id=weekly.id AND material.material_name='木作' WHERE ${weeklyWhere})`,
      outsourcingCycleDays: `(SELECT max(outsource.cycle_days) ${weeklyFrom} JOIN mps_outsourcing_reports outsource ON outsource.tenant_id=weekly.tenant_id AND outsource.weekly_plan_id=weekly.id WHERE ${weeklyWhere})`,
      outsourcingDueDate: `(SELECT min(outsource.outsourcing_due_date) ${weeklyFrom} JOIN mps_outsourcing_reports outsource ON outsource.tenant_id=weekly.tenant_id AND outsource.weekly_plan_id=weekly.id WHERE ${weeklyWhere} AND outsource.status<>'已入库')`,
      outsourcingStatus: `(SELECT ${statusAggregate("outsourcing.status")} ${weeklyFrom} JOIN mps_outsourcing_reports outsourcing ON outsourcing.tenant_id=weekly.tenant_id AND outsourcing.weekly_plan_id=weekly.id WHERE ${weeklyWhere})`,
      outsourcingActualInboundDate: `(SELECT max(outsource.actual_inbound_date) ${weeklyFrom} JOIN mps_outsourcing_reports outsource ON outsource.tenant_id=weekly.tenant_id AND outsource.weekly_plan_id=weekly.id WHERE ${weeklyWhere})`
    });
  }
  return output;
}
export function fieldsFor(resource: MasterPlanResource): TablePermissionFieldDefinition[] {
  return tablePermissionFieldsFor(resource.code).map((field) => {
    const options = optionsFor(resource.code, field.key);
    const createOnly = (resource.createOnlyFields ?? []).includes(field.key);
    const resolved = options.length ? { ...field, options } : field;
    /* 身份字段创建后只读：行内编辑、批量修改、导入更新与普通 PATCH 都不得修改所属周计划或工序。 */
    return createOnly ? { ...resolved, editable: false, createOnly: true } as TablePermissionFieldDefinition : resolved;
  });
}
export function columnsFor(resource: MasterPlanResource, withBlockedMonthly = false): Record<string, string> {
  return {
    ...Object.fromEntries(fieldsFor(resource).map((field) => [field.key, camelToSnake(field.key)])),
    /* KN-MPS-UI-001：辅助计算字段只用于行投影（例如生产进度 Tooltip 的累计报工），不是业务列。 */
    ...Object.fromEntries(tableSupportFieldsFor(resource.code).map((field) => [field.key, camelToSnake(field.key)])),
    ...virtualColumns(resource, withBlockedMonthly),
    ...(tablePermissionFieldsFor(resource.code).some(field=>field.key==="e10CloseStatus") ? {e10CloseStatus:closeColumn(resource.code)} : {}),
    ...(resource.extraColumns ?? {})
  };
}

/** 待报工视图的输入列（用户本次填报）：列结构、提交载荷与 Excel 模板共用这一份来源。 */
export function processReportPendingInputKeys() {
  return PROCESS_REPORT_PENDING_FIELDS.filter((entry) => "input" in entry && entry.input === true).map((entry) => String(entry.key));
}

/**
 * 工序报工“待报工任务”（PENDING）视图的唯一权威字段定义：页面列与 Excel 待报工模板共用这一份顺序与名称。
 * 字段类型与字典 options 继续取 fieldsFor("mps-process-reports")，不新增第二套 schema 或字典；
 * input=true 是用户填报字段，其余字段是任务上下文，只读。
 */
export const PROCESS_REPORT_PENDING_FIELDS = [
  { key: "divisionId", label: "事业部" },
  { key: "orderNumber", label: "订单编号" },
  { key: "itemCode", label: "品项编码" },
  { key: "e10CloseStatus", label: "E10结束状态" },
  { key: "itemName", label: "品项名称" },
  { key: "processCode", label: "工序" },
  { key: "plannedQuantity", label: "计划数量" },
  { key: "cumulativeReportedQuantity", label: "累计报工" },
  { key: "remainingQuantity", label: "剩余数量" },
  { key: "productionQuantity", label: "本次报工数量", input: true },
  { key: "productionDate", label: "生产日期", input: true },
  /* KN-MPS-UI-001：异常为可选项，提交时写入本次实际报工事实（mps_process_reports.exception_text）。 */
  { key: "exceptionText", label: "异常", input: true, optional: true }
] as const;

/** 待报工视图的稳定列映射：任务上下文 + 由实际报工汇总得到的累计/剩余。 */
export function processReportPendingColumns(): Record<string, string> {
  return {
    divisionId: "division_id",
    orderNumber: "order_number", itemCode: "item_code", e10CloseStatus: closeColumn("mps-process-reports"), itemName: "item_name", processCode: "process_code",
    plannedQuantity: "planned_quantity", cumulativeReportedQuantity: "cumulative_reported_quantity",
    remainingQuantity: "remaining_quantity", productionQuantity: "production_quantity", productionDate: "production_date",
    exceptionText: "exception_text"
  };
}

/** 待报工列表与候选查询共用任务事实来源，避免把 ACTUAL 报工记录当成 PENDING 候选。 */
export const processReportPendingSourceSql = `SELECT task.id,task.version,task.tenant_id,weekly.division_id,division.name division_name,task.weekly_plan_id "weeklyPlanId",weekly.order_number,weekly.item_code,weekly.item_name,weekly.delivery_number,
      task.process_code,task.process_name,weekly.planned_quantity,
      COALESCE(reports.cumulative_quantity,0) cumulative_reported_quantity,
      GREATEST(COALESCE(weekly.planned_quantity,0)-COALESCE(reports.cumulative_quantity,0),0) remaining_quantity,
      NULL::numeric production_quantity,NULL::date production_date,NULL::text exception_text,
      task.created_by,task.created_at,task.updated_by,task.updated_at
      FROM mps_weekly_process_plans task
      JOIN mps_weekly_plans weekly ON weekly.tenant_id=task.tenant_id AND weekly.id=task.weekly_plan_id
      LEFT JOIN organization_units division ON division.id=weekly.division_id
      LEFT JOIN (SELECT tenant_id,weekly_plan_id,process_code,division_id,sum(production_quantity) cumulative_quantity FROM mps_process_reports GROUP BY 1,2,3,4) reports
        ON reports.tenant_id=task.tenant_id AND reports.weekly_plan_id=task.weekly_plan_id AND reports.process_code=task.process_code AND reports.division_id IS NOT DISTINCT FROM weekly.division_id
      WHERE task.execution_enabled=true AND weekly.manufacturing_method IN ('自制','自制+外协') AND (${weeklyLifecycleExecutableSql("weekly")})
        AND NOT (COALESCE(weekly.planned_quantity,0)>0 AND COALESCE(reports.cumulative_quantity,0)>=COALESCE(weekly.planned_quantity,0))`;

export function processReportPendingFields(): Array<TablePermissionFieldDefinition & { input: boolean }> {
  const registry = new Map(fieldsFor(MASTER_PLAN_RESOURCE_MAP.get("mps-process-reports")!).map((field) => [field.key, field]));
  return PROCESS_REPORT_PENDING_FIELDS.map((entry) => {
    const input = "input" in entry && entry.input === true;
    /* 可选输入列（例如异常）不为必填；其余输入列保持必填。 */
    const required = input && !("optional" in entry && entry.optional === true);
    const definition = registry.get(entry.key);
    return {
      key: entry.key, label: entry.label, type: definition?.type ?? "number",
      ...(definition?.options?.length ? { options: definition.options } : {}),
      editable: input, required, input
    } as TablePermissionFieldDefinition & { input: boolean };
  });
}

/** The only definition of fields required to progress a base plan into a weekly plan. */
export function weeklyAdmissionSql(resource: MasterPlanResource, tableAlias = "") {
  return (resource.weeklyAdmissionRequiredFields ?? []).map((field) => weeklyAdmissionPresentSql(camelToSnake(field), tableAlias)).join(" AND ") || "true";
}

function weeklyAdmissionPresentSql(column: string, tableAlias = "") {
  const prefix = tableAlias ? `${tableAlias}.` : "";
  return `NULLIF(btrim(${prefix}${column}::text),'') IS NOT NULL`;
}

/** Labels and predicates intentionally derive from weeklyAdmissionRequiredFields, not a second UI list. */
export function weeklyAdmissionMissingSql(resource: MasterPlanResource, tableAlias = "") {
  const labels = new Map(fieldsFor(resource).map((field) => [field.key, field.label]));
  return `concat_ws('、',${(resource.weeklyAdmissionRequiredFields ?? []).map((field) =>
    `CASE WHEN NOT (${weeklyAdmissionPresentSql(camelToSnake(field), tableAlias)}) THEN '${String(labels.get(field) ?? field).replace(/'/g, "''")}' END`
  ).join(",")})`;
}

export function weeklyAdmissionMissingFields(resource: MasterPlanResource, values: Record<string, unknown>) {
  return (resource.weeklyAdmissionRequiredFields ?? []).filter((field) => values[field] == null || String(values[field]).trim() === "");
}

// Rebuilt per statement under the caller's snapshot and tenant. Works before the lifecycle migration too.
export const weeklyBlockedMonthlySql = `WITH blocked_monthly AS MATERIALIZED (
  SELECT id,order_number,item_code,division_id FROM mps_monthly_plans source
  WHERE tenant_id=$1 AND to_jsonb(source)->>'lifecycle_status' IN ('ON_HOLD','CANCELLED')
) `;

/** Business blockers after field completeness; source lineage and LEGACY_RETAINED are intentionally not blockers. */
export function weeklyGenerationBlockReasonSql(resource: MasterPlanResource, tableAlias = "record", withBlockedMonthly = false) {
  if (resource.code !== "mps-base-plans") return "NULL::text";
  const lifecycle = `COALESCE(to_jsonb(${tableAlias})->>'lifecycle_status','LEGACY_RETAINED')`;
  // 列表、导出和同步按租户一次取出暂停/取消的月计划，保留直接关联和业务键两种匹配。
  const monthlyId = `NULLIF(to_jsonb(${tableAlias})->>'monthly_plan_id','')`;
  const blocked = withBlockedMonthly
    ? `(${monthlyId} IN (SELECT id::text FROM blocked_monthly) OR
        (${tableAlias}.order_number,${tableAlias}.item_code,COALESCE(${tableAlias}.division_id::text,'')) IN
        (SELECT order_number,item_code,COALESCE(division_id::text,'') FROM blocked_monthly))`
    : `EXISTS(SELECT 1 FROM mps_monthly_plans source WHERE source.tenant_id=${tableAlias}.tenant_id
      AND (source.id::text=${monthlyId} OR (source.order_number=${tableAlias}.order_number AND source.item_code=${tableAlias}.item_code
        AND source.division_id IS NOT DISTINCT FROM ${tableAlias}.division_id))
      AND COALESCE(to_jsonb(source)->>'lifecycle_status','LEGACY_RETAINED') IN ('ON_HOLD','CANCELLED'))`;
  return `(CASE
    WHEN ${lifecycle}='ON_HOLD' THEN '基础计划已暂停'
    WHEN ${lifecycle}='CANCELLED' THEN '基础计划已取消'
    WHEN ${lifecycle} NOT IN ('ACTIVE','LEGACY_RETAINED') THEN '基础计划生命周期状态无效'
    WHEN ${blocked}
      THEN '对应业务需求已暂停或取消'
    WHEN ${tableAlias}.planned_quantity<0 THEN '计划数量不符合现行规则'
    WHEN ${tableAlias}.manufacturing_method IN ('自制','自制+外协') AND NOT EXISTS(
      SELECT 1 FROM mps_division_process_configs route WHERE route.tenant_id=${tableAlias}.tenant_id
        AND route.division_id=${tableAlias}.division_id AND route.default_enabled=true
    ) THEN '缺少事业部有效默认工序路线'
    ELSE NULL END)`;
}

/** Read model only. Command column mappings must keep physical snapshot columns. */
export function queryColumnsFor(resource: MasterPlanResource, withBlockedMonthly = false) {
  const columns = columnsFor(resource, withBlockedMonthly);
  if (['mps-monthly-plans','mps-base-plans','mps-weekly-plans'].includes(resource.code)) return {...columns,lifecycleStatus:"(COALESCE(to_jsonb(record)->>'lifecycle_status','LEGACY_RETAINED'))"};
  if (resource.code !== "mps-process-reports") return columns;
  const live = (column: string) => `(SELECT weekly.${column} FROM mps_weekly_plans weekly
    WHERE weekly.tenant_id=record.tenant_id AND weekly.id=record.weekly_plan_id
      AND weekly.division_id IS NOT DISTINCT FROM record.division_id
      AND weekly.order_number=record.order_number AND weekly.item_code=record.item_code)`;
  return { ...columns, plannedQuantity: live("planned_quantity"), currentItemName: live("item_name"),
    currentCustomerDueDate: live("latest_customer_due_date"), currentReviewDueDate: live("latest_review_due_date"),
    snapshotPlannedQuantity: "planned_quantity",
    reportContextStatus: `(CASE WHEN EXISTS(SELECT 1 FROM audit_logs a WHERE a.tenant_id=record.tenant_id
      AND a.resource='mps-process-reports' AND a.record_id::text=record.id::text
      AND a.action IN ('mps-process-reports.created','mps-process-reports.import_created')
      AND a.after_json->>'weekly_plan_id'=record.weekly_plan_id::text
      AND a.after_json->>'process_code'=record.process_code
      AND a.after_json->>'division_id' IS NOT DISTINCT FROM record.division_id::text
      AND a.after_json->>'order_number'=record.order_number AND a.after_json->>'item_code'=record.item_code
      AND a.after_json->>'item_name' IS NOT DISTINCT FROM record.item_name
      AND a.after_json->>'delivery_number'=record.delivery_number::text
      AND a.after_json->>'planned_quantity'=record.planned_quantity::text)
      THEN '创建审计已验证' ELSE '原始上下文未知（保留现值）' END)` };
}
