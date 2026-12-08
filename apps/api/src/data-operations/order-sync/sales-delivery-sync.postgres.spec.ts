import { DataSource, type QueryRunner } from 'typeorm';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { ErpOrderSyncStaging1722920036000 } from '../../migrations/1722920036000-ErpOrderSyncStaging';
import { ErpSyncScaleAndOutbox1722920037000 } from '../../migrations/1722920037000-ErpSyncScaleAndOutbox';
import { SalesDeliveryProjection1796622180000 } from '../../migrations/1796622180000-SalesDeliveryProjection';
import { canonicalSalesDelivery, type SalesDeliverySource } from '../../integrations/sales-deliveries/sales-delivery.facts';
import type { CanonicalSalesDeliveryLine } from '@kdos/canonical-model';
import { SalesDeliverySyncApplication } from './sales-delivery-sync.application';
import { SalesDeliverySyncRepository } from './sales-delivery-sync.repository';
import { OrderSyncRepository } from './order-sync.repository';
import { FormalProjectionRepository } from './formal-projection.repository';
import { OrderSyncApplicationService } from './order-sync.application.service';
import type { SyncActor } from './order-sync.types';
import { SalesDeliveryQuery } from '../../modules/sales-deliveries/sales-delivery.query';
import { TableFilterRegistry } from '../../common/filtering/table-filter.registry';
import { TableFilterController } from '../../common/filtering/table-filter.controller';
import { FieldCandidateService } from '../../common/filtering/field-candidate.service';
import { TablePrintService } from '../../common/printing/table-print.service';
import type { TableFilterActor } from '../../common/filtering/table-filter.registry';
import ExcelJS from 'exceljs';
import { spawn } from 'node:child_process';
import { KDOS_SYSTEM_TASK_USER_ID } from '../../common/system-job-identity';

