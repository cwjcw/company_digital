import { ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DataSource, type QueryRunner } from "typeorm";
import { NotificationService } from "../notifications/notification.service";
import { ContactSyncApplicationService, type SyncActor } from "./contact-sync.application.service";
import type { WecomSyncPayload } from "./contact-sync.types";

const executeFile = promisify(execFile);
const defaultTenant = () => process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN";
export const organizationSyncAlert = "wecom.organization.sync_issue";

export function assertOrganizationSyncTenant(tenant: string) {
  // The existing WeCom directory belongs to the configured enterprise installation.
  if (tenant !== defaultTenant()) throw new ForbiddenException("当前租户未配置此企业微信组织架构");
}

@Injectable()
export class ContactSyncRunService {
  private readonly logger = new Logger(ContactSyncRunService.name);
  constructor(private readonly dataSource: DataSource, private readonly contacts: ContactSyncApplicationService,
              private readonly notifications: NotificationService) {}

  async status(tenant: string) {
    assertOrganizationSyncTenant(tenant);
    await this.recoverInterrupted(tenant);
    const [status] = await this.dataSource.query(`SELECT
        (SELECT row_to_json(latest) FROM (
          SELECT id,status,started_at AS "startedAt",finished_at AS "finishedAt",error_message AS "errorMessage"
          FROM wecom_organization_sync_runs WHERE tenant_id=$1 ORDER BY started_at DESC,id DESC LIMIT 1
        ) latest) AS latest,
        COALESCE((SELECT max(finished_at) FROM wecom_organization_sync_runs WHERE tenant_id=$1 AND status IN ('SUCCEEDED','SUCCEEDED_WITH_WARNINGS')),
          (SELECT max(created_at) FROM audit_logs WHERE (tenant_id=$1 OR tenant_id IS NULL) AND action='wecom.full_sync')) AS "lastSuccessAt"`, [tenant]);
    return status;
  }

  async result(tenant: string, id: string) {
    assertOrganizationSyncTenant(tenant);
    await this.recoverInterrupted(tenant);
    const [run] = await this.dataSource.query(`SELECT id,status,trigger,started_at AS "startedAt",finished_at AS "finishedAt",
      EXTRACT(epoch FROM finished_at-started_at)*1000 AS "durationMs",error_message AS "errorMessage",metrics
      FROM wecom_organization_sync_runs WHERE tenant_id=$1 AND id=$2`, [tenant,id]);
    if (!run) throw new NotFoundException("同步记录不存在");
    return run;
  }

  async start(tenant: string, trigger: "AUTOMATIC" | "MANUAL", actor: SyncActor) {
    assertOrganizationSyncTenant(tenant);
    const runner = this.dataSource.createQueryRunner();
    let locked = false;
    try {
      await runner.connect();
      const [result] = await runner.query("SELECT pg_try_advisory_lock(1279992391,1) AS acquired");
      locked = result.acquired;
      if (!locked) throw new ConflictException("已有企业微信组织架构同步正在进行");
      await runner.query(`UPDATE wecom_organization_sync_runs SET status='FAILED',finished_at=clock_timestamp(),
        error_message='执行进程中断，请重试' WHERE tenant_id=$1 AND status='RUNNING'`, [tenant]);
      const [run] = await runner.query(`INSERT INTO wecom_organization_sync_runs(tenant_id,trigger,actor_id,status)
        VALUES($1,$2,$3,'RUNNING') RETURNING id`, [tenant, trigger, actor.userId]);
      void this.execute(runner, tenant, run.id, actor).catch(() => this.logger.error(`同步记录未能结束：${run.id}`));
      return { id: run.id, status: "RUNNING" };
    } catch (err) {
      await this.release(runner, locked);
      throw err;
    }
  }

  private async recoverInterrupted(tenant: string) {
    await this.dataSource.query(`UPDATE wecom_organization_sync_runs SET status='FAILED',finished_at=clock_timestamp(),
      error_message='执行进程中断，请重试'
      WHERE tenant_id=$1 AND status='RUNNING' AND pg_try_advisory_xact_lock(1279992391,1)`, [tenant]);
  }

