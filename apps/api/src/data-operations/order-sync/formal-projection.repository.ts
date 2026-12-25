import { validatedSalesDelivery } from '../../integrations/sales-deliveries/sales-delivery.facts';
import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import type { ProjectionRecord, SyncActor } from "./order-sync.types";

const tenant = () => process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN";
// Sales order keys are independent from the sales-delivery-* subscriptions on these databases.
const orderAccounts = [
  {source_key:"e10-main", source_system:"E10", source_database:"E10_6.0.0.1.NEW.CHS"},
  {source_key:"tplus-kainan", source_system:"T+", source_database:"UFTData741219_000012"},
  {source_key:"tplus-kejia", source_system:"T+", source_database:"UFTData418971_000003"}
] as const;
type OrderAccount = {source_key:string; source_system:string; source_database:string; source_account_name:string};
const originalConsumers = ["sales-orders-v1", "finished-goods-inbound-v1", "finished-goods-outbound-v1"];
const deliveryConsumers = ["sales-deliveries-e10-main-v1","sales-deliveries-tplus-kainan-v1","sales-deliveries-tplus-kejia-v1"];
const supportedConsumers = new Set([...originalConsumers,...deliveryConsumers]);

@Injectable()
export class FormalProjectionRepository {
  constructor(private readonly dataSource: DataSource) {}

  private async scope(manager: EntityManager) {
    await manager.query(`SELECT set_config('app.tenant_id',$1,true)`, [tenant()]);
  }

