import type { MigrationInterface, QueryRunner } from 'typeorm';
/** Additive sales-document projection; no change to existing ERP consumers. */
export class SalesDeliveryProjection1796622180000 implements MigrationInterface {
  name='SalesDeliveryProjection1796622180000';
  async up(r:QueryRunner){await r.query(`
    ALTER TABLE erp_projection_consumers ADD COLUMN source_filter jsonb;
    CREATE INDEX ix_sales_delivery_event_source_cursor ON erp_change_events(tenant_id,source_system,source_database,created_at,id) WHERE record_type='SALES_DELIVERY_LINE';
    CREATE UNIQUE INDEX uq_erp_staging_raw_tenant_id ON erp_staging_raw_records(tenant_id,id);
    CREATE TABLE sales_delivery_lines(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,
      staging_record_id uuid NOT NULL,source_key varchar(40) NOT NULL,
      source_system varchar(20) NOT NULL,source_database varchar(100) NOT NULL,source_table varchar(80) NOT NULL,
      source_document_id varchar(100) NOT NULL,source_line_id varchar(100) NOT NULL,line_number varchar(80),document_no varchar(256) NOT NULL,
      business_kind varchar(10) NOT NULL CHECK(business_kind IN('SALE','RETURN','UNKNOWN')),business_code varchar(30) NOT NULL,
      customer_code varchar(256),customer_name varchar(500),order_customer_code varchar(256),source_order_id varchar(100),source_order_line_id varchar(100),order_number varchar(256),
      item_code varchar(256),item_name varchar(1000),native_quantity numeric,quantity numeric,document_on date NOT NULL,shipping_on date,
      source_modified_at timestamptz,source_status varchar(10) NOT NULL CHECK(source_status IN('VALID','DRAFT','VOID','STOPPED','UNKNOWN')),
      source_present boolean NOT NULL,order_link_verified boolean NOT NULL,original_document_no varchar(256),
      header_state varchar(30),line_state varchar(30),settlement_state varchar(30),content_hash varchar(64) NOT NULL,
      created_by uuid REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),updated_by varchar NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),
      synced_at timestamptz NOT NULL DEFAULT now(),version integer NOT NULL DEFAULT 1 CHECK(version>0),
      UNIQUE(tenant_id,id),UNIQUE(tenant_id,source_system,source_database,source_table,source_line_id),
      FOREIGN KEY(tenant_id,staging_record_id) REFERENCES erp_staging_raw_records(tenant_id,id));
    CREATE INDEX ix_sales_delivery_reference ON sales_delivery_lines(tenant_id,order_customer_code,order_number,item_code,document_on DESC,id) WHERE source_present AND source_status='VALID' AND order_link_verified;
    CREATE INDEX ix_sales_delivery_document ON sales_delivery_lines(tenant_id,document_no,item_code,order_number,document_on);
    CREATE INDEX ix_sales_delivery_source ON sales_delivery_lines(tenant_id,source_key,document_on,id);
    ALTER TABLE sales_delivery_lines ENABLE ROW LEVEL SECURITY;ALTER TABLE sales_delivery_lines FORCE ROW LEVEL SECURITY;
    CREATE POLICY tenant_isolation ON sales_delivery_lines USING(tenant_id=current_setting('app.tenant_id',true)) WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
    INSERT INTO erp_projection_consumers(tenant_id,consumer_key,target_resource,record_types,enabled,batch_size,updated_by,source_filter)
      SELECT DISTINCT users.tenant_id,'sales-deliveries-'||source.key||'-v1','sales-delivery-lines',ARRAY['SALES_DELIVERY_LINE']::varchar[],true,1000,'sales-delivery-initialization',jsonb_build_object('sourceSystem',source.system,'sourceDatabase',source.database)
      FROM users CROSS JOIN(VALUES('e10-main','E10','E10_6.0.0.1.NEW.CHS'),('tplus-kainan','T+','UFTData741219_000012'),('tplus-kejia','T+','UFTData418971_000003')) AS source(key,system,database)
      WHERE users.tenant_id IS NOT NULL AND btrim(users.tenant_id)<>'' ON CONFLICT(tenant_id,consumer_key) DO NOTHING;
    CREATE VIEW sales_delivery_source_health WITH(security_invoker=true) AS
      SELECT c.tenant_id,source.key source_key,source.system source_system,source.database source_database,
        verified.completed_at last_verified_at,verified.metrics->>'since' since,
        CASE WHEN s.status='FAILED' THEN 'FAILED'
          WHEN verified.id IS NULL OR s.last_sync_at IS NULL
            OR c.source_filter IS DISTINCT FROM jsonb_build_object('sourceSystem',source.system,'sourceDatabase',source.database) THEN 'UNVERIFIED'
          WHEN EXISTS(SELECT 1 FROM erp_sync_runs running WHERE running.tenant_id=c.tenant_id AND running.source_id=s.id AND running.status='RUNNING') THEN 'SYNCING'
          WHEN NOT c.enabled OR c.status<>'IDLE' OR c.lease_token IS NOT NULL OR EXISTS(
            SELECT 1 FROM erp_change_events e WHERE e.tenant_id=c.tenant_id AND e.record_type='SALES_DELIVERY_LINE'
              AND e.source_system=source.system AND e.source_database=source.database
              AND (e.created_at>COALESCE(c.last_event_created_at,'epoch'::timestamptz)
                OR e.created_at=COALESCE(c.last_event_created_at,'epoch'::timestamptz) AND e.id>COALESCE(c.last_event_id,'00000000-0000-0000-0000-000000000000'::uuid))) THEN 'PROJECTING'
          WHEN verified.completed_at<now()-interval '36 hours' THEN 'STALE' ELSE 'READY' END state
      FROM erp_projection_consumers c
      JOIN(VALUES('e10-main','E10','E10_6.0.0.1.NEW.CHS'),('tplus-kainan','T+','UFTData741219_000012'),('tplus-kejia','T+','UFTData418971_000003')) AS source(key,system,database)
        ON c.consumer_key='sales-deliveries-'||source.key||'-v1'
      LEFT JOIN erp_sync_sources s ON s.tenant_id=c.tenant_id AND s.source_key='sales-delivery-'||source.key
      LEFT JOIN LATERAL(SELECT run.id,run.completed_at,run.metrics FROM erp_sync_runs run
        WHERE run.tenant_id=c.tenant_id AND run.source_id=s.id AND run.status='COMPLETED' AND run.metrics->>'verified'='true'
        ORDER BY run.completed_at DESC,run.id DESC LIMIT 1) verified ON true;
    CREATE VIEW sales_delivery_read_model WITH(security_invoker=true) AS
      WITH health AS MATERIALIZED(SELECT * FROM sales_delivery_source_health)
      SELECT line.*,COALESCE(health.state,'UNVERIFIED') sync_state,health.last_verified_at
      FROM sales_delivery_lines line LEFT JOIN health ON health.tenant_id=line.tenant_id AND health.source_key=line.source_key;
    ALTER TABLE extra_logistics_expenses ADD COLUMN sales_delivery_label text,ADD COLUMN sales_delivery_snapshot jsonb;
    ALTER TABLE extra_logistics_expenses ADD CONSTRAINT fk_extra_logistics_sales_delivery FOREIGN KEY(tenant_id,sales_delivery_id) REFERENCES sales_delivery_lines(tenant_id,id);
  `);}
  async down(){throw Error('保留真实销货与退货来源、历史关联和同步游标；仅回退应用，不删除投影。');}
}
