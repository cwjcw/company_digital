import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { DataSource, EntityManager } from "typeorm";
import type { CommitSyncBatch, ConfigureProjectionConsumer, StartSyncRun, SyncActor } from "./order-sync.types";

const tenant = () => process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN";

@Injectable()
export class OrderSyncRepository {
  constructor(private readonly dataSource: DataSource) {}

  private async scope(manager: EntityManager) {
    await manager.query(`SELECT set_config('app.tenant_id',$1,true)`, [tenant()]);
  }

  async state(sourceKey?: string) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const values: unknown[] = [tenant()];
      const filter = sourceKey ? ` AND s.source_key=$2` : "";
      if (sourceKey) values.push(sourceKey);
      const sources = await manager.query(`SELECT s.* FROM erp_sync_sources s WHERE s.tenant_id=$1${filter} ORDER BY s.source_key`, values);
      for (const source of sources) source.cursors = await manager.query(`SELECT * FROM erp_sync_cursors WHERE tenant_id=$1 AND source_id=$2 ORDER BY phase,stream`, [tenant(), source.id]);
      return sourceKey ? sources[0] ?? null : sources;
    });
  }

  /** E10-only technical recovery state; no ERP payload is exposed to table APIs. */
  async e10InboundCheckpoints() {
    return this.dataSource.transaction(async manager => {
      await this.scope(manager);
      const rows=await manager.query(`SELECT DISTINCT ON(b.stream) b.stream,b.cursor_after
        FROM erp_sync_batches b JOIN erp_sync_sources s ON s.tenant_id=b.tenant_id AND s.id=b.source_id
        WHERE b.tenant_id=$1 AND s.source_key='e10-main' AND s.source_system='E10'
          AND b.stream IN ('e10_inbound_bootstrap','e10_inbound_reconcile') AND b.status='COMMITTED'
        ORDER BY b.stream,b.created_at DESC,b.id DESC`,[tenant()]);
      return Object.fromEntries(rows.map((row:any)=>[row.stream,row.cursor_after]));
    });
  }

  async e10InboundReconciliationPage(after:string) {
    return this.dataSource.transaction(async manager => {
      await this.scope(manager);
      const rows=await manager.query(`SELECT r.* FROM erp_staging_raw_records r
        JOIN erp_sync_sources s ON s.tenant_id=r.tenant_id AND s.source_system=r.source_system AND s.source_database=r.source_database
        WHERE r.tenant_id=$1 AND s.source_key='e10-main' AND r.source_system='E10'
          AND r.source_table='MO_RECEIPT_D' AND r.record_type='INBOUND_LINE'
          AND r.source_id>$2 ORDER BY r.source_id LIMIT 1000`,[tenant(),after]);
      return rows.map((r:any)=>({sourceSystem:r.source_system,sourceDatabase:r.source_database,sourceTable:r.source_table,sourceId:r.source_id,
        recordType:r.record_type,sourceActive:r.source_active,sourceOrderId:r.source_order_id,sourceOrderLineId:r.source_order_line_id,orderNumber:r.order_number,
        businessDate:r.business_date,modifiedAt:r.modified_at,customerCode:r.customer_code,customerName:r.customer_name,
        itemCode:r.item_code,itemName:r.item_name,quantity:r.quantity,statusCode:r.status_code,isCancelled:r.is_cancelled,
        orderLinkStable:r.order_link_stable,linkRule:r.link_rule,rawPayload:r.raw_payload,contentHash:r.content_hash}));
    });
  }

  async latestRunningRun(sourceKey: string) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const [run] = await manager.query(`SELECT r.id,r.run_type "runType",r.started_at "startedAt",s.source_key "sourceKey"
        FROM erp_sync_runs r JOIN erp_sync_sources s ON s.tenant_id=r.tenant_id AND s.id=r.source_id
        WHERE r.tenant_id=$1 AND s.source_key=$2 AND r.status='RUNNING'
        ORDER BY r.started_at DESC,r.id DESC LIMIT 1`, [tenant(), sourceKey]);
      return run ?? null;
    });
  }

  async startRun(input: StartSyncRun, actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const mapping = JSON.stringify(input.fieldMapping);
      const [source] = await manager.query(`INSERT INTO erp_sync_sources
        (tenant_id,source_key,source_system,source_database,source_account_name,field_mapping,status,source_snapshot_at,initialization_started_at,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6::jsonb,CASE WHEN $7='INITIALIZATION' THEN 'INITIALIZING' ELSE 'COMPENSATING' END,$8,CASE WHEN $7='INITIALIZATION' THEN now() ELSE NULL END,$9,$10)
        ON CONFLICT(tenant_id,source_key) DO UPDATE SET source_system=EXCLUDED.source_system,source_database=EXCLUDED.source_database,
          source_account_name=EXCLUDED.source_account_name,field_mapping=EXCLUDED.field_mapping,
          status=CASE WHEN $7='INITIALIZATION' THEN 'INITIALIZING' ELSE erp_sync_sources.status END,
          source_snapshot_at=COALESCE(erp_sync_sources.source_snapshot_at,EXCLUDED.source_snapshot_at),updated_by=$10,updated_at=now(),version=erp_sync_sources.version+1
        RETURNING *`, [tenant(), input.sourceKey, input.sourceSystem, input.sourceDatabase, input.sourceAccountName, mapping, input.runType, input.sourceSnapshotAt ?? null, actor.userId, actor.displayName]);
      const running = await manager.query(`SELECT * FROM erp_sync_runs WHERE tenant_id=$1 AND source_id=$2 AND run_type=$3 AND status='RUNNING' ORDER BY started_at DESC LIMIT 1`, [tenant(), source.id, input.runType]);
      if (running[0]) {
        const batches = await manager.query(`SELECT stream,MAX(batch_number)::integer last_batch FROM erp_sync_batches WHERE tenant_id=$1 AND run_id=$2 AND status='COMMITTED' GROUP BY stream`, [tenant(), running[0].id]);
        return { source, run: running[0], resumed: true, lastBatchByStream: Object.fromEntries(batches.map((row: any) => [row.stream, row.last_batch])) };
      }
      const effectiveSnapshot = input.runType === "INITIALIZATION" ? source.source_snapshot_at : input.sourceSnapshotAt ?? null;
      const [run] = await manager.query(`INSERT INTO erp_sync_runs(tenant_id,source_id,run_type,source_snapshot_at,scan_upper_bound,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [tenant(), source.id, input.runType, effectiveSnapshot, input.scanUpperBound ?? null, actor.userId, actor.displayName]);
      return { source, run, resumed: false, lastBatchByStream: {} };
    });
  }

  async commitBatch(input: CommitSyncBatch, actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const prior = await manager.query(`SELECT * FROM erp_sync_batches WHERE tenant_id=$1 AND idempotency_key=$2`, [tenant(), input.idempotencyKey]);
      if (prior[0]) return { ...prior[0], repeated: true };
      const sourceRows = await manager.query(`SELECT * FROM erp_sync_sources WHERE tenant_id=$1 AND source_key=$2 FOR UPDATE`, [tenant(), input.sourceKey]);
      const source = sourceRows[0];
      if (!source) throw new Error(`未知同步来源 ${input.sourceKey}`);
      const runRows = await manager.query(`SELECT * FROM erp_sync_runs WHERE tenant_id=$1 AND id=$2 AND source_id=$3 AND status='RUNNING' FOR UPDATE`, [tenant(), input.runId, source.id]);
      if (!runRows[0]) throw new Error("同步运行不存在或已经结束");
      const unique = new Map<string, (typeof input.records)[number]>();
      for (const row of input.records) unique.set(`${row.sourceSystem}\u0000${row.sourceDatabase}\u0000${row.sourceTable}\u0000${row.sourceId}`, row);
      if(input.records.some(row=>row.sourceSystem!==source.source_system||row.sourceDatabase!==source.source_database))
        throw new Error('批次来源身份与同步来源不一致');
      const trueDuplicateCount = input.records.length - unique.size;
      const rows = [...unique.values()].map((row) => ({ ...row, tenantId: tenant(), actorId: actor.userId, actorName: actor.displayName }));
      let inserted = 0; let updated = 0;
      if (rows.length) {
        const result = await manager.query(`WITH payload AS (
          SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(
            "tenantId" varchar,"sourceSystem" varchar,"sourceDatabase" varchar,"sourceTable" varchar,"sourceId" varchar,"recordType" varchar,
            "sourceOrderId" varchar,"sourceOrderLineId" varchar,"orderNumber" varchar,"businessDate" date,"modifiedAt" timestamptz,
            "customerCode" varchar,"customerName" varchar,"itemCode" varchar,"itemName" varchar,"quantity" numeric,
            "deliveredQuantity" numeric,"outstandingQuantity" numeric,"deliveryDate" date,"statusCode" varchar,"statusLabel" varchar,
            "isCancelled" boolean,"isClosed" boolean,"isCompleted" boolean,"orderLinkStable" boolean,"linkRule" varchar,
            "rawPayload" jsonb,"contentHash" varchar,"actorId" uuid,"actorName" varchar,"sourceActive" boolean)
        ), upserted AS (INSERT INTO erp_staging_raw_records(
          tenant_id,source_system,source_database,source_table,source_id,record_type,source_order_id,source_order_line_id,order_number,
          business_date,modified_at,customer_code,customer_name,item_code,item_name,quantity,delivered_quantity,outstanding_quantity,
          delivery_date,status_code,status_label,is_cancelled,is_closed,is_completed,order_link_stable,link_rule,raw_payload,content_hash,created_by,updated_by,source_active)
        SELECT "tenantId","sourceSystem","sourceDatabase","sourceTable","sourceId","recordType","sourceOrderId","sourceOrderLineId","orderNumber",
          "businessDate","modifiedAt","customerCode","customerName","itemCode","itemName","quantity","deliveredQuantity","outstandingQuantity",
          "deliveryDate","statusCode","statusLabel","isCancelled","isClosed","isCompleted","orderLinkStable","linkRule","rawPayload","contentHash","actorId","actorName",COALESCE("sourceActive",true) FROM payload
        ON CONFLICT(tenant_id,source_system,source_database,source_table,source_id) DO UPDATE SET
          record_type=EXCLUDED.record_type,source_order_id=EXCLUDED.source_order_id,source_order_line_id=EXCLUDED.source_order_line_id,
          order_number=EXCLUDED.order_number,business_date=EXCLUDED.business_date,modified_at=EXCLUDED.modified_at,
          customer_code=EXCLUDED.customer_code,customer_name=EXCLUDED.customer_name,item_code=EXCLUDED.item_code,item_name=EXCLUDED.item_name,
          quantity=EXCLUDED.quantity,delivered_quantity=EXCLUDED.delivered_quantity,outstanding_quantity=EXCLUDED.outstanding_quantity,
          delivery_date=EXCLUDED.delivery_date,status_code=EXCLUDED.status_code,status_label=EXCLUDED.status_label,is_cancelled=EXCLUDED.is_cancelled,
          is_closed=EXCLUDED.is_closed,is_completed=EXCLUDED.is_completed,order_link_stable=EXCLUDED.order_link_stable,link_rule=EXCLUDED.link_rule,
          raw_payload=EXCLUDED.raw_payload,content_hash=EXCLUDED.content_hash,source_active=EXCLUDED.source_active,
          version=erp_staging_raw_records.version+1,updated_by=EXCLUDED.updated_by,updated_at=now()
        WHERE erp_staging_raw_records.content_hash<>EXCLUDED.content_hash OR erp_staging_raw_records.source_active IS DISTINCT FROM EXCLUDED.source_active
        RETURNING id,tenant_id,source_system,source_database,source_table,source_id,record_type,version,content_hash,modified_at,(xmax=0) AS inserted
        ), outboxed AS (
          INSERT INTO erp_change_events(tenant_id,raw_record_id,source_system,source_database,source_table,source_id,record_type,operation,record_version,content_hash,source_modified_at)
          SELECT tenant_id,id,source_system,source_database,source_table,source_id,record_type,'UPSERT',version,content_hash,modified_at FROM upserted
          ON CONFLICT(tenant_id,raw_record_id,record_version) DO NOTHING
        ) SELECT inserted FROM upserted`, [JSON.stringify(rows)]);
        inserted = result.filter((row: any) => row.inserted).length; updated = result.length - inserted;
      }
      const overlap = rows.filter((row) => row.overlapReplay).length;
      const [batch] = await manager.query(`INSERT INTO erp_sync_batches(tenant_id,run_id,source_id,stream,source_table,batch_number,idempotency_key,status,
        read_count,inserted_count,updated_count,overlap_replay_count,true_duplicate_count,duration_ms,cursor_before,cursor_after,scan_upper_bound,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,'COMMITTED',$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17,$18) RETURNING *`,
        [tenant(), input.runId, source.id, input.stream, input.sourceTable, input.batchNumber, input.idempotencyKey, input.records.length, inserted, updated,
          overlap, trueDuplicateCount, input.durationMs, JSON.stringify(input.cursorBefore ?? null), JSON.stringify(input.cursorAfter ?? null), input.scanUpperBound ?? null, actor.userId, actor.displayName]);
      const after = input.cursorAfter ?? {};
      await manager.query(`INSERT INTO erp_sync_cursors(tenant_id,source_id,phase,stream,source_table,
        initialization_business_date,initialization_source_pk,last_processed_modified_at,last_processed_source_pk,
        last_successful_scan_upper_bound,active_run_id,active_page_modified_at,active_page_source_pk,created_by,updated_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $10=false THEN $11::timestamptz ELSE NULL::timestamptz END,$12,$8,$9,$13,$14)
        ON CONFLICT(tenant_id,source_id,phase,stream) DO UPDATE SET source_table=EXCLUDED.source_table,
          initialization_business_date=COALESCE(EXCLUDED.initialization_business_date,erp_sync_cursors.initialization_business_date),
          initialization_source_pk=COALESCE(EXCLUDED.initialization_source_pk,erp_sync_cursors.initialization_source_pk),
          last_processed_modified_at=COALESCE(EXCLUDED.last_processed_modified_at,erp_sync_cursors.last_processed_modified_at),
          last_processed_source_pk=COALESCE(EXCLUDED.last_processed_source_pk,erp_sync_cursors.last_processed_source_pk),
          last_successful_scan_upper_bound=COALESCE(EXCLUDED.last_successful_scan_upper_bound,erp_sync_cursors.last_successful_scan_upper_bound),
          active_run_id=EXCLUDED.active_run_id,active_page_modified_at=EXCLUDED.active_page_modified_at,active_page_source_pk=EXCLUDED.active_page_source_pk,
          updated_by=EXCLUDED.updated_by,updated_at=now(),version=erp_sync_cursors.version+1`,
        [tenant(), source.id, input.phase, input.stream, input.sourceTable,
          input.phase === "INITIALIZATION" ? after.businessDate ?? null : null,
          input.phase === "INITIALIZATION" ? after.sourcePk ?? null : null,
          input.phase === "INCREMENTAL" ? after.modifiedAt ?? null : null,
          input.phase === "INCREMENTAL" ? after.sourcePk ?? null : null,
          input.batchFull, input.scanUpperBound ?? null, input.runId, actor.userId, actor.displayName]);
      return { ...batch, repeated: false };
    });
  }

  async completeRun(runId: string, sourceKey: string, metrics: unknown, actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const sourceRows = await manager.query(`SELECT * FROM erp_sync_sources WHERE tenant_id=$1 AND source_key=$2 FOR UPDATE`, [tenant(), sourceKey]);
      if (!sourceRows[0]) throw new Error("同步来源不存在");
      const runRows = await manager.query(`SELECT * FROM erp_sync_runs
        WHERE tenant_id=$1 AND id=$2 AND source_id=$3 AND status='RUNNING' FOR UPDATE`, [tenant(), runId, sourceRows[0].id]);
      const run = runRows[0];
      if (!run) throw new Error("同步运行不存在或已经完成");
      const runType = run.run_type;
      if (!["INITIALIZATION","COMPENSATION","INCREMENTAL"].includes(runType)) throw new Error("同步运行类型无效");
      const sourceWasFailed = sourceRows[0].status === "FAILED";
      let recovery: Record<string, unknown> | null = null;
      if (sourceWasFailed && runType !== "INITIALIZATION") {
        const [failureWindow] = await manager.query(`WITH latest_success AS (
            SELECT MAX(completed_at) AS completed_at FROM erp_sync_runs WHERE tenant_id=$1 AND source_id=$2 AND status='COMPLETED'
          ) SELECT COUNT(*)::integer AS consecutive_failures,MIN(r.completed_at) AS first_failed_at
          FROM erp_sync_runs r CROSS JOIN latest_success s
          WHERE r.tenant_id=$1 AND r.source_id=$2 AND r.status='FAILED'
            AND (s.completed_at IS NULL OR r.started_at>s.completed_at)`, [tenant(), sourceRows[0].id]);
        const [counts] = await manager.query(`SELECT COALESCE(SUM(read_count),0)::integer AS records_read,
            COALESCE(SUM(inserted_count),0)::integer AS records_inserted,COALESCE(SUM(updated_count),0)::integer AS records_updated
          FROM erp_sync_batches WHERE tenant_id=$1 AND source_id=$2 AND run_id=$3 AND status='COMMITTED'`,
          [tenant(), sourceRows[0].id, runId]);
        recovery = { firstFailedAt: failureWindow?.first_failed_at ?? null,
          consecutiveFailureCount: Number(failureWindow?.consecutive_failures ?? 0),
          recordsRead: Number(counts?.records_read ?? 0), recordsInserted: Number(counts?.records_inserted ?? 0),
          recordsUpdated: Number(counts?.records_updated ?? 0) };
      }
      const [completed] = await manager.query(`UPDATE erp_sync_runs SET status='COMPLETED',completed_at=now(),metrics=$4::jsonb,updated_by=$5,updated_at=now(),version=version+1
        WHERE tenant_id=$1 AND id=$2 AND source_id=$3 RETURNING *`, [tenant(), runId, sourceRows[0].id, JSON.stringify(metrics ?? {}), actor.displayName]);
      const status = runType === "INITIALIZATION" ? "COMPENSATING" : "ACTIVE";
      await manager.query(`UPDATE erp_sync_sources SET status=$3,initialization_completed_at=CASE WHEN $4 IN ('COMPENSATION','INCREMENTAL') AND initialization_completed_at IS NULL THEN now() ELSE initialization_completed_at END,
        incremental_enabled=CASE WHEN $4 IN ('COMPENSATION','INCREMENTAL') THEN true ELSE incremental_enabled END,last_sync_at=now(),updated_by=$5,updated_at=now(),version=version+1
        WHERE tenant_id=$1 AND id=$2`, [tenant(), sourceRows[0].id, status, runType, actor.displayName]);
      await manager.query(`UPDATE erp_sync_cursors SET active_run_id=NULL,active_page_modified_at=NULL,active_page_source_pk=NULL,updated_by=$3,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND source_id=$2`, [tenant(), sourceRows[0].id, actor.displayName]);
      await manager.query(`UPDATE erp_sync_cursors c SET
        last_processed_modified_at=(SELECT NULLIF(b.cursor_after->>'modifiedAt','')::timestamptz FROM erp_sync_batches b
          WHERE b.tenant_id=c.tenant_id AND b.source_id=c.source_id AND b.stream=c.stream AND b.status='COMMITTED' AND b.read_count>0
          AND b.cursor_after->>'modifiedAt' IS NOT NULL ORDER BY b.created_at DESC,b.batch_number DESC LIMIT 1),
        last_processed_source_pk=(SELECT NULLIF(b.cursor_after->>'sourcePk','') FROM erp_sync_batches b
          WHERE b.tenant_id=c.tenant_id AND b.source_id=c.source_id AND b.stream=c.stream AND b.status='COMMITTED' AND b.read_count>0
          AND b.cursor_after->>'modifiedAt' IS NOT NULL ORDER BY b.created_at DESC,b.batch_number DESC LIMIT 1),
        updated_by=$3,updated_at=now(),version=version+1
        WHERE c.tenant_id=$1 AND c.source_id=$2 AND c.phase='INCREMENTAL'`, [tenant(), sourceRows[0].id, actor.displayName]);
      return { ...run, ...completed, source_account_name: sourceRows[0].source_account_name,
        status: "COMPLETED", source_status: status,
        recovered: sourceWasFailed && status === "ACTIVE", recovery };
    });
  }

  async failRun(runId: string, sourceKey: string, errorMessage: string, retryCount: number, actor: SyncActor, nextExpectedAt?: string | null) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const [source] = await manager.query(`SELECT * FROM erp_sync_sources WHERE tenant_id=$1 AND source_key=$2 FOR UPDATE`, [tenant(),sourceKey]);
      if (!source) throw new Error("同步来源不存在");
      const runRows = await manager.query(`SELECT * FROM erp_sync_runs
        WHERE tenant_id=$1 AND id=$2 AND source_id=$3 AND status='RUNNING' FOR UPDATE`, [tenant(), runId, source.id]);
      const run = runRows[0];
      if (run) {
        const [failed] = await manager.query(`UPDATE erp_sync_runs SET status='FAILED',completed_at=now(),error_message=$4,retry_count=$5,updated_by=$6,updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND id=$2 AND source_id=$3 RETURNING *`,[tenant(),runId,source.id,errorMessage.slice(0,2000),retryCount,actor.displayName]);
        await manager.query(`UPDATE erp_sync_sources SET status='FAILED',updated_by=$3,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2`,[tenant(),source.id,actor.displayName]);
        const [failureWindow] = await manager.query(`WITH latest_success AS (
            SELECT MAX(completed_at) AS completed_at FROM erp_sync_runs WHERE tenant_id=$1 AND source_id=$2 AND status='COMPLETED'
          ) SELECT COUNT(*)::integer AS consecutive_failures,MIN(r.completed_at) AS first_failed_at
          FROM erp_sync_runs r CROSS JOIN latest_success s
          WHERE r.tenant_id=$1 AND r.source_id=$2 AND r.status='FAILED'
            AND (s.completed_at IS NULL OR r.started_at>s.completed_at)`, [tenant(), source.id]);
        return { ...failed, source_key: source.source_key, source_system: source.source_system,
          source_account_name: source.source_account_name, last_successful_sync_at: source.last_sync_at,
          consecutive_failure_count: Number(failureWindow?.consecutive_failures ?? 1),
          first_failed_at: failureWindow?.first_failed_at ?? failed.completed_at, next_expected_at: nextExpectedAt ?? null };
      }
      return null;
    });
  }

  async projectionConsumers() {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      return manager.query(`SELECT consumer_key "consumerKey",target_resource "targetResource",record_types "recordTypes",source_filter "sourceFilter",enabled,status,
        batch_size "batchSize",last_event_created_at "lastEventCreatedAt",last_event_id "lastEventId",lease_expires_at "leaseExpiresAt",
        retry_count "retryCount",next_retry_at "nextRetryAt",last_error "lastError",last_success_at "lastSuccessAt",version,updated_at "updatedAt"
        FROM erp_projection_consumers WHERE tenant_id=$1 ORDER BY consumer_key`, [tenant()]);
    });
  }

  async configureProjectionConsumer(consumerKey: string, input: ConfigureProjectionConsumer, actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const rows = await manager.query(`SELECT * FROM erp_projection_consumers WHERE tenant_id=$1 AND consumer_key=$2 FOR UPDATE`, [tenant(), consumerKey]);
      const before = rows[0] ?? null;
      if (before && before.version !== input.expectedVersion) throw new Error("投影订阅已被其他管理员修改，请刷新后重试");
      if (before) {
        await manager.query(`UPDATE erp_projection_consumers SET target_resource=$3,record_types=$4::varchar[],enabled=$5,
          status=CASE WHEN $5 THEN 'IDLE' ELSE 'DISABLED' END,batch_size=$6,source_filter=CASE WHEN $8::boolean THEN $9::jsonb ELSE source_filter END,updated_by=$7,updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND consumer_key=$2`, [tenant(),consumerKey,input.targetResource,input.recordTypes,input.enabled,input.batchSize ?? 1000,actor.displayName,Object.hasOwn(input,'sourceFilter'),JSON.stringify(input.sourceFilter??null)]);
      } else {
        await manager.query(`INSERT INTO erp_projection_consumers(tenant_id,consumer_key,target_resource,record_types,enabled,status,batch_size,created_by,updated_by,source_filter)
          VALUES($1,$2,$3,$4::varchar[],$5,CASE WHEN $5 THEN 'IDLE' ELSE 'DISABLED' END,$6,$7,$8,$9::jsonb)`,
          [tenant(),consumerKey,input.targetResource,input.recordTypes,input.enabled,input.batchSize ?? 1000,actor.userId,actor.displayName,JSON.stringify(input.sourceFilter??null)]);
      }
      const [after] = await manager.query(`SELECT * FROM erp_projection_consumers WHERE tenant_id=$1 AND consumer_key=$2`, [tenant(), consumerKey]);
      await manager.query(`INSERT INTO audit_logs(actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
        VALUES($1::uuid,$2,'erp-projection-consumer',$3,'projection.configured',$4::jsonb,$5::jsonb,$6,$7,$1::uuid,$1::text)`,
        [actor.userId,actor.displayName,consumerKey,JSON.stringify(before),JSON.stringify({...after,...(actor.source==='SYSTEM'?{executionSource:'system'}:{})}),actor.requestId,actor.source==='WEB'?'web':'api']);
      return after;
    });
  }

  async claimProjectionBatch(consumerKey: string, actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const rows = await manager.query(`SELECT *,last_event_created_at::text last_event_created_at_exact
        FROM erp_projection_consumers WHERE tenant_id=$1 AND consumer_key=$2 FOR UPDATE`, [tenant(), consumerKey]);
      const consumer = rows[0];
      if (!consumer || !consumer.enabled) throw new Error("投影订阅不存在或未启用");
      if (consumer.next_retry_at && new Date(consumer.next_retry_at).getTime() > Date.now()) throw new Error("投影订阅仍在失败退避期");
      if (consumer.lease_token && consumer.lease_expires_at && new Date(consumer.lease_expires_at).getTime() > Date.now()) throw new Error("投影订阅已有运行中的租约");
      const events = await manager.query(`SELECT e.id "eventId",e.created_at::text "eventCreatedAt",e.operation,e.record_version "recordVersion",
        e.source_system "sourceSystem",e.source_database "sourceDatabase",e.source_table "sourceTable",e.source_id "sourceId",e.record_type "recordType",
        r.source_order_id "sourceOrderId",r.source_order_line_id "sourceOrderLineId",r.order_number "orderNumber",r.business_date "businessDate",
        r.modified_at "modifiedAt",r.customer_code "customerCode",r.customer_name "customerName",r.item_code "itemCode",r.item_name "itemName",
        r.quantity,r.delivered_quantity "deliveredQuantity",r.outstanding_quantity "outstandingQuantity",r.delivery_date "deliveryDate",
        r.status_code "statusCode",r.is_cancelled "isCancelled",r.is_closed "isClosed",r.is_completed "isCompleted",r.order_link_stable "orderLinkStable",
        r.link_rule "linkRule",r.raw_payload "rawPayload",r.version "recordVersionCurrent"
        FROM erp_change_events e JOIN erp_staging_raw_records r ON r.id=e.raw_record_id AND r.tenant_id=e.tenant_id
        WHERE e.tenant_id=$1 AND e.record_type=ANY($2::varchar[])
          AND ($6::jsonb IS NULL OR (e.source_system=($6::jsonb->>'sourceSystem') AND e.source_database=($6::jsonb->>'sourceDatabase')))
          AND (e.created_at>COALESCE($3::timestamptz,'epoch'::timestamptz)
            OR (e.created_at=COALESCE($3::timestamptz,'epoch'::timestamptz) AND e.id>COALESCE($4::uuid,'00000000-0000-0000-0000-000000000000'::uuid)))
        ORDER BY e.created_at,e.id LIMIT $5`, [tenant(),consumer.record_types,consumer.last_event_created_at_exact,consumer.last_event_id,consumer.batch_size,consumer.source_filter??null]);
      if (!events.length) {
        await manager.query(`UPDATE erp_projection_consumers SET status='IDLE',lease_token=NULL,lease_expires_at=NULL,
          in_flight_event_created_at=NULL,in_flight_event_id=NULL,updated_by=$3,updated_at=now(),version=version+1
          WHERE tenant_id=$1 AND consumer_key=$2`, [tenant(),consumerKey,actor.displayName]);
        return { consumerKey, leaseToken: null, records: [] };
      }
      const [lease] = await manager.query(`SELECT uuidv7() token`);
      const last = events.at(-1)!;
      await manager.query(`UPDATE erp_projection_consumers SET status='RUNNING',lease_token=$3,lease_expires_at=now()+interval '10 minutes',
        in_flight_event_created_at=$4,in_flight_event_id=$5,updated_by=$6,updated_at=now(),version=version+1
        WHERE tenant_id=$1 AND consumer_key=$2`, [tenant(),consumerKey,lease.token,last.eventCreatedAt,last.eventId,actor.displayName]);
      return { consumerKey, targetResource: consumer.target_resource, leaseToken: lease.token, records: events };
    });
  }

  async completeProjectionBatch(consumerKey: string, leaseToken: string, actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const [consumer] = await manager.query(`SELECT * FROM erp_projection_consumers WHERE tenant_id=$1 AND consumer_key=$2 FOR UPDATE`, [tenant(),consumerKey]);
      if (!consumer || String(consumer.lease_token) !== leaseToken || !consumer.in_flight_event_id) throw new Error("投影租约无效或已经完成");
      await manager.query(`UPDATE erp_projection_consumers SET status='IDLE',last_event_created_at=in_flight_event_created_at,last_event_id=in_flight_event_id,
        lease_token=NULL,lease_expires_at=NULL,in_flight_event_created_at=NULL,in_flight_event_id=NULL,retry_count=0,next_retry_at=NULL,last_error=NULL,
        last_success_at=now(),updated_by=$3,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND consumer_key=$2`, [tenant(),consumerKey,actor.displayName]);
      return { consumerKey, completed: true };
    });
  }

  async failProjectionBatch(consumerKey: string, leaseToken: string, errorMessage: string, actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const [consumer] = await manager.query(`SELECT * FROM erp_projection_consumers WHERE tenant_id=$1 AND consumer_key=$2 FOR UPDATE`, [tenant(),consumerKey]);
      if (!consumer || String(consumer.lease_token) !== leaseToken) return { consumerKey, failed: false };
      await manager.query(`UPDATE erp_projection_consumers SET status='FAILED',lease_token=NULL,lease_expires_at=NULL,
        in_flight_event_created_at=NULL,in_flight_event_id=NULL,retry_count=retry_count+1,
        next_retry_at=now()+make_interval(secs=>LEAST(3600,30*power(2,LEAST(retry_count,7))::integer)),last_error=$3,
        updated_by=$4,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND consumer_key=$2`,
        [tenant(),consumerKey,errorMessage.slice(0,2000),actor.displayName]);
      return { consumerKey, failed: true };
    });
  }

  async report() {
    return this.dataSource.transaction(async manager=>{ await this.scope(manager);
      const sources=await manager.query(`SELECT source_key "sourceKey",source_system "sourceSystem",source_database "sourceDatabase",source_account_name "sourceAccountName",
        status,source_snapshot_at "sourceSnapshotAt",initialization_started_at "initializationStartedAt",initialization_completed_at "initializationCompletedAt",
        incremental_enabled "incrementalEnabled",last_sync_at "lastSyncAt" FROM erp_sync_sources WHERE tenant_id=$1 ORDER BY source_key`,[tenant()]);
      const runs=await manager.query(`SELECT s.source_key "sourceKey",r.id,r.run_type "runType",r.status,r.source_snapshot_at "sourceSnapshotAt",r.scan_upper_bound "scanUpperBound",
        r.started_at "startedAt",r.completed_at "completedAt",r.metrics,r.error_message "errorMessage",r.retry_count "retryCount"
        FROM erp_sync_runs r JOIN erp_sync_sources s ON s.id=r.source_id WHERE r.tenant_id=$1 ORDER BY r.started_at`,[tenant()]);
      const batches=await manager.query(`SELECT s.source_key "sourceKey",r.run_type "runType",b.stream,b.source_table "sourceTable",count(*)::integer "batchCount",
        sum(b.read_count)::integer "recordCount",sum(b.inserted_count)::integer "insertedCount",sum(b.updated_count)::integer "updatedCount",
        sum(b.overlap_replay_count)::integer "overlapReplayCount",sum(b.true_duplicate_count)::integer "trueDuplicateCount",
        round(avg(b.duration_ms),3)::text "averageDurationMs",max(b.duration_ms)::text "maxDurationMs",sum(b.retry_count)::integer "retryCount"
        FROM erp_sync_batches b JOIN erp_sync_sources s ON s.id=b.source_id JOIN erp_sync_runs r ON r.id=b.run_id WHERE b.tenant_id=$1
        GROUP BY s.source_key,r.run_type,b.stream,b.source_table ORDER BY s.source_key,r.run_type,b.stream`,[tenant()]);
      const batchDetails=await manager.query(`SELECT s.source_key "sourceKey",r.run_type "runType",r.id "runId",b.stream,b.source_table "sourceTable",
        b.batch_number "batchNumber",b.status,b.read_count "readCount",b.inserted_count "insertedCount",b.updated_count "updatedCount",
        b.overlap_replay_count "overlapReplayCount",b.true_duplicate_count "trueDuplicateCount",b.duration_ms::text "durationMs",
        b.retry_count "retryCount",b.cursor_before "cursorBefore",b.cursor_after "cursorAfter",b.scan_upper_bound "scanUpperBound",b.created_at "committedAt"
        FROM erp_sync_batches b JOIN erp_sync_sources s ON s.id=b.source_id JOIN erp_sync_runs r ON r.id=b.run_id
        WHERE b.tenant_id=$1 ORDER BY r.started_at,b.stream,b.batch_number`,[tenant()]);
      const cursors=await manager.query(`SELECT s.source_key "sourceKey",c.phase,c.stream,c.source_table "sourceTable",c.initialization_business_date "initializationBusinessDate",
        c.initialization_source_pk "initializationSourcePk",c.last_processed_modified_at "lastProcessedModifiedAt",c.last_processed_source_pk "lastProcessedSourcePk",
        c.last_successful_scan_upper_bound "lastSuccessfulScanUpperBound" FROM erp_sync_cursors c JOIN erp_sync_sources s ON s.id=c.source_id WHERE c.tenant_id=$1 ORDER BY s.source_key,c.phase,c.stream`,[tenant()]);
      return {sources,runs,batches,batchDetails,cursors};
    });
  }

  static requestHash(value: unknown) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
}
