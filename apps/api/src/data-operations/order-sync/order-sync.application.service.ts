import { BadRequestException, ForbiddenException, Injectable, Logger } from "@nestjs/common";
import { OrderSyncRepository } from "./order-sync.repository";
import { FormalProjectionRepository } from "./formal-projection.repository";
import type { CommitSyncBatch, ConfigureProjectionConsumer, StartSyncRun, SyncActor } from "./order-sync.types";
import { NotificationService } from "../../modules/notifications/notification.service";

const recordTypes = new Set(["ORDER_HEADER","ORDER_LINE","DELIVERY_PLAN","OUTBOUND_LINE","INBOUND_LINE","INVENTORY","SALES_DELIVERY_LINE"]);
const tenantId = () => process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN";

export function formatShanghaiTimestamp(value: unknown): string {
  const date = value instanceof Date ? value : new Date(String(value ?? ""));
  if (Number.isNaN(date.getTime())) return "时间不可用";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? "00";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}`;
}

@Injectable()
export class OrderSyncApplicationService {
  private readonly logger = new Logger(OrderSyncApplicationService.name);
  constructor(private readonly repository: OrderSyncRepository, private readonly formalProjection: FormalProjectionRepository,
    private readonly notifications: NotificationService) {}
  private internalSales(actor:SyncActor,key:string,records:CommitSyncBatch['records']=[]){
    if(actor.source!=='SYSTEM'&&((typeof key==='string'&&(key.startsWith('sales-delivery-')||key.startsWith('sales-deliveries-')))||records.some(row=>row&&typeof row==='object'&&(row.recordType==='SALES_DELIVERY_LINE'||['SALES_DELIVERY_D','SALES_RETURN_D','SA_SaleDelivery_b'].includes(row.sourceTable)))))throw new ForbiddenException('统一销货只能由可信服务命令核验和发布，不能通过普通客户端写入或确认完整性');
  }

  e10InboundCheckpoints() { return this.repository.e10InboundCheckpoints(); }
  e10InboundReconciliationPage(after:unknown) {
    if(typeof after!=='string'||(after!==''&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(after)))
      throw new BadRequestException('E10入库核对游标无效');
    return this.repository.e10InboundReconciliationPage(after);
  }

  start(input: StartSyncRun, actor: SyncActor) {
    this.internalSales(actor,input?.sourceKey??'');
    if (!input?.sourceKey || !input.sourceSystem || !input.sourceDatabase || !input.sourceAccountName) throw new BadRequestException("来源配置不完整");
    if (!input.fieldMapping?.businessDate || !input.fieldMapping?.modifiedAt || !input.fieldMapping?.primaryKey) throw new BadRequestException("必须明确业务日期、修改时间和主键字段映射");
    return this.repository.startRun(input, actor);
  }

  commit(input: CommitSyncBatch, actor: SyncActor) {
    this.internalSales(actor,input?.sourceKey??'',Array.isArray(input?.records)?input.records:[]);
    if (!input?.idempotencyKey || input.idempotencyKey.length > 200) throw new BadRequestException("批次幂等键无效");
    if (!Array.isArray(input.records) || input.records.length > 1000) throw new BadRequestException("每批最多1000条");
    if (input.batchFull !== (input.records.length === 1000)) throw new BadRequestException("batchFull必须与实际记录数一致");
    for (const row of input.records) {
      if (!row.sourceSystem || !row.sourceDatabase || !row.sourceTable || !row.sourceId || !row.contentHash) throw new BadRequestException("记录缺少来源幂等字段");
      if(row.sourceActive!==undefined&&(typeof row.sourceActive!=='boolean'||row.sourceSystem!=='E10'||row.sourceTable!=='MO_RECEIPT_D'||row.recordType!=='INBOUND_LINE'))
        throw new BadRequestException('来源失效标记只支持已核验E10入库事实');
      if (row.sourceTable !== input.sourceTable) throw new BadRequestException("批次中混入其他来源表");
    }
    if (input.phase === "INCREMENTAL" && input.records.length) {
      for (let index = 1; index < input.records.length; index++) {
        const previous = input.records[index - 1]!;
        const current = input.records[index]!;
        if (!previous.modifiedAt || !current.modifiedAt || current.modifiedAt < previous.modifiedAt) {
          throw new BadRequestException("增量记录必须按修改时间＋源库主键确定性排序");
        }
        if (current.modifiedAt === previous.modifiedAt && current.sourceId === previous.sourceId) {
          throw new BadRequestException("同一修改时间下源主键不得重复");
        }
      }
      const last = input.records.at(-1)!;
      if (input.batchFull && (input.cursorAfter?.modifiedAt !== last.modifiedAt || String(input.cursorAfter?.sourcePk) !== last.sourceId)) throw new BadRequestException("满批时游标必须停在最后一条实际处理记录");
    }
    return this.repository.commitBatch(input, actor);
  }

  async complete(runId: string, sourceKey: string, metrics: unknown, actor: SyncActor) {
    this.internalSales(actor,sourceKey);
    const completed = await this.repository.completeRun(runId, sourceKey, metrics, actor);
    if (!completed?.recovered || !completed.recovery) return completed;
    const recovery = completed.recovery as Record<string, unknown>;
    try {
      await this.notifications.enqueueEvent(tenantId(), {
        eventType: "erp.sync.recovered",
        channel: "WECHAT_WORK",
        dedupKey: `erp-sync-recovery:${sourceKey}:${runId}`,
        payload: {
          sourceName: completed.source_account_name ?? sourceKey,
          firstFailedAt: formatShanghaiTimestamp(recovery.firstFailedAt),
          recoveredAt: formatShanghaiTimestamp(completed.completed_at),
          consecutiveFailureCount: recovery.consecutiveFailureCount ?? 0,
          recordsRead: recovery.recordsRead ?? 0,
          recordsInserted: recovery.recordsInserted ?? 0,
          recordsUpdated: recovery.recordsUpdated ?? 0,
          runId,
          sourceStatus: completed.source_status === "ACTIVE" ? "同步已恢复（ACTIVE）" : String(completed.source_status ?? "状态未知"),
        },
        createdBy: actor.userId,
      });
    } catch (error) {
      this.logger.error(`ERP同步已成功且来源已恢复，但恢复通知未能入队；source=${sourceKey}; run=${runId}; reason=${error instanceof Error ? error.message : String(error)}`);
    }
    return completed;
  }

  async fail(runId: string, sourceKey: string, errorMessage: string, retryCount: number, actor: SyncActor, nextExpectedAt?: string | null) {
    this.internalSales(actor,sourceKey);
    if (!sourceKey || !errorMessage || !Number.isInteger(retryCount) || retryCount < 0) throw new BadRequestException("失败记录参数无效");
    const failed = await this.repository.failRun(runId,sourceKey,errorMessage,retryCount,actor,nextExpectedAt);
    if (!failed) return null;
    try {
      const phase = errorMessage.match(/阶段=([^，,]+)/)?.[1] ?? failed.run_type ?? "同步运行";
      await this.notifications.enqueueEvent(tenantId(), {
        eventType: "erp.order_sync.failed",
        channel: "WECHAT_WORK",
        dedupKey: `erp-sync-failure:${runId}`,
        payload: {
          sourceName: failed.source_account_name ?? failed.source_system ?? sourceKey,
          syncTask: `${String(failed.run_type ?? "ERP")}同步`,
          failedAt: formatShanghaiTimestamp(failed.completed_at),
          failedPhase: phase,
          errorReason: errorMessage.slice(0, 1200),
          consecutiveFailureCount: failed.consecutive_failure_count ?? 1,
          lastSuccessfulAt: failed.last_successful_sync_at ? formatShanghaiTimestamp(failed.last_successful_sync_at) : "无成功记录",
          nextExpectedAt: failed.next_expected_at ? formatShanghaiTimestamp(failed.next_expected_at) : "暂无可确认的自动调度时间",
          runId,
        },
        createdBy: actor.userId,
      });
    } catch (error) {
      this.logger.error(`ERP同步失败已落库，但失败预警未能入队；source=${sourceKey}; run=${runId}; reason=${error instanceof Error ? error.message : String(error)}`);
    }
    return failed;
  }

  configureProjection(consumerKey: string, input: ConfigureProjectionConsumer, actor: SyncActor) {
    this.internalSales(actor,consumerKey);
    if (!/^[a-z0-9][a-z0-9-]{2,79}$/.test(consumerKey) || !/^[a-z0-9][a-z0-9-_]{2,99}$/.test(input?.targetResource ?? "")) {
      throw new BadRequestException("投影订阅标识或目标资源无效");
    }
    if(input.sourceFilter!==undefined&&input.sourceFilter!==null&&(!input.sourceFilter||Object.keys(input.sourceFilter).some(key=>!['sourceSystem','sourceDatabase'].includes(key))||[input.sourceFilter.sourceSystem,input.sourceFilter.sourceDatabase].some(value=>typeof value!=='string'||!value.trim()||value.length>100)))throw new BadRequestException('投影来源隔离配置无效');
    const types = [...new Set(input.recordTypes ?? [])];
    if (!types.length || types.some((value) => !recordTypes.has(value))) throw new BadRequestException("投影记录类型无效");
    const batchSize = input.batchSize ?? 1000;
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new BadRequestException("投影批次必须为1至1000条");
    if (input.expectedVersion !== undefined && (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1)) throw new BadRequestException("投影版本无效");
    return this.repository.configureProjectionConsumer(consumerKey, { ...input, recordTypes: types, batchSize }, actor);
  }

  claimProjection(consumerKey: string, actor: SyncActor) {
    this.internalSales(actor,consumerKey);
    if (!/^[a-z0-9][a-z0-9-]{2,79}$/.test(consumerKey)) throw new BadRequestException("投影订阅标识无效");
    return this.repository.claimProjectionBatch(consumerKey, actor);
  }

  completeProjection(consumerKey: string, leaseToken: string, actor: SyncActor) {
    this.internalSales(actor,consumerKey);
    if (!leaseToken) throw new BadRequestException("投影租约不能为空");
    return this.repository.completeProjectionBatch(consumerKey, leaseToken, actor);
  }

  failProjection(consumerKey: string, leaseToken: string, errorMessage: string, actor: SyncActor) {
    this.internalSales(actor,consumerKey);
    if (!leaseToken || !errorMessage) throw new BadRequestException("投影失败参数不完整");
    return this.repository.failProjectionBatch(consumerKey, leaseToken, errorMessage, actor);
  }

  initializeFormalProjections(actor: SyncActor) {
    return this.formalProjection.initialize(actor);
  }

  async projectFormalBatch(consumerKey: string, actor: SyncActor) {
    this.internalSales(actor,consumerKey);
    if (!/^[a-z0-9][a-z0-9-]{2,79}$/.test(consumerKey)) throw new BadRequestException("投影订阅标识无效");
    const claimed = await this.repository.claimProjectionBatch(consumerKey, actor);
    if (!claimed.leaseToken || !claimed.records.length) return { consumerKey, processed: 0, drained: true };
    try {
      const result = await this.formalProjection.apply(consumerKey, claimed.records, actor);
      await this.repository.completeProjectionBatch(consumerKey, claimed.leaseToken, actor);
      return { consumerKey, processed: claimed.records.length, drained: claimed.records.length < 1000, result };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.repository.failProjectionBatch(consumerKey, claimed.leaseToken, message, actor);
      throw error;
    }
  }
}
