import { DataSource, type QueryRunner } from 'typeorm';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ErpOrderSyncStaging1722920036000 } from '../../migrations/1722920036000-ErpOrderSyncStaging';
import { ErpSyncScaleAndOutbox1722920037000 } from '../../migrations/1722920037000-ErpSyncScaleAndOutbox';
import { E10InboundPrecision1796760300000 } from '../../migrations/1796760300000-E10InboundPrecision';
import { OrderSyncRepository } from './order-sync.repository';
import { FormalProjectionRepository } from './formal-projection.repository';
import { OrderSyncApplicationService } from './order-sync.application.service';
import type { RawStagingRecord, SyncActor } from './order-sync.types';

const socket=process.env.ABNORMAL_V51_TEST_PG_SOCKET;
(socket?describe:describe.skip)('E10 inbound real staging/event/projection on isolated PostgreSQL',()=>{
  const schema='e10_inbound_'+randomUUID().replace(/-/g,''),tenant='E10_SYNTHETIC';
  const actor:SyncActor={userId:randomUUID(),displayName:'synthetic',requestId:'e10-test',source:'API'};
  const oldTenant=process.env.KDOS_DEFAULT_TENANT_CODE;
  let db:DataSource,repository:OrderSyncRepository,projection:FormalProjectionRepository,app:OrderSyncApplicationService;
  const row=(changes:Partial<RawStagingRecord>={}):RawStagingRecord=>({sourceSystem:'E10',sourceDatabase:'SYNTHETIC_E10',sourceTable:'MO_RECEIPT_D',sourceId:'11111111-1111-4111-8111-111111111111',recordType:'INBOUND_LINE',sourceOrderId:'order-1',orderNumber:'SYN-ORDER',businessDate:'2026-01-01',modifiedAt:'2026-12-09T10:00:00.000000',itemCode:'SYN-ITEM',quantity:'1.123456',statusCode:'Y',orderLinkStable:true,isCancelled:false,contentHash:'first',rawPayload:{document_number:'SYN-RECEIPT',unit:'件',line_number:1,coverage_start:'2026-01-01',source_order_date:'2026-01-01'},...changes});
  const start=async(key='e10-main',system='E10',database='SYNTHETIC_E10')=>app.start({sourceKey:key,sourceSystem:system,sourceDatabase:database,sourceAccountName:key,fieldMapping:{businessDate:'DOC_DATE',modifiedAt:'LastModifiedDate',primaryKey:'ID'},runType:'INCREMENTAL',scanUpperBound:'2026-12-09T11:00:00+08:00'},actor);
  const commit=async(records:RawStagingRecord[],key='e10-main',state:Record<string,unknown>={complete:true,snapshotAt:'2026-12-09T11:00:00'})=>{
    const {run}=await start(key,records[0]?.sourceSystem??'E10',records[0]?.sourceDatabase??'SYNTHETIC_E10');
    const input={sourceKey:key,runId:run.id,phase:'INITIALIZATION' as const,stream:'e10_inbound_bootstrap',sourceTable:records[0]?.sourceTable??'MO_RECEIPT_D',batchNumber:1,idempotencyKey:randomUUID(),batchFull:false,durationMs:1,records,cursorAfter:state};
    const result=await app.commit(input,actor);await app.complete(run.id,key,{},actor);return {result,input};
  };
  const project=()=>app.projectFormalBatch('finished-goods-inbound-v1',actor);
  beforeAll(async()=>{
    if(!socket?.startsWith(path.resolve(__dirname,'../../../../../test/abnormal-v51')+path.sep)||!socket.endsWith('/pg_socket'))throw Error('Dedicated isolated socket required');
    process.env.KDOS_DEFAULT_TENANT_CODE=tenant;
    db=new DataSource({type:'postgres',host:socket,username:'postgres',database:'postgres',extra:{options:`-c search_path=${schema},public`}});await db.initialize();await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE roles(id uuid PRIMARY KEY);
      CREATE TABLE permissions(id uuid,role_id uuid,resource text,field_key text,"read" boolean,"create" boolean,copy boolean,"update" boolean,"delete" boolean,batch_print boolean,batch_update boolean,"import" boolean,"export" boolean,updated_by text);
      CREATE TABLE orders(order_date date,division text,customer text,source_active boolean);
      CREATE TABLE order_items(order_id uuid,production_quantity numeric,historical_inbound_quantity numeric,today_inbound_quantity numeric,unit_price numeric,active boolean);
      CREATE TABLE audit_logs(actor_id uuid,actor_name text,resource text,record_id text,action text,before_json jsonb,after_json jsonb,request_id text,source text,created_by uuid,updated_by text);
      CREATE TABLE finished_goods_inbound(id uuid PRIMARY KEY DEFAULT uuidv7(),source_system text,source_database text,source_key text,
        category_number text,sales_order_number text,document_full_name text,document_date date,inbound_date date,document_number text,business_type text,
        warehouse_code text,warehouse text,inbound_category text,inventory_code text,inventory_name text,relation_info text,received_quantity numeric(18,4),category text,
        created_by uuid,updated_by text,version integer DEFAULT 1,updated_at timestamptz DEFAULT now(),unit text,work_order_number text,line_number integer,remark text);
      CREATE UNIQUE INDEX inbound_origin ON finished_goods_inbound(source_system,source_database,source_key) WHERE source_key IS NOT NULL;`);
    const runner={query:(sql:string,params?:unknown[])=>db.query(sql,params)} as QueryRunner;
    await new ErpOrderSyncStaging1722920036000().up(runner);await new ErpSyncScaleAndOutbox1722920037000().up(runner);
    await db.query('ALTER TABLE erp_projection_consumers ADD COLUMN source_filter jsonb;CREATE UNIQUE INDEX synthetic_raw_tenant_id ON erp_staging_raw_records(tenant_id,id)');
    await new E10InboundPrecision1796760300000().up(runner);
    repository=new OrderSyncRepository(db);projection=new FormalProjectionRepository(db);app=new OrderSyncApplicationService(repository,projection,{enqueueEvent:async()=>undefined} as never);
  });
  beforeEach(async()=>{
    await db.query('TRUNCATE finished_goods_inbound,erp_sync_sources,erp_staging_raw_records,audit_logs CASCADE');
    await db.query('DELETE FROM erp_projection_consumers WHERE tenant_id=$1',[tenant]);
    await app.configureProjection('finished-goods-inbound-v1',{targetResource:'finished_goods_inbound',recordTypes:['INBOUND_LINE'],enabled:true},actor);
  });
  afterAll(async()=>{if(db?.isInitialized){await db.query(`DROP SCHEMA ${schema} CASCADE`);await db.destroy();}if(oldTenant===undefined)delete process.env.KDOS_DEFAULT_TENANT_CODE;else process.env.KDOS_DEFAULT_TENANT_CODE=oldTenant;});
  it('persists exact quantity and tenant lineage, acknowledges repeated batches without new events or IDs',async()=>{
    const {input}=await commit([row()]);expect((await app.commit(input,actor)).repeated).toBe(true);
    expect((await project()).processed).toBe(1);
    const [first]=await db.query('SELECT id,version,received_quantity::text,tenant_id,staging_record_id FROM finished_goods_inbound');
    expect(first).toMatchObject({received_quantity:'1.123456',tenant_id:tenant});expect(first.staging_record_id).toBeTruthy();expect(first.id[14]).toBe('7');
    await commit([row()]);expect((await project()).processed).toBe(0);expect(await db.query('SELECT id,version,received_quantity::text,tenant_id,staging_record_id FROM finished_goods_inbound')).toEqual([first]);
    expect((await db.query('SELECT count(*) n FROM erp_change_events'))[0].n).toBe('1');
    expect(await app.e10InboundCheckpoints()).toMatchObject({e10_inbound_bootstrap:{complete:true}});
  });
  it('updates signed returns, withdrawal and deletion on the same permanent identity and restores a reappearing source',async()=>{
    await commit([row()]);await project();const [first]=await db.query('SELECT id FROM finished_goods_inbound');
    for(const changes of [{quantity:'-2.250001',contentHash:'return'}, {statusCode:'UNVERIFIED',contentHash:'withdraw'},
      {sourceActive:false,isCancelled:true,rawPayload:{source_present:false},contentHash:'deleted'}, {quantity:'3.000001',contentHash:'restored'}]){
      await commit([row(changes)]);await project();const [actual]=await db.query('SELECT id,received_quantity::text FROM finished_goods_inbound');
      expect(actual.id).toBe(first.id);expect(actual.received_quantity).toBe(changes.contentHash==='return'?'-2.250001':changes.contentHash==='restored'?'3.000001':'0.000000');
    }
    expect((await db.query('SELECT source_active FROM erp_staging_raw_records'))[0].source_active).toBe(true);
  });
  it('retains and can reconcile unlinked/invalid source evidence without promoting its quantity',async()=>{
    await commit([row({orderNumber:null,sourceOrderId:null,orderLinkStable:false,statusCode:'UNVERIFIED',rawPayload:{candidate_order_count:2},contentHash:'ambiguous'})]);await project();
    expect((await db.query('SELECT received_quantity::text,sales_order_number FROM finished_goods_inbound'))[0]).toEqual({received_quantity:'0.000000',sales_order_number:null});
    const page=await app.e10InboundReconciliationPage('');expect(page).toHaveLength(1);expect(page[0].rawPayload).toEqual({candidate_order_count:2});
    await expect(Promise.resolve().then(()=>app.e10InboundReconciliationPage('invalid'))).rejects.toThrow('核对游标无效');
  });
  it('isolates three ERP accounts even when source ID/order/product collide',async()=>{
    await commit([row()]);await commit([row({sourceSystem:'T+',sourceDatabase:'SYN_KAINAN',sourceTable:'ST_RDRecord_b',sourceActive:undefined,quantity:'4',statusCode:'189'})],'tplus-kainan');
    await commit([row({sourceSystem:'T+',sourceDatabase:'SYN_KEJIA',sourceTable:'ST_RDRecord_b',sourceActive:undefined,quantity:'5',statusCode:'189'})],'tplus-kejia');
    expect((await project()).processed).toBe(3);expect(await db.query('SELECT source_database,received_quantity::text FROM finished_goods_inbound ORDER BY source_database')).toEqual(expect.arrayContaining([
      {source_database:'SYNTHETIC_E10',received_quantity:'1.123456'},{source_database:'SYN_KAINAN',received_quantity:'4.000000'},{source_database:'SYN_KEJIA',received_quantity:'5.000000'}]));
    expect(await app.e10InboundReconciliationPage('')).toHaveLength(1);
  });
  it('rejects cross-source batches atomically and leaves watermark and reliable data intact after failure',async()=>{
    await commit([row()]);const before=await repository.state('e10-main');const {run}=await start();
    await expect(app.commit({sourceKey:'e10-main',runId:run.id,phase:'INCREMENTAL',stream:'inbound_detail',sourceTable:'MO_RECEIPT_D',batchNumber:1,idempotencyKey:randomUUID(),batchFull:false,durationMs:1,scanUpperBound:'2026-12-10T00:00:00+08:00',records:[row({sourceDatabase:'WRONG'})]},actor)).rejects.toThrow('来源身份');
    await app.fail(run.id,'e10-main','synthetic failure',0,actor);
    expect((await repository.state('e10-main')).cursors).toEqual(before.cursors);
    expect((await db.query('SELECT count(*) n FROM erp_staging_raw_records'))[0].n).toBe('1');
  });
  it('rejects a formal E10 identity owned by another tenant',async()=>{
    await commit([row()]);await project();
    await expect(db.query("UPDATE finished_goods_inbound SET received_quantity=999")).rejects.toThrow('projection commands only');
    await expect(db.query('DELETE FROM finished_goods_inbound')).rejects.toThrow('projection commands only');
    process.env.KDOS_DEFAULT_TENANT_CODE='OTHER';
    try{
      await app.configureProjection('finished-goods-inbound-v1',{targetResource:'finished_goods_inbound',recordTypes:['INBOUND_LINE'],enabled:true},actor);
      await commit([row({contentHash:'other',quantity:'2'})]);await expect(project()).rejects.toThrow('其他租户');
    }finally{process.env.KDOS_DEFAULT_TENANT_CODE=tenant;}
    expect((await db.query('SELECT tenant_id,received_quantity::text FROM finished_goods_inbound'))[0]).toEqual({tenant_id:tenant,received_quantity:'1.123456'});
  });
});