const socket = process.env.ABNORMAL_V51_TEST_PG_SOCKET;
(socket ? describe : describe.skip)('verified sales delivery commands on isolated PostgreSQL', () => {
  const schema = 'sales_delivery_'+randomUUID().replace(/-/g,''), user = randomUUID(), tenant = 'SALES_SYNTHETIC';
  const actor: SyncActor = {userId:user,displayName:'合成同步身份',requestId:'synthetic-sales',source:'SYSTEM'};
  let db: DataSource, app: SalesDeliverySyncApplication, sync: OrderSyncApplicationService, repository: OrderSyncRepository, gate: SalesDeliverySyncRepository;
  const oldTenant = process.env.KDOS_DEFAULT_TENANT_CODE;
  const reader = {read:jest.fn()}, notifications = {enqueueEvent:jest.fn(async()=>undefined)};
  const admin:TableFilterActor={tenantId:tenant,userId:user,permissions:['*'],isSystemAdmin:true};
  let queries:SalesDeliveryQuery,rowsApi:TableFilterController,excel:TablePrintService;
  const fact = (source:SalesDeliverySource='tplus-kainan', id='1', changes:Record<string,unknown>={}) => canonicalSalesDelivery(source, {
    source_table:source==='e10-main'?'SALES_DELIVERY_D':'SA_SaleDelivery_b',
    source_document_id:source==='e10-main'?'11111111-1111-4111-8111-111111111111':'100',
    source_line_id:source==='e10-main'?id.padStart(8,'0')+'-1111-4111-8111-111111111111':id,
    document_no:'合成销货单',document_on:'2026-12-01',shipping_on:null,customer_code:'C-SYN',customer_name:'合成客户',order_customer_code:'C-SYN',
    source_order_id:source==='e10-main'?'22222222-1111-4111-8111-111111111111':'200',
    source_order_line_id:source==='e10-main'?'33333333-1111-4111-8111-111111111111':'201',
    order_number:'SYN-ORDER',item_code:'SYN-ITEM',item_name:'合成品项',native_quantity:'1.12345678',business_code:source==='e10-main'?'24':'65',
    header_state:source==='e10-main'?'Y':'189',line_state:source==='e10-main'?'Y':null,settlement_state:source==='e10-main'?null:'428',
    order_link_verified:1,original_document_no:null,modified_at:'2026-12-01T10:00:00',...changes});
  const capture = (records:CanonicalSalesDeliveryLine[]) => ({records,sourceDigest:'a'.repeat(64),since:'2026-01-01',capturedAt:'2026-12-08T00:00:00Z',
    tableCounts:records.reduce<Record<string,number>>((result,row)=>{result[row.sourceTable]=(result[row.sourceTable]??0)+1;return result;},{})});
  beforeAll(async()=>{
    if (!socket || !socket.startsWith(path.resolve(__dirname,'../../../../../test/abnormal-v51')+path.sep) || !socket.endsWith('/pg_socket')) throw Error('Dedicated isolated socket required');
    process.env.KDOS_DEFAULT_TENANT_CODE=tenant;
    db = new DataSource({type:'postgres',host:socket,username:'postgres',database:'postgres',extra:{options:`-c search_path=${schema},public`}});
    await db.initialize(); await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE mps_order_allocations(tenant_id text,order_date date);CREATE TABLE extra_logistics_expenses(id uuid PRIMARY KEY,tenant_id text,sales_delivery_id uuid);CREATE TABLE users(id uuid PRIMARY KEY,tenant_id text,username text,enabled boolean DEFAULT true);CREATE TABLE roles(id uuid PRIMARY KEY);
      CREATE TABLE permissions(id uuid,role_id uuid,resource text,field_key text,"read" boolean,"create" boolean,copy boolean,"update" boolean,"delete" boolean,batch_print boolean,batch_update boolean,"import" boolean,"export" boolean,updated_by text);
      CREATE TABLE orders(order_date date,division text,customer text,source_active boolean);
      CREATE TABLE order_items(order_id uuid,production_quantity numeric,historical_inbound_quantity numeric,today_inbound_quantity numeric,unit_price numeric,active boolean);
      CREATE TABLE audit_logs(id uuid PRIMARY KEY DEFAULT uuidv7(),actor_id uuid,actor_name text,resource text,record_id text,action text,before_json jsonb,after_json jsonb,request_id text,source text CHECK(source IN('web','api','import')),created_by uuid,updated_by text);
    `);
    await db.query('INSERT INTO users(id,tenant_id) VALUES($1,$2)',[user,tenant]);
    await db.transaction(async manager=>{
      const runner={query:(sql:string,params?:unknown[])=>manager.query(sql,params)} as QueryRunner;
      for(const migration of [new ErpOrderSyncStaging1722920036000(),new ErpSyncScaleAndOutbox1722920037000(),new SalesDeliveryProjection1796622180000()]) await migration.up(runner);
    });
    repository=new OrderSyncRepository(db);gate=new SalesDeliverySyncRepository(db);
    sync=new OrderSyncApplicationService(repository,new FormalProjectionRepository(db),notifications as never);
    app=new SalesDeliverySyncApplication(reader as never,gate,sync,repository);
    const registry=new TableFilterRegistry();queries=new SalesDeliveryQuery(db,registry);queries.onModuleInit();
    rowsApi=new TableFilterController(new FieldCandidateService(db),registry,{listEnabled:async()=>[]} as never,db);
    excel=new TablePrintService(registry,db,{resolve:async()=>new Map()} as never);
  });
  beforeEach(async()=>{
    jest.restoreAllMocks();reader.read.mockReset();notifications.enqueueEvent.mockClear();
    await db.query('TRUNCATE erp_sync_sources,erp_staging_raw_records,audit_logs,mps_order_allocations CASCADE');
    await db.query("UPDATE erp_projection_consumers SET status='IDLE',last_event_created_at=NULL,last_event_id=NULL,lease_token=NULL,lease_expires_at=NULL,next_retry_at=NULL,retry_count=0,last_error=NULL");
  });
  afterAll(async()=>{if(oldTenant===undefined)delete process.env.KDOS_DEFAULT_TENANT_CODE;else process.env.KDOS_DEFAULT_TENANT_CODE=oldTenant;if(db?.isInitialized){await db.query(`DROP SCHEMA ${schema} CASCADE`);await db.destroy();}});

  it('preserves every source/physical line, exact signed quantities and unknown actual shipping dates',async()=>{
    for(const source of ['e10-main','tplus-kainan','tplus-kejia'] as const){
      const returning=source==='e10-main'?fact(source,'2',{source_table:'SALES_RETURN_D',business_code:'26',native_quantity:'2.00000001'}):fact(source,'2',{business_code:'66',native_quantity:'-2.00000001'});
      reader.read.mockResolvedValueOnce(capture([fact(source),returning]));expect((await app.refresh(source,actor)).projectionDrained).toBe(true);
    }
    const rows=await db.query('SELECT source_key,business_kind,quantity::text,native_quantity::text,shipping_on,source_status FROM sales_delivery_lines ORDER BY source_key,business_kind');
    expect(rows).toHaveLength(6);expect(rows.filter((row:any)=>row.business_kind==='RETURN').every((row:any)=>row.quantity==='-2.00000001')).toBe(true);
    expect(rows.filter((row:any)=>row.business_kind==='SALE').every((row:any)=>row.quantity==='1.12345678')).toBe(true);
    expect(rows.every((row:any)=>row.shipping_on===null&&row.source_status==='VALID')).toBe(true);
    expect((await db.query('SELECT count(*) count FROM erp_staging_raw_records WHERE quantity IS NOT NULL'))[0].count).toBe('0');
  });
  it('replays unchanged captures without new events/versions and updates the same stable identity on genuine changes',async()=>{
    reader.read.mockResolvedValue(capture([fact()]));await app.refresh('tplus-kainan',actor);
    const [before]=await db.query('SELECT id,version FROM sales_delivery_lines');
    await app.refresh('tplus-kainan',actor);expect(await db.query('SELECT id,version FROM sales_delivery_lines')).toEqual([before]);
    expect((await db.query('SELECT count(*) count FROM erp_change_events'))[0].count).toBe('1');
    reader.read.mockResolvedValue(capture([fact('tplus-kainan','1',{native_quantity:'3.12345678',header_state:'607'})]));await app.refresh('tplus-kainan',actor);
    expect((await db.query('SELECT id,version,quantity::text,source_status FROM sales_delivery_lines'))[0]).toEqual({...before,version:2,quantity:'3.12345678',source_status:'VOID'});
  });
  it('keeps the previous projection on failed verification, records FAILED and recovers through a fresh verified run',async()=>{
    reader.read.mockResolvedValueOnce(capture([fact()]));await app.refresh('tplus-kainan',actor);
    const [before]=await db.query('SELECT * FROM sales_delivery_lines');
    reader.read.mockRejectedValueOnce(Error('SALES_DELIVERY_SOURCE_CHANGED'));
    await expect(app.refresh('tplus-kainan',actor)).rejects.toThrow('SALES_DELIVERY_SOURCE_CHANGED');
    expect(await db.query('SELECT * FROM sales_delivery_lines')).toEqual([before]);
    expect((await repository.state('sales-delivery-tplus-kainan')).status).toBe('FAILED');
    expect(notifications.enqueueEvent).toHaveBeenCalledWith(tenant,expect.objectContaining({eventType:'erp.order_sync.failed'}));
    reader.read.mockResolvedValueOnce(capture([fact()]));await app.refresh('tplus-kainan',actor);
    expect((await repository.state('sales-delivery-tplus-kainan')).status).toBe('ACTIVE');
    expect(notifications.enqueueEvent).toHaveBeenCalledWith(tenant,expect.objectContaining({eventType:'erp.sync.recovered'}));
  });
  it('represents verified absence separately from void and restores the original row on reappearance',async()=>{
    reader.read.mockResolvedValueOnce(capture([fact()]));await app.refresh('tplus-kainan',actor);
    const [before]=await db.query('SELECT id FROM sales_delivery_lines');
    reader.read.mockResolvedValueOnce(capture([]));await app.refresh('tplus-kainan',actor);
    expect((await db.query('SELECT id,source_present,source_status,quantity::text FROM sales_delivery_lines'))[0]).toEqual({...before,source_present:false,source_status:'VALID',quantity:'1.12345678'});
    reader.read.mockResolvedValueOnce(capture([fact()]));await app.refresh('tplus-kainan',actor);
    expect((await db.query('SELECT id,source_present,version FROM sales_delivery_lines'))[0]).toEqual({...before,source_present:true,version:3});
  });
  it('isolates source gates and blocks projection during a capture without altering other accounts',async()=>{
    reader.read.mockResolvedValue(capture([fact('tplus-kejia')]));
    await gate.withSourceGate('tplus-kainan',async()=>{
      await expect(gate.withSourceGate('tplus-kainan',async()=>undefined)).rejects.toThrow('SALES_DELIVERY_ALREADY_RUNNING');
      await expect(app.refresh('tplus-kejia',actor)).resolves.toMatchObject({source:'tplus-kejia',projectionDrained:true});
    });
    expect(await db.query('SELECT DISTINCT source_key FROM sales_delivery_lines')).toEqual([{source_key:'tplus-kejia'}]);
  });
  it('retries a partially ingested failed capture through existing event identities before publishing any projection',async()=>{
    const records=Array.from({length:1001},(_,index)=>fact('tplus-kainan',String(index+1)));
    reader.read.mockResolvedValue(capture(records));const original=sync.commit.bind(sync);let commits=0;
    const spy=jest.spyOn(sync,'commit').mockImplementation((input,who)=>++commits===2?Promise.reject(Error('synthetic batch failure')):original(input,who));
    await expect(app.refresh('tplus-kainan',actor)).rejects.toThrow('SALES_DELIVERY_SYNC_FAILED');
    expect(await db.query('SELECT id FROM sales_delivery_lines')).toEqual([]);
    expect((await db.query('SELECT count(*) count FROM erp_change_events'))[0].count).toBe('1000');spy.mockRestore();
    expect((await app.refresh('tplus-kainan',actor)).projectionDrained).toBe(true);
    expect((await db.query('SELECT count(*) count,count(DISTINCT source_line_id) identities FROM sales_delivery_lines'))[0]).toEqual({count:'1001',identities:'1001'});
    expect((await db.query('SELECT count(*) count FROM erp_change_events'))[0].count).toBe('1001');
  });
  it('rejects forged canonical status or mixed sources before mutating the staging layer',async()=>{
    reader.read.mockResolvedValueOnce(capture([{...fact('tplus-kainan','1',{header_state:'181'}),sourceStatus:'VALID'}]));
    await expect(app.refresh('tplus-kainan',actor)).rejects.toThrow('SALES_DELIVERY_CANONICAL_MISMATCH');
    reader.read.mockResolvedValueOnce(capture([fact('tplus-kejia')]));
    await expect(app.refresh('tplus-kainan',actor)).rejects.toThrow('SALES_DELIVERY_CAPTURE_INVALID');
    expect(await db.query('SELECT id FROM erp_staging_raw_records')).toEqual([]);expect(await db.query('SELECT id FROM sales_delivery_lines')).toEqual([]);
  });
  it('records an interrupted run as failed and starts a complete capture instead of reusing its cursors',async()=>{
    const started=await sync.start({sourceKey:'sales-delivery-tplus-kainan',sourceSystem:'T+',sourceDatabase:'UFTData741219_000012',sourceAccountName:'合成账套',
      runType:'COMPENSATION',fieldMapping:{businessDate:'documentOn',modifiedAt:'modifiedAt',primaryKey:'sourceLineId'}},actor);
    reader.read.mockResolvedValueOnce(capture([fact()]));const result=await app.refresh('tplus-kainan',actor);
    expect(result.runId).not.toBe(started.run.id);
    expect((await db.query('SELECT status,error_message FROM erp_sync_runs WHERE id=$1',[started.run.id]))[0]).toEqual({status:'FAILED',error_message:'SALES_DELIVERY_INTERRUPTED_CAPTURE'});
  });
  it('keeps old consumers unfiltered and prevents one failed account from consuming the other account events',async()=>{
    const old=await db.query("SELECT consumer_key,source_filter,enabled FROM erp_projection_consumers WHERE consumer_key='sales-orders-v1'");
    expect(old).toEqual([{consumer_key:'sales-orders-v1',source_filter:null,enabled:false}]);
    reader.read.mockResolvedValueOnce(capture([fact('tplus-kejia')]));await app.refresh('tplus-kejia',actor);
    const own=await repository.claimProjectionBatch('sales-deliveries-tplus-kainan-v1',actor);expect(own.records).toEqual([]);
    const original=await db.query("SELECT consumer_key,source_filter,enabled FROM erp_projection_consumers WHERE consumer_key='sales-orders-v1'");expect(original).toEqual(old);
  });
  it('reports never verified, projecting, ready, failed and stale states without turning retained records into zero',async()=>{
    expect((await queries.availability(admin)).sources.every(row=>row.state==='UNVERIFIED')).toBe(true);
    reader.read.mockResolvedValue(capture([fact()]));const original=sync.projectFormalBatch.bind(sync);
    const spy=jest.spyOn(sync,'projectFormalBatch').mockResolvedValueOnce({consumerKey:'sales-deliveries-tplus-kainan-v1',processed:0,drained:true});
    await app.refresh('tplus-kainan',actor);spy.mockRestore();
    expect((await queries.availability(admin)).sources.find(row=>row.source==='tplus-kainan')?.state).toBe('PROJECTING');
    await original('sales-deliveries-tplus-kainan-v1',actor);
    expect((await queries.availability(admin)).sources.find(row=>row.source==='tplus-kainan')?.state).toBe('READY');
    await db.query("UPDATE erp_sync_runs SET completed_at=now()-interval '37 hours' WHERE status='COMPLETED'");
    expect((await queries.availability(admin)).sources.find(row=>row.source==='tplus-kainan')?.state).toBe('STALE');
    reader.read.mockRejectedValueOnce(Error('SALES_DELIVERY_SOURCE_CHANGED'));await expect(app.refresh('tplus-kainan',actor)).rejects.toThrow();
    expect((await queries.availability(admin)).sources.find(row=>row.source==='tplus-kainan')?.state).toBe('FAILED');
    expect((await db.query('SELECT count(*) count FROM sales_delivery_lines'))[0].count).toBe('1');
  });
  it('serves the actual table API with tenant, action, field, filter and scoped export intersection',async()=>{
    for(const source of ['tplus-kainan','tplus-kejia'] as const){reader.read.mockResolvedValueOnce(capture([fact(source)]));await app.refresh(source,actor);}
    const visible=['sourceAccount','documentNo','quantity','sourceStatus','documentOn','shippingOn'];
    const limited:TableFilterActor={tenantId:tenant,userId:user,permissions:['sales-delivery-lines:*:read','sales-delivery-lines:*:export',...visible.map(key=>'sales-delivery-lines:'+key+':read')],
      tableDataScopes:[{resource:'sales-delivery-lines',scope:'ALL',actions:['read']},{resource:'sales-delivery-lines',scope:'CUSTOM',actions:['export'],rules:[{fieldKey:'sourceAccount',operator:'EQ',value:'tplus-kejia'}]}]};
    const request=(who:TableFilterActor)=>({user:{...who,sub:who.userId},requestId:'synthetic-sales-api'}) as never;
    const result=await rowsApi.rows({resource:'sales-delivery-lines'},request(limited));expect(result.rows).toHaveLength(2);expect(result.rows[0].documentOn).toBe('2026-12-01');expect(result.rows[0].shippingOn).toBeNull();
    expect(result.rows[0]).not.toHaveProperty('customerName');expect(result.rows[0]).not.toHaveProperty('source_line_id');
    const scoped=await rowsApi.rows({resource:'sales-delivery-lines',filterGroup:JSON.stringify({logic:'AND',rules:[{field:'sourceAccount',operator:'eq',value:'tplus-kainan'}]})},request(limited));
    expect(scoped.rows).toHaveLength(1);expect(scoped.rows[0].sourceAccount).toBe('tplus-kainan');
    await expect(rowsApi.rows({resource:'sales-delivery-lines'},request({...limited,permissions:[]}))).rejects.toThrow('权限');
    await expect(rowsApi.rows({resource:'sales-delivery-lines',sortField:'customerName'},request(limited))).rejects.toThrow('权限');
    expect((await rowsApi.rows({resource:'sales-delivery-lines'},request({...admin,tenantId:'OTHER_TENANT'}))).rows).toEqual([]);
    const buffer=await excel.exportXlsx('sales-delivery-lines',{columnKeys:visible,rangeType:'FILTERED'},limited),workbook=new ExcelJS.Workbook();await workbook.xlsx.load(buffer as never);
    const sheet=workbook.worksheets[0]!;expect(sheet.rowCount).toBe(2);expect(sheet.getRow(2).values).toEqual(expect.arrayContaining(['T+科加智能','合成销货单','1.12345678','有效']));
    expect(JSON.stringify(sheet.getSheetValues())).not.toContain(user);
    await expect(excel.exportXlsx('sales-delivery-lines',{columnKeys:visible}, {...limited,permissions:limited.permissions.filter(p=>!p.endsWith(':export'))})).rejects.toThrow('权限');
  });
  it('enforces non-owner RLS through the read model and rejects a cross-tenant staging foreign key',async()=>{
    reader.read.mockResolvedValueOnce(capture([fact()]));await app.refresh('tplus-kainan',actor);
    const [otherRaw]=await db.query(`INSERT INTO erp_staging_raw_records SELECT(jsonb_populate_record(NULL::erp_staging_raw_records,to_jsonb(raw)||jsonb_build_object('id',uuidv7(),'tenant_id','OTHER_TENANT'))).* FROM erp_staging_raw_records raw LIMIT 1 RETURNING id`);
    await db.query(`INSERT INTO sales_delivery_lines SELECT(jsonb_populate_record(NULL::sales_delivery_lines,to_jsonb(line)||jsonb_build_object('id',uuidv7(),'tenant_id','OTHER_TENANT','staging_record_id',$1::text))).* FROM sales_delivery_lines line LIMIT 1`,[otherRaw.id]);
    await expect(db.query(`INSERT INTO sales_delivery_lines SELECT(jsonb_populate_record(NULL::sales_delivery_lines,to_jsonb(line)||jsonb_build_object('id',uuidv7(),'tenant_id','BAD_REFERENCE'))).* FROM sales_delivery_lines line LIMIT 1`)).rejects.toMatchObject({driverError:{code:'23503'}});
    const role='sales_rls_'+randomUUID().replace(/-/g,'');await db.query(`CREATE ROLE ${role} NOLOGIN;GRANT USAGE ON SCHEMA ${schema} TO ${role};GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${role}`);
    try{
      await db.transaction(async manager=>{
        await manager.query(`SET LOCAL ROLE ${role}`);await manager.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
        expect((await manager.query('SELECT tenant_id FROM sales_delivery_read_model')).map((row:any)=>row.tenant_id)).toEqual([tenant]);
        await manager.query("SELECT set_config('app.tenant_id',$1,true)",['OTHER_TENANT']);
        expect((await manager.query('SELECT tenant_id FROM sales_delivery_read_model')).map((row:any)=>row.tenant_id)).toEqual(['OTHER_TENANT']);
      });
    }finally{await db.query(`DROP OWNED BY ${role};DROP ROLE ${role}`);}
  });
  it('widens verified history for actual selectable old orders and keeps foreign-tenant dates outside the range',async()=>{
    await db.query("INSERT INTO mps_order_allocations VALUES($1,'2025-11-03'),('OTHER_TENANT','2001-01-01')",[tenant]);
    reader.read.mockImplementation(async(_source,since)=>({...capture([fact('tplus-kainan','1',{document_on:'2025-11-05'})]),since}));
    const result=await app.refresh('tplus-kainan',actor);expect(result.since).toBe('2025-11-03');expect(result.requestedSince).toBe('2026-01-01');expect(reader.read).toHaveBeenCalledWith('tplus-kainan','2025-11-03');
    expect((await db.query('SELECT document_on::text date FROM sales_delivery_lines'))[0].date).toBe('2025-11-05');
  });
  it('runs the real compiled projection CLI with the retained non-login identity and rejects an enabled substitution',async()=>{
    await db.query("INSERT INTO users(id,tenant_id,username,enabled) VALUES($1,$2,'__kdos_system__',false)",[KDOS_SYSTEM_TASK_USER_ID,tenant]);
    const run=()=>new Promise<{code:number|null;stdout:string;stderr:string}>((resolve,reject)=>{
      const child=spawn(process.execPath,[path.resolve(__dirname,'../../../dist/sales-delivery-sync-cli.js'),'PROJECT','ALL'],{
        cwd:path.resolve(__dirname,'../../..'),env:{...process.env,DATABASE_HOST:socket,DATABASE_PORT:'5432',DATABASE_USER:'postgres',DATABASE_PASSWORD:'',DATABASE_NAME:'postgres',
          PGOPTIONS:`-c search_path=${schema},public`,KDOS_DEFAULT_TENANT_CODE:tenant,KDOS_SALES_DELIVERY_TENANT_ID:tenant},stdio:['ignore','pipe','pipe']});
      let stdout='',stderr='';const timer=setTimeout(()=>child.kill('SIGKILL'),20000);child.stdout.on('data',chunk=>{stdout+=chunk;});child.stderr.on('data',chunk=>{stderr+=chunk;});
      child.on('error',reject);child.on('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
    });
    const succeeded=await run();expect(succeeded.stderr).toBe('');expect(succeeded.code).toBe(0);
    const result=JSON.parse(succeeded.stdout.trim().split('\n').at(-1)!);expect(result).toMatchObject({mode:'PROJECT',failed:false});expect(result.results).toHaveLength(3);expect(result.results.every((source:any)=>source.projectionDrained&&source.projected===0)).toBe(true);
    await db.query('UPDATE users SET enabled=true WHERE id=$1',[KDOS_SYSTEM_TASK_USER_ID]);const before=await db.query('SELECT consumer_key,version FROM erp_projection_consumers ORDER BY consumer_key');
    const denied=await run();expect(denied.code).toBe(1);expect(denied.stderr).toContain('SYSTEM_JOB_IDENTITY_INVALID');expect(await db.query('SELECT consumer_key,version FROM erp_projection_consumers ORDER BY consumer_key')).toEqual(before);
  });
});
