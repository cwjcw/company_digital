import { heldDemand, writableBase, writableDemand, writableErpSource } from "./master-plan.historical-hold";
import { monthlySyncPage } from "./master-plan.monthly-pages";
import { KDOS_SYSTEM_TASK_USER_ID } from '../../common/system-job-identity';
import { RdAllocationBomService } from '../rd/rd-allocation-bom.service';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { createHash, randomUUID } from "node:crypto";
import { DataSource, EntityManager } from "typeorm";
import { reverseScheduleForProcesses, shanghaiToday, shouldEnableProcess, STANDARD_PROCESSES, type ProcessScheduleDefinition } from "./master-plan.domain";
import { fieldsFor, MASTER_PLAN_RESOURCE_MAP, weeklyBlockedMonthlySql, weeklyAdmissionSql, weeklyGenerationBlockReasonSql, type MasterPlanResource } from "./master-plan.config";
import {
  MASTER_PLAN_ERP_ADMISSION, SNAPSHOT_BUSINESS_KEY_BINDING, erpAccountWhitelistSql, erpOrderAdmissibleStatusSql, erpOrderDateAdmissionSql,
  erpSourceIdentitySql, snapshotSourceSystemSql
} from "./master-plan.erp-admission";
import { hasMasterPlanPermission, type MasterPlanActor } from "./master-plan.types";
import { reconcileExistingMonthlyInbound } from "./master-plan.monthly-inbound";
import { inspectDemandKey,scanDemandConsistencyPage,demandKeyText,type DemandKey } from "./master-plan.consistency";
import { allocationProjectionCandidatesSql, reconcileAllocationPlans } from "./master-plan.allocation-projection";
import { recoverMonthlyAllocationSource } from "./master-plan.source-recovery";
import { demandLinksReady, linkExistingDemandRecord } from "./master-plan.demand-links";
import { reconcileMonthlyBasePlans } from "./master-plan.monthly-base";
import { MasterPlanExceptionNotificationService } from "./master-plan-exception-notification.service";

import { MasterPlanSyncRunner, type SyncRunType as RunType, type SyncScope, type SyncOutcome } from "./master-plan.sync-runner";
export const MASTER_PLAN_SYSTEM_USER_ID = KDOS_SYSTEM_TASK_USER_ID;
const LEGACY_RECOVERY_SCOPE_SENTINEL = "ffffffff-ffff-7fff-bfff-ffffffffffff";

/** Inbound allocation protects plan identity, but does not prove an internal process route was initialized. */
const weeklyHasProcessExecutionSql = (alias: string) => `(
  ${alias}.process_config_locked_at IS NOT NULL
  OR EXISTS(SELECT 1 FROM mps_process_reports r WHERE r.tenant_id=${alias}.tenant_id AND r.weekly_plan_id=${alias}.id)
  OR EXISTS(SELECT 1 FROM mps_technical_reports r WHERE r.tenant_id=${alias}.tenant_id AND r.weekly_plan_id=${alias}.id AND mps_execution_content('mps_technical_reports',to_jsonb(r)))
  OR EXISTS(SELECT 1 FROM mps_material_reports r WHERE r.tenant_id=${alias}.tenant_id AND r.weekly_plan_id=${alias}.id AND mps_execution_content('mps_material_reports',to_jsonb(r)))
  OR EXISTS(SELECT 1 FROM mps_outsourcing_reports r WHERE r.tenant_id=${alias}.tenant_id AND r.weekly_plan_id=${alias}.id AND mps_execution_content('mps_outsourcing_reports',to_jsonb(r)))
  OR EXISTS(SELECT 1 FROM mps_three_day_work_orders r WHERE r.tenant_id=${alias}.tenant_id AND r.weekly_plan_id=${alias}.id AND mps_execution_content('mps_three_day_work_orders',to_jsonb(r)))
)`;

@Injectable()
export class MasterPlanSyncService {
  private readonly logger = new Logger(MasterPlanSyncService.name);
  private readonly runner: MasterPlanSyncRunner;
  private dueRunning=false;
  constructor(private readonly dataSource: DataSource, @Optional() private readonly exceptionNotifications?: MasterPlanExceptionNotificationService, @Optional() private readonly allocationBom?: RdAllocationBomService) {
    this.runner = new MasterPlanSyncRunner(dataSource,
      (manager, key, tenant, actor, name, scope, trustedService) => this.execute(key, tenant, actor, actor, scope, name, manager, trustedService), MASTER_PLAN_SYSTEM_USER_ID,
      300_000, exceptionNotifications ? (manager, tenant, event) => "exception_type" in event
        ? exceptionNotifications.enqueueBusinessException(manager, tenant, event)
        : exceptionNotifications.enqueueOutboxRetryLimit(manager, tenant, event) : undefined,
      (manager, tenant, actor, name) => monthlySyncPage(manager, tenant, actor, name,
        this.exceptionNotifications ? (m,t,e) => this.exceptionNotifications!.enqueueBusinessException(m,t,e) : undefined));
  }

  async manual(syncKey: string, actor: MasterPlanActor) {
    if (!hasMasterPlanPermission(actor, "mps-sync-configs", "update")) throw new ForbiddenException("当前权限组没有手工同步权限");
    const result = await this.run(actor.tenantId, syncKey, "MANUAL", actor.userId, actor.username, `manual:${actor.requestId}:${syncKey}`);
    if (result.status !== "SUCCESS") throw new ConflictException(`同步未完整完成（${result.status}），已安全处理${result.count}条变更，请查看同步日志`);
    return result;
  }