  private async readSource(): Promise<WecomSyncPayload> {
    try {
      const { stdout } = await executeFile(process.env.KDOS_WECOM_PYTHON ?? "/usr/bin/python3",
        [process.env.KDOS_WECOM_READER ?? "/app/automation/wecom_sync/live_snapshot.py"],
        { timeout: 10 * 60_000, maxBuffer: 16 * 1024 * 1024 });
      return JSON.parse(stdout) as WecomSyncPayload;
    } catch (err) {
      const stderr = String((err as {stderr?: unknown}).stderr ?? "");
      // The adapter writes only fixed errors or allowlisted numeric WeCom codes.
      const detail = stderr.split("\n").find(line => /^(企业微信(?: (?:department\/(?:list|simplelist)|user\/(?:simplelist|get)) (?:请求失败|返回错误码 (?:\d+|未知))|成员分页或详情读取失败(?:（错误码 \d+）)?|两组部门接口的可见拓扑不一致或缺少集团根节点|两组成员接口的可见人员或部门归属不一致|快照读取或解析失败|返回重复部门 ID|返回同一上级下的重名部门)|人员归属导出与通讯录接口不一致|部门 \d+ (?:的上级缺失或存在循环|无法追溯至集团根节点))$/.test(line));
      throw new HttpException(detail ?? "企业微信采集超时或读取失败", 502);
    }
  }

  private async execute(runner: QueryRunner, tenant: string, id: string, actor: SyncActor) {
    let payload: WecomSyncPayload | undefined;
    try {
      payload = await this.readSource();
      const metrics = await this.contacts.sync(payload, {...actor, tenantId: tenant}, false, id);
      if (metrics.organizationRetained || metrics.employeeNumberConflicts || metrics.organizationIdentityConflicts?.length) {
        const conflicts = (metrics.employeeNumberConflictDetails ?? []).map((group: any) =>
          `${group.employeeNo}｜${group.conflictType}｜${group.participants.map((person: any) => `${person.name}（${(person.departmentPaths ?? []).map((path: string[]) => path.join("/")).join("；")}；WeCom ${person.wecomUserId ?? "未核实"}；KDOS ${person.kdosUserId ?? "未匹配"}）`).join("；")}｜处理：${group.resolution}｜待核实：${group.hrFollowUp}`
        ).join("\n");
        await this.alert(tenant, id, conflicts || "组织架构存在待核实差异", actor.userId);
      }
    } catch (err) {
      const detail = err instanceof HttpException && err.getStatus() !== 500
        ? err.message : "同步写入失败，原组织数据已保护，请联系系统管理员";
      const fetched = payload ? {rawIncomingDepartments:payload.departments.length,rawIncomingContacts:payload.contacts.length,
        memberships:payload.contacts.reduce((count,person)=>count+(person.departmentExternalIds?.length ?? 0),0)} : {};
      await runner.query(`UPDATE wecom_organization_sync_runs SET status='FAILED',finished_at=clock_timestamp(),error_message=$2,
        metrics=$3::jsonb WHERE id=$1 AND status='RUNNING'`,
        [id,detail,JSON.stringify({...fetched,dataIntegrity:"FAILED",organizationAdds:0,organizationUpdates:0,organizationDisabled:0})]);
      this.logger.error(`企业微信通讯录同步失败 ${id} ${detail}`);
      await this.alert(tenant, id, detail, actor.userId);
    } finally {
      await this.release(runner, true);
    }
  }

  private async alert(tenant: string, id: string, reason: string, actorId: string | null) {
    try {
      await this.dataSource.transaction(async manager => {
        await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
        const [rule] = await manager.query(`SELECT 1 FROM notification_rules
          WHERE tenant_id=$1 AND event_type=$2 AND enabled LIMIT 1`, [tenant,organizationSyncAlert]);
        if (!rule) return;
        await this.notifications.enqueueEvent(tenant, { eventType: organizationSyncAlert, dedupKey: `wecom-organization:${id}`,
          payload: {runId: id, errorReason: reason}, createdBy: actorId }, manager);
      });
    } catch {
      this.logger.error(`企业微信通讯录同步预警登记失败 ${id}`);
    }
  }

  private async release(runner: QueryRunner, locked: boolean) {
    try {
      if (locked) await runner.query("SELECT pg_advisory_unlock(1279992391,1)");
    } finally {
      await runner.release();
    }
  }
}