  async initialize(actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const inserted = await manager.query(`WITH inserted AS (
        INSERT INTO erp_change_events(tenant_id,raw_record_id,source_system,source_database,source_table,source_id,record_type,
          operation,record_version,content_hash,source_modified_at,created_at)
        SELECT tenant_id,id,source_system,source_database,source_table,source_id,record_type,'UPSERT',version,content_hash,modified_at,
          clock_timestamp()
        FROM erp_staging_raw_records
        WHERE tenant_id=$1 AND record_type=ANY($2::varchar[])
        ON CONFLICT(tenant_id,raw_record_id,record_version) DO NOTHING
        RETURNING record_type
      ) SELECT record_type,count(*)::integer count FROM inserted GROUP BY record_type ORDER BY record_type`, [tenant(),
        ["ORDER_HEADER", "ORDER_LINE", "DELIVERY_PLAN", "INBOUND_LINE", "OUTBOUND_LINE"]]);
      await manager.query(`UPDATE erp_projection_consumers SET enabled=true,status='IDLE',last_event_created_at=NULL,last_event_id=NULL,
        lease_token=NULL,lease_expires_at=NULL,in_flight_event_created_at=NULL,in_flight_event_id=NULL,retry_count=0,next_retry_at=NULL,
        last_error=NULL,updated_by=$2,updated_at=now(),version=version+1
        WHERE tenant_id=$1 AND consumer_key=ANY($3::varchar[])`, [tenant(), actor.displayName, originalConsumers]);
      const totals = await manager.query(`SELECT record_type,count(*)::integer count FROM erp_change_events
        WHERE tenant_id=$1 AND record_type=ANY($2::varchar[]) GROUP BY record_type ORDER BY record_type`, [tenant(),
        ["ORDER_HEADER", "ORDER_LINE", "DELIVERY_PLAN", "INBOUND_LINE", "OUTBOUND_LINE"]]);
      await manager.query(`INSERT INTO audit_logs(actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
        VALUES($1::uuid,$2,'erp-formal-projection',NULL,'projection.initialized',NULL,$3::jsonb,$4,$5,$1::uuid,$1::text)`,
      [actor.userId,actor.displayName,JSON.stringify({inserted,totals,consumers:originalConsumers,...(actor.source==='SYSTEM'?{executionSource:'system'}:{})}),actor.requestId,actor.source==='WEB'?'web':'api']);
      return { inserted, totals, consumers: originalConsumers };
    });
  }

  async apply(consumerKey: string, records: ProjectionRecord[], actor: SyncActor) {
    if (!supportedConsumers.has(consumerKey)) throw new Error(`不支持的正式投影 ${consumerKey}`);
    return this.dataSource.transaction(async (manager) => {
      await this.scope(manager);
      const result = deliveryConsumers.includes(consumerKey)
        ? await this.applySalesDeliveries(manager,records,actor,consumerKey)
        : consumerKey === "sales-orders-v1"
        ? await this.applySalesOrders(manager, records, actor)
        : consumerKey === "finished-goods-inbound-v1"
          ? await this.applyInbound(manager, records, actor)
          : await this.applyOutbound(manager, records, actor);
      await manager.query(`INSERT INTO audit_logs(actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
        VALUES($1::uuid,$2,'erp-formal-projection',$3,'projection.batch.committed',NULL,$4::jsonb,$5,$6,$1::uuid,$1::text)`,
      [actor.userId,actor.displayName,consumerKey,JSON.stringify({events:records.length,...result,...(actor.source==='SYSTEM'?{executionSource:'system'}:{})}),actor.requestId,actor.source==='WEB'?'web':'api']);
      return result;
    });
  }

  private async affectedOrders(manager: EntityManager, records: ProjectionRecord[]) {
    await manager.query(`CREATE TEMP TABLE projection_affected_orders ON COMMIT DROP AS
      SELECT DISTINCT "sourceSystem" source_system,"sourceDatabase" source_database,NULLIF("sourceOrderId",'') source_order_id,
        NULLIF("orderNumber",'') order_number
      FROM jsonb_to_recordset($1::jsonb) AS row("sourceSystem" varchar,"sourceDatabase" varchar,"sourceOrderId" varchar,"orderNumber" varchar)
      WHERE NULLIF("sourceOrderId",'') IS NOT NULL OR NULLIF("orderNumber",'') IS NOT NULL`, [JSON.stringify(records)]);
  }

  /**
   * 防御性校验：一行 staging 记录如果同时命中“按 source_order_id”和“仅按 order_number”的关联，会被重复带入 upsert，
   * 从而在同一个 INSERT 中写同一目标两次（PostgreSQL 会报 ON CONFLICT DO UPDATE command cannot affect row a second time）。
   * orders 与 order_items 的身份已在 SQL 中按目标键去重/聚合，这里只保留无法由分组保证的 sales_orders 行身份校验，
   * 让未来的身份映射回归以明确错误暴露，而不是留下难以定位的数据库错误。
   */
  private async assertNoDuplicateLineTargets(manager: EntityManager, records: ProjectionRecord[]) {
    const duplicates = await manager.query(`WITH affected AS (
      SELECT DISTINCT "sourceSystem" source_system,"sourceDatabase" source_database,NULLIF("sourceOrderId",'') source_order_id,
        NULLIF("orderNumber",'') order_number
      FROM jsonb_to_recordset($1::jsonb) AS row("sourceSystem" varchar,"sourceDatabase" varchar,"sourceOrderId" varchar,"orderNumber" varchar)
      WHERE NULLIF("sourceOrderId",'') IS NOT NULL OR NULLIF("orderNumber",'') IS NOT NULL
    ), line_targets AS (
      SELECT r.source_system,r.source_database,r.source_id
      FROM erp_staging_raw_records r
      WHERE r.tenant_id=$2 AND r.record_type='ORDER_LINE' AND r.order_number IS NOT NULL AND r.item_code IS NOT NULL
        AND EXISTS (SELECT 1 FROM affected a
          WHERE a.source_system=r.source_system AND a.source_database=r.source_database AND (a.source_order_id=r.source_order_id OR (a.source_order_id IS NULL AND a.order_number=r.order_number)))
    ) SELECT source_system||'|'||source_database||'|'||source_id duplicate_key,count(*)::integer duplicate_count,
        string_agg(DISTINCT source_id,',') sample_source_ids
      FROM line_targets GROUP BY 1 HAVING count(*)>1 ORDER BY 2 DESC LIMIT 5`, [JSON.stringify(records), tenant()]);
    if (duplicates.length) {
      const detail = duplicates.map((row: any) => `${row.duplicate_key} (count=${row.duplicate_count}, sourceIds=${row.sample_source_ids ?? ""})`).join("; ");
      throw new Error(`正式投影 sales-orders-v1 输入存在重复目标键，已阻止写入：${detail}`);
    }
  }

  // Resolve one snapshot per batch so headers and lines never see different account bindings.
  private async orderSourceSnapshot(manager: EntityManager, records: ProjectionRecord[]): Promise<string> {
    const required = new Set(records.map(row => {
      const match = orderAccounts.find(a => a.source_system === row.sourceSystem && a.source_database === row.sourceDatabase);
      if (!match) throw new Error("销售订单事件来源不在已登记的账套范围内");
      return match;
    }));
    const rows: OrderAccount[] = await manager.query(`SELECT source_key,source_system,source_database,source_account_name
      FROM erp_sync_sources WHERE tenant_id=$1 AND source_key=ANY($2::text[]) AND status='ACTIVE'`,
      [tenant(), Array.from(required, a => a.source_key)]);
    const snapshot = Array.from(required, expected => {
      const matches = rows.filter(row => row.source_key === expected.source_key);
      const source = matches[0];
      if (matches.length !== 1 || source.source_system !== expected.source_system ||
          source.source_database !== expected.source_database || !source.source_account_name?.trim()) {
        throw new Error("销售订单来源缺失、重复或与账套不符，已阻止写入");
      }
      return source;
    });
    return JSON.stringify(snapshot);
  }

  private async applySalesOrders(manager: EntityManager, records: ProjectionRecord[], actor: SyncActor) {
    await this.affectedOrders(manager, records);
    await this.assertNoDuplicateLineTargets(manager, records);
    const sources = await this.orderSourceSnapshot(manager, records);
    /* 去重/聚合身份必须与 ON CONFLICT 目标键一致：
       orders 的业务身份是 (source_database, order_number)，因此表头在一批内只能保留该身份下最新的一条，
       不得再按 source_order_id 去重；同一订单号下多个 ERP 订单 ID 的明细仍逐行写入 sales_orders。 */
    const orderResult = await manager.query(`WITH headers AS (
      SELECT DISTINCT ON(r.source_database,r.order_number)
        r.source_system,r.source_database,r.source_order_id,r.order_number,r.business_date,r.delivery_date,
        r.customer_code,r.customer_name,r.is_cancelled,r.is_closed,r.is_completed
      FROM erp_staging_raw_records r
      WHERE r.tenant_id=$1 AND r.record_type='ORDER_HEADER'
        AND EXISTS (SELECT 1 FROM projection_affected_orders a
          WHERE a.source_system=r.source_system AND a.source_database=r.source_database AND (a.source_order_id=r.source_order_id OR (a.source_order_id IS NULL AND a.order_number=r.order_number)))
      ORDER BY r.source_database,r.order_number,r.modified_at DESC NULLS LAST,r.id DESC
    ), line_summary AS (
      SELECT r.source_database,r.order_number,sum(COALESCE(r.quantity,0)) total_quantity,
        min(r.delivery_date) FILTER(WHERE r.delivery_date IS NOT NULL) due_date
      FROM erp_staging_raw_records r
      WHERE r.tenant_id=$1 AND r.record_type='ORDER_LINE'
        AND EXISTS (SELECT 1 FROM projection_affected_orders a
          WHERE a.source_system=r.source_system AND a.source_database=r.source_database AND (a.source_order_id=r.source_order_id OR (a.source_order_id IS NULL AND a.order_number=r.order_number)))
      GROUP BY r.source_database,r.order_number
    ), source_rows AS (
      SELECT h.*,COALESCE(lines.total_quantity,0) total_quantity,COALESCE(lines.due_date,h.delivery_date) due_date,
        source.source_account_name,
        CASE h.source_database WHEN 'UFTData741219_000012' THEN '事业三部' WHEN 'UFTData418971_000003' THEN '事业四部'
          ELSE source.source_account_name END division
      FROM headers h LEFT JOIN line_summary lines ON lines.source_database=h.source_database AND lines.order_number=h.order_number
      JOIN jsonb_to_recordset($4::jsonb) AS source(source_system text,source_database text,source_account_name text)
        ON source.source_system=h.source_system AND source.source_database=h.source_database
      WHERE h.order_number IS NOT NULL
    ), upserted AS (
      INSERT INTO orders(order_number,order_date,customer_due_date,review_due_date,customer,order_type,source_system,source_database,
        source_account_name,source_total_quantity,source_active,division,created_by,updated_by)
      SELECT order_number,business_date,delivery_date,due_date,COALESCE(NULLIF(customer_name,''),customer_code),source_system||'销售订单',
        source_system,source_database,source_account_name,total_quantity,NOT(COALESCE(is_cancelled,false) OR COALESCE(is_closed,false) OR COALESCE(is_completed,false)),
        division,$2::uuid,$3 FROM source_rows
      ON CONFLICT(source_database,order_number) WHERE source_database IS NOT NULL DO UPDATE SET
        order_date=EXCLUDED.order_date,customer_due_date=COALESCE(EXCLUDED.customer_due_date,orders.customer_due_date),
        review_due_date=COALESCE(EXCLUDED.review_due_date,orders.review_due_date),customer=EXCLUDED.customer,order_type=EXCLUDED.order_type,
        source_system=EXCLUDED.source_system,source_account_name=EXCLUDED.source_account_name,source_total_quantity=EXCLUDED.source_total_quantity,
        source_active=EXCLUDED.source_active,division=COALESCE(orders.division,EXCLUDED.division),version=orders.version+1,updated_at=now(),updated_by=$3
      RETURNING id
    ) SELECT count(*)::integer count FROM upserted`, [tenant(),actor.userId,actor.displayName,sources]);

    await manager.query(`INSERT INTO plan_periods(year,month,status,created_by,updated_by)
      SELECT DISTINCT EXTRACT(year FROM COALESCE(r.delivery_date,r.business_date))::smallint,
        EXTRACT(month FROM COALESCE(r.delivery_date,r.business_date))::smallint,'active',$2::uuid,$3
      FROM erp_staging_raw_records r
      WHERE r.tenant_id=$1 AND r.record_type='ORDER_LINE' AND r.item_code IS NOT NULL AND COALESCE(r.delivery_date,r.business_date) IS NOT NULL
        AND EXISTS (SELECT 1 FROM projection_affected_orders a
          WHERE a.source_system=r.source_system AND a.source_database=r.source_database AND (a.source_order_id=r.source_order_id OR (a.source_order_id IS NULL AND a.order_number=r.order_number)))
      ON CONFLICT(year,month) DO UPDATE SET status='active',updated_at=now(),updated_by=$3`, [tenant(),actor.userId,actor.displayName]);

    const lineResult = await manager.query(`WITH affected_lines AS (
      SELECT r.*,row_number() OVER(PARTITION BY r.source_system,r.source_database,r.source_order_id ORDER BY r.source_id)::integer sequence
      FROM erp_staging_raw_records r
      WHERE r.tenant_id=$1 AND r.record_type='ORDER_LINE' AND r.order_number IS NOT NULL AND r.item_code IS NOT NULL
        AND EXISTS (SELECT 1 FROM projection_affected_orders a
          WHERE a.source_system=r.source_system AND a.source_database=r.source_database AND (a.source_order_id=r.source_order_id OR (a.source_order_id IS NULL AND a.order_number=r.order_number)))
    ), upserted AS (
      INSERT INTO sales_orders(source_system,source_database,source_key,document_date,order_date,order_number,document_name,close_status,
        customer_code,ship_to_customer_code,invoice_customer_code,sequence_number,item_number,item_name,business_quantity,price_quantity,
        delivered_business_quantity,planned_delivery_date,admin_unit_name,owner_division,review_due_date,quantity,created_by,updated_by)
      SELECT line.source_system,line.source_database,line.source_id,line.business_date,line.business_date,line.order_number,line.source_system||'销售订单',
        CASE WHEN line.is_cancelled THEN '已作废' WHEN line.is_closed OR line.is_completed THEN '已关闭' ELSE '未关闭' END,
        line.customer_code,line.customer_code,line.customer_code,line.sequence,line.item_code,line.item_name,line.quantity,line.quantity,
        line.delivered_quantity,line.delivery_date,source.source_account_name,
        CASE line.source_database WHEN 'UFTData741219_000012' THEN '事业三部' WHEN 'UFTData418971_000003' THEN '事业四部' ELSE source.source_account_name END,
        line.delivery_date,line.quantity,$2::uuid,$3
      FROM affected_lines line JOIN jsonb_to_recordset($4::jsonb) AS source(source_system text,source_database text,source_account_name text)
        ON source.source_system=line.source_system AND source.source_database=line.source_database
      ON CONFLICT(source_system,source_database,source_key) WHERE source_key IS NOT NULL DO UPDATE SET
        document_date=EXCLUDED.document_date,order_date=EXCLUDED.order_date,order_number=EXCLUDED.order_number,document_name=EXCLUDED.document_name,
        close_status=EXCLUDED.close_status,customer_code=EXCLUDED.customer_code,ship_to_customer_code=EXCLUDED.ship_to_customer_code,
        invoice_customer_code=EXCLUDED.invoice_customer_code,sequence_number=EXCLUDED.sequence_number,item_number=EXCLUDED.item_number,item_name=EXCLUDED.item_name,
        business_quantity=EXCLUDED.business_quantity,price_quantity=EXCLUDED.price_quantity,delivered_business_quantity=EXCLUDED.delivered_business_quantity,
        planned_delivery_date=EXCLUDED.planned_delivery_date,admin_unit_name=EXCLUDED.admin_unit_name,owner_division=EXCLUDED.owner_division,
        review_due_date=EXCLUDED.review_due_date,quantity=EXCLUDED.quantity,version=sales_orders.version+1,updated_at=now(),updated_by=$3
      RETURNING id
    ) SELECT count(*)::integer count FROM upserted`, [tenant(),actor.userId,actor.displayName,sources]);

    /* order_items 的业务身份是 (period_id, order_id, item_number)，即租户内一张订单的一个品项每月只有一条记录。
       同一订单号/品项/月份下的多条 ERP 订单行必须合并到这条记录：数量求和（与既有 13/11/8 行等历史组一致），
       交期取最早，品名/客户/来源订单 ID 取最近修改的那一条，禁止把 item_name 或客户字段放进分组维度，
       否则同一条 order_items 会在同一条 INSERT 中被写两次。 */
    const itemResult = await manager.query(`WITH lines AS (
      SELECT r.*,date_trunc('month',COALESCE(r.delivery_date,r.business_date)::timestamp)::date period_date
      FROM erp_staging_raw_records r
      WHERE r.tenant_id=$1 AND r.record_type='ORDER_LINE' AND r.item_code IS NOT NULL AND COALESCE(r.delivery_date,r.business_date) IS NOT NULL
        AND EXISTS (SELECT 1 FROM projection_affected_orders a
          WHERE a.source_system=r.source_system AND a.source_database=r.source_database AND (a.source_order_id=r.source_order_id OR (a.source_order_id IS NULL AND a.order_number=r.order_number)))
    ), plans AS (
      SELECT source_system,source_database,source_order_line_id,sum(COALESCE(delivered_quantity,0)) delivered
      FROM erp_staging_raw_records WHERE tenant_id=$1 AND record_type='DELIVERY_PLAN'
        AND (source_system,source_database,source_order_id) IN (SELECT source_system,source_database,source_order_id FROM lines)
      GROUP BY source_system,source_database,source_order_line_id
    ), summarized AS (
      SELECT line.source_database,line.order_number,line.item_code,line.period_date,
        min(line.delivery_date) delivery_date,sum(COALESCE(line.quantity,0)) quantity,
        sum(CASE WHEN line.source_system='E10' THEN COALESCE(plan.delivered,0) ELSE COALESCE(line.delivered_quantity,0) END) completed,
        (array_agg(line.source_order_id ORDER BY line.modified_at DESC NULLS LAST,line.source_id DESC))[1] source_order_id,
        (array_agg(line.item_name ORDER BY line.modified_at DESC NULLS LAST,line.source_id DESC))[1] item_name,
        (array_agg(COALESCE(NULLIF(line.customer_name,''),line.customer_code) ORDER BY line.modified_at DESC NULLS LAST,line.source_id DESC))[1] customer_name
      FROM lines line LEFT JOIN plans plan ON plan.source_system=line.source_system AND plan.source_database=line.source_database
        AND plan.source_order_line_id=line.source_order_line_id
      GROUP BY line.source_database,line.order_number,line.item_code,line.period_date
    ), upserted AS (
      INSERT INTO order_items(order_id,period_id,item_number,relation_key,item_name,review_due_date,customer,division,production_quantity,
        historical_inbound_quantity,today_inbound_quantity,source_month,active,created_by,updated_by)
      SELECT orders.id,period.id,row.item_code,concat(row.source_database,'|',row.source_order_id,'|',row.item_code,'|',row.period_date),row.item_name,row.delivery_date,
        row.customer_name,orders.division,row.quantity,row.completed,0,EXTRACT(month FROM row.period_date)::smallint,
        true,$2::uuid,$3
      FROM summarized row JOIN orders ON orders.source_database=row.source_database AND orders.order_number=row.order_number
      JOIN plan_periods period ON period.year=EXTRACT(year FROM row.period_date)::smallint AND period.month=EXTRACT(month FROM row.period_date)::smallint
      ON CONFLICT(period_id,order_id,item_number) DO UPDATE SET item_name=EXCLUDED.item_name,review_due_date=EXCLUDED.review_due_date,
        customer=EXCLUDED.customer,division=COALESCE(order_items.division,EXCLUDED.division),production_quantity=EXCLUDED.production_quantity,
        historical_inbound_quantity=EXCLUDED.historical_inbound_quantity,active=true,version=order_items.version+1,updated_at=now(),updated_by=$3
      RETURNING id
    ) SELECT count(*)::integer count FROM upserted`, [tenant(),actor.userId,actor.displayName]);
    return { orders:Number(orderResult[0]?.count??0), salesOrderLines:Number(lineResult[0]?.count??0), orderItems:Number(itemResult[0]?.count??0) };
  }

  private async applyInbound(manager: EntityManager, records: ProjectionRecord[], actor: SyncActor) {
    await manager.query("SELECT set_config('app.erp_inbound_projection','on',true)");
    const conflicts=await manager.query(`SELECT 1 FROM finished_goods_inbound f JOIN jsonb_to_recordset($1::jsonb)
      AS r("sourceSystem" text,"sourceDatabase" text,"sourceId" text) ON f.source_system=r."sourceSystem"
      AND f.source_database=r."sourceDatabase" AND f.source_key=r."sourceId"
      WHERE r."sourceSystem"='E10' AND f.tenant_id IS NOT NULL AND f.tenant_id<>$2 LIMIT 1`,[JSON.stringify(records),tenant()]);
    if(conflicts.length)throw new Error('E10入库正式身份已属于其他租户');
    const result = await manager.query(`WITH requested AS (
      SELECT DISTINCT "sourceSystem" source_system,"sourceDatabase" source_database,"sourceTable" source_table,"sourceId" source_id
      FROM jsonb_to_recordset($1::jsonb) AS row("sourceSystem" varchar,"sourceDatabase" varchar,"sourceTable" varchar,"sourceId" varchar)
    ), source_rows AS (
      SELECT r.*,existing.id existing_id,existing.document_number existing_document_number,existing.relation_info existing_relation_info,
        existing.warehouse_code existing_warehouse_code,existing.warehouse existing_warehouse
      FROM requested q JOIN erp_staging_raw_records r ON r.tenant_id=$2 AND r.source_system=q.source_system AND r.source_database=q.source_database
        AND r.source_table=q.source_table AND r.source_id=q.source_id
      LEFT JOIN finished_goods_inbound existing ON existing.source_system=r.source_system AND existing.source_database=r.source_database AND existing.source_key=r.source_id
      WHERE r.record_type='INBOUND_LINE' AND r.item_code IS NOT NULL
    ), upserted AS (
      INSERT INTO finished_goods_inbound(id,source_system,source_database,source_key,category_number,sales_order_number,document_full_name,document_date,inbound_date,
        document_number,business_type,warehouse_code,warehouse,inbound_category,inventory_code,inventory_name,relation_info,received_quantity,category,created_by,updated_by,unit,work_order_number,line_number,remark,tenant_id,staging_record_id)
      SELECT uuidv7(),source_system,source_database,source_id,source_system,order_number,COALESCE(NULLIF(raw_payload->>'document_name',''),source_system||'入库单'),business_date,business_date,
        COALESCE(existing_document_number,NULLIF(raw_payload->>'document_number',''),source_table||'-'||source_id),source_system||'入库',
        existing_warehouse_code,existing_warehouse,'ERP入库',item_code,item_name,
        COALESCE(existing_relation_info,source_database||'|'||source_table||'|'||source_id),
        CASE WHEN source_system='E10' AND (NOT source_active OR COALESCE(is_cancelled,false) OR status_code IS DISTINCT FROM 'Y') THEN 0 ELSE quantity END,
        source_system||'入库',$3::uuid,$4,
        CASE WHEN source_system='E10' THEN raw_payload->>'unit' END,
        CASE WHEN source_system='E10' THEN raw_payload->>'manufacturing_order_code' END,
        CASE WHEN source_system='E10' THEN NULLIF(raw_payload->>'line_number','')::integer END,
        CASE WHEN source_system='E10' AND (NOT source_active OR status_code IS DISTINCT FROM 'Y') THEN '来源失效或有效入库未核实' END,
        CASE WHEN source_system='E10' THEN tenant_id END,CASE WHEN source_system='E10' THEN id END
      FROM source_rows
      ON CONFLICT(source_system,source_database,source_key) WHERE source_key IS NOT NULL DO UPDATE SET
        sales_order_number=EXCLUDED.sales_order_number,document_date=EXCLUDED.document_date,inbound_date=EXCLUDED.inbound_date,
        inventory_code=EXCLUDED.inventory_code,inventory_name=EXCLUDED.inventory_name,received_quantity=EXCLUDED.received_quantity,
        tenant_id=CASE WHEN EXCLUDED.source_system='E10' THEN EXCLUDED.tenant_id ELSE finished_goods_inbound.tenant_id END,
        staging_record_id=CASE WHEN EXCLUDED.source_system='E10' THEN EXCLUDED.staging_record_id ELSE finished_goods_inbound.staging_record_id END,
        unit=CASE WHEN EXCLUDED.source_system='E10' THEN EXCLUDED.unit ELSE finished_goods_inbound.unit END,
        work_order_number=CASE WHEN EXCLUDED.source_system='E10' THEN EXCLUDED.work_order_number ELSE finished_goods_inbound.work_order_number END,
        line_number=CASE WHEN EXCLUDED.source_system='E10' THEN EXCLUDED.line_number ELSE finished_goods_inbound.line_number END,
        remark=CASE WHEN EXCLUDED.source_system='E10' THEN EXCLUDED.remark ELSE finished_goods_inbound.remark END,
        version=finished_goods_inbound.version+1,updated_at=now(),updated_by=$4
      WHERE EXCLUDED.source_system<>'E10' OR
        (finished_goods_inbound.sales_order_number,finished_goods_inbound.document_date,finished_goods_inbound.inventory_code,
         finished_goods_inbound.inventory_name,finished_goods_inbound.received_quantity,finished_goods_inbound.unit,
         finished_goods_inbound.work_order_number,finished_goods_inbound.line_number,finished_goods_inbound.remark,finished_goods_inbound.tenant_id,finished_goods_inbound.staging_record_id)
        IS DISTINCT FROM
        (EXCLUDED.sales_order_number,EXCLUDED.document_date,EXCLUDED.inventory_code,EXCLUDED.inventory_name,EXCLUDED.received_quantity,
         EXCLUDED.unit,EXCLUDED.work_order_number,EXCLUDED.line_number,EXCLUDED.remark,EXCLUDED.tenant_id,EXCLUDED.staging_record_id) RETURNING id
    ) SELECT count(*)::integer count FROM upserted`, [JSON.stringify(records),tenant(),actor.userId,actor.displayName]);
    return { inboundRows:Number(result[0]?.count??0) };
  }

  private async applyOutbound(manager: EntityManager, records: ProjectionRecord[], actor: SyncActor) {
    const result = await manager.query(`WITH requested AS (
      SELECT DISTINCT "sourceSystem" source_system,"sourceDatabase" source_database,"sourceTable" source_table,"sourceId" source_id
      FROM jsonb_to_recordset($1::jsonb) AS row("sourceSystem" varchar,"sourceDatabase" varchar,"sourceTable" varchar,"sourceId" varchar)
    ), source_rows AS (
      SELECT r.*,existing.document_number existing_document_number,existing.warehouse_code existing_warehouse_code,existing.warehouse existing_warehouse,
        existing.unit existing_unit,existing.unit_price existing_unit_price,existing.total_amount existing_total_amount
      FROM requested q JOIN erp_staging_raw_records r ON r.tenant_id=$2 AND r.source_system=q.source_system AND r.source_database=q.source_database
        AND r.source_table=q.source_table AND r.source_id=q.source_id
      LEFT JOIN finished_goods_outbound existing ON existing.source_system=r.source_system AND existing.source_database=r.source_database AND existing.source_key=r.source_id
      WHERE r.record_type='OUTBOUND_LINE' AND r.item_code IS NOT NULL
    ), upserted AS (
      INSERT INTO finished_goods_outbound(source_system,source_database,source_key,document_date,document_number,document_status,direction_value,voucher_type,
        business_type,customer_code,customer_name,sales_order_number,item_number,item_name,quantity,unit,unit_price,total_amount,warehouse_code,warehouse,
        source_document_number,remark,created_by,updated_by)
      SELECT source_system,source_database,source_id,business_date,
        COALESCE(existing_document_number,NULLIF(raw_payload->>'document_number',''),source_table||'-'||source_id),status_code,0,source_system||'出库单',
        source_system||'出库',customer_code,customer_name,order_number,item_code,item_name,quantity,existing_unit,existing_unit_price,existing_total_amount,
        existing_warehouse_code,existing_warehouse,order_number,CASE WHEN order_link_stable=false THEN '未稳定关联订单明细' ELSE NULL END,$3::uuid,$4
      FROM source_rows
      ON CONFLICT(source_system,source_database,source_key) DO UPDATE SET document_date=EXCLUDED.document_date,document_status=EXCLUDED.document_status,
        customer_code=EXCLUDED.customer_code,customer_name=EXCLUDED.customer_name,sales_order_number=EXCLUDED.sales_order_number,
        item_number=EXCLUDED.item_number,item_name=EXCLUDED.item_name,quantity=EXCLUDED.quantity,source_document_number=EXCLUDED.source_document_number,
        remark=EXCLUDED.remark,version=finished_goods_outbound.version+1,updated_at=now(),updated_by=$4 RETURNING id
    ) SELECT count(*)::integer count FROM upserted`, [JSON.stringify(records),tenant(),actor.userId,actor.displayName]);
    return { outboundRows:Number(result[0]?.count??0) };
  }
  private async applySalesDeliveries(manager:EntityManager,records:ProjectionRecord[],actor:SyncActor,consumerKey:string){
    if(records.some(record=>record.recordType!=='SALES_DELIVERY_LINE'))throw Error('SALES_DELIVERY_EVENT_TYPE_INVALID');
    const sourceRows=await manager.query(`SELECT raw.id,raw.source_system,raw.source_database,raw.source_table,raw.source_id,raw.raw_payload,raw.content_hash FROM erp_staging_raw_records raw
      WHERE raw.tenant_id=$1 AND raw.record_type='SALES_DELIVERY_LINE' AND EXISTS(SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS requested("sourceSystem" text,"sourceDatabase" text,"sourceTable" text,"sourceId" text)
        WHERE requested."sourceSystem"=raw.source_system AND requested."sourceDatabase"=raw.source_database AND requested."sourceTable"=raw.source_table AND requested."sourceId"=raw.source_id)`,[tenant(),JSON.stringify(records)]);
    if(sourceRows.length!==new Set(records.map(record=>[record.sourceSystem,record.sourceDatabase,record.sourceTable,record.sourceId].join('|'))).size)throw Error('SALES_DELIVERY_STAGING_INCOMPLETE');
    const values=sourceRows.map((raw:any)=>{const row=validatedSalesDelivery(raw.raw_payload);if(consumerKey!==`sales-deliveries-${row.sourceKey}-v1`||row.sourceSystem!==raw.source_system||row.sourceDatabase!==raw.source_database||row.sourceTable!==raw.source_table||row.sourceLineId!==raw.source_id)throw Error('SALES_DELIVERY_STAGING_IDENTITY_MISMATCH');return {...row,stagingId:raw.id,contentHash:raw.content_hash};});
    for(const sourceKey of [...new Set(values.map((row:any)=>row.sourceKey))]){
      const [lock]=await manager.query('SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1,0)) acquired',[`sales-delivery-sync:${tenant()}:${sourceKey}`]);if(!lock.acquired)throw Error('SALES_DELIVERY_SOURCE_SYNCING');
      const [ready]=await manager.query("SELECT id FROM erp_sync_sources WHERE tenant_id=$1 AND source_key=$2 AND status='ACTIVE' AND last_sync_at IS NOT NULL",[tenant(),'sales-delivery-'+sourceKey]);if(!ready)throw Error('SALES_DELIVERY_SOURCE_UNVERIFIED');
    }
    const written=await manager.query(`WITH payload AS(SELECT * FROM jsonb_to_recordset($2::jsonb) AS value(
      "stagingId" uuid,"sourceKey" text,"sourceSystem" text,"sourceDatabase" text,"sourceTable" text,"sourceDocumentId" text,"sourceLineId" text,"lineNumber" text,"documentNo" text,
      "businessKind" text,"businessCode" text,"customerCode" text,"customerName" text,"orderCustomerCode" text,"sourceOrderId" text,"sourceOrderLineId" text,"orderNumber" text,"itemCode" text,"itemName" text,
      "nativeQuantity" numeric,"quantity" numeric,"documentOn" date,"shippingOn" date,"modifiedAt" timestamptz,"sourceStatus" text,"sourcePresent" boolean,"orderLinkVerified" boolean,"originalDocumentNo" text,"headerState" text,"lineState" text,"settlementState" text,"contentHash" text))
      INSERT INTO sales_delivery_lines(tenant_id,staging_record_id,source_key,source_system,source_database,source_table,source_document_id,source_line_id,line_number,document_no,business_kind,business_code,customer_code,customer_name,order_customer_code,source_order_id,source_order_line_id,order_number,item_code,item_name,native_quantity,quantity,document_on,shipping_on,source_modified_at,source_status,source_present,order_link_verified,original_document_no,header_state,line_state,settlement_state,content_hash,created_by,updated_by)
      SELECT $1,"stagingId","sourceKey","sourceSystem","sourceDatabase","sourceTable","sourceDocumentId","sourceLineId","lineNumber","documentNo","businessKind","businessCode","customerCode","customerName","orderCustomerCode","sourceOrderId","sourceOrderLineId","orderNumber","itemCode","itemName","nativeQuantity",quantity,"documentOn","shippingOn","modifiedAt","sourceStatus","sourcePresent","orderLinkVerified","originalDocumentNo","headerState","lineState","settlementState","contentHash",$3::uuid,$3::text FROM payload
      ON CONFLICT(tenant_id,source_system,source_database,source_table,source_line_id) DO UPDATE SET
        staging_record_id=excluded.staging_record_id,source_document_id=excluded.source_document_id,line_number=excluded.line_number,document_no=excluded.document_no,business_kind=excluded.business_kind,business_code=excluded.business_code,
        customer_code=excluded.customer_code,customer_name=excluded.customer_name,order_customer_code=excluded.order_customer_code,source_order_id=excluded.source_order_id,source_order_line_id=excluded.source_order_line_id,
        order_number=excluded.order_number,item_code=excluded.item_code,item_name=excluded.item_name,native_quantity=excluded.native_quantity,quantity=excluded.quantity,document_on=excluded.document_on,shipping_on=excluded.shipping_on,
        source_modified_at=excluded.source_modified_at,source_status=excluded.source_status,source_present=excluded.source_present,order_link_verified=excluded.order_link_verified,original_document_no=excluded.original_document_no,
        header_state=excluded.header_state,line_state=excluded.line_state,settlement_state=excluded.settlement_state,content_hash=excluded.content_hash,updated_by=excluded.updated_by,updated_at=now(),synced_at=now(),version=sales_delivery_lines.version+1
      WHERE sales_delivery_lines.content_hash<>excluded.content_hash RETURNING (xmax=0) inserted`,[tenant(),JSON.stringify(values),actor.userId]);
    return {inserted:written.filter((row:any)=>row.inserted).length,updated:written.filter((row:any)=>!row.inserted).length,unchanged:values.length-written.length};
  }

}