  async previewWeeklyProcessConfig(weeklyPlanId: string, actor: MasterPlanActor) {
    this.assertProcessConfigAccess(actor);
    return this.dataSource.transaction(async (manager) => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [actor.tenantId]);
      const [weekly] = await manager.query(`SELECT * FROM mps_weekly_plans WHERE tenant_id=$1 AND id=$2::uuid`, [actor.tenantId, weeklyPlanId]);
      if (!weekly) throw new NotFoundException("周计划不存在");
      this.assertWeeklyUpdateScope(weekly, actor);
      const current = await manager.query(`SELECT id,process_code,process_name,sequence,cycle_days,due_date,execution_enabled
        FROM mps_weekly_process_plans WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid ORDER BY sequence,process_code`, [actor.tenantId, weeklyPlanId]);
      const reports = await manager.query(`SELECT 1 FROM mps_process_reports WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid AND production_quantity>0 LIMIT 1`, [actor.tenantId, weeklyPlanId]);
      const [execution] = await manager.query(`SELECT mps_weekly_has_execution($1,$2::uuid) has_execution`, [actor.tenantId, weeklyPlanId]);
      const locked = weekly.process_config_locked_at != null || reports.length > 0 || execution?.has_execution === true;
      const desired = await this.desiredProcessSnapshot(manager, weekly, actor.tenantId);
      const hashPayload = { weeklyPlanId, weeklyVersion: Number(weekly.version), current, desired };
      const previewHash = createHash("sha256").update(JSON.stringify(hashPayload)).digest("hex");
      const requiresInternalRoute = shouldEnableProcess(weekly.manufacturing_method, "cutting");
      const configurationError = requiresInternalRoute && desired.length === 0 ? "承接事业部没有已启用的默认工序配置，不能确认空路线" : null;
      return {
        weeklyPlanId, expectedVersion: Number(weekly.version), previewHash, locked,
        source: "事业部默认工序",
        canConfirm: !locked && !configurationError, configurationError,
        changes: this.processConfigDiff(current, desired),
        before: current.map((row: any) => ({ processCode: row.process_code, processName: row.process_name, sequence: Number(row.sequence), cycleDays: row.cycle_days == null ? null : Number(row.cycle_days), dueDate: this.dateOnly(row.due_date), executionEnabled: row.execution_enabled })),
        after: desired
      };
    });
  }

  async confirmWeeklyProcessConfig(weeklyPlanId: string, input: { expectedVersion: number; previewHash: string }, actor: MasterPlanActor) {
    this.assertProcessConfigAccess(actor);
    if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1 || !/^[0-9a-f]{64}$/i.test(input.previewHash)) throw new BadRequestException("工序配置预览已失效，请重新预览");
    return this.dataSource.transaction(async (manager) => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [actor.tenantId]);
      const [weekly] = await manager.query(`SELECT * FROM mps_weekly_plans WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE`, [actor.tenantId, weeklyPlanId]);
      if (!weekly) throw new NotFoundException("周计划不存在");
      this.assertWeeklyUpdateScope(weekly, actor);
      if (Number(weekly.version) !== input.expectedVersion) throw new ConflictException("周计划已变化，请重新预览工序配置");
      const current = await manager.query(`SELECT id,process_code,process_name,sequence,cycle_days,due_date,execution_enabled
        FROM mps_weekly_process_plans WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid ORDER BY sequence,process_code FOR UPDATE`, [actor.tenantId, weeklyPlanId]);
      const reports = await manager.query(`SELECT 1 FROM mps_process_reports WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid AND production_quantity>0 LIMIT 1`, [actor.tenantId, weeklyPlanId]);
      const [execution] = await manager.query(`SELECT mps_weekly_has_execution($1,$2::uuid) has_execution`, [actor.tenantId, weeklyPlanId]);
      if (weekly.process_config_locked_at != null || reports.length > 0 || execution?.has_execution === true)
        throw new ConflictException("该周计划已有报工、入库或其他受保护执行事实，工序路线已锁定");
      const desired = await this.desiredProcessSnapshot(manager, weekly, actor.tenantId);
      if (shouldEnableProcess(weekly.manufacturing_method, "cutting") && desired.length === 0)
        throw new ConflictException("承接事业部没有已启用的默认工序配置，不能生成空路线");
      const currentHash = createHash("sha256").update(JSON.stringify({ weeklyPlanId, weeklyVersion: Number(weekly.version), current, desired })).digest("hex");
      if (currentHash !== input.previewHash) throw new ConflictException("工序配置或差异已变化，请重新预览后确认");

      await manager.query("SELECT set_config('app.mps_process_config_write_mode','CONFIRM',true)");
      const desiredCodes = desired.map((row: any) => row.processCode);
      const removed = await manager.query(`DELETE FROM mps_weekly_process_plans WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid AND NOT (process_code=ANY($3::text[])) RETURNING *`, [actor.tenantId, weeklyPlanId, desiredCodes]);
      for (const process of desired) {
        await manager.query(`INSERT INTO mps_weekly_process_plans(tenant_id,weekly_plan_id,process_code,process_name,sequence,cycle_days,due_date,status,exception_text,execution_enabled,created_by,updated_by)
          VALUES($1,$2::uuid,$3,$4,$5,$6,$7,CASE WHEN $7::date IS NOT NULL AND $7::date<$8::date THEN '延期' ELSE '未开始' END,$9,true,$10::uuid,$11)
          ON CONFLICT(tenant_id,weekly_plan_id,process_code) DO UPDATE SET process_name=excluded.process_name,sequence=excluded.sequence,cycle_days=excluded.cycle_days,due_date=excluded.due_date,
            status=CASE WHEN excluded.due_date IS NOT NULL AND $8::date>excluded.due_date THEN '延期' ELSE '未开始' END,
            exception_text=excluded.exception_text,execution_enabled=true,updated_at=now(),updated_by=$11,version=mps_weekly_process_plans.version+1
          WHERE (mps_weekly_process_plans.process_name,mps_weekly_process_plans.sequence,mps_weekly_process_plans.cycle_days,mps_weekly_process_plans.due_date,mps_weekly_process_plans.execution_enabled)
            IS DISTINCT FROM (excluded.process_name,excluded.sequence,excluded.cycle_days,excluded.due_date,true)`,
        [actor.tenantId, weeklyPlanId, process.processCode, process.processName, process.sequence, process.cycleDays, process.dueDate, shanghaiToday(), process.cycleDays == null ? "未维护工序周期" : null, actor.userId ?? MASTER_PLAN_SYSTEM_USER_ID, actor.userId ?? actor.username]);
      }
      await manager.query("SELECT set_config('app.mps_process_config_write_mode','',true)");
      const updatedWeekly = await manager.query(`UPDATE mps_weekly_plans SET updated_at=now(),updated_by=$3,version=version+1 WHERE tenant_id=$1 AND id=$2::uuid RETURNING *`, [actor.tenantId, weeklyPlanId, actor.userId ?? actor.username]);
      const after = await manager.query(`SELECT id,process_code,process_name,sequence,cycle_days,due_date,execution_enabled FROM mps_weekly_process_plans
        WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid ORDER BY sequence,process_code`, [actor.tenantId, weeklyPlanId]);
      const afterMap = new Map(after.map((row: any) => [String(row.process_code), row]));
      const beforeMap = new Map(current.map((row: any) => [String(row.process_code), row]));
      for (const [code, before] of beforeMap) {
        const next = afterMap.get(code);
        if (next) {
          if (JSON.stringify(before) !== JSON.stringify(next)) await this.auditProcessConfig(manager, actor, (before as any).id ?? null, "mps-weekly-process-plans.updated_by_config", before, next);
        } else await this.auditProcessConfig(manager, actor, current.find((row: any) => row.process_code === code)?.id ?? null, "mps-weekly-process-plans.removed_by_config", before, null);
      }
      for (const [code, next] of afterMap) if (!beforeMap.has(code)) await this.auditProcessConfig(manager, actor, (next as any).id ?? null, "mps-weekly-process-plans.created_by_config", null, next);
      const response = { weeklyPlanId, version: Number(updatedWeekly[0].version), removed: Array.isArray(removed[0]) ? removed[0].length : removed.length, processCount: after.length };
      await this.auditProcessConfig(manager, actor, weeklyPlanId, "mps-weekly-plans.process_config_confirmed", { processConfigLockedAt: null, processes: current }, response);
      return response;
    });
  }

  /** Build the target-division route while preserving the existing weekly snapshot for review. */
  async previewDivisionTransferProcessRoute(manager: EntityManager, weekly: any, targetDivisionId: string, tenantId: string) {
    const current = await manager.query(`SELECT id,process_code,process_name,sequence,cycle_days,due_date,status,exception_text,
      daily_reported_quantity,execution_enabled,version FROM mps_weekly_process_plans
      WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid ORDER BY sequence,process_code FOR SHARE`, [tenantId, weekly.id]);
    const sourceDesired = await this.desiredProcessSnapshot(manager, weekly, tenantId, String(weekly.division_id));
    const targetDesired = await this.desiredProcessSnapshot(manager, weekly, tenantId, targetDivisionId);
    const [guard] = await manager.query(`SELECT (mps_weekly_has_execution($1,$2::uuid) OR EXISTS(
      SELECT 1 FROM mps_weekly_process_plans WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid AND daily_reported_quantity>0)
      OR EXISTS(SELECT 1 FROM mps_three_day_work_orders WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid
        AND (blank_completion_date IS NOT NULL OR packaging_completion_date IS NOT NULL))) has_execution,
      process_config_locked_at IS NOT NULL locked,to_jsonb(weekly)->>'lifecycle_status' lifecycle_status FROM mps_weekly_plans weekly WHERE tenant_id=$1 AND id=$2::uuid`, [tenantId, weekly.id]);
    const changes = this.processConfigDiff(current, targetDesired);
    const sourceMap = new Map(sourceDesired.map((row: any) => [row.processCode, row]));
    const targetMap = new Map(targetDesired.map((row: any) => [row.processCode, row]));
    const blockers: string[] = [];
    const manualAdjustments: any[] = [];
    const removedCodes = changes.removed.map((row: any) => row.processCode);

    if (guard?.has_execution) blockers.push("周计划存在报工、入库、外协/外购、领料或其他受保护执行事实/路线锁定");
    if (shouldEnableProcess(weekly.manufacturing_method, "cutting") && targetDesired.length === 0)
      blockers.push("目标事业部没有已启用的默认工序配置，不能迁移为空路线");
    if (guard?.lifecycle_status && guard.lifecycle_status !== "ACTIVE") blockers.push("周计划处于待确认、暂停或取消状态，不能迁移执行快照");
    for (const task of current) {
      const source = sourceMap.get(String(task.process_code));
      const target = targetMap.get(String(task.process_code));
      if (!source) {
        manualAdjustments.push({ processCode: task.process_code, field: "processCode", current: task.process_code, reason: "当前快照工序不属于按来源事业部计算的正式路线" });
        blockers.push(`工序 ${task.process_code} 不在来源事业部正式路线中，无法判断其人工身份`);
      }
      const fields = [
        ["processName", String(task.process_name), source?.processName],
        ["sequence", Number(task.sequence), source?.sequence],
        ["cycleDays", task.cycle_days == null ? null : Number(task.cycle_days), source?.cycleDays],
        ["executionEnabled", task.execution_enabled, source?.executionEnabled]
      ] as const;
      for (const [field, value, expected] of fields) if (expected !== undefined && value !== expected) {
        manualAdjustments.push({ processCode: task.process_code, field, current: value, sourceRoute: expected, targetRoute: target ? (field === "processName" ? target.processName : field === "sequence" ? target.sequence : field === "cycleDays" ? target.cycleDays : target.executionEnabled) : null });
        const targetValue = target ? (field === "processName" ? target.processName : field === "sequence" ? target.sequence : field === "cycleDays" ? target.cycleDays : target.executionEnabled) : null;
        if (!target || value !== targetValue) blockers.push(`工序 ${task.process_code} 的人工${field}与目标路线冲突`);
      }
      const sourceDue = source?.dueDate ?? null;
      if (this.dateOnly(task.due_date) !== sourceDue) manualAdjustments.push({ processCode: task.process_code, field: "dueDate", current: this.dateOnly(task.due_date), sourceRoute: sourceDue, targetRoute: target?.dueDate ?? null, willPreserve: Boolean(target) });
      if (removedCodes.includes(String(task.process_code))) {
        if (Number(task.reported_quantity ?? 0) !== 0 || !["未开始", "延期"].includes(String(task.status)) || String(task.exception_text ?? "").trim())
          blockers.push(`待移除工序 ${task.process_code} 含有任务维护数据，需人工核查后再迁移`);
        const references = await manager.query(`SELECT
          EXISTS(SELECT 1 FROM mps_process_reports WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid AND process_code=$3) report_reference,
          EXISTS(SELECT 1 FROM audit_logs WHERE tenant_id=$1 AND resource='mps-weekly-process-plans' AND record_id=$4::text) audit_reference,
          (SELECT count(*)::int FROM pg_constraint WHERE contype='f' AND confrelid='mps_weekly_process_plans'::regclass) foreign_key_count`, [tenantId, weekly.id, task.process_code, task.id]);
        if (references[0]?.report_reference) blockers.push(`待移除工序 ${task.process_code} 已被报工记录引用`);
        if (references[0]?.audit_reference) blockers.push(`待移除工序 ${task.process_code} 已有独立审计引用`);
        if (Number(references[0]?.foreign_key_count ?? 0) > 0) blockers.push("工序任务表存在外键引用，不能自动移除路线差异工序");
      }
    }
    return {
      weeklyPlanId: String(weekly.id), weeklyVersion: Number(weekly.version), sourceDivisionId: String(weekly.division_id), targetDivisionId,
      sourceRoute: sourceDesired, targetRoute: targetDesired, current: current.map((row: any) => ({ id: String(row.id), processCode: row.process_code,
        processName: row.process_name, sequence: Number(row.sequence), cycleDays: row.cycle_days == null ? null : Number(row.cycle_days),
        dueDate: this.dateOnly(row.due_date), status: row.status, exceptionText: row.exception_text, reportedQuantity: String(row.daily_reported_quantity),
        executionEnabled: row.execution_enabled, version: Number(row.version) })),
      changes, manualAdjustments, locked: Boolean(guard?.locked), hasExecution: Boolean(guard?.has_execution), canMigrate: blockers.length === 0,
      blockers: [...new Set(blockers)]
    };
  }

  /** Apply route deltas within the caller's already locked allocation-transfer transaction. */
  async migrateWeeklyProcessRouteForDivisionTransfer(manager: EntityManager, weeklyPlanId: string, targetDivisionId: string,
    sourceDivisionId: string, tenantId: string, userId: string | null, updatedBy: string, actorName: string, requestId: string) {
    const [weekly] = await manager.query(`SELECT * FROM mps_weekly_plans WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE`, [tenantId, weeklyPlanId]);
    if (!weekly) throw new ConflictException("周计划已变化，无法重算目标事业部工序路线");
    const preview = await this.previewDivisionTransferProcessRoute(manager, { ...weekly, division_id: sourceDivisionId }, targetDivisionId, tenantId);
    if (!preview.canMigrate) throw new ConflictException(`工序路线不能安全迁移：${preview.blockers.join("；")}`);
    const before = preview.current;
    const desired = preview.targetRoute as any[];
    await manager.query("SELECT set_config('app.mps_process_config_write_mode','CONFIRM',true)");
    const desiredCodes = desired.map((row) => row.processCode);
    const removed = await manager.query(`DELETE FROM mps_weekly_process_plans WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid
      AND NOT (process_code=ANY($3::text[])) RETURNING *`, [tenantId, weeklyPlanId, desiredCodes]);
    const currentByCode = new Map<string, any>(before.map((row: any) => [String(row.processCode), row]));
    for (const process of desired) {
      const old = currentByCode.get(String(process.processCode)) as any;
      if (old) {
        const preserveManualDueDate = old.dueDate !== (preview.sourceRoute as any[]).find((r: any) => r.processCode === process.processCode)?.dueDate;
        await manager.query(`UPDATE mps_weekly_process_plans SET process_name=$4,sequence=$5,cycle_days=$6,
          due_date=CASE WHEN $7 THEN due_date ELSE $8::date END,updated_at=now(),updated_by=$9,version=version+1
          WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid AND process_code=$3
            AND (process_name,sequence,cycle_days,due_date) IS DISTINCT FROM ($4,$5,$6,CASE WHEN $7 THEN due_date ELSE $8::date END)`,
        [tenantId, weeklyPlanId, process.processCode, process.processName, process.sequence, process.cycleDays, preserveManualDueDate, process.dueDate, updatedBy]);
      } else {
        await manager.query(`INSERT INTO mps_weekly_process_plans(tenant_id,weekly_plan_id,process_code,process_name,sequence,cycle_days,due_date,
          exception_text,execution_enabled,created_by,updated_by) VALUES($1,$2::uuid,$3,$4,$5,$6,$7,$8,true,$9::uuid,$10)`,
        [tenantId, weeklyPlanId, process.processCode, process.processName, process.sequence, process.cycleDays, process.dueDate,
          process.cycleDays == null ? "未维护工序周期" : null, userId ?? MASTER_PLAN_SYSTEM_USER_ID, updatedBy]);
      }
    }
    await manager.query("SELECT set_config('app.mps_process_config_write_mode','',true)");
    const after = await manager.query(`SELECT id,process_code,process_name,sequence,cycle_days,due_date,status,exception_text,daily_reported_quantity,execution_enabled,version
      FROM mps_weekly_process_plans WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid ORDER BY sequence,process_code`, [tenantId, weeklyPlanId]);
    const afterByCode = new Map<string, any>(after.map((row: any) => [String(row.process_code), row]));
    const beforeByCode = new Map<string, any>(before.map((row: any) => [String(row.processCode), row]));
    for (const [code, old] of beforeByCode) {
      const next = afterByCode.get(code);
      if (next) {
        if (JSON.stringify(old) !== JSON.stringify(next)) await this.auditProcessConfig(manager, { tenantId, userId, username: actorName, permissions: ["*"], tableDataScopes: [], requestId, source: "web" }, old.id, "mps-weekly-process-plans.division_transfer_reconfigured", old, next);
      } else await this.auditProcessConfig(manager, { tenantId, userId, username: actorName, permissions: ["*"], tableDataScopes: [], requestId, source: "web" }, old.id, "mps-weekly-process-plans.division_transfer_removed", old, null);
    }
    for (const [code, next] of afterByCode) if (!beforeByCode.has(code)) await this.auditProcessConfig(manager, { tenantId, userId, username: actorName, permissions: ["*"], tableDataScopes: [], requestId, source: "web" }, next.id, "mps-weekly-process-plans.division_transfer_created", null, next);
    if (before.length || after.length) await manager.query(`UPDATE mps_weekly_plans SET updated_at=now(),updated_by=$3,version=version+1
      WHERE tenant_id=$1 AND id=$2::uuid`, [tenantId, weeklyPlanId, updatedBy]);
    return { weeklyPlanId, removedCount: removed.length, processCount: after.length,
      preservedTaskIds: after.filter((row: any) => beforeByCode.has(String(row.process_code))).map((row: any) => String(row.id)) };
  }

  async previewWeeklyProcessConfigBatch(weeklyPlanIds: string[], actor: MasterPlanActor) {
    this.assertProcessConfigAccess(actor);
    if (!Array.isArray(weeklyPlanIds)) throw new BadRequestException("批量预览需提交周计划ID列表");
    const ids = [...new Set(weeklyPlanIds.map(String))];
    if (!ids.length || ids.length > 1000 || ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) throw new BadRequestException("批量预览需选择 1 至 1000 条有效周计划");
    const plans: any[] = [];
    for (let offset = 0; offset < ids.length; offset += 8) plans.push(...await Promise.all(ids.slice(offset, offset + 8).map(async (weeklyPlanId) => {
      try { return await this.previewWeeklyProcessConfig(weeklyPlanId, actor); }
      catch (error) { return { weeklyPlanId, canConfirm: false, locked: false, skipReason: (error as Error).message, changes: { added: [], removed: [], changed: [] } }; }
    })));
    const updatePlans = plans.filter((plan: any) => plan.canConfirm && (plan.changes.added.length + plan.changes.removed.length + plan.changes.changed.length > 0));
    const skipPlans = plans.filter((plan: any) => !plan.canConfirm || !(plan.changes.added.length + plan.changes.removed.length + plan.changes.changed.length));
    const diffCounts = new Map<string, { processName: string; added: number; removed: number; changed: number }>();
    for (const plan of updatePlans as any[]) for (const kind of ["added", "removed", "changed"] as const) for (const diff of plan.changes[kind]) {
      const process = kind === "changed" ? diff.after : diff;
      const item = diffCounts.get(process.processCode) ?? { processName: process.processName, added: 0, removed: 0, changed: 0 };
      item[kind] += 1; diffCounts.set(process.processCode, item);
    }
    return { total: plans.length, updateCount: updatePlans.length, skipCount: skipPlans.length,
      skipReasons: { locked: skipPlans.filter((plan: any) => plan.locked).length, noDifference: skipPlans.filter((plan: any) => plan.canConfirm && !plan.skipReason && !plan.changes.added.length && !plan.changes.removed.length && !plan.changes.changed.length).length, inaccessibleOrChanged: skipPlans.filter((plan: any) => plan.skipReason).length },
      mainDifferences: [...diffCounts.entries()].map(([processCode, counts]) => ({ processCode, ...counts })), plans };
  }

  async confirmWeeklyProcessConfigBatch(plans: Array<{ weeklyPlanId: string; expectedVersion: number; previewHash: string }>, actor: MasterPlanActor) {
    this.assertProcessConfigAccess(actor);
    if (!Array.isArray(plans) || plans.length < 1 || plans.length > 1000) throw new BadRequestException("批量确认需包含 1 至 1000 条预览计划");
    let succeeded = 0; const failed: Array<{ weeklyPlanId: string; reason: string }> = [];
    for (let offset = 0; offset < plans.length; offset += 8) {
      const results = await Promise.all(plans.slice(offset, offset + 8).map(async (plan) => {
        try { await this.confirmWeeklyProcessConfig(plan.weeklyPlanId, plan, actor); return null; }
        catch (error) { return { weeklyPlanId: plan.weeklyPlanId, reason: (error as Error).message }; }
      }));
      for (const result of results) if (result) failed.push(result); else succeeded += 1;
    }
    return { succeeded, failed: failed.length, items: failed };
  }

  private async desiredProcessSnapshot(manager: EntityManager, weekly: any, tenantId: string, divisionId = String(weekly.division_id)) {
    const definitions = await this.processDefinitions(manager, weekly, tenantId, divisionId);
    const reviewDueDate = this.dateOnly(weekly.latest_review_due_date);
    const schedule = reviewDueDate ? reverseScheduleForProcesses(reviewDueDate, definitions)
      : [...definitions].sort((a,b) => a.sequence-b.sequence || a.code.localeCompare(b.code)).map((process) => ({ ...process, dueDate: null }));
    return schedule.map((process) => ({ processCode: process.code, processName: process.name, sequence: process.sequence, cycleDays: process.cycleDays, dueDate: process.dueDate, executionEnabled: true }));
  }

  private processConfigDiff(current: any[], desired: any[]) {
    const currentMap = new Map(current.map((row) => [String(row.process_code), row]));
    const desiredMap = new Map(desired.map((row) => [String(row.processCode), row]));
    const added = desired.filter((row) => !currentMap.has(row.processCode));
    const present = (row: any) => ({ processCode: row.process_code, processName: row.process_name, sequence: Number(row.sequence), cycleDays: row.cycle_days == null ? null : Number(row.cycle_days), dueDate: this.dateOnly(row.due_date), executionEnabled: row.execution_enabled });
    const removed = current.filter((row) => !desiredMap.has(String(row.process_code))).map(present);
    const changed = desired.filter((row) => {
      const before = currentMap.get(row.processCode);
      return before && (String(before.process_name) !== row.processName || Number(before.sequence) !== row.sequence
        || (before.cycle_days == null ? null : Number(before.cycle_days)) !== row.cycleDays
        || this.dateOnly(before.due_date) !== row.dueDate || before.execution_enabled !== row.executionEnabled);
    }).map((after) => ({ before: present(currentMap.get(after.processCode)), after }));
    return { added, removed, changed };
  }

  private assertProcessConfigAccess(actor: MasterPlanActor) {
    if (!hasMasterPlanPermission(actor, "mps-weekly-plans", "update")) throw new ForbiddenException("当前权限组没有更新周计划工序配置的权限");
    for (const resource of ["mps-division-process-configs", "mps-item-process-routes"]) {
      if (!hasMasterPlanPermission(actor, resource, "read")) throw new ForbiddenException("当前权限组没有读取工艺配置的权限");
    }
  }

  private assertWeeklyUpdateScope(weekly: any, actor: MasterPlanActor) {
    if (actor.isSystemAdmin || actor.permissions.includes("*") || actor.moduleAdminCodes?.includes("planning")) return;
    const scopes = actor.tableDataScopes.filter((scope) => scope.resource === "mps-weekly-plans" && (!scope.actions || scope.actions.includes("update")));
    if (!scopes.length) throw new ForbiddenException("当前数据范围不允许更新该周计划的工序配置");
    if (scopes.some((scope) => scope.scope === "ALL")) return;
    const allowed = scopes.some((scope) => {
      if (scope.scope === "OWN") return String(weekly.created_by ?? "") === String(actor.userId ?? "");
      if (scope.scope !== "CUSTOM") return false;
      const matches = (scope.rules ?? []).map((rule) => {
        const value = rule.fieldKey === "divisionId" ? weekly.division_id : rule.fieldKey === "orderNumber" ? weekly.order_number : rule.fieldKey === "itemCode" ? weekly.item_code : null;
        const expected = rule.value === "CURRENT_USER" ? actor.userId : rule.value;
        if (rule.operator === "EQ") return String(value ?? "") === String(expected ?? "");
        if (rule.operator === "IN") return Array.isArray(expected) && expected.map(String).includes(String(value ?? ""));
        return false;
      });
      return matches.length > 0 && (scope.match === "ANY" ? matches.some(Boolean) : matches.every(Boolean));
    });
    if (!allowed) throw new ForbiddenException("当前数据范围不允许更新该周计划的工序配置");
  }

  private auditProcessConfig(manager: EntityManager, actor: MasterPlanActor, recordId: string | null, action: string, before: unknown, after: unknown) {
    const actorId = actor.userId ?? MASTER_PLAN_SYSTEM_USER_ID;
    return manager.query(`INSERT INTO audit_logs(actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by,tenant_id)
      VALUES($1::uuid,$2,'mps-weekly-process-plans',$3::uuid,$4,$5::jsonb,$6::jsonb,$7,$8,$1::uuid,$1::uuid,$9)`,
    [actorId, actor.username, recordId, action, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), actor.requestId, actor.source === "system" ? "api" : actor.source, actor.tenantId]);
  }

  @Interval(60_000)
  async runDue() {
    if(this.dueRunning)return;this.dueRunning=true;
    try{
    const tenantId = process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN";
    try{await this.allocationBom?.processPending(tenantId);}catch{this.logger.warn("研发BOM状态采集未完成，持久事件保留待重试");}
    try{await this.scanConsistencyPage(tenantId);}catch{this.logger.warn("一致性扫描未完成，保留游标并继续原同步任务");}
    let configs: Array<{ sync_key: string }>;
    try { configs = await this.runner.dueConfigurations(tenantId); }
    catch { this.logger.error("主计划配置检查失败；未触发任何同步"); return; }
    for (const config of configs) {
      try {
        await this.runInternal(tenantId, config.sync_key, "SCHEDULED", MASTER_PLAN_SYSTEM_USER_ID, "KDOS系统任务",
          `scheduled:${config.sync_key}:${new Date().toISOString().slice(0, 16)}`);
      } catch { this.logger.warn(`主计划任务未完成：${config.sync_key}；保留数据库失败/租约状态供重试`); }
    }
    try { await this.processOutbox(); }
    catch { this.logger.error("主计划Outbox检查未完成；未确认的事件保持可恢复状态"); }
    }finally{this.dueRunning=false;}
  }

  /** Private-operation CLI and existing runDue share the same bounded scanner. No HTTP route. */
  scanConsistencyPage(tenantId:string,limit=25){return scanDemandConsistencyPage(this.dataSource,tenantId,MASTER_PLAN_SYSTEM_USER_ID,limit);}

  processOutbox() {
    return this.runner.processAvailableTenants();
  }

  processOutboxEvent(tenantId:string,eventId:string){
    return this.runner.processOutboxEvent(tenantId,eventId);
  }

  run(tenantId: string, syncKey: string, runType: RunType, userId: string | null, username: string,
    idempotencyKey = `${runType.toLowerCase()}:${syncKey}:${randomUUID()}`, scope: SyncScope | null = null) {
    // Public/manual command arguments never confer the database service role.
    return this.runner.run(tenantId, syncKey, runType, userId, username, idempotencyKey, scope, [], false);
  }

  private runInternal(tenantId:string,syncKey:string,runType:'SCHEDULED'|'RECONCILIATION',userId:string,username:string,
    idempotencyKey:string,scope:SyncScope|null=null){
    if(userId!==MASTER_PLAN_SYSTEM_USER_ID)throw new ConflictException('内部同步主体无效');
    return this.runner.run(tenantId,syncKey,runType,userId,username,idempotencyKey,scope,[],true);
  }

  /** Operator-only, feature-off-by-default recovery for a reviewed set of missing monthly IDs. Not routed over HTTP. */
  async restoreMissingMonthlyBaseBatch(tenantId:string,batchId:string,monthlyPlans:Array<{id:string;expectedVersion:number}>){
    if(process.env.KDOS_MPS_TARGETED_RESTORE_ENABLED!=='true')throw new ConflictException('定向基础计划恢复开关未启用');
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(batchId)||monthlyPlans.length<1||monthlyPlans.length>25)throw new ConflictException('恢复批次或月度计划范围无效');
    if(new Set(monthlyPlans.map(plan=>plan.id)).size!==monthlyPlans.length||monthlyPlans.some(plan=>!Number.isInteger(plan.expectedVersion)||plan.expectedVersion<1))throw new ConflictException('月度计划恢复ID/版本无效');
    const [system]=await this.dataSource.query('SELECT username,enabled FROM users WHERE id=$1::uuid',[MASTER_PLAN_SYSTEM_USER_ID]);
    if(system?.username!=='__kdos_system__'||system.enabled!==false)throw new ConflictException('系统同步账号身份或禁用登录状态不符合安全基线');
    const selected=[...monthlyPlans].sort((a,b)=>a.id.localeCompare(b.id));
    const shipping=await this.runInternal(tenantId,'shipping-to-base','RECONCILIATION',MASTER_PLAN_SYSTEM_USER_ID,'KDOS定向基础计划恢复',`mps-restore:${batchId}:shipping`,{monthlyPlans:selected});
    if(shipping.status!=='SUCCESS')return {batchId,monthlyPlanCount:selected.length,basePlanCount:0,shipping,weekly:[]};
    const baseRows:Array<{id:string;monthly_plan_id:string}>=await this.dataSource.transaction(async manager=>{
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
      return manager.query('SELECT id,monthly_plan_id FROM mps_base_plans WHERE tenant_id=$1 AND monthly_plan_id=ANY($2::uuid[]) ORDER BY monthly_plan_id,id',[tenantId,selected.map(plan=>plan.id)]);
    });
    const perMonthly=new Map<string,number>();for(const row of baseRows)perMonthly.set(row.monthly_plan_id,(perMonthly.get(row.monthly_plan_id)??0)+1);
    if(baseRows.length!==selected.length||selected.some(plan=>perMonthly.get(plan.id)!==1))throw new ConflictException('恢复后基础计划稳定关联不是每需求一条，停止周计划生成并保留已完成批次供幂等续跑');
    const weekly:Array<Awaited<ReturnType<MasterPlanSyncService['run']>>>=[];
    for(let offset=0;offset<baseRows.length;offset+=25){
      const basePlanIds=baseRows.slice(offset,offset+25).map(row=>row.id);
      weekly.push(await this.runInternal(tenantId,'base-to-weekly','RECONCILIATION',MASTER_PLAN_SYSTEM_USER_ID,'KDOS定向周计划恢复',`mps-restore:${batchId}:weekly:${offset/25}`,{basePlanIds}));
    }
    return {batchId,monthlyPlanCount:selected.length,basePlanCount:baseRows.length,shipping,weekly};
  }

  /** One bounded private operator pass using the same run/outbox and recovery code as runDue. */
  async recoverVerifiedLegacyHistory(tenantId: string, batchId: string, maxPages = 500) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(batchId)
      || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 1000)
      throw new ConflictException('历史恢复批次或扫描页数无效');
    const [system] = await this.dataSource.query('SELECT username,enabled FROM users WHERE id=$1::uuid', [MASTER_PLAN_SYSTEM_USER_ID]);
    if (system?.username !== '__kdos_system__' || system.enabled !== false)
      throw new ConflictException('系统同步账号身份或禁用登录状态不符合安全基线');
    // The periodic cursor may be anywhere in the keyset cycle. Start this
    // bounded operator sweep at the beginning so passComplete proves a full
    // historical scan for this invocation rather than merely reaching the
    // end from a cursor left by an earlier scheduled run.
    await this.dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      await manager.query(`INSERT INTO mps_consistency_checkpoints(tenant_id) VALUES($1) ON CONFLICT(tenant_id) DO NOTHING`, [tenantId]);
      await manager.query(`UPDATE mps_consistency_checkpoints SET metrics=metrics||jsonb_build_object('legacyRecoveryBaseCursor','00000000-0000-0000-0000-000000000000'),
        updated_at=clock_timestamp(),version=version+1 WHERE tenant_id=$1`, [tenantId]);
    });
    let pages = 0, scanned = 0, restored = 0, generated = 0, passComplete = false;
    while (pages < maxPages && !passComplete) {
      const result = await this.runInternal(tenantId, 'base-to-weekly', 'RECONCILIATION', MASTER_PLAN_SYSTEM_USER_ID,
        'KDOS历史计划自动恢复', `mps-legacy-recovery:${batchId}:${pages}`, { basePlanIds: [LEGACY_RECOVERY_SCOPE_SENTINEL] });
      pages++;
      scanned += Number(result.metrics?.legacy_recovery_scanned ?? 0);
      restored += Number(result.metrics?.legacy_lifecycle_restored ?? 0);
      generated += Number(result.metrics?.weekly_plans_changed ?? 0) + Number(result.metrics?.process_tasks_initialized ?? 0);
      passComplete = Number(result.metrics?.legacy_recovery_pass_complete ?? 0) === 1;
    }
    const recoveryEvents: Array<{id:string}> = await this.dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      return manager.query(`SELECT id FROM mps_reconciliation_outbox WHERE tenant_id=$1 AND sync_key='base-to-weekly'
        AND idempotency_key LIKE 'mps-lifecycle-recovery:%' AND status IN ('PENDING','FAILED') AND attempts<10
        AND next_attempt_at<=clock_timestamp() ORDER BY created_at,id LIMIT 500`, [tenantId]);
    });
    let outboxProcessed = 0, outboxSucceeded = 0;
    for (const event of recoveryEvents) {
      await this.processOutboxEvent(tenantId, String(event.id));
      outboxProcessed++;
      const [receipt] = await this.dataSource.transaction(async manager => {
        await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
        return manager.query('SELECT status FROM mps_reconciliation_outbox WHERE tenant_id=$1 AND id=$2::uuid', [tenantId, event.id]);
      });
      if (receipt?.status === 'SUCCESS') outboxSucceeded++;
    }
    const [pendingRecoveryEvents] = await this.dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      return manager.query(`SELECT count(*)::int AS count FROM mps_reconciliation_outbox WHERE tenant_id=$1 AND sync_key='base-to-weekly'
        AND idempotency_key LIKE 'mps-lifecycle-recovery:%' AND status IN ('PENDING','FAILED') AND attempts<10`, [tenantId]);
    });
    return { batchId, tenantId, pages, scanned, restored, generated, outboxProcessed, outboxSucceeded,
      pendingRecoveryEvents: Number(pendingRecoveryEvents?.count ?? 0),
      passComplete, maxPagesReached: !passComplete };
  }

  /** Business-only historical sweep; source recovery is deliberately not invoked. */
  async reconcileWeeklyBusinessReadiness(tenantId: string, batchId: string, maxPages = 500, pageSize = 25) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(batchId)
      || !Number.isInteger(maxPages) || maxPages < 1 || maxPages > 1000
      || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 25)
      throw new ConflictException('周计划业务恢复批次或分页范围无效');
    const [system] = await this.dataSource.query('SELECT username,enabled FROM users WHERE id=$1::uuid', [MASTER_PLAN_SYSTEM_USER_ID]);
    if (system?.username !== '__kdos_system__' || system.enabled !== false)
      throw new ConflictException('系统同步账号身份或禁用登录状态不符合安全基线');
    const basePlan = MASTER_PLAN_RESOURCE_MAP.get('mps-base-plans')!;
    const admission = weeklyAdmissionSql(basePlan, 'base');
    const generationBlock = weeklyGenerationBlockReasonSql(basePlan, 'base', true);
    const businessAdmission = `(${admission}) AND ${generationBlock} IS NULL AND ${writableBase("base")}`;
    let cursor = '00000000-0000-0000-0000-000000000000';
    let pages = 0, scanned = 0, weeklyPlans = 0, processTasks = 0, passComplete = false;
    while (pages < maxPages && !passComplete) {
      const candidates: Array<{id:string}> = await this.dataSource.transaction(async manager => {
        await manager.query("SELECT set_config('app.tenant_id',$1,true),set_config('statement_timeout','60000',true)", [tenantId]);
        return manager.query(`${weeklyBlockedMonthlySql}SELECT base.id FROM mps_base_plans base
          WHERE base.tenant_id=$1 AND base.id>$2::uuid AND ${businessAdmission}
            AND (NOT EXISTS(SELECT 1 FROM mps_weekly_plans existing
                  WHERE existing.tenant_id=base.tenant_id AND existing.base_plan_id=base.id)
              OR EXISTS(SELECT 1 FROM mps_weekly_plans existing
                WHERE existing.tenant_id=base.tenant_id AND existing.base_plan_id=base.id
                  AND COALESCE(to_jsonb(existing)->>'lifecycle_status','ACTIVE') IN ('ACTIVE','LEGACY_RETAINED')
                  AND base.manufacturing_method IN ('自制','自制+外协')
                  AND EXISTS(SELECT 1 FROM mps_division_process_configs route
                    WHERE route.tenant_id=base.tenant_id AND route.division_id=base.division_id AND route.default_enabled=true)
                  AND NOT EXISTS(SELECT 1 FROM mps_weekly_process_plans task
                    WHERE task.tenant_id=existing.tenant_id AND task.weekly_plan_id=existing.id)
                  AND NOT (${weeklyHasProcessExecutionSql('existing')})
                  AND NOT EXISTS(SELECT 1 FROM audit_logs a WHERE a.tenant_id=existing.tenant_id
                    AND a.resource='mps-weekly-process-plans' AND a.record_id=existing.id::text
                    AND a.action IN ('mps-weekly-plans.process_config_confirmed','mps-weekly-plans.process_config_initialized'))))
          ORDER BY base.id LIMIT $3`, [tenantId, cursor, pageSize]);
      });
      if (!candidates.length) { passComplete = true; break; }
      pages++;
      scanned += candidates.length;
      cursor = candidates[candidates.length - 1]!.id;
      const result = await this.runInternal(tenantId, 'base-to-weekly', 'RECONCILIATION', MASTER_PLAN_SYSTEM_USER_ID,
        'KDOS周计划业务条件恢复', `mps-weekly-readiness:${batchId}:${pages}`, { basePlanIds: candidates.map(row => row.id) });
      weeklyPlans += Number(result.metrics?.weekly_plans_changed ?? 0);
      processTasks += Number(result.metrics?.process_tasks_initialized ?? 0);
      if (result.status !== 'SUCCESS')
        return { batchId, tenantId, pages, scanned, weeklyPlans, processTasks, status: result.status, passComplete:false, maxPagesReached:false };
      if (candidates.length < pageSize) passComplete = true;
    }
    return { batchId, tenantId, pages, scanned, weeklyPlans, processTasks, status:'SUCCESS', passComplete, maxPagesReached:!passComplete };
  }

  private async execute(syncKey: string, tenantId: string, userId: string | null, updatedBy: string, executionScope: SyncScope | null = null, actorName = updatedBy, transaction?: EntityManager, trustedInternalService = false): Promise<SyncOutcome> {
    if(syncKey==='plan-projections'&&executionScope&&('allocationKey' in executionScope||'allocation' in executionScope)){
      if(!trustedInternalService||userId!==MASTER_PLAN_SYSTEM_USER_ID)throw new ConflictException('业务键自动恢复仅允许持久系统消费者执行');
      const source='allocationKey' in executionScope?executionScope.allocationKey:executionScope.allocation;
      const key={orderNumber:source.orderNumber,itemCode:source.itemCode,divisionId:source.divisionId};
      return this.syncTransaction(transaction,m=>this.reconcileDemandKey(m,tenantId,key,actorName));
    }
    const monthlyPlans=executionScope&&'monthlyPlans' in executionScope?executionScope.monthlyPlans:null;
    const jobs: Record<string, () => Promise<number | SyncOutcome>> = {
      "erp-orders": () => this.projectOrders(tenantId, userId, updatedBy, transaction),
      "plan-projections": () => this.projectPlans(tenantId, userId, actorName, transaction,
        executionScope&&'allocation' in executionScope?executionScope.allocation:null),
      "shipping-to-base": () => this.shippingToBase(tenantId, userId, actorName, transaction, monthlyPlans, trustedInternalService),
      "base-to-weekly": async () => {
        const operatorRecoveryBatch = Boolean(executionScope && 'basePlanIds' in executionScope
          && executionScope.basePlanIds.length === 1 && executionScope.basePlanIds[0] === LEGACY_RECOVERY_SCOPE_SENTINEL);
        const recover = trustedInternalService && userId === MASTER_PLAN_SYSTEM_USER_ID && transaction
          && (!executionScope || operatorRecoveryBatch);
        const recovered = recover ? await this.recoverVerifiedLegacyPage(transaction, tenantId)
          : { restored: 0, scanned: 0, passComplete: false, basePlanIds: [] as string[] };
        const selectedIds = operatorRecoveryBatch ? recovered.basePlanIds
          : executionScope && 'basePlanIds' in executionScope ? executionScope.basePlanIds : null;
        const outcome = await this.baseToWeekly(tenantId, userId, updatedBy, transaction, selectedIds);
        return { ...outcome, count: outcome.count + recovered.restored,
          metrics: { ...outcome.metrics, legacy_recovery_scanned: recovered.scanned, legacy_lifecycle_restored: recovered.restored,
            legacy_recovery_pass_complete: recovered.passComplete ? 1 : 0 } };
      },
      "inbound-allocation": () => this.allocateInbound(tenantId, updatedBy, transaction),
      "execution-rollup": () => this.executionRollup(tenantId, updatedBy, executionScope, transaction)
    };
    const job = jobs[syncKey]; if (!job) throw new ConflictException("未知同步任务");
    const result = await job();
    return typeof result === "number" ? { count: result } : result;
  }

  /**
   * Reuses the existing 30-minute base-to-weekly entrypoint. Only a trusted
   * persistent system run may advance this cursor or restore LEGACY_RETAINED.
   * Source identity and all quantities are verified before the lifecycle write;
   * inbound receipts are deliberately excluded from the execution blocker.
   */
  private async recoverVerifiedLegacyPage(manager: EntityManager, tenantId: string, limit = 25) {
    await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
    await manager.query(`INSERT INTO mps_consistency_checkpoints(tenant_id) VALUES($1) ON CONFLICT(tenant_id) DO NOTHING`, [tenantId]);
    const [checkpoint] = await manager.query(`SELECT metrics FROM mps_consistency_checkpoints WHERE tenant_id=$1 FOR UPDATE`, [tenantId]);
    if (!checkpoint) return { scanned: 0, restored: 0, passComplete: true, basePlanIds: [] as string[] };
    const admission = weeklyAdmissionSql(MASTER_PLAN_RESOURCE_MAP.get("mps-base-plans")!, "b");
    const cursor = String(checkpoint.metrics?.legacyRecoveryBaseCursor ?? "00000000-0000-0000-0000-000000000000");
    let rows = await manager.query(`SELECT b.id,b.order_number,b.item_code,b.division_id,b.customer_code,b.monthly_plan_id,m.id AS matched_monthly_id
      FROM mps_base_plans b JOIN mps_monthly_plans m ON m.tenant_id=b.tenant_id AND
        (m.id=b.monthly_plan_id OR (b.monthly_plan_id IS NULL AND (m.order_number,m.item_code,m.division_id) IS NOT DISTINCT FROM (b.order_number,b.item_code,b.division_id)))
      WHERE b.tenant_id=$1 AND b.id>$2::uuid
        AND ${writableBase("b")} AND ${writableDemand("m")}
        AND (b.lifecycle_status='LEGACY_RETAINED' OR m.lifecycle_status='LEGACY_RETAINED')
        AND b.lifecycle_status NOT IN ('ON_HOLD','CANCELLED') AND m.lifecycle_status NOT IN ('ON_HOLD','CANCELLED')
        AND ${admission}
        AND NOT EXISTS(SELECT 1 FROM mps_weekly_plans w WHERE w.tenant_id=b.tenant_id AND w.base_plan_id=b.id)
      ORDER BY b.id LIMIT $3`, [tenantId, cursor, limit]);
    const wrapped = !rows.length && cursor !== "00000000-0000-0000-0000-000000000000";
    if (wrapped) {
      rows = await manager.query(`SELECT b.id,b.order_number,b.item_code,b.division_id,b.customer_code,b.monthly_plan_id,m.id AS matched_monthly_id
        FROM mps_base_plans b JOIN mps_monthly_plans m ON m.tenant_id=b.tenant_id AND
          (m.id=b.monthly_plan_id OR (b.monthly_plan_id IS NULL AND (m.order_number,m.item_code,m.division_id) IS NOT DISTINCT FROM (b.order_number,b.item_code,b.division_id)))
        WHERE b.tenant_id=$1 AND ${writableBase("b")} AND ${writableDemand("m")}
        AND (b.lifecycle_status='LEGACY_RETAINED' OR m.lifecycle_status='LEGACY_RETAINED')
          AND b.lifecycle_status NOT IN ('ON_HOLD','CANCELLED') AND m.lifecycle_status NOT IN ('ON_HOLD','CANCELLED')
          AND ${admission}
          AND NOT EXISTS(SELECT 1 FROM mps_weekly_plans w WHERE w.tenant_id=b.tenant_id AND w.base_plan_id=b.id)
        ORDER BY b.id LIMIT $2`, [tenantId, limit]);
    }
    let restored = 0;
    const restoredBasePlanIds = new Set<string>();
    const sourceCandidates: Array<Record<string, any>> = rows.length
      ? await manager.query(`${allocationProjectionCandidatesSql} WHERE existing_id IS NOT NULL`, [tenantId]) : [];
    const candidatesByMonthlyId = new Map(sourceCandidates.map(candidate => [String(candidate.existing_id), candidate]));
    const keys = new Set<string>();
    for (const base of rows) {
      const key = `${base.order_number}\u0000${base.item_code}\u0000${base.division_id}`;
      if (keys.has(key)) continue;
      keys.add(key);
      const candidate = candidatesByMonthlyId.get(String(base.matched_monthly_id ?? base.monthly_plan_id));
      if (!candidate) continue;
      const restoredIds = await this.restoreVerifiedLegacyDemand(manager, tenantId, base, candidate);
      if (restoredIds) {
        restored++;
        restoredIds.forEach((id: string) => restoredBasePlanIds.add(id));
      }
    }
    const next = rows.length === limit ? String(rows.at(-1)!.id) : "00000000-0000-0000-0000-000000000000";
    await manager.query(`UPDATE mps_consistency_checkpoints SET metrics=metrics||jsonb_build_object('legacyRecoveryBaseCursor',$2::text),
      updated_at=clock_timestamp(),version=version+1 WHERE tenant_id=$1`, [tenantId, next]);
    return { scanned: rows.length, restored, passComplete: wrapped || rows.length < limit, basePlanIds: [...restoredBasePlanIds] };
  }

  private async restoreVerifiedLegacyDemand(manager: EntityManager, tenantId: string, seed: Record<string, any>, candidate: Record<string, any>): Promise<string[] | null> {
    const [monthly] = await manager.query(`SELECT * FROM mps_monthly_plans WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE`, [tenantId, seed.matched_monthly_id ?? seed.monthly_plan_id]);
    if (!monthly || monthly.order_number !== seed.order_number || monthly.item_code !== seed.item_code
      || String(monthly.division_id ?? "") !== String(seed.division_id ?? "")
      || (monthly.customer_code != null && seed.customer_code != null && monthly.customer_code !== seed.customer_code)) return null;
    if (!candidate || candidate.skip_reason || !candidate.valid || !candidate.enabled_division_id
      || Number(candidate.customer_count) !== 1 || String(candidate.customer_code ?? "") !== String(monthly.customer_code ?? "")) return null;
    const [facts] = await manager.query(`SELECT
        (m.required_quantity=$3::numeric) AS monthly_quantity_matches,
        (coalesce(sum(b.planned_quantity),0)=m.required_quantity) AS base_quantity_matches,
        count(b.id)::int AS base_count,
        count(*) FILTER(WHERE (b.order_number,b.item_code,b.division_id,b.customer_code)
          IS DISTINCT FROM (m.order_number,m.item_code,m.division_id,m.customer_code))::int AS base_identity_conflicts,
        count(*) FILTER(WHERE b.monthly_plan_id IS NOT NULL AND b.monthly_plan_id IS DISTINCT FROM m.id)::int AS conflicting_base_links,
        count(w.id)::int AS weekly_count,
        bool_or(mps_weekly_has_execution(w.tenant_id,w.id)) AS has_execution
      FROM mps_monthly_plans m
      JOIN mps_base_plans b ON b.tenant_id=m.tenant_id AND (b.monthly_plan_id=m.id OR
        (b.monthly_plan_id IS NULL AND (b.order_number,b.item_code,b.division_id) IS NOT DISTINCT FROM (m.order_number,m.item_code,m.division_id)))
      LEFT JOIN mps_weekly_plans w ON w.tenant_id=b.tenant_id AND w.base_plan_id=b.id
      WHERE m.tenant_id=$1 AND m.id=$2::uuid GROUP BY m.id,m.required_quantity`, [tenantId, monthly.id, candidate.quantity]);
    if (!facts || !facts.monthly_quantity_matches || !facts.base_quantity_matches || Number(facts.base_count) < 1
      || Number(facts.base_identity_conflicts) || Number(facts.conflicting_base_links) || Number(facts.weekly_count)
      || facts.has_execution) return null;
    if (candidate.recover_archived_source) {
      const [newSource] = await manager.query(`SELECT id FROM mps_order_allocations WHERE tenant_id=$1 AND id=$2::uuid
        AND archived_at IS NULL AND allocated_quantity>0 FOR SHARE`, [tenantId, candidate.allocation_id]);
      if (!newSource) return null;
      const afterSource = await recoverMonthlyAllocationSource(manager, monthly, String(candidate.allocation_id),
        MASTER_PLAN_SYSTEM_USER_ID, "KDOS历史计划自动恢复", `mps-lifecycle-recovery:${monthly.id}:${monthly.version}`);
      if (afterSource.allocation_id !== candidate.allocation_id) return null;
      monthly.allocation_id = afterSource.allocation_id;
    }
    const source = await manager.query(`SELECT * FROM mps_order_allocations WHERE tenant_id=$1 AND order_number=$2 AND item_code=$3
      AND division_id IS NOT DISTINCT FROM $4::uuid AND archived_at IS NULL AND allocated_quantity>0 ORDER BY id FOR UPDATE`,
      [tenantId, monthly.order_number, monthly.item_code, monthly.division_id]);
    const matchingSource = source.find((row: Record<string, any>) => String(row.id) === String(monthly.allocation_id)
      && (row.customer_code == null || monthly.customer_code == null || row.customer_code === monthly.customer_code));
    if (!matchingSource) return null;
    if (await demandLinksReady(manager)) {
      for (const allocation of source) {
        if (allocation.monthly_plan_id != null && String(allocation.monthly_plan_id) !== String(monthly.id)) return null;
        if (allocation.monthly_plan_id == null) await linkExistingDemandRecord(manager, 'mps-order-allocations', allocation,
          String(monthly.id), MASTER_PLAN_SYSTEM_USER_ID, 'KDOS历史计划自动恢复',
          `mps-lifecycle-recovery:${monthly.id}:allocation:${allocation.id}:${allocation.version}`, true);
      }
    }
    const baseLinks = await manager.query(`SELECT * FROM mps_base_plans WHERE tenant_id=$1 AND monthly_plan_id IS NULL
      AND (order_number,item_code,division_id) IS NOT DISTINCT FROM ($2,$3,$4::uuid) ORDER BY id FOR UPDATE`,
      [tenantId, monthly.order_number, monthly.item_code, monthly.division_id]);
    if (baseLinks.length && !await demandLinksReady(manager)) return null;
    for (const base of baseLinks) await linkExistingDemandRecord(manager, 'mps-base-plans', base, String(monthly.id),
      MASTER_PLAN_SYSTEM_USER_ID, 'KDOS历史计划自动恢复', `mps-lifecycle-recovery:${monthly.id}:base:${base.id}:${base.version}`, true);
    await manager.query("SELECT set_config('app.mps_lifecycle_command','1',true),set_config('app.mps_lifecycle_enabled','1',true)");
    const restore = async (table: string, resource: string, id: string) => {
      const [before] = await manager.query(`SELECT * FROM ${table} WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE`, [tenantId, id]);
      if (!before || !['ACTIVE', 'LEGACY_RETAINED'].includes(String(before.lifecycle_status))) return false;
      if (before.lifecycle_status === 'ACTIVE') return true;
      const [after] = await manager.query(`UPDATE ${table} SET lifecycle_status='ACTIVE',version=version+1,updated_at=clock_timestamp(),updated_by=$3::uuid
        WHERE tenant_id=$1 AND id=$2::uuid AND version=$4 AND lifecycle_status='LEGACY_RETAINED' RETURNING *`,
        [tenantId, id, MASTER_PLAN_SYSTEM_USER_ID, before.version]);
      if (!after) return false;
      await manager.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
        VALUES($1,$2::uuid,'KDOS历史计划自动恢复',$3,$4,$5,$6::jsonb,$7::jsonb,$8,'api',$2::uuid,$2::uuid)`,
        [tenantId, MASTER_PLAN_SYSTEM_USER_ID, resource, id, `${resource}.lifecycle.auto_source_confirmed`, JSON.stringify(before),
          JSON.stringify(after), `mps-lifecycle-recovery:${resource}:${id}:${before.version}`]);
      return true;
    };
    if (!await restore('mps_monthly_plans', 'mps-monthly-plans', String(monthly.id))) return null;
    const bases = await manager.query(`SELECT id FROM mps_base_plans WHERE tenant_id=$1 AND (monthly_plan_id=$2::uuid
      OR (monthly_plan_id IS NULL AND (order_number,item_code,division_id) IS NOT DISTINCT FROM ($3,$4,$5::uuid))) ORDER BY id`,
      [tenantId, monthly.id, monthly.order_number, monthly.item_code, monthly.division_id]);
    for (const base of bases) if (!await restore('mps_base_plans', 'mps-base-plans', String(base.id)))
      throw new ConflictException('历史基础计划生命周期并发变化，已回滚本次自动恢复');
    const baseIds = bases.map((base: Record<string, any>) => String(base.id));
    for (let offset = 0; offset < baseIds.length; offset += 100) {
      const scopeIds = baseIds.slice(offset, offset + 100);
      const recoveryKey = `mps-lifecycle-recovery:${monthly.id}:${createHash('sha256').update(scopeIds.join(',')).digest('hex').slice(0, 24)}`;
      await manager.query(`INSERT INTO mps_reconciliation_outbox(tenant_id,resource,record_id,sync_key,scope_json,idempotency_key,
          actor_id,actor_name,created_by,updated_by)
        VALUES($1,'mps-base-plans',$2::uuid,'base-to-weekly',$3::jsonb,$4,$5::uuid,'KDOS历史计划自动恢复',$5::uuid,$5::uuid)
        ON CONFLICT(tenant_id,idempotency_key) DO NOTHING`,
        [tenantId, scopeIds[0], JSON.stringify({ basePlanIds: scopeIds }), recoveryKey, MASTER_PLAN_SYSTEM_USER_ID]);
    }
    return baseIds;
  }

  /**
   * KN-MPS-LIVE-002：主计划 ERP 订单准入（唯一入口）。
   *
   * 与 LIVE-001 审计到的旧行为（`SELECT … FROM sales_orders` 全量投影）不同，本实现强制：
   * 1) 账套白名单：只允许科加 `UFTData418971_000003`，其他账套一律 `blocked_by_source_database`；
   * 2) 业务准入水位：`order_date >= 2026-09-17` **只约束新来源身份**，不是 created_at / updated_at；
   * 3) 状态门槛：已关闭 / 已完成 / 已作废不得作为新订单准入；
   * 4) cutover watermark（`mps_sync_configs.watermark_at`，可空）：只约束新来源身份；
   * 5) 来源身份判定：自身来源身份或别名已存在 → UPDATE 原记录；不存在 → 走新单准入；
   * 6) 快照业务键抑制：新来源身份若与历史快照 `order_number+item_code` 相同 → 绝不 INSERT 第二条，
   *    改为写入 `mps_order_line_source_aliases` 绑定，此后 ERP 修改直接更新这条原记录；
   * 7) 关闭语义：只更新来源状态字段（`source_active`/`order_status`/…），绝不删除已产生的计划链数据。
   *
   * 增量变化仍然完全依赖 ERP 最后更新时间（`sales_orders.updated_at` ← `LastModifiedDate`）与稳定来源主键。
   */
  private async projectOrders(tenantId: string, userId: string | null, updatedBy: string, transaction?: EntityManager): Promise<SyncOutcome> {
    const ss = (alias: string) => erpSourceIdentitySql(alias).sourceSystem;
    const sd = (alias: string) => erpSourceIdentitySql(alias).sourceDatabase;
    const sk = (alias: string) => erpSourceIdentitySql(alias).sourceKey;
    const [config] = await (transaction ?? this.dataSource).query(`SELECT watermark_at FROM mps_sync_configs WHERE tenant_id=$1 AND sync_key='erp-orders'`, [tenantId]);
    const watermark = config?.watermark_at ?? null;
    /** ERP-owned 字段的唯一投影表达式：来源身份 + 业务字段 + 状态 + 最后更新时间。 */
    const payload = (alias: string) => `${ss(alias)} AS source_system,${sd(alias)} AS source_database,${alias}.source_database AS source_account_name,
      ${sk(alias)} AS source_key,${alias}.employee_name AS salesperson_name,${alias}.customer_code AS customer_code,
      ${alias}.order_number AS order_number,${alias}.document_name AS order_type,coalesce(${alias}.order_date,${alias}.document_date) AS order_date,
      ${alias}.planned_delivery_date AS customer_due_date,${alias}.review_due_date AS preproduction_review_date,
      ${alias}.planned_delivery_date AS expected_shipping_date,${alias}.item_number AS item_code,${alias}.item_name AS item_name,
      ${alias}.unit_name AS unit,greatest(coalesce(${alias}.business_quantity,${alias}.quantity,0),0) AS order_quantity,
      coalesce(${alias}.rmb_price,${alias}.price) AS tax_included_unit_price,${alias}.rmb_tax_included_amount AS tax_included_amount,
      ${alias}.close_status AS order_status,(${erpOrderAdmissibleStatusSql(alias)}) AS source_active,${alias}.updated_at AS source_updated_at`;
    const ownedColumns = ["salesperson_name","customer_code","order_type","order_date","customer_due_date","preproduction_review_date",
      "expected_shipping_date","item_name","unit","order_quantity","tax_included_unit_price","tax_included_amount","order_status","source_active","source_updated_at"];
    const distinctGuard = (target: string, source: string) =>
      `(${ownedColumns.map((column) => `${target}.${column}`).join(",")}) IS DISTINCT FROM (${ownedColumns.map((column) => `${source}.${column}`).join(",")})`;

    return this.syncTransaction(transaction, async (manager) => {
      /* 1) 来源身份绑定：ERP 新来源身份与历史快照业务键相同 → 只建立别名，绝不新增第二条业务记录。 */
      const bound = await manager.query(`
        INSERT INTO mps_order_line_source_aliases(tenant_id,mps_order_line_id,source_system,source_database,source_key,bound_at,bound_reason,created_by,updated_by)
        SELECT $1,snap.id,${ss("o")},${sd("o")},${sk("o")},now(),$4,$2::uuid,$3
        FROM sales_orders o
        JOIN LATERAL (
          SELECT t.id FROM mps_erp_order_lines t
          WHERE t.tenant_id=$1 AND t.order_number=o.order_number AND t.item_code=o.item_number
            AND t.source_system IN (${snapshotSourceSystemSql()})
          ORDER BY t.created_at,t.id LIMIT 1
        ) snap ON true
        WHERE ${erpAccountWhitelistSql("o")} AND ${writableErpSource("o")}
          AND btrim(coalesce(o.order_number,''))<>'' AND btrim(coalesce(o.item_number,''))<>''
          AND NOT EXISTS (SELECT 1 FROM mps_erp_order_lines t WHERE t.tenant_id=$1 AND t.source_system=${ss("o")} AND t.source_database=${sd("o")} AND t.source_key=${sk("o")})
          AND NOT EXISTS (SELECT 1 FROM mps_order_line_source_aliases a WHERE a.tenant_id=$1 AND a.source_system=${ss("o")} AND a.source_database=${sd("o")} AND a.source_key=${sk("o")})
        ON CONFLICT(tenant_id,source_system,source_database,source_key) DO NOTHING
        RETURNING id`, [tenantId, userId, updatedBy, SNAPSHOT_BUSINESS_KEY_BINDING]);

      /*
       * 2) 通过别名更新原记录：只回写「绑定之后确实发生内容变化」的 ERP 数据。
       *
       * KN-MPS-LIVE-003-01（用户确认方案一）：首次 alias 绑定 ≠ ERP 修改。
       * 判定变化的唯一依据是 canonical ERP 来源的内容更新时间（`sales_orders.updated_at`，
       * 它在 staging 内容哈希变化时才推进），而不是目标表自身的 `mps_erp_order_lines.updated_at`：
       *   canonical updated_at <= alias.bound_at → 不 UPDATE（保护 1169 初始化基线）
       *   canonical updated_at >  alias.bound_at → UPDATE 原记录（ERP-owned 字段以最新 ERP 为准）
       * 身份字段（订单号/品号）始终不在此语句中更新，以保护既有计划链业务键。
       */
      const aliasUpdated = await manager.query(`
        UPDATE mps_erp_order_lines t SET
          salesperson_name=p.salesperson_name,customer_code=p.customer_code,order_type=p.order_type,order_date=p.order_date,
          customer_due_date=p.customer_due_date,preproduction_review_date=p.preproduction_review_date,
          expected_shipping_date=p.expected_shipping_date,item_name=p.item_name,unit=p.unit,order_quantity=p.order_quantity,
          tax_included_unit_price=p.tax_included_unit_price,tax_included_amount=p.tax_included_amount,order_status=p.order_status,
          source_active=p.source_active,source_updated_at=p.source_updated_at,updated_at=now(),updated_by=$2,version=t.version+1
        FROM (
          SELECT DISTINCT ON (a.mps_order_line_id) a.mps_order_line_id,a.bound_at,${payload("o")}
          FROM sales_orders o
          JOIN mps_order_line_source_aliases a ON a.tenant_id=$1 AND a.source_system=${ss("o")} AND a.source_database=${sd("o")} AND a.source_key=${sk("o")}
          WHERE ${erpAccountWhitelistSql("o")} AND ${writableErpSource("o")}
          /* 同一初始化行可能绑定多条 ERP 明细：优先取「绑定之后确实变化过」的那条，再取最新修改时间。 */
          ORDER BY a.mps_order_line_id,(o.updated_at > a.bound_at) DESC,o.updated_at DESC NULLS LAST,o.id DESC
        ) p
        WHERE t.tenant_id=$1 AND t.id=p.mps_order_line_id AND p.source_system IS NOT NULL
          AND ${writableDemand("t")}
          AND p.source_updated_at IS NOT NULL AND p.source_updated_at > p.bound_at
          AND ${distinctGuard("t", "p")}
        RETURNING t.id`, [tenantId, updatedBy]);

      /* 3) 自有来源身份的 upsert：已准入记录的修改照常更新；新来源身份必须先通过账套/水位/状态门槛。 */
      const written = await manager.query(`
        INSERT INTO mps_erp_order_lines(tenant_id,source_system,source_database,source_account_name,source_key,salesperson_name,customer_code,
          order_number,order_type,order_date,customer_due_date,preproduction_review_date,expected_shipping_date,item_code,item_name,unit,
          order_quantity,tax_included_unit_price,tax_included_amount,order_status,source_active,source_updated_at,created_by,updated_by)
        SELECT $1,p.*,$2::uuid,$3 FROM (
          SELECT ${payload("o")} FROM sales_orders o
          WHERE ${erpAccountWhitelistSql("o")} AND ${writableErpSource("o")}
            AND btrim(coalesce(o.order_number,''))<>'' AND btrim(coalesce(o.item_number,''))<>''
            AND NOT EXISTS (SELECT 1 FROM mps_order_line_source_aliases a WHERE a.tenant_id=$1 AND a.source_system=${ss("o")} AND a.source_database=${sd("o")} AND a.source_key=${sk("o")})
            AND (
              EXISTS (SELECT 1 FROM mps_erp_order_lines t WHERE t.tenant_id=$1 AND t.source_system=${ss("o")} AND t.source_database=${sd("o")} AND t.source_key=${sk("o")})
              OR (${erpOrderDateAdmissionSql("o")} AND ${erpOrderAdmissibleStatusSql("o")}${watermark ? " AND o.updated_at > $4::timestamptz" : ""})
            )
        ) p
        ON CONFLICT(tenant_id,source_system,source_database,source_key) DO UPDATE SET
          salesperson_name=excluded.salesperson_name,customer_code=excluded.customer_code,order_type=excluded.order_type,
          order_date=excluded.order_date,customer_due_date=excluded.customer_due_date,preproduction_review_date=excluded.preproduction_review_date,
          expected_shipping_date=excluded.expected_shipping_date,item_name=excluded.item_name,unit=excluded.unit,
          order_quantity=excluded.order_quantity,tax_included_unit_price=excluded.tax_included_unit_price,tax_included_amount=excluded.tax_included_amount,
          order_status=excluded.order_status,source_active=excluded.source_active,source_updated_at=excluded.source_updated_at,
          updated_at=now(),updated_by=$3,version=mps_erp_order_lines.version+1
        WHERE ${writableDemand("mps_erp_order_lines")} AND ${distinctGuard("mps_erp_order_lines", "excluded")}
        RETURNING id,(xmax=0) AS inserted`, watermark ? [tenantId, userId, updatedBy, watermark] : [tenantId, userId, updatedBy]);

      /* 4) 计数：与准入谓词同源，供同步日志/验收报告使用（不做第二套判定逻辑）。 */
      const [counts] = await manager.query(`
        WITH src AS (
          SELECT ${ss("o")} AS source_system,${sd("o")} AS source_database,${sk("o")} AS source_key,o.order_number,o.item_number,o.order_date,o.close_status,o.updated_at
          FROM sales_orders o WHERE btrim(coalesce(o.order_number,''))<>'' AND btrim(coalesce(o.item_number,''))<>''
        ), classified AS (
          SELECT s.*,${erpAccountWhitelistSql("s")} AS account_allowed,
            CASE WHEN ${erpAccountWhitelistSql("s")} THEN ${writableErpSource("s")} ELSE true END AS scope_allowed,
            (${erpOrderDateAdmissionSql("s")}) AS order_date_allowed,
            (${erpOrderAdmissibleStatusSql("s")}) AS status_allowed,${watermark ? "s.updated_at > $2::timestamptz" : "true"} AS watermark_allowed,
            EXISTS (SELECT 1 FROM mps_erp_order_lines t WHERE t.tenant_id=$1 AND t.source_system=s.source_system AND t.source_database=s.source_database AND t.source_key=s.source_key) AS identity_known,
            EXISTS (SELECT 1 FROM mps_order_line_source_aliases a WHERE a.tenant_id=$1 AND a.source_system=s.source_system AND a.source_database=s.source_database AND a.source_key=s.source_key) AS alias_known
          FROM src s
        )
        SELECT count(*)::integer AS scanned,
          count(*) FILTER (WHERE account_allowed AND scope_allowed AND (identity_known OR alias_known OR (order_date_allowed AND status_allowed AND watermark_allowed)))::integer AS eligible,
          count(*) FILTER (WHERE account_allowed AND NOT scope_allowed)::integer AS blocked_by_historical_hold,
          count(*) FILTER (WHERE NOT account_allowed)::integer AS blocked_by_source_database,
          count(*) FILTER (WHERE account_allowed AND scope_allowed AND NOT identity_known AND NOT alias_known AND NOT order_date_allowed)::integer AS blocked_by_order_date,
          count(*) FILTER (WHERE account_allowed AND scope_allowed AND NOT identity_known AND NOT alias_known AND order_date_allowed AND NOT status_allowed)::integer AS blocked_by_status,
          count(*) FILTER (WHERE account_allowed AND scope_allowed AND NOT identity_known AND NOT alias_known AND order_date_allowed AND status_allowed AND NOT watermark_allowed)::integer AS blocked_by_watermark
        FROM classified`, watermark ? [tenantId, watermark] : [tenantId]);

      /*
       * 计数必须用 changedCount() 归一化：TypeORM 对 UPDATE/DELETE 返回 [rows, affectedCount]，
       * 对 INSERT ... RETURNING 直接返回 rows；直接取 .length 会把「0 行更新」误报成 2（KN-MPS-LIVE-003-01 修复的计数缺陷）。
       */
      const inserted = written.filter((row: { inserted: boolean }) => row.inserted).length;
      const upserted = this.changedCount(written) - inserted;
      const updated = this.changedCount(aliasUpdated) + upserted;
      const eligible = Number(counts?.eligible ?? 0);
      const metrics = {
        scanned: Number(counts?.scanned ?? 0), eligible, inserted, updated,
        unchanged: Math.max(eligible - inserted - updated, 0),
        duplicate_suppressed: this.changedCount(bound), alias_bound: this.changedCount(bound),
        ...(Number(counts?.blocked_by_historical_hold) > 0 ? { blocked_by_historical_hold: Number(counts.blocked_by_historical_hold) } : {}),
        blocked_by_source_database: Number(counts?.blocked_by_source_database ?? 0),
        blocked_by_order_date: Number(counts?.blocked_by_order_date ?? 0),
        blocked_by_status: Number(counts?.blocked_by_status ?? 0),
        blocked_by_watermark: Number(counts?.blocked_by_watermark ?? 0)
      };
      return { count: inserted + updated, metrics };
    });
  }

  /** Approved active KDOS allocations own plan demand. ERP collection stays independent.
   * Preserve retained plan identities/manual metadata; receipts still use verified inbound facts. */
  private projectPlans(tenantId: string, userId: string | null, updatedBy: string, transaction?: EntityManager,
    allocationScope?:{id:string;expectedVersion:number;orderNumber:string;itemCode:string;divisionId:string}|null): Promise<SyncOutcome> {
    return this.syncTransaction(transaction, manager => reconcileAllocationPlans(manager, tenantId,
      userId ?? MASTER_PLAN_SYSTEM_USER_ID, updatedBy, [], allocationScope ?? undefined, false, true,
      this.exceptionNotifications ? (m,t,e)=>this.exceptionNotifications!.enqueueBusinessException(m,t,e) : undefined), "REPEATABLE READ");
  }

  private async reconcileDemandKey(m:EntityManager,tenant:string,key:DemandKey,actorName:string):Promise<SyncOutcome>{
    if (heldDemand(tenant,key.orderNumber,key.itemCode))
      return {count:0,status:"BLOCKED",metrics:{historical_hold:1}};
    // Match legacy monthly/base sync and manual base creation before taking exclusive monthly rows.
    // Otherwise a scoped source update can hold monthly X while waiting on their advisory locks.
    await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${tenant}:mps-monthly-base`]);
    await m.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`mps-delivery-code:${tenant}:${key.orderNumber}:${key.itemCode}`]);
    const source=await reconcileAllocationPlans(m,tenant,MASTER_PLAN_SYSTEM_USER_ID,actorName,[],key,true,false,
      this.exceptionNotifications ? (manager,t,e)=>this.exceptionNotifications!.enqueueBusinessException(manager,t,e) : undefined);
    const state=await inspectDemandKey(m,tenant,key);
    let base:Awaited<ReturnType<typeof reconcileMonthlyBasePlans>>|null=null;
    let weekly:SyncOutcome|null=null;
    if(state.candidate&&!state.candidate.skip_reason&&state.monthly){
      base=await reconcileMonthlyBasePlans(m,tenant,MASTER_PLAN_SYSTEM_USER_ID,actorName,[state.monthly.id],[state.monthly.id],false,true,undefined,
        this.exceptionNotifications ? (manager,t,e)=>this.exceptionNotifications!.enqueueBusinessException(manager,t,e) : undefined);
      const ids=await m.query('SELECT id FROM mps_base_plans WHERE tenant_id=$1 AND monthly_plan_id=$2 ORDER BY id',[tenant,state.monthly.id]);
      if(ids.length)weekly=await this.baseToWeekly(tenant,MASTER_PLAN_SYSTEM_USER_ID,MASTER_PLAN_SYSTEM_USER_ID,m,ids.map((r:any)=>String(r.id)));
    }
    const verified=await inspectDemandKey(m,tenant,key);
    const reasons=[...verified.reasons];
    if(Number(base?.metrics.base_conflicts)>0)reasons.push('基础计划存在真实归属冲突');
    if(Number(base?.metrics.base_quantity_protected)>0)reasons.push('基础计划人工数量受保护，保留未分配差额');
    if(weekly?.status==='BLOCKED')reasons.push('周计划执行身份或人工排产受保护');
    const exceptionKey='demand-consistency:'+createHash('sha256').update(demandKeyText(key)).digest('hex');
    if(reasons.length){
      const [exception]=await m.query(`INSERT INTO mps_data_exceptions(tenant_id,exception_key,resource,record_id,business_key,exception_type,severity,message,active,created_by,updated_by)
        VALUES($1,$2,'mps-order-allocations',$3,$4,'DEMAND_CONSISTENCY_BLOCKED','WARNING',$5,true,$6,$6)
        ON CONFLICT(tenant_id,exception_key) DO UPDATE SET active=true,resolved_at=NULL,message=excluded.message,updated_at=now(),version=mps_data_exceptions.version+1
        WHERE NOT mps_data_exceptions.active OR mps_data_exceptions.message IS DISTINCT FROM excluded.message
        RETURNING exception_key,exception_type,version`,
        [tenant,exceptionKey,verified.allocations[0]?.id??null,key.orderNumber+'/'+key.itemCode,[...new Set(reasons)].join('；'),MASTER_PLAN_SYSTEM_USER_ID]);
      if(exception&&this.exceptionNotifications)await this.exceptionNotifications.enqueueDemandConflict(m,tenant,exception,verified);
    }
    else await m.query('UPDATE mps_data_exceptions SET active=false,resolved_at=now() WHERE tenant_id=$1 AND exception_key=$2 AND active',[tenant,exceptionKey]);
    return {count:source.count+(base?.count??0)+(weekly?.count??0),status:reasons.length?'BLOCKED':'SUCCESS',
      metrics:{...source.metrics,...base?.metrics,...weekly?.metrics,consistency_verified:reasons.length?0:1,consistency_blocked:reasons.length?1:0}};
  }

  /** Retain the existing task key and entrypoint; its sole input is now monthly plans. */
  private shippingToBase(tenantId: string, userId: string | null, actorName: string, transaction?: EntityManager, monthlyPlans: Array<{id:string;expectedVersion:number}>|null=null, trustedInternalService=false): Promise<SyncOutcome> {
    return this.syncTransaction(transaction, manager => reconcileMonthlyBasePlans(manager, tenantId,
      userId ?? MASTER_PLAN_SYSTEM_USER_ID, actorName, monthlyPlans?.map(plan=>plan.id), [], !monthlyPlans||!trustedInternalService,
      trustedInternalService, monthlyPlans ? new Map(monthlyPlans.map(plan=>[plan.id,plan.expectedVersion])) : undefined,
      this.exceptionNotifications ? (m,t,e)=>this.exceptionNotifications!.enqueueBusinessException(m,t,e) : undefined));
  }

  private baseToWeekly(tenantId: string, userId: string | null, updatedBy: string, transaction?: EntityManager, basePlanIds:string[]|null=null): Promise<SyncOutcome> {
    const basePlan = MASTER_PLAN_RESOURCE_MAP.get("mps-base-plans")!;
    const admission = weeklyAdmissionSql(basePlan, "base");
    const generationBlock = weeklyGenerationBlockReasonSql(basePlan, "base", true);
    const businessAdmission = `(${admission}) AND ${generationBlock} IS NULL AND ${writableBase("base")}`;
    const businessAdmissionB = `(${weeklyAdmissionSql(basePlan, "b")}) AND ${weeklyGenerationBlockReasonSql(basePlan, "b", true)} IS NULL AND ${writableBase("b")}`;
    const dictionaryColumn = (field: string, column: string) =>
      this.dictionaryCopySql(basePlan, field, column, `base.${column}`, `weekly.${column}`);
    const targetManufacturing=this.dictionaryCopySql(basePlan,"manufacturingMethod","manufacturing_method","base.manufacturing_method","weekly.manufacturing_method").replace(/ AS manufacturing_method$/,'');
    return this.syncTransaction(transaction, async (manager): Promise<SyncOutcome> => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      // History state and source links are traceability only. Real business holds,
      // cancellation, invalid quantity/identity and missing routes are still excluded.
      // The DB trigger remains authoritative for concurrent pause/cancel transitions.
      const requestedBasePlanIds=basePlanIds;
      let scopeAdmissionMetrics: Record<string, number> = {};
      if(basePlanIds){
        // Lock the selected parent rows before evaluating admission. A partial
        // employee edit is a valid saved draft; it must not turn the whole
        // reconciliation attempt into FAILED/BLOCKED or delay eligible peers.
        const foundRows: Array<{id:string}> = await manager.query(`SELECT base.id FROM mps_base_plans base
          WHERE base.tenant_id=$1 AND base.id=ANY($2::uuid[]) FOR UPDATE OF base`,[tenantId,basePlanIds]);
        const eligibleRows: Array<{id:string}> = await manager.query(`${weeklyBlockedMonthlySql}SELECT base.id FROM mps_base_plans base
          WHERE base.tenant_id=$1 AND base.id=ANY($2::uuid[]) AND ${businessAdmission} FOR UPDATE OF base`,[tenantId,basePlanIds]);
        const eligibleIds=eligibleRows.map(row=>String(row.id));
        scopeAdmissionMetrics={selected_batches:basePlanIds.length,eligible_batches:eligibleIds.length,
          waiting_admission_batches:foundRows.length-eligibleIds.length,missing_batches:basePlanIds.length-foundRows.length};
        // Process eligible IDs only. Incomplete/deleted IDs remain visible as
        // pending/missing in the base-plan query and cannot block the rest.
        basePlanIds=eligibleIds;
      }
      const businessBlockedRows=await manager.query(`${weeklyBlockedMonthlySql}SELECT count(*)::int AS count FROM mps_base_plans base
        WHERE base.tenant_id=$1 AND ($2::uuid[] IS NULL OR base.id=ANY($2::uuid[]))
          AND ${writableBase("base")} AND ${admission} AND ${generationBlock} IS NOT NULL`,[tenantId,requestedBasePlanIds]);
      const weeklyLifecycleBlockedRows=await manager.query(`SELECT count(*)::int AS count FROM mps_weekly_plans weekly
        JOIN mps_base_plans base ON base.tenant_id=weekly.tenant_id AND base.id=weekly.base_plan_id
        WHERE weekly.tenant_id=$1 AND ($2::uuid[] IS NULL OR base.id=ANY($2::uuid[]))
          AND COALESCE(to_jsonb(weekly)->>'lifecycle_status','ACTIVE') IN ('ON_HOLD','CANCELLED')`,[tenantId,requestedBasePlanIds]);
      // Only the allocation transfer command may move an existing weekly plan.
      // Filter division conflicts and already-executed weekly rows before the upsert. Migration119's
      // trigger remains authoritative; this prevents one protected row from
      // rolling back unrelated eligible rows in the same tenant-wide sync.
      const protectedExisting=await manager.query(`${weeklyBlockedMonthlySql}SELECT base.id AS base_plan_id,weekly.id AS weekly_plan_id, weekly.division_id IS DISTINCT FROM base.division_id AS division_conflict,
          weekly.order_number,weekly.item_code
        FROM mps_base_plans base JOIN mps_weekly_plans weekly
          ON weekly.tenant_id=base.tenant_id AND weekly.base_plan_id=base.id
        WHERE base.tenant_id=$1 AND ($2::uuid[] IS NULL OR base.id=ANY($2::uuid[])) AND ${businessAdmission}
          AND COALESCE(to_jsonb(weekly)->>'lifecycle_status','ACTIVE') IN ('ACTIVE','LEGACY_RETAINED')
          AND (weekly.division_id IS DISTINCT FROM base.division_id OR
            (mps_weekly_has_execution(weekly.tenant_id,weekly.id)
          AND ((NOT EXISTS(SELECT 1 FROM mps_weekly_process_plans p WHERE p.tenant_id=weekly.tenant_id AND p.weekly_plan_id=weekly.id)
                AND (${weeklyHasProcessExecutionSql("weekly")} OR EXISTS(SELECT 1 FROM audit_logs a WHERE a.tenant_id=weekly.tenant_id
                  AND a.resource='mps-weekly-process-plans' AND a.record_id=weekly.id::text
                  AND a.action IN ('mps-weekly-plans.process_config_confirmed','mps-weekly-plans.process_config_initialized'))))
            OR (weekly.division_id,weekly.order_number,weekly.item_code,weekly.delivery_number,weekly.manufacturing_method)
              IS DISTINCT FROM (base.division_id,base.order_number,base.item_code,base.delivery_number,${targetManufacturing}))))
        ORDER BY base.id FOR UPDATE OF weekly`,[tenantId,basePlanIds]);
      const manualQuantity=await manager.query(`${weeklyBlockedMonthlySql}SELECT w.base_plan_id,w.id FROM mps_weekly_plans w JOIN mps_base_plans b ON b.tenant_id=w.tenant_id AND b.id=w.base_plan_id
        WHERE w.tenant_id=$1 AND ($2::uuid[] IS NULL OR b.id=ANY($2::uuid[])) AND ${businessAdmissionB} AND w.planned_quantity IS DISTINCT FROM b.planned_quantity
          AND EXISTS(SELECT 1 FROM audit_logs a WHERE a.tenant_id=w.tenant_id AND a.resource='mps-weekly-plans' AND a.record_id=w.id::text
            AND a.action IN ('mps-weekly-plans.updated','mps-weekly-plans.import_updated','mps-weekly-plans.batch_item_updated')
            AND coalesce(a.before_json->>'plannedQuantity',a.before_json->>'planned_quantity') IS NOT NULL
            AND coalesce(a.after_json->>'plannedQuantity',a.after_json->>'planned_quantity') IS NOT NULL
            AND coalesce(a.before_json->>'plannedQuantity',a.before_json->>'planned_quantity')::numeric IS DISTINCT FROM coalesce(a.after_json->>'plannedQuantity',a.after_json->>'planned_quantity')::numeric)`,[tenantId,basePlanIds]);
      const protectedBaseIds=[...new Set([...protectedExisting,...manualQuantity].map((row:any)=>String(row.base_plan_id)))];
      for(const row of protectedExisting)await this.recordProcessSnapshotProtected(manager,tenantId,row.weekly_plan_id,row.order_number,row.item_code,userId,row.division_conflict);
      const rows = await manager.query(`${weeklyBlockedMonthlySql}
        INSERT INTO mps_weekly_plans(tenant_id,base_plan_id,division_id,customer_code,order_number,item_code,item_name,delivery_number,order_date,latest_customer_due_date,latest_review_due_date,model_age,image_refs,product_attribute,surface_nature,planned_quantity,pending_quantity,manufacturing_method,order_exception_info,inspection_required,inspection_quantity,remark,order_week_count,created_by,updated_by)
        SELECT base.tenant_id,base.id,base.division_id,base.customer_code,base.order_number,base.item_code,base.item_name,base.delivery_number,base.order_date,base.latest_customer_due_date,base.latest_review_due_date,
          ${dictionaryColumn("modelAge", "model_age")},base.image_refs,
          ${dictionaryColumn("productAttribute", "product_attribute")},
          ${dictionaryColumn("surfaceNature", "surface_nature")},
          base.planned_quantity,base.planned_quantity,
          ${dictionaryColumn("manufacturingMethod", "manufacturing_method")},
          NULL,false,NULL,NULL,CASE WHEN base.order_date IS NULL THEN NULL ELSE greatest(0,floor((CURRENT_DATE-base.order_date)/7.0))::integer END,$2::uuid,$3
        FROM mps_base_plans base
        LEFT JOIN mps_weekly_plans weekly ON weekly.tenant_id=base.tenant_id AND weekly.base_plan_id=base.id
        WHERE base.tenant_id=$1 AND ($4::uuid[] IS NULL OR base.id=ANY($4::uuid[])) AND ${businessAdmission}
          AND NOT(base.id=ANY($5::uuid[]))
        ON CONFLICT ON CONSTRAINT uq_mps_weekly_base DO UPDATE SET customer_code=excluded.customer_code,order_number=excluded.order_number,item_code=excluded.item_code,item_name=excluded.item_name,delivery_number=excluded.delivery_number,order_date=excluded.order_date,latest_customer_due_date=excluded.latest_customer_due_date,latest_review_due_date=excluded.latest_review_due_date,model_age=excluded.model_age,image_refs=excluded.image_refs,product_attribute=excluded.product_attribute,surface_nature=excluded.surface_nature,planned_quantity=excluded.planned_quantity,pending_quantity=greatest(excluded.planned_quantity-mps_weekly_plans.allocated_inbound_quantity,0),manufacturing_method=excluded.manufacturing_method,updated_at=now(),updated_by=$3,version=mps_weekly_plans.version+1
        WHERE mps_weekly_plans.division_id IS NOT DISTINCT FROM excluded.division_id
          AND (mps_weekly_plans.division_id,mps_weekly_plans.customer_code,mps_weekly_plans.order_number,mps_weekly_plans.item_code,mps_weekly_plans.item_name,mps_weekly_plans.delivery_number,mps_weekly_plans.order_date,mps_weekly_plans.latest_customer_due_date,mps_weekly_plans.latest_review_due_date,mps_weekly_plans.model_age,mps_weekly_plans.image_refs,mps_weekly_plans.product_attribute,mps_weekly_plans.surface_nature,mps_weekly_plans.planned_quantity,mps_weekly_plans.manufacturing_method)
          IS DISTINCT FROM (excluded.division_id,excluded.customer_code,excluded.order_number,excluded.item_code,excluded.item_name,excluded.delivery_number,excluded.order_date,excluded.latest_customer_due_date,excluded.latest_review_due_date,excluded.model_age,excluded.image_refs,excluded.product_attribute,excluded.surface_nature,excluded.planned_quantity,excluded.manufacturing_method)
          AND COALESCE(to_jsonb(mps_weekly_plans)->>'lifecycle_status','ACTIVE') IN ('ACTIVE','LEGACY_RETAINED')
        RETURNING id`, [tenantId, userId, updatedBy, basePlanIds,protectedBaseIds]);
      /* 已有快照不重写；原外协周计划转为内部生产且从未初始化时，可首次建立空缺工艺。 */
      const weeklyRows = await manager.query(`${weeklyBlockedMonthlySql}SELECT w.*,c.technical_days,(w.created_at=transaction_timestamp()) AS created_in_this_sync
        ,EXISTS(SELECT 1 FROM mps_weekly_process_plans p WHERE p.tenant_id=w.tenant_id AND p.weekly_plan_id=w.id) AS has_process_snapshot,
        mps_weekly_has_execution(w.tenant_id,w.id) AS has_execution,
        ${weeklyHasProcessExecutionSql("w")} AS has_process_execution
        FROM mps_weekly_plans w JOIN mps_base_plans base ON base.tenant_id=w.tenant_id AND base.id=w.base_plan_id
        LEFT JOIN mps_process_cycles c ON c.tenant_id=w.tenant_id AND c.item_code=w.item_code
        WHERE w.tenant_id=$1 AND ($2::uuid[] IS NULL OR base.id=ANY($2::uuid[])) AND ${businessAdmission}
          AND COALESCE(to_jsonb(w)->>'lifecycle_status','ACTIVE') IN ('ACTIVE','LEGACY_RETAINED')
          AND NOT(base.id=ANY($3::uuid[]))`, [tenantId,basePlanIds,protectedBaseIds]);
      let initializedSnapshots = 0, initializedTasks = 0, executionRowsProtected = 0, routeBlockedWeeks = 0;
      const protectedSnapshots = protectedExisting.length+manualQuantity.length;
      for (const weekly of weeklyRows) {
        const result = await this.ensureExecutionRows(manager, weekly, tenantId, userId, updatedBy, weekly.created_in_this_sync === true);
        if (result.initialized) initializedSnapshots++;
        initializedTasks += result.taskCount;
        if("routeBlocked" in result && result.routeBlocked)routeBlockedWeeks++;
        if("protected" in result && result.protected)executionRowsProtected++;
      }
      const weeklyChanges = this.changedCount(rows);
      // Row-level protections and missing routes are expected business outcomes, not a failed tenant scan.
      // Returning BLOCKED here made the runner mark every scheduled run FAILED and permanently parked
      // otherwise recoverable outbox events, even though eligible rows had been reconciled safely.
      const retryableScopedBlock = Boolean(requestedBasePlanIds?.length &&
        (Number(businessBlockedRows[0]?.count) > 0 || routeBlockedWeeks > 0));
      return { count: weeklyChanges + initializedTasks, ...(retryableScopedBlock ? { status: "BLOCKED" as const, retryable: true } : {}), metrics: {
        ...scopeAdmissionMetrics,
        weekly_plans_changed: weeklyChanges, process_snapshots_initialized: initializedSnapshots, process_tasks_initialized: initializedTasks,
        process_snapshots_protected:protectedSnapshots+executionRowsProtected,weekly_manual_quantity_protected:manualQuantity.length,
        process_routes_blocked:routeBlockedWeeks,business_rule_blocked:Number(businessBlockedRows[0]?.count??0),
        weekly_lifecycle_blocked:Number(weeklyLifecycleBlockedRows[0]?.count??0)
      } };
    });
  }

  /**
   * KN-MPS-UI-WEEKLY-EXEC-001：唯一的单条周计划执行刷新入口。
   * 基础计划全量投影、周计划关键字段保存和人工兜底都必须进入同一规则，
   * 以稳定 weekly_plan_id + tenant 定位，绝不按订单/品项等可变业务键推算。
   */
  async refreshWeeklyExecution(manager: EntityManager, weeklyPlanId: string, tenantId: string, userId: string | null, updatedBy: string) {
    const [weekly] = await manager.query(`SELECT w.*,c.technical_days,
      EXISTS(SELECT 1 FROM mps_weekly_process_plans p WHERE p.tenant_id=w.tenant_id AND p.weekly_plan_id=w.id) AS has_process_snapshot,
      mps_weekly_has_execution(w.tenant_id,w.id) AS has_execution,
      ${weeklyHasProcessExecutionSql("w")} AS has_process_execution
      FROM mps_weekly_plans w LEFT JOIN mps_process_cycles c ON c.tenant_id=w.tenant_id AND c.item_code=w.item_code WHERE w.tenant_id=$1 AND w.id=$2::uuid`, [tenantId, weeklyPlanId]);
    if (!weekly) return false;
    await this.ensureExecutionRows(manager, weekly, tenantId, userId, updatedBy, false);
    return true;
  }

  private async processDefinitions(manager: EntityManager, weekly: any, tenantId: string, divisionId = String(weekly.division_id)): Promise<ProcessScheduleDefinition[]> {
    if (!shouldEnableProcess(weekly.manufacturing_method, "cutting")) return [];
    const divisionRows = await manager.query(`SELECT process_code,cycle_days,default_enabled,sequence FROM mps_division_process_configs WHERE tenant_id=$1 AND division_id=$2::uuid ORDER BY sequence,process_code`, [tenantId, divisionId]);
    const canonical = new Map(STANDARD_PROCESSES.map(([code, name]) => [code, name]));
    const cycles = new Map(divisionRows.map((row: any) => [String(row.process_code), row.cycle_days == null ? null : Number(row.cycle_days)]));
    // Item-specific route records remain maintainable reference data, but never
    // override the owning division's active default route during generation.
    const selected = divisionRows.filter((row: any) => row.default_enabled === true);
    return selected.map((row: any) => ({
      code: String(row.process_code), name: canonical.get(String(row.process_code)) ?? String(row.process_code),
      sequence: Number(row.sequence), cycleDays: cycles.get(String(row.process_code)) ?? null
    }));
  }

  /** Never repair a partial/disabled/confirmed snapshot or a week with any report.
   * Lock the parent first, then re-read guards in a separate statement so a concurrent
   * first report, manual confirmation or another initializer cannot be missed. */
  private async uninitializedInternalWeek(manager: EntityManager, weekly: any, tenantId: string) {
    if (weekly.has_process_snapshot === true || weekly.process_config_locked_at != null
      || !shouldEnableProcess(weekly.manufacturing_method, "cutting")) return null;
    const [current] = await manager.query(`SELECT * FROM mps_weekly_plans AS mps_weekly_plans WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE`, [tenantId, weekly.id]);
    if (!current || current.process_config_locked_at != null || !shouldEnableProcess(current.manufacturing_method, "cutting")) return null;
      const [guard] = await manager.query(`SELECT
      EXISTS(SELECT 1 FROM mps_weekly_process_plans WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid) AS has_tasks,
      EXISTS(SELECT 1 FROM mps_process_reports WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid) AS has_reports,
      ${weeklyHasProcessExecutionSql("mps_weekly_plans")} AS has_process_execution,
      EXISTS(SELECT 1 FROM audit_logs WHERE tenant_id=$1 AND resource='mps-weekly-process-plans' AND record_id=$2::text
        AND action IN ('mps-weekly-plans.process_config_confirmed','mps-weekly-plans.process_config_initialized')) AS was_initialized
      FROM mps_weekly_plans AS mps_weekly_plans WHERE tenant_id=$1 AND id=$2::uuid`, [tenantId, weekly.id]);
    return guard && !guard.has_tasks && !guard.has_reports && !guard.has_process_execution && !guard.was_initialized ? current : null;
  }

  private async ensureExecutionRows(manager: EntityManager, weekly: any, tenantId: string, userId: string | null, updatedBy: string, initializeProcessConfig = false) {
    if (weekly.lifecycle_status && !['ACTIVE', 'LEGACY_RETAINED'].includes(weekly.lifecycle_status))
      throw new ConflictException('LIFECYCLE_BLOCKED: 暂停或取消周计划不能生成或刷新执行任务');
    if(weekly.has_process_snapshot!==true&&weekly.has_process_execution===true){
      await this.recordProcessSnapshotProtected(manager,tenantId,weekly.id,weekly.order_number,weekly.item_code,userId);
      return { initialized:false,taskCount:0,blocked:true,protected:true };
    }
    // A newly inserted weekly row may already be marked as executed solely
    // because it has verified inbound receipts. Reuse the guarded first-time
    // CONFIRM path for that case; the DB trigger still rejects any report,
    // route lock, prior task snapshot or other process execution fact.
    const inboundOnlyNewWeek = initializeProcessConfig && weekly.has_execution === true && weekly.has_process_execution !== true;
    let mode = initializeProcessConfig ? (inboundOnlyNewWeek ? "CONFIRM" : "INITIALIZE") : null;
    if (!mode) {
      const current = await this.uninitializedInternalWeek(manager, weekly, tenantId);
      if (current) { weekly = { ...weekly, ...current }; mode = "CONFIRM"; }
    }
    let initialized = false, taskCount = 0;
    let routeBlocked = false;
    const reviewDueDate = this.dateOnly(weekly.latest_review_due_date);
    if (mode) {
      const definitions = await this.processDefinitions(manager, weekly, tenantId);
      if (shouldEnableProcess(weekly.manufacturing_method, "cutting") && definitions.length === 0) {
        routeBlocked = true;
        await this.recordDefaultProcessConfigMissing(manager, tenantId, weekly, userId);
      }
      if (shouldEnableProcess(weekly.manufacturing_method, "cutting") && definitions.length > 0)
        await this.resolveDefaultProcessConfigMissing(manager, tenantId, weekly, userId);
      const scheduled = reviewDueDate
        ? reverseScheduleForProcesses(reviewDueDate, definitions)
        : [...definitions].sort((a,b) => a.sequence-b.sequence || a.code.localeCompare(b.code)).map((process) => ({ ...process, dueDate: null }));
      if (!routeBlocked) {
        await manager.query("SELECT set_config('app.mps_process_config_write_mode',$1,true)", [mode]);
        if(mode==="CONFIRM"&&weekly.has_execution===true&&weekly.has_process_execution!==true)
          await manager.query("SELECT set_config('app.mps_inbound_only_snapshot_init','1',true)");
      }
      if (!routeBlocked) for (const schedule of scheduled) await manager.query(`INSERT INTO mps_weekly_process_plans(tenant_id,weekly_plan_id,process_code,process_name,sequence,cycle_days,due_date,exception_text,execution_enabled,created_by,updated_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,true,$9::uuid,$10) ON CONFLICT(tenant_id,weekly_plan_id,process_code) DO NOTHING`,
      [tenantId, weekly.id, schedule.code, schedule.name, schedule.sequence, schedule.cycleDays, schedule.dueDate, schedule.cycleDays == null ? "未维护工序周期" : null, userId, updatedBy]);
      if (shouldEnableProcess(weekly.manufacturing_method, "cutting") && !routeBlocked) {
        initialized = true; taskCount = scheduled.length;
        if (!initializeProcessConfig) await manager.query(`UPDATE mps_weekly_plans SET updated_at=now(),updated_by=$3,version=version+1
          WHERE tenant_id=$1 AND id=$2::uuid`, [tenantId, weekly.id, userId ?? MASTER_PLAN_SYSTEM_USER_ID]);
        await this.auditProcessConfig(manager, { tenantId, userId, username: "KDOS工序任务初始化", permissions: [], tableDataScopes: [],
          requestId: `process-init:${weekly.id}`, source: "system" }, weekly.id, "mps-weekly-plans.process_config_initialized", null,
        { weeklyPlanId: weekly.id, manufacturingMethod: weekly.manufacturing_method,
          trigger: initializeProcessConfig ? "NEW_WEEKLY" : "EMPTY_INTERNAL_SNAPSHOT", processes: scheduled });
      }
      // SET LOCAL is cleared by rollback on error; avoid masking the original SQLSTATE with 25P02.
      if (!routeBlocked) {
        await manager.query("SELECT set_config('app.mps_inbound_only_snapshot_init','',true)");
        await manager.query("SELECT set_config('app.mps_process_config_write_mode','',true)");
      }
    }
    await this.recalculateSnapshotDueDates(manager, weekly, tenantId, updatedBy);
    const technicalDays = this.nullableNumber(weekly.technical_days);
    const drawingDueDate = technicalDays == null || !reviewDueDate ? null : new Date(Date.parse(`${reviewDueDate}T00:00:00Z`) - technicalDays * 86_400_000).toISOString().slice(0, 10);
    await manager.query(`UPDATE mps_weekly_plans SET technical_cycle_days=$3,drawing_due_date=$4,updated_at=now(),updated_by=$5,version=version+1 WHERE tenant_id=$1 AND id=$2 AND (technical_cycle_days,drawing_due_date) IS DISTINCT FROM ($3,$4)`, [tenantId, weekly.id, technicalDays, drawingDueDate, updatedBy]);
    /* KN-MPS-UI-001：技术报工表的 exception_text 是人工异常事实，系统绝不自动写入“未维护技术周期”等提示；
       技术周期缺失属于计划配置问题（进 mps_data_exceptions / 状态），不得伪造生产异常。 */
    await manager.query(`INSERT INTO mps_technical_reports(tenant_id,weekly_plan_id,division_id,order_number,item_code,item_name,delivery_number,drawing_due_date,exception_text,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULL,$9::uuid,$10) ON CONFLICT(tenant_id,weekly_plan_id) DO UPDATE SET division_id=excluded.division_id,order_number=excluded.order_number,item_code=excluded.item_code,item_name=excluded.item_name,delivery_number=excluded.delivery_number,updated_at=now(),updated_by=$10,version=mps_technical_reports.version+1 WHERE (mps_technical_reports.division_id,mps_technical_reports.order_number,mps_technical_reports.item_code,mps_technical_reports.item_name,mps_technical_reports.delivery_number) IS DISTINCT FROM (excluded.division_id,excluded.order_number,excluded.item_code,excluded.item_name,excluded.delivery_number)`, [tenantId, weekly.id, weekly.division_id, weekly.order_number, weekly.item_code, weekly.item_name, weekly.delivery_number, drawingDueDate, userId, updatedBy]);
    for (const material of ["五金", "木作"]) await manager.query(`INSERT INTO mps_material_reports(tenant_id,weekly_plan_id,division_id,order_number,item_code,item_name,delivery_number,material_name,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::uuid,$10) ON CONFLICT(tenant_id,weekly_plan_id,material_name) DO UPDATE SET division_id=excluded.division_id,order_number=excluded.order_number,item_code=excluded.item_code,item_name=excluded.item_name,delivery_number=excluded.delivery_number,updated_at=now(),updated_by=$10,version=mps_material_reports.version+1 WHERE (mps_material_reports.division_id,mps_material_reports.order_number,mps_material_reports.item_code,mps_material_reports.item_name,mps_material_reports.delivery_number) IS DISTINCT FROM (excluded.division_id,excluded.order_number,excluded.item_code,excluded.item_name,excluded.delivery_number)`, [tenantId, weekly.id, weekly.division_id, weekly.order_number, weekly.item_code, weekly.item_name, weekly.delivery_number, material, userId, updatedBy]);
    const outsourcingEnabled = ["中心外购", "外协", "自制+外协"].includes(weekly.manufacturing_method);
    if (outsourcingEnabled) await manager.query(`INSERT INTO mps_outsourcing_reports(tenant_id,weekly_plan_id,division_id,order_number,item_code,item_name,delivery_number,execution_enabled,created_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,true,$8::uuid,$9) ON CONFLICT(tenant_id,weekly_plan_id) DO UPDATE SET division_id=excluded.division_id,order_number=excluded.order_number,item_code=excluded.item_code,item_name=excluded.item_name,delivery_number=excluded.delivery_number,execution_enabled=true,updated_at=now(),updated_by=$9,version=mps_outsourcing_reports.version+1 WHERE (mps_outsourcing_reports.division_id,mps_outsourcing_reports.order_number,mps_outsourcing_reports.item_code,mps_outsourcing_reports.item_name,mps_outsourcing_reports.delivery_number,mps_outsourcing_reports.execution_enabled) IS DISTINCT FROM (excluded.division_id,excluded.order_number,excluded.item_code,excluded.item_name,excluded.delivery_number,true)`, [tenantId, weekly.id, weekly.division_id, weekly.order_number, weekly.item_code, weekly.item_name, weekly.delivery_number, userId, updatedBy]);
    if (!outsourcingEnabled) await manager.query(`UPDATE mps_outsourcing_reports SET execution_enabled=false,updated_at=now(),updated_by=$3,version=version+1 WHERE tenant_id=$1 AND weekly_plan_id=$2 AND execution_enabled=true`, [tenantId, weekly.id, updatedBy]);
    await this.rollupWeeklyProcesses(manager, weekly.id, tenantId, updatedBy);
    return { initialized, taskCount, blocked:routeBlocked, ...(routeBlocked?{routeBlocked:true}:{}) };
  }

  private async recordDefaultProcessConfigMissing(manager: EntityManager, tenantId: string, weekly: any, userId: string | null) {
    const reason = "承接事业部没有已启用的默认工序配置，系统未生成工序快照；请先维护事业部默认工序后再初始化";
    const actor = userId ?? MASTER_PLAN_SYSTEM_USER_ID;
    await manager.query(`INSERT INTO mps_data_exceptions(tenant_id,exception_key,resource,record_id,business_key,exception_type,severity,message,active,created_by,updated_by)
      VALUES($1,$2,'mps-weekly-plans',$3::uuid,$4,'DIVISION_DEFAULT_PROCESS_CONFIG_MISSING','WARNING',$5,true,$6::uuid,$6::uuid)
      ON CONFLICT(tenant_id,exception_key) DO UPDATE SET message=excluded.message,active=true,resolved_at=NULL,updated_at=now(),updated_by=excluded.updated_by
      WHERE NOT mps_data_exceptions.active OR mps_data_exceptions.message IS DISTINCT FROM excluded.message`,
      [tenantId,`division-process-config-missing:${weekly.id}`,weekly.id,`${weekly.order_number}/${weekly.item_code}`,reason,actor]);
  }

  private async resolveDefaultProcessConfigMissing(manager: EntityManager, tenantId: string, weekly: any, userId: string | null) {
    await manager.query(`UPDATE mps_data_exceptions SET active=false,resolved_at=now(),updated_at=now(),updated_by=$3::uuid
      WHERE tenant_id=$1 AND exception_key=$2 AND active=true`,
      [tenantId,`division-process-config-missing:${weekly.id}`,userId ?? MASTER_PLAN_SYSTEM_USER_ID]);
  }

  private async recordProcessSnapshotProtected(manager:EntityManager,tenantId:string,weeklyId:string,orderNumber:string,itemCode:string,userId:string|null,divisionConflict=false){
    const reason=divisionConflict?'周计划事业部与基础计划不一致，保留原归属。如需改派请从订单分配表办理。':'已有报工、入库或其他生产执行事实，保留当前计划并阻止自动新建工序任务；需按受控流程核实';
    const actor=userId??MASTER_PLAN_SYSTEM_USER_ID;
    await manager.query(`INSERT INTO mps_data_exceptions(tenant_id,exception_key,resource,record_id,business_key,exception_type,severity,message,active,created_by,updated_by)
      VALUES($1,$2,'mps-weekly-plans',$3::uuid,$4,'PROCESS_SNAPSHOT_PROTECTED','WARNING',$5,true,$6::uuid,$6::uuid)
      ON CONFLICT(tenant_id,exception_key) DO UPDATE SET message=excluded.message,active=true,resolved_at=NULL,updated_at=now(),updated_by=excluded.updated_by
      WHERE NOT mps_data_exceptions.active OR mps_data_exceptions.message IS DISTINCT FROM excluded.message`,
      [tenantId,`process-snapshot-protected:${weeklyId}`,weeklyId,`${orderNumber}/${itemCode}`,reason,actor]);
  }

  /** 只按周计划已保存的工序集合、顺序和周期重算日期；永不读取最新路线配置。 */
  private async recalculateSnapshotDueDates(manager: EntityManager, weekly: any, tenantId: string, updatedBy: string) {
    const rows = await manager.query(`SELECT id,process_code,process_name,sequence,cycle_days,due_date
      FROM mps_weekly_process_plans WHERE tenant_id=$1 AND weekly_plan_id=$2::uuid AND execution_enabled=true
      ORDER BY sequence,process_code`, [tenantId, weekly.id]);
    if (!rows.length) return;
    const anchor = this.dateOnly(weekly.latest_review_due_date);
    const definitions = rows.map((row: any) => ({
      code: String(row.process_code) as ProcessScheduleDefinition["code"], name: String(row.process_name),
      sequence: Number(row.sequence), cycleDays: row.cycle_days == null ? null : Number(row.cycle_days)
    }));
    const scheduled = anchor
      ? reverseScheduleForProcesses(anchor, definitions)
      : [...definitions].sort((a,b) => a.sequence-b.sequence || a.code.localeCompare(b.code)).map((process) => ({ ...process, dueDate: null }));
    const dueDates = new Map(scheduled.map((row) => [row.code, row.dueDate]));
    await manager.query("SELECT set_config('app.mps_process_config_write_mode','RECALCULATE_DATES',true)");
    for (const row of rows) {
      const dueDate = dueDates.get(String(row.process_code) as ProcessScheduleDefinition["code"]) ?? null;
      if (this.dateOnly(row.due_date) === dueDate) continue;
      await manager.query(`UPDATE mps_weekly_process_plans SET due_date=$3::date,updated_at=now(),updated_by=$4,version=version+1
        WHERE tenant_id=$1 AND id=$2::uuid AND due_date IS DISTINCT FROM $3::date`, [tenantId, row.id, dueDate, updatedBy]);
    }
    await manager.query("SELECT set_config('app.mps_process_config_write_mode','',true)");
  }

  private async rollupWeeklyProcesses(manager: EntityManager, weeklyPlanId: string, tenantId: string, updatedBy: string) {
    const today = shanghaiToday();
    await manager.query(`WITH aggregates AS (
      SELECT p.id,p.due_date,p.report_date,w.planned_quantity,
        COALESCE(sum(r.production_quantity),0) cumulative_reported,
        COALESCE(sum(r.production_quantity) FILTER (WHERE r.production_date=p.report_date),0) daily_reported
      FROM mps_weekly_process_plans p
      JOIN mps_weekly_plans w ON w.tenant_id=p.tenant_id AND w.id=p.weekly_plan_id
      LEFT JOIN mps_process_reports r ON r.tenant_id=p.tenant_id AND r.weekly_plan_id=p.weekly_plan_id AND r.process_code=p.process_code AND r.division_id IS NOT DISTINCT FROM w.division_id
      WHERE p.tenant_id=$1 AND p.weekly_plan_id=$2::uuid AND p.execution_enabled=true
        AND w.manufacturing_method IN ('自制','自制+外协')
      GROUP BY p.id,p.due_date,p.report_date,w.planned_quantity
    ), desired AS (
      SELECT id,daily_reported,CASE WHEN planned_quantity>0 AND cumulative_reported>=planned_quantity THEN '已完成'
        WHEN due_date IS NOT NULL AND $3::date>due_date THEN '延期'
        WHEN cumulative_reported>0 THEN '进行中' ELSE '未开始' END status FROM aggregates
    )
    UPDATE mps_weekly_process_plans p SET daily_reported_quantity=d.daily_reported,status=d.status,updated_at=now(),updated_by=$4,version=p.version+1
    FROM desired d WHERE p.tenant_id=$1 AND p.id=d.id
      AND (p.daily_reported_quantity,p.status) IS DISTINCT FROM (d.daily_reported,d.status)`, [tenantId, weeklyPlanId, today, updatedBy]);
  }

  private async allocateInbound(tenantId: string, updatedBy: string, transaction?: EntityManager) {
    return this.syncTransaction(transaction, async (manager) => {
      const actorId = /^[0-9a-f-]{36}$/i.test(updatedBy) ? updatedBy : MASTER_PLAN_SYSTEM_USER_ID;
      const monthly = await reconcileExistingMonthlyInbound(manager, tenantId, updatedBy, actorId);
      /* KN-MPS-LIVE-002：入库分摊只统计科加账套，禁止把其它账套入库加进事业四部。 */
      const changed = await manager.query(`
        WITH inbound_totals AS (
          SELECT sales_order_number order_number,inventory_code item_code,sum(greatest(COALESCE(received_quantity,0),0)) quantity
          FROM finished_goods_inbound WHERE sales_order_number IS NOT NULL AND source_database='${MASTER_PLAN_ERP_ADMISSION.sourceDatabase}'
          GROUP BY sales_order_number,inventory_code
        ), ordered AS (
          SELECT w.id,w.planned_quantity,COALESCE(t.quantity,0) inbound_quantity,
            COALESCE(sum(w.planned_quantity) OVER (
              PARTITION BY w.order_number,w.item_code
              ORDER BY w.latest_customer_due_date NULLS LAST,w.delivery_number::numeric,w.id
              ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
            ),0) prior_planned
          FROM mps_weekly_plans w
          LEFT JOIN inbound_totals t ON t.order_number=w.order_number AND t.item_code=w.item_code
          WHERE w.tenant_id=$1
        ), allocations AS (
          SELECT id,greatest(least(inbound_quantity-prior_planned,planned_quantity),0) allocated_quantity
          FROM ordered
        )
        UPDATE mps_weekly_plans w SET allocated_inbound_quantity=a.allocated_quantity,
          pending_quantity=greatest(w.planned_quantity-a.allocated_quantity,0),updated_at=now(),updated_by=$2,version=w.version+1
        FROM allocations a WHERE w.tenant_id=$1 AND w.id=a.id
          AND (w.allocated_inbound_quantity,w.pending_quantity) IS DISTINCT FROM
            (a.allocated_quantity,greatest(w.planned_quantity-a.allocated_quantity,0))
        RETURNING w.id`, [tenantId, updatedBy]);
      const weeklyRows = this.changedCount(changed);
      return { count: monthly.monthlyRows + monthly.groupRows + weeklyRows,
        metrics: { monthly_inbound_recalculated: monthly.monthlyRows, group_inbound_recalculated: monthly.groupRows, monthly_inbound_source_unverified: monthly.unverifiedSourceItems, weekly_inbound_allocated: weeklyRows } };
    });
  }

  private async executionRollup(tenantId: string, updatedBy: string, scope: SyncScope | null = null, transaction?: EntityManager) {
    if(scope&& !('weeklyPlanId' in scope))throw new BadRequestException('报工同步范围无效');
    const today = shanghaiToday(); let count = 0;
    await this.syncTransaction(transaction, async (manager) => {
      const scoped = scope ? "AND p.weekly_plan_id=$4::uuid AND p.process_code=$5" : "";
      const params = scope ? [tenantId, updatedBy, today, scope.weeklyPlanId, scope.processCode] : [tenantId, updatedBy, today];
      const processes = await manager.query(`WITH aggregates AS (
        SELECT p.id,p.due_date,p.report_date,w.planned_quantity,
          COALESCE(sum(r.production_quantity),0) AS cumulative_reported,
          COALESCE(sum(r.production_quantity) FILTER (WHERE r.production_date=p.report_date),0) AS daily_reported
        FROM mps_weekly_process_plans p
        JOIN mps_weekly_plans w ON w.id=p.weekly_plan_id AND w.tenant_id=p.tenant_id
        LEFT JOIN mps_process_reports r ON r.tenant_id=p.tenant_id AND r.weekly_plan_id=p.weekly_plan_id AND r.process_code=p.process_code AND r.division_id IS NOT DISTINCT FROM w.division_id
        WHERE p.tenant_id=$1 AND p.execution_enabled=true AND w.manufacturing_method IN ('自制','自制+外协') ${scoped}
        GROUP BY p.id,p.due_date,p.report_date,w.planned_quantity
      ), desired AS (
        SELECT id,daily_reported,CASE
          WHEN planned_quantity>0 AND cumulative_reported>=planned_quantity THEN '已完成'
          WHEN due_date IS NOT NULL AND $3::date>due_date THEN '延期'
          WHEN cumulative_reported>0 THEN '进行中'
          ELSE '未开始' END AS status
        FROM aggregates
      )
      UPDATE mps_weekly_process_plans p SET daily_reported_quantity=d.daily_reported,status=d.status,updated_at=now(),updated_by=$2,version=p.version+1
      FROM desired d WHERE p.tenant_id=$1 AND p.id=d.id
        AND (p.daily_reported_quantity,p.status) IS DISTINCT FROM (d.daily_reported,d.status)
      RETURNING p.id`, params);
      count += this.changedCount(processes);
      if (!scope) {
        const outsource = await manager.query(`WITH desired AS (
          SELECT id,actual_inbound_date IS NOT NULL AS received,CASE
            WHEN actual_inbound_date IS NOT NULL THEN '已入库'
            WHEN btrim(coalesce(purchase_order_number,''))='' THEN '未开始'
            WHEN outsourcing_due_date IS NOT NULL AND $3::date>outsourcing_due_date THEN '延期'
            ELSE '进行中' END AS status
          FROM mps_outsourcing_reports WHERE tenant_id=$1
        )
        UPDATE mps_outsourcing_reports o SET status=d.status,received=d.received,updated_at=now(),updated_by=$2,version=o.version+1
        FROM desired d WHERE o.tenant_id=$1 AND o.id=d.id AND (o.status,o.received) IS DISTINCT FROM (d.status,d.received)
        RETURNING o.id`, [tenantId, updatedBy, today]);
        count += this.changedCount(outsource);
      }
      // 技术状态由技术人员在技术报工表维护；对账不得根据附件反向覆盖人工状态。
    });
    return count;
  }

  private async refreshExceptions(manager: EntityManager, tenantId: string, userId: string | null, updatedBy: string) {
    const changed: Array<Record<string, unknown>> = await manager.query(`WITH exceptions_raw AS (
      /* 业务字段可为空时，异常键必须仍是稳定、非空的业务主键，绝不依赖 NULL 拼接。 */
      SELECT 'group:'||order_number||':missing-customer-code' exception_key,'mps-group-plans' resource,id record_id,order_number business_key,'MISSING_CUSTOMER_CODE' exception_type,'ERROR' severity,'订单缺少客户代码，请核对来源数据' message FROM mps_group_plans WHERE tenant_id=$1 AND NULLIF(BTRIM(customer_code),'') IS NULL
      UNION ALL SELECT 'allocation:'||order_number||':'||item_code||':missing-customer-code','mps-order-allocations',id,order_number||'/'||item_code,'MISSING_CUSTOMER_CODE','ERROR','订单缺少客户代码，请核对来源数据' FROM mps_order_allocations WHERE tenant_id=$1 AND archived_at IS NULL AND NULLIF(BTRIM(customer_code),'') IS NULL
      UNION ALL SELECT 'customer:'||BTRIM(customer_code),'mps-group-plans',id,BTRIM(customer_code),'MISSING_PRIMARY_DIVISION','ERROR','客户未配置主责事业部' FROM mps_group_plans WHERE tenant_id=$1 AND NULLIF(BTRIM(customer_code),'') IS NOT NULL AND primary_division_id IS NULL AND NOT EXISTS(SELECT 1 FROM mps_order_allocations a WHERE a.tenant_id=mps_group_plans.tenant_id AND a.order_number=mps_group_plans.order_number AND a.archived_at IS NULL AND a.allocated_quantity>0)
      UNION ALL SELECT 'allocation:'||order_number||':'||item_code,'mps-order-allocations',id,order_number||'/'||item_code,'MISSING_ALLOCATION_DIVISION','ERROR','订单品项未分配承接事业部' FROM mps_order_allocations WHERE tenant_id=$1 AND archived_at IS NULL AND NULLIF(BTRIM(customer_code),'') IS NOT NULL AND division_id IS NULL
      UNION ALL SELECT 'demand:'||id::text,'mps-monthly-plans',id,order_number||'/'||item_code,'NON_POSITIVE_DEMAND','ERROR','订单需求数量必须大于0' FROM mps_monthly_plans WHERE tenant_id=$1 AND required_quantity<=0
      UNION ALL SELECT 'over-inbound:'||id::text,'mps-monthly-plans',id,order_number||'/'||item_code,'INBOUND_EXCEEDS_DEMAND','WARNING','累计入库数量超过订单需求数量' FROM mps_monthly_plans WHERE tenant_id=$1 AND cumulative_inbound_quantity>required_quantity
    ), exceptions AS (
      SELECT DISTINCT ON (exception_key) * FROM exceptions_raw ORDER BY exception_key
    ), upserted AS (
      INSERT INTO mps_data_exceptions(tenant_id,exception_key,resource,record_id,business_key,exception_type,severity,message,active,created_by,updated_by)
      SELECT $1,exception_key,resource,record_id,business_key,exception_type,severity,message,true,$2::uuid,$3::uuid FROM exceptions
      ON CONFLICT(tenant_id,exception_key) DO UPDATE SET resource=excluded.resource,record_id=excluded.record_id,business_key=excluded.business_key,
        exception_type=excluded.exception_type,severity=excluded.severity,message=excluded.message,active=true,resolved_at=NULL,
        updated_at=now(),updated_by=$3::uuid,version=mps_data_exceptions.version+1
      WHERE NOT mps_data_exceptions.active OR (mps_data_exceptions.resource,mps_data_exceptions.record_id,mps_data_exceptions.business_key,
        mps_data_exceptions.exception_type,mps_data_exceptions.severity,mps_data_exceptions.message)
        IS DISTINCT FROM (excluded.resource,excluded.record_id,excluded.business_key,excluded.exception_type,excluded.severity,excluded.message)
      RETURNING exception_key,exception_type,version,resource,record_id,business_key,message,created_by
    ), resolved AS (
      UPDATE mps_data_exceptions e SET active=false,resolved_at=now(),updated_at=now(),updated_by=$3::uuid,version=version+1
      WHERE e.tenant_id=$1 AND e.active=true AND e.exception_type IN ('MISSING_CUSTOMER_CODE','MISSING_PRIMARY_DIVISION','MISSING_ALLOCATION_DIVISION','NON_POSITIVE_DEMAND','INBOUND_EXCEEDS_DEMAND')
        AND NOT EXISTS(SELECT 1 FROM exceptions current WHERE current.exception_key=e.exception_key)
      RETURNING e.id
    ) SELECT * FROM upserted`, [tenantId, userId, updatedBy]);
    if (this.exceptionNotifications) for (const exception of changed) await this.exceptionNotifications.enqueueBusinessException(manager, tenantId, exception);
  }


  private nullableNumber(value: unknown) { return value == null ? null : Number(value); }

  /**
   * 同步复制字典字段时同样只能写当前 field options 中的真实 value：
   * 来源为空 → NULL（保持既有可清空语义）；来源为合法 value → 复制；来源是历史非法值 → 保留目标表当前值，绝不向下游扩散。
   * 允许值统一来自 fieldsFor(resource) 的 options，不新增第二份字典。
   */
  private dictionaryCopySql(resource: MasterPlanResource, field: string, column: string, source: string, existing: string) {
    const options = fieldsFor(resource).find((entry) => entry.key === field)?.options ?? [];
    if (!options.length) return source;
    const allowed = options.map((option) => `'${String(option.value).replace(/'/g, "''")}'`).join(",");
    return `CASE WHEN ${source} IS NULL OR btrim(${source}::text)='' THEN NULL WHEN ${source}::text IN (${allowed}) THEN ${source}::text ELSE ${existing} END AS ${column}`;
  }

  private syncTransaction<T>(transaction: EntityManager | undefined, work: (manager: EntityManager) => Promise<T>, isolation?: "REPEATABLE READ") {
    return transaction ? work(transaction) : isolation ? this.dataSource.transaction(isolation, work) : this.dataSource.transaction(work);
  }

  private changedCount(result: unknown[]) { return Array.isArray(result[0]) ? result[0].length : result.length; }
  private dateOnly(value: unknown) {
    if (value == null || value === "") return null;
    const parsed = value instanceof Date ? value : new Date(String(value));
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }
}
