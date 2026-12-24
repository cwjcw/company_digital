import { randomUUID } from 'node:crypto';
import { env as runtimeEnv } from 'node:process';
import { DataSource } from 'typeorm';
import { RdBomMasterIndex1722920127000 } from '../../migrations/1722920127000-RdBomMasterIndex';
import { RdTplusBomIndex1722920135000 } from '../../migrations/1722920135000-RdTplusBomIndex';
import { RdAllocationBomTracking1722920138000 } from '../../migrations/1722920138000-RdAllocationBomTracking';
import { RdExpectedBomDate1722920140000 } from '../../migrations/1722920140000-RdExpectedBomDate';
import { RdExpectedBomBulkMaintenance1796180752904 } from '../../migrations/1796180752904-RdExpectedBomBulkMaintenance';
import { RdPmcRequiredBomDate1796760000000 } from '../../migrations/1796760000000-RdPmcRequiredBomDate';
import { RdAllocationBomService, allocationBomGate } from './rd-allocation-bom.service';
import { RdOrderBomReportQueryService } from './rd-order-bom-report.query.service';
import { UnifiedBomQueryService } from './unified-bom.query.service';
import { allocationBomWaiting } from './rd-allocation-bom-state';
import { TableFilterRegistry } from '../../common/filtering/table-filter.registry';
import { TableFilterController } from '../../common/filtering/table-filter.controller';
import ExcelJS from 'exceljs';
import {tablePermissionFieldsFor} from '@kdos/contracts';
import {FieldCandidateService} from '../../common/filtering/field-candidate.service';
import {TablePrintService} from '../../common/printing/table-print.service';
import { createUnifiedBomMatcher } from './unified-bom.matcher';
const socket=process.env.RD_BOM_INDEX_TEST_SOCKET;
(socket?describe:describe.skip)('Allocation BOM isolated PG18 migration, observation and recovery',()=>{
 let db:DataSource,service:RdAllocationBomService,day:string;
 const tenant='TEST',division=randomUUID(),gen=randomUUID(),historical=randomUUID(),unknown=randomUUID(),late=randomUUID();
 const state=async(id:string)=>(await db.query('SELECT *,allocation_date::text allocation_date,rd_expected_date::text rd_expected_date,pmc_required_date::text pmc_required_date,latest_completed_date::text latest_completed_date FROM rd_allocation_bom_state WHERE tenant_id=$1 AND allocation_id=$2',[tenant,id]))[0];
 const history=async(id:string)=>db.query('SELECT * FROM rd_allocation_bom_history WHERE tenant_id=$1 AND allocation_id=$2 ORDER BY state_version',[tenant,id]);
 const ready=async()=>{await db.query("UPDATE rd_allocation_bom_state SET last_attempt_at=NULL WHERE tenant_id=$1",[tenant]);};
 const process=async()=>{await ready();return service.drain(tenant);};
 const add=async(code:string,assigned=true)=>{
  const id=randomUUID();await db.query(`INSERT INTO mps_order_allocations(id,tenant_id,division_id,order_number,item_code,order_date,order_status) VALUES($1,$2,$3,'SAME-ORDER',$4,'2026-11-20','已审核')`,[id,tenant,assigned?division:null,code]);return id;
 };
 const valid=async(source:string,code:string,on=true)=>{
  if(source==='e10-main'){
   await db.query('DELETE FROM rd_bom_master_heads WHERE tenant_id=$1 AND item_code=$2',[tenant,code]);
   if(on)await db.query(`INSERT INTO rd_bom_master_heads(tenant_id,generation_id,source_bom_id,item_id,item_code,approve_status,approve_date) VALUES($1,$2,$3,$4,$5,'Y','2026-11-22')`,[tenant,gen,randomUUID(),randomUUID(),code]);
   await db.query("UPDATE rd_bom_sync_state SET last_status='SUCCESS',last_success_at=now() WHERE tenant_id=$1",[tenant]);
  }else{
   await db.query('DELETE FROM rd_tplus_bom_heads WHERE tenant_id=$1 AND source=$2 AND item_code=$3',[tenant,source,code]);
   if(on)await db.query(`INSERT INTO rd_tplus_bom_heads(tenant_id,source,source_database,generation_id,source_bom_id,item_code,voucher_state,disabled,is_default) VALUES($1,$2,'synthetic',$3,abs(hashtext($4)),$4,189,false,false)`,[tenant,source,gen,code]);
   await db.query("UPDATE rd_tplus_bom_sync_state SET last_status='SUCCESS',last_success_at=now() WHERE tenant_id=$1 AND source=$2",[tenant,source]);
  }
 };
 beforeAll(async()=>{
  if(!socket?.startsWith('/tmp/')||!socket.includes('rd-bom-waiting'))throw Error('Dedicated isolated socket required');
  const common={type:'postgres' as const,host:socket,username:'postgres',entities:[],logging:false as const};
  const admin=new DataSource({...common,database:'postgres'});await admin.initialize();
  try{await admin.query('DROP DATABASE IF EXISTS rd_allocation_bom_test WITH (FORCE)');await admin.query('CREATE DATABASE rd_allocation_bom_test');}finally{await admin.destroy();}
  db=new DataSource({...common,database:'rd_allocation_bom_test'});await db.initialize();
  await db.query(`CREATE TABLE mps_order_allocations(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar(64) NOT NULL,division_id uuid,
    order_number text,order_sequence text,customer_code text,item_code text,item_name text,created_by uuid,order_date date,order_status text,archived_at timestamptz,
    allocated_quantity numeric,expected_shipping_date date,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz DEFAULT now(),
    UNIQUE(tenant_id,id));
    CREATE TABLE finance_e10_lines(tenant_id varchar(64),source_database text,source_order_id uuid,
      source_line_id uuid DEFAULT uuidv7(),payload jsonb,source_missing boolean NOT NULL DEFAULT false);
    CREATE TABLE audit_logs(tenant_id varchar(64),actor_id uuid,actor_name text,resource text,record_id text,action text,before_json jsonb,after_json jsonb,request_id text,source text,created_by uuid,updated_by uuid,created_at timestamptz DEFAULT now());
    CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE idempotency_keys(key varchar PRIMARY KEY,request_hash varchar NOT NULL,response_json jsonb NOT NULL);
    CREATE TABLE erp_staging_raw_records(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id varchar NOT NULL,source_system varchar NOT NULL,source_database varchar NOT NULL,source_table varchar NOT NULL,source_id varchar NOT NULL,record_type varchar NOT NULL,source_order_id varchar,source_order_line_id varchar,order_number varchar,item_code varchar,quantity numeric,status_code varchar,order_link_stable boolean,is_cancelled boolean,is_closed boolean,is_completed boolean,source_active boolean NOT NULL DEFAULT true,raw_payload jsonb NOT NULL,content_hash varchar NOT NULL);
    CREATE TABLE erp_projection_consumers(tenant_id text,consumer_key text,enabled boolean,status text,lease_token uuid,last_event_created_at timestamptz,last_event_id uuid);
    CREATE TABLE erp_change_events(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id text,source_system text,source_database text,record_type text,created_at timestamptz DEFAULT now());
    CREATE TABLE erp_sync_sources(id uuid PRIMARY KEY,tenant_id text,source_key text,source_system text,source_database text,status text);
    CREATE TABLE erp_sync_runs(id uuid PRIMARY KEY,tenant_id text,source_id uuid,status text,completed_at timestamptz,metrics jsonb);
    CREATE TABLE erp_sync_batches(id uuid PRIMARY KEY DEFAULT uuidv7(),tenant_id text,source_id uuid,stream text,status text,cursor_after jsonb,created_at timestamptz DEFAULT now());
    CREATE TABLE finished_goods_inbound(source_system text,source_database text,source_key text,inventory_code text,received_quantity numeric,tenant_id text,staging_record_id uuid);
    CREATE TABLE organization_units(id uuid PRIMARY KEY,name text);`);
  for(const id of [historical,unknown,late])await db.query(`INSERT INTO mps_order_allocations(id,tenant_id,division_id,order_number,item_code,order_date,order_status,created_at) VALUES($1,$2,$3,'OLD','OLD-Y','2026-11-20','已审核','2026-11-20T05:00:00Z')`,[id,tenant,division]);
  await db.query(`INSERT INTO audit_logs(tenant_id,resource,record_id,action,after_json)VALUES($1,'mps-order-allocations',$2,'mps-order-allocations.import_created',$3::jsonb)`,[tenant,historical,JSON.stringify({divisionId:division})]);
  await db.query(`INSERT INTO audit_logs(tenant_id,resource,record_id,action,before_json,after_json,created_at)VALUES($1,'mps-order-allocations',$2,'mps-order-allocations.updated','{"divisionId":null}',$3::jsonb,'2026-11-21T16:10:00Z')`,[tenant,late,JSON.stringify({divisionId:division})]);
  const r=db.createQueryRunner();await r.connect();await r.startTransaction();
  try{await new RdBomMasterIndex1722920127000().up(r);await new RdTplusBomIndex1722920135000().up(r);await new RdAllocationBomTracking1722920138000().up(r);await new RdExpectedBomDate1722920140000().up(r);await new RdExpectedBomBulkMaintenance1796180752904().up(r);await new RdPmcRequiredBomDate1796760000000().up(r);await r.commitTransaction();}catch(e){await r.rollbackTransaction();throw e;}finally{await r.release();}
  await db.query(`INSERT INTO rd_bom_sync_state(tenant_id,active_generation,last_status,last_success_at)VALUES($1,$2,'SUCCESS',now())`,[tenant,gen]);
  for(const source of ['tplus-kejia','tplus-kainan'])await db.query(`INSERT INTO rd_tplus_bom_sync_state(tenant_id,source,source_database,active_generation,report_enabled,last_status,last_success_at)VALUES($1,$2,'synthetic',$3,true,'SUCCESS',now())`,[tenant,source,gen]);
  service=new RdAllocationBomService(db,new UnifiedBomQueryService(db));
  day=(await db.query("SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date::text business_day"))[0].business_day;
 },30000);
 afterAll(async()=>{if(db?.isInitialized)await db.destroy();});
 it('migrates populated legacy rows with trustworthy creation/assignment evidence, leaves unknown date blank',async()=>{
  expect(await state(historical)).toMatchObject({initial_capture_eligible:false,initial_bom_status:null,allocation_date:'2026-11-20'});
  expect((await state(late)).allocation_date).toBe('2026-11-22');expect((await state(unknown)).allocation_date).toBeNull();
 });
 it('persists first entry, update, clear and re-entry by allocation identity in isolated PostgreSQL',async()=>{
  const first=await add('SAME-ITEM'),second=await add('SAME-ITEM');
  const reports=new RdOrderBomReportQueryService(db,{register:jest.fn()} as any,{} as any);
  const actor:any={tenantId:tenant,userId:'22222222-2222-4222-8222-222222222222',username:'synthetic-admin',permissions:['*'],isSystemAdmin:true,moduleAdminCodes:[],tableDataScopes:[],requestId:'expected-date-test',source:'api'};
  try{
   await db.query('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING',[actor.userId]);
   expect(await reports.getExpectedDate(first,actor)).toEqual({allocationId:first,rdExpectedDate:null,version:1});
   const firstSave=await reports.updateExpectedDate(first,{expectedVersion:Number((await state(first)).rd_expected_date_version),rdExpectedDate:'2026-12-20'},actor);
   expect({firstSave,persisted:(await state(first)).rd_expected_date}).toEqual({firstSave:{allocationId:first,rdExpectedDate:'2026-12-20',version:2},persisted:'2026-12-20'});
   await expect(reports.updateExpectedDate(first,{expectedVersion:Number((await state(first)).rd_expected_date_version),rdExpectedDate:'2026-12-21'},actor)).resolves.toMatchObject({allocationId:first,rdExpectedDate:'2026-12-21'});
   await expect(reports.updateExpectedDate(first,{expectedVersion:Number((await state(first)).rd_expected_date_version),rdExpectedDate:null},actor)).resolves.toMatchObject({allocationId:first,rdExpectedDate:null});
   await expect(reports.updateExpectedDate(first,{expectedVersion:Number((await state(first)).rd_expected_date_version),rdExpectedDate:'2026-12-22'},actor)).resolves.toMatchObject({allocationId:first,rdExpectedDate:'2026-12-22'});
   expect((await state(first)).rd_expected_date).toBe('2026-12-22');
   await expect(reports.updatePmcRequiredDate(first,{expectedVersion:1,pmcRequiredDate:'2026-12-24'},actor)).resolves.toMatchObject({allocationId:first,pmcRequiredDate:'2026-12-24',version:2});
   expect(await state(first)).toMatchObject({rd_expected_date:'2026-12-22',rd_expected_date_version:5,pmc_required_date:'2026-12-24',pmc_required_date_version:2});
   await expect(reports.updatePmcRequiredDate(first,{expectedVersion:1,pmcRequiredDate:null},actor)).rejects.toThrow('版本已变化');
   expect((await state(second)).rd_expected_date).toBeNull();
   expect(await reports.getExpectedDate(first,actor)).toEqual({allocationId:first,rdExpectedDate:'2026-12-22',version:5});
  }finally{
   await db.query('DELETE FROM rd_allocation_bom_history WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,[first,second]]);
   await db.query('DELETE FROM rd_allocation_bom_state WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,[first,second]]);
   await db.query('DELETE FROM mps_order_allocations WHERE tenant_id=$1 AND id=ANY($2::uuid[])',[tenant,[first,second]]);
  }
 });
 it('generates an existing-record template and previews/confirms date, blank and explicit-clear semantics idempotently',async()=>{
  const update=await add('BULK-UPDATE'),clear=await add('BULK-CLEAR'),blank=await add('BULK-BLANK');
  const userId='22222222-2222-4222-8222-222222222222';await db.query('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
  await db.query("UPDATE rd_allocation_bom_state SET rd_expected_date='2026-12-22' WHERE tenant_id=$1 AND allocation_id=$2",[tenant,clear]);
  await db.query("UPDATE rd_allocation_bom_state SET rd_expected_date='2026-12-23' WHERE tenant_id=$1 AND allocation_id=$2",[tenant,blank]);
  const reports=new RdOrderBomReportQueryService(db,{register:jest.fn()} as any,{} as any,{read:async()=>({enabled:true,match:()=>({status:'HAS_BOM',approvalDate:null,bomVerified:true}),syncText:'synthetic',warning:null})} as any);
  const actor:any={tenantId:tenant,userId,username:'synthetic-admin',permissions:['*'],isSystemAdmin:true,moduleAdminCodes:[],tableDataScopes:[],requestId:'bulk-maintenance-test',source:'api'};
  const exportBook=async(search:string,selectedIds?:string[])=>{const bytes=await reports.updateTemplate({context:{view:'detail',detailView:'all'},search,...(selectedIds?{selectedIds}:{})},actor);const book=new ExcelJS.Workbook();await book.xlsx.load(bytes as never);return book;};
  const firstCell=(book:ExcelJS.Workbook,label:string)=>{
   const sheet=book.worksheets[0]!;
   const column=(sheet.getRow(1).values as ExcelJS.CellValue[]).indexOf(label);
   if(column<1)throw new Error('缺少列 '+label);
   return sheet.getRow(2).getCell(column);
  };
  const upload=async(book:ExcelJS.Workbook,search:string,uploadActor=actor)=>reports.previewUpdateImport(Buffer.from(await book.xlsx.writeBuffer()),{context:{view:'detail',detailView:'all'},search},uploadActor);
  try{
   await expect(reports.previewUpdateImport(Buffer.from([0x88,0x7d,0x1c,0xe4]),{context:{view:'detail',detailView:'all'}},actor)).rejects.toThrow('该文件被加密,请解密后再导入.');
   const updateBook=await exportBook('BULK-UPDATE');expect(updateBook.worksheets[0]!.getRow(1).values).toEqual([undefined,'承接事业部','订单号','品号','品名','E10结束状态','下单日期','研发预计日期','分配日期','客户交期','下单时BOM状态','BOM状态','BOM来源系统','BOM审核日期','BOM等待天数','记录ID','版本']);
   const restrictedActor={...actor,hasFieldPermission:(_resource:string,key:string,action:string)=>action==='read'?['itemCode','rdExpectedDate','bomStatus'].includes(key):key==='rdExpectedDate'};
   const restrictedBytes=await reports.updateTemplate({context:{view:'detail',detailView:'all'},search:'BULK-UPDATE'},restrictedActor);const restrictedBook=new ExcelJS.Workbook();await restrictedBook.xlsx.load(restrictedBytes as never);
   expect(restrictedBook.worksheets[0]!.getRow(1).values).toEqual([undefined,'品号','研发预计日期','BOM状态','记录ID','版本']);
   const revokedReadActor={...actor,hasFieldPermission:(_resource:string,key:string,action:string)=>action!=='read'||key!=='itemCode'};
   await expect(upload(updateBook,'BULK-UPDATE',revokedReadActor)).rejects.toThrow('模板字段读取权限已变化，请重新下载当前用户可用的模板');
   const tamperedClose=await exportBook('BULK-UPDATE');
   expect(firstCell(tamperedClose,'E10结束状态').text).toBe('待核实');
   firstCell(tamperedClose,'E10结束状态').value='指定结束';
   const closePreview=await upload(tamperedClose,'BULK-UPDATE');
   expect(closePreview.previewId).toBeNull();
   expect(closePreview.errors.some((row:any)=>row.reason.includes('E10结束状态'))).toBe(true);
   const tamperedId=await exportBook('BULK-UPDATE');firstCell(tamperedId,'记录ID').value=randomUUID();
   const tamperedIdPreview=await upload(tamperedId,'BULK-UPDATE');expect(tamperedIdPreview.previewId).toBeNull();expect(tamperedIdPreview.errors.some((row:any)=>row.reason.includes('记录ID不属于本模板'))).toBe(true);
   const tamperedVersion=await exportBook('BULK-UPDATE');firstCell(tamperedVersion,'版本').value=99;
   const tamperedVersionPreview=await upload(tamperedVersion,'BULK-UPDATE');expect(tamperedVersionPreview.previewId).toBeNull();expect(tamperedVersionPreview.errors.some((row:any)=>row.reason.includes('「版本」已被修改'))).toBe(true);
   firstCell(updateBook,'研发预计日期').value='2026-12-25';const preview=await upload(updateBook,'BULK-UPDATE');
   expect(preview).toMatchObject({matchedCount:1,counts:{updated:1,unchanged:0,errors:0,conflicts:0}});expect((await state(update)).rd_expected_date).toBeNull();
   const templateId=updateBook.getWorksheet('KDOS_TEMPLATE_MANIFEST')!.getCell('B1').text;await expect(reports.confirmUpdateImport(templateId,actor)).rejects.toThrow('不存在');
   await db.query("UPDATE rd_bom_expected_date_import_previews SET payload_json=jsonb_set(payload_json,'{rows,0,fieldKey}','\"unknownDate\"'::jsonb) WHERE tenant_id=$1 AND id=$2::uuid",[tenant,preview.previewId]);
   await expect(reports.confirmUpdateImport(preview.previewId!,actor)).rejects.toThrow('日期字段无效');expect(await state(update)).toMatchObject({rd_expected_date:null,rd_expected_date_version:1});
   await db.query("UPDATE rd_bom_expected_date_import_previews SET payload_json=jsonb_set(payload_json,'{rows,0,fieldKey}','\"rdExpectedDate\"'::jsonb) WHERE tenant_id=$1 AND id=$2::uuid",[tenant,preview.previewId]);
   await expect(reports.confirmUpdateImport(preview.previewId!,actor)).resolves.toMatchObject({created:0,updated:1,unchanged:0,total:1});expect(await state(update)).toMatchObject({rd_expected_date:'2026-12-25',rd_expected_date_version:2});
   await expect(reports.confirmUpdateImport(preview.previewId!,actor)).resolves.toMatchObject({updated:1,repeated:true});
   const clearBook=await exportBook('BULK-CLEAR',[clear]);firstCell(clearBook,'研发预计日期').value='【清空】';const clearPreview=await upload(clearBook,'BULK-CLEAR');
   expect(clearPreview.counts).toMatchObject({updated:1,errors:0});await reports.confirmUpdateImport(clearPreview.previewId!,actor);expect(await state(clear)).toMatchObject({rd_expected_date:null,rd_expected_date_version:2});
   const blankBook=await exportBook('BULK-BLANK');firstCell(blankBook,'研发预计日期').value=null;const blankPreview=await upload(blankBook,'BULK-BLANK');
   expect(blankPreview.counts).toMatchObject({updated:0,unchanged:1,errors:0});await reports.confirmUpdateImport(blankPreview.previewId!,actor);expect(await state(blank)).toMatchObject({rd_expected_date:'2026-12-23',rd_expected_date_version:1});
   const pmcBytes=await reports.updateTemplate({context:{view:'detail',detailView:'all'},search:'BULK-UPDATE',fieldKey:'pmcRequiredDate'},actor);const pmcWorkbook=new ExcelJS.Workbook();await pmcWorkbook.xlsx.load(pmcBytes as never);
   expect(pmcWorkbook.worksheets[0]!.getRow(1).values).toEqual([undefined,'承接事业部','订单号','品号','品名','E10结束状态','下单日期','生管要求日期','分配日期','客户交期','下单时BOM状态','BOM状态','BOM来源系统','BOM审核日期','BOM等待天数','记录ID','版本']);
   firstCell(pmcWorkbook,'生管要求日期').value='2026-12-26';const pmcPreview=await upload(pmcWorkbook,'BULK-UPDATE');
   await reports.confirmUpdateImport(pmcPreview.previewId!,actor);expect(await state(update)).toMatchObject({pmc_required_date:'2026-12-26',pmc_required_date_version:2,rd_expected_date:'2026-12-25',rd_expected_date_version:2});
  }finally{
   await db.query('DELETE FROM rd_bom_expected_date_import_previews WHERE tenant_id=$1 AND user_id=$2',[tenant,userId]);
   await db.query('DELETE FROM audit_logs WHERE tenant_id=$1 AND record_id=ANY($2::text[])',[tenant,[update,clear,blank]]);
   await db.query('DELETE FROM rd_allocation_bom_history WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,[update,clear,blank]]);
   await db.query('DELETE FROM rd_allocation_bom_state WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,[update,clear,blank]]);
   await db.query('DELETE FROM mps_order_allocations WHERE tenant_id=$1 AND id=ANY($2::uuid[])',[tenant,[update,clear,blank]]);
  }
 });
 it('accepts 4999/5000 template and import rows and rejects 5001 with the actual count in isolated PostgreSQL',async()=>{
  const userId='22222222-2222-4222-8222-222222222222';await db.query('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
  const inserted=await db.query(`INSERT INTO mps_order_allocations(id,tenant_id,division_id,order_number,item_code,order_date,order_status,allocated_quantity)
    SELECT uuidv7(),$1,$2,'BOUNDARY-ORDER','BOUNDARY-'||lpad(n::text,5,'0'),'2026-11-20','已审核',1 FROM generate_series(1,5001) n RETURNING id::text id`,[tenant,division]);
  const ids=inserted.map((row:any)=>String(row.id));
  const reports=new RdOrderBomReportQueryService(db,{register:jest.fn()} as any,{} as any,{read:async()=>({enabled:true,match:()=>({status:'HAS_BOM',approvalDate:null,bomVerified:true}),syncText:'synthetic',warning:null})} as any);
  const actor:any={tenantId:tenant,userId,username:'synthetic-admin',permissions:['*'],isSystemAdmin:true,moduleAdminCodes:[],tableDataScopes:[],requestId:'date-template-boundary-test',source:'api'};
  const download=async(selectedIds?:string[])=>{const bytes=await reports.updateTemplate({context:{view:'detail',detailView:'all'},search:'BOUNDARY-',...(selectedIds?{selectedIds}:{})},actor);const book=new ExcelJS.Workbook();await book.xlsx.load(bytes as never);return book;};
  const upload=async(book:ExcelJS.Workbook)=>reports.previewUpdateImport(Buffer.from(await book.xlsx.writeBuffer()),{context:{view:'detail',detailView:'all'},search:'BOUNDARY-'},actor);
  try{
   const fourNineNineNine=await download(ids.slice(0,4999));expect(fourNineNineNine.worksheets[0]!.actualRowCount).toBe(5000);
   const fiveThousand=await download(ids.slice(0,5000));expect(fiveThousand.worksheets[0]!.actualRowCount).toBe(5001);
   const sorted=await download(ids.slice(0,2));const sortedSheet=sorted.worksheets[0]!;const firstValues=sortedSheet.getRow(2).values,secondValues=sortedSheet.getRow(3).values;sortedSheet.getRow(2).values=secondValues;sortedSheet.getRow(3).values=firstValues;
   expect((await upload(sorted)).counts.errors).toBe(0);
   const shifted=await download(ids.slice(0,2));shifted.worksheets[0]!.spliceRows(2,1);
   expect(await upload(shifted)).toMatchObject({total:1,counts:{errors:0,conflicts:0}});
   await expect(download()).rejects.toThrow('当前符合条件的数据共5001条，超过单次模板下载上限5000条');
   await expect(download(ids)).rejects.toThrow('当前勾选5001条记录，超过单次模板下载上限5000条');
   const imported4999=new ExcelJS.Workbook();await imported4999.xlsx.load(Buffer.from(await fourNineNineNine.xlsx.writeBuffer()) as never);
   const preview4999=await upload(imported4999);expect(preview4999).toMatchObject({total:4999,counts:{errors:0,conflicts:0}});expect(preview4999.previewId).toBeTruthy();
   const preview5000=await upload(fiveThousand);expect(preview5000).toMatchObject({total:5000,counts:{errors:0,conflicts:0}});expect(preview5000.previewId).toBeTruthy();
   const fiveThousandOne=new ExcelJS.Workbook();await fiveThousandOne.xlsx.load(Buffer.from(await fiveThousand.xlsx.writeBuffer()) as never);
   const source=fiveThousandOne.worksheets[0]!.getRow(2);fiveThousandOne.worksheets[0]!.addRow(source.values);
   await expect(upload(fiveThousandOne)).rejects.toThrow('当前文件包含5001条数据，超过单次Excel导入上限5000条');
  }finally{
   await db.query('DELETE FROM rd_bom_expected_date_import_previews WHERE tenant_id=$1 AND user_id=$2',[tenant,userId]);
   await db.query('DELETE FROM rd_allocation_bom_history WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,ids]);
   await db.query('DELETE FROM rd_allocation_bom_state WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,ids]);
   await db.query('DELETE FROM mps_order_allocations WHERE tenant_id=$1 AND id=ANY($2::uuid[])',[tenant,ids]);
  }
 },120000);
 it('batch-updates selected stable IDs with per-record versions, partial failures, audit and retry idempotency',async()=>{
  const first=await add('BATCH-ONE'),second=await add('BATCH-TWO'),userId='22222222-2222-4222-8222-222222222222',key=randomUUID();
  await db.query('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
  const reports=new RdOrderBomReportQueryService(db,{register:jest.fn()} as any,{} as any),actor:any={tenantId:tenant,userId,username:'synthetic-admin',permissions:['*'],isSystemAdmin:true,moduleAdminCodes:[],tableDataScopes:[],requestId:'batch-test',source:'web'};
  try{
   const result=await reports.batchUpdateExpectedDates({records:[{id:first,expectedVersion:1},{id:second,expectedVersion:99}],rdExpectedDate:'2026-12-26',idempotencyKey:key},actor);
   expect(result).toMatchObject({succeeded:1,unchanged:0,failed:1});expect(result.items.find((item:any)=>item.id===second)).toMatchObject({success:false,reason:expect.stringContaining('版本')});
   expect(await state(first)).toMatchObject({rd_expected_date:'2026-12-26',rd_expected_date_version:2});expect((await state(second)).rd_expected_date).toBeNull();
   await expect(reports.batchUpdateExpectedDates({records:[{id:first,expectedVersion:1},{id:second,expectedVersion:99}],rdExpectedDate:'2026-12-26',idempotencyKey:key},actor)).resolves.toMatchObject({succeeded:1,failed:1,repeated:true});
   await expect(reports.batchUpdateExpectedDates({records:[{id:first,expectedVersion:1}],rdExpectedDate:null,idempotencyKey:key},actor)).rejects.toThrow('幂等键');
   expect((await db.query("SELECT count(*)::int count FROM audit_logs WHERE tenant_id=$1 AND action='rd.order-bom.expected-date.batch-updated'",[tenant]))[0].count).toBe(1);
  }finally{
   await db.query("DELETE FROM audit_logs WHERE tenant_id=$1 AND action='rd.order-bom.expected-date.batch-updated' AND after_json->>'batchId'=$2",[tenant,key]);
   await db.query("DELETE FROM idempotency_keys WHERE key=$1",[JSON.stringify(['rd-bom-date-batch',tenant,userId,key])]);
   await db.query('DELETE FROM audit_logs WHERE tenant_id=$1 AND record_id=ANY($2::text[])',[tenant,[first,second]]);
   await db.query('DELETE FROM rd_allocation_bom_history WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,[first,second]]);
   await db.query('DELETE FROM rd_allocation_bom_state WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,[first,second]]);
   await db.query('DELETE FROM mps_order_allocations WHERE tenant_id=$1 AND id=ANY($2::uuid[])',[tenant,[first,second]]);
  }
 });
 it('carries actual SQL row capabilities through the public controller with independent update scopes and missing tracking',async()=>{
  const own=await add('CAPABILITY-OWN'),other=await add('CAPABILITY-OTHER'),missing=await add('CAPABILITY-MISSING');
  const ids=[own,other,missing],registry=new TableFilterRegistry();
  const reports=new RdOrderBomReportQueryService(db,registry,{} as never,{read:async()=>({enabled:true,match:createUnifiedBomMatcher([],true),syncText:'synthetic',warning:null})} as never);
  reports.onModuleInit();
  const controller=new TableFilterController({} as never,registry,{} as never,db);
  const userId=randomUUID(),base:any={tenantId:tenant,userId,sub:userId,username:'synthetic',permissions:['rd-order-bom-report:*:read','rd-order-bom-report:*:update','rd-order-bom-report:rdExpectedDate:read','rd-order-bom-report:rdExpectedDate:update'],tableDataScopes:[{resource:'rd-order-bom-report',scope:'ALL',actions:['read']},{resource:'rd-order-bom-report',scope:'CUSTOM',actions:['update'],rules:[{fieldKey:'divisionId',operator:'EQ',value:division}]}]};
  const page=async(actor:any)=>(await controller.rows({resource:'rd-order-bom-report',context:JSON.stringify({view:'detail'})},{user:actor} as never)).rows;
  const originalTenant=runtimeEnv.KDOS_DEFAULT_TENANT_CODE;runtimeEnv.KDOS_DEFAULT_TENANT_CODE=tenant;
  try{
   await db.query(`INSERT INTO finance_e10_lines(tenant_id,source_database,source_order_id,payload)
     VALUES($1,'SYNTHETIC',uuidv7(),$2)`,[tenant,{orderNo:'SAME-ORDER',itemCode:'CAPABILITY-OWN',approved:'Y',headerCloseCode:'0',closeCode:'1',hasSpecifiedCloseSchedule:true}]);
   await db.query('UPDATE mps_order_allocations SET division_id=$2 WHERE id=$1',[other,randomUUID()]);
   await db.query('DELETE FROM rd_allocation_bom_state WHERE tenant_id=$1 AND allocation_id=$2',[tenant,missing]);
   for(const [index,actor] of [{...base,isSystemAdmin:true},{...base,moduleAdminCodes:['rd']},base].entries()){
    const rows=await page(actor);
    expect(rows.find(row=>row.id===own)).toMatchObject({canEditExpectedDate:true,rdExpectedDate:(await state(own)).rd_expected_date});
    expect(rows.find(row=>row.id===missing)).toMatchObject({canEditExpectedDate:false});
    expect(rows.find(row=>row.id===other)?.canEditExpectedDate).toBe(actor===base?false:true);
    if(actor===base){
     expect(rows[0]).not.toHaveProperty('itemCode');
     expect(rows.find(row=>row.id===own)).not.toHaveProperty('e10CloseStatus');
    }else expect(rows.find(row=>row.id===own)?.e10CloseStatus).toBe('指定结束');
    const nextDate=['2026-12-20','2026-12-21','2026-12-22'][index];
    await expect(reports.updateExpectedDate(own,{expectedVersion:Number((await state(own)).rd_expected_date_version),rdExpectedDate:nextDate},{...actor,requestId:'capability-write'})).resolves.toMatchObject({rdExpectedDate:nextDate});
   }
   const readOnly={...base,permissions:base.permissions.filter((p:string)=>!p.endsWith(':update'))};
   expect((await page(readOnly)).every(row=>row.canEditExpectedDate===false)).toBe(true);
   await expect(reports.updateExpectedDate(own,{expectedVersion:1,rdExpectedDate:null},readOnly)).rejects.toThrow('维护权限');
   await expect(reports.updateExpectedDate(other,{expectedVersion:1,rdExpectedDate:'2026-12-20'},base)).rejects.toThrow('不在当前数据范围');
   const admin={...base,isSystemAdmin:true};
   await expect(reports.getExpectedDate(missing,admin)).rejects.toThrow('不存在');
   await expect(reports.updateExpectedDate(missing,{expectedVersion:1,rdExpectedDate:'2026-12-20'},admin)).rejects.toThrow('不存在');
   await expect(reports.updateExpectedDate(own,{expectedVersion:999,rdExpectedDate:null},base)).rejects.toThrow('版本已变化');
  }finally{
   if(originalTenant===undefined)delete runtimeEnv.KDOS_DEFAULT_TENANT_CODE;else runtimeEnv.KDOS_DEFAULT_TENANT_CODE=originalTenant;
   await db.query("DELETE FROM finance_e10_lines WHERE tenant_id=$1 AND payload->>'itemCode'='CAPABILITY-OWN'",[tenant]);
   await db.query('DELETE FROM rd_allocation_bom_history WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,ids]);
   await db.query('DELETE FROM rd_allocation_bom_state WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,ids]);
   await db.query('DELETE FROM mps_order_allocations WHERE tenant_id=$1 AND id=ANY($2::uuid[])',[tenant,ids]);
  }
 });
 it('uses actual public rows/candidates/export/print with one detail preset and shared data scopes',async()=>{
  const yes=await add('VIEW-Y'),no=await add('VIEW-N'),hidden=await add('VIEW-HIDDEN'),ids=[yes,no,hidden];
  const originIds=[randomUUID(),randomUUID(),randomUUID()];
  await db.query('UPDATE mps_order_allocations SET allocated_quantity=1 WHERE tenant_id=$1 AND id=$2',[tenant,yes]);
  await db.query(`INSERT INTO erp_staging_raw_records(tenant_id,source_system,source_database,source_table,source_id,record_type,source_order_id,source_order_line_id,order_number,item_code,quantity,status_code,order_link_stable,raw_payload,content_hash)
    VALUES($1,'T+','synthetic','ORDER_LINE',$2,'ORDER_LINE','SOURCE-Y','LINE-Y','SAME-ORDER','VIEW-Y',1,'189',true,'{}','hash-y'),
          ($1,'T+','synthetic','INBOUND_LINE',$3,'INBOUND_LINE','SOURCE-Y','LINE-Y','SAME-ORDER','VIEW-Y',1,'189',true,'{}','hash-y-in'),
          ($1,'T+','synthetic','ORDER_LINE',$4,'ORDER_LINE','SOURCE-N','LINE-N','SAME-ORDER','VIEW-N',1,'189',true,'{}','hash-n')`,[tenant,...originIds]);
  await db.query(`INSERT INTO finished_goods_inbound(source_system,source_database,source_key,inventory_code,received_quantity) VALUES('T+','synthetic',$1,'VIEW-Y',1)`,[originIds[1]]);
  const registry=new TableFilterRegistry(),reports=new RdOrderBomReportQueryService(db,registry,{} as never,{read:async()=>({enabled:true,match:createUnifiedBomMatcher([],true),syncText:'synthetic',warning:null})} as never);reports.onModuleInit();
  const controller=new TableFilterController(new FieldCandidateService(db),registry,{} as never,db),printing=new TablePrintService(registry,db);
  const permissions=['read','update','export','batch_print'].map(action=>`rd-order-bom-report:*:${action}`).concat(tablePermissionFieldsFor('rd-order-bom-report').map(f=>`rd-order-bom-report:${f.key}:read`),['rd-order-bom-report:rdExpectedDate:update']);
  const actor:any={tenantId:tenant,userId:randomUUID(),permissions,tableDataScopes:[{resource:'rd-order-bom-report',scope:'CUSTOM',rules:[{fieldKey:'divisionId',operator:'EQ',value:division}]}]},request:any={user:{...actor,sub:actor.userId}};
  const previous=runtimeEnv.KDOS_DEFAULT_TENANT_CODE;runtimeEnv.KDOS_DEFAULT_TENANT_CODE=tenant;
  const query=(preset:string)=>({resource:'rd-order-bom-report',search:'VIEW-',context:JSON.stringify({view:'detail',detailView:preset}),page:'1',pageSize:'50'});
  try{
   await db.query('UPDATE mps_order_allocations SET division_id=$2 WHERE id=$1',[hidden,randomUUID()]);
   await db.query("UPDATE rd_allocation_bom_state SET current_bom_status=CASE WHEN allocation_id=$2 THEN 'Y' ELSE 'N' END WHERE tenant_id=$1 AND allocation_id=ANY($3::uuid[])",[tenant,yes,ids]);
   const all=await controller.rows(query('all'),request),done=await controller.rows(query('completed'),request),hand=await controller.rows(query('in-hand'),request);
   expect(all.total).toBe(2);expect(all.total).toBe(done.total+hand.total);expect(done.rows[0]).toMatchObject({id:yes,bomStatus:'Y',canEditExpectedDate:true});expect(hand.rows[0]).toMatchObject({id:no,bomStatus:'N',canEditExpectedDate:true});expect(all.rows.some(row=>row.id===hidden)).toBe(false);
   const or=JSON.stringify({logic:'OR',rules:[{field:'bomStatus',operator:'eq',value:'N'},{field:'itemCode',operator:'contains',value:'VIEW-'}]});
   expect((await controller.rows({...query('completed'),filterGroup:or},request)).rows.map(row=>row.id)).toEqual([yes]);
   expect(await controller.candidateOptions({...query('in-hand'),tableSearch:'VIEW-',search:'',field:'itemCode'},request)).toEqual([{value:'VIEW-N',label:'VIEW-N'}]);
   for(const [preset,status] of [['completed','Y'],['in-hand','N']] as const){
    const context={view:'detail',detailView:preset},file=await printing.exportXlsx('rd-order-bom-report',{context,rangeType:'ALL',columnKeys:['bomStatus']},actor),book=new ExcelJS.Workbook();await book.xlsx.load(file as never);
    const sheet=book.worksheets[0];expect(sheet.rowCount).toBeGreaterThan(1);for(let n=2;n<=sheet.rowCount;n++)expect(sheet.getCell(n,1).text).toBe(status);
    const print=await printing.render('rd-order-bom-report',{context,rangeType:'FILTERED',search:'VIEW-',columnKeys:['bomStatus']},actor);expect(print.rows).toHaveLength(1);expect(print.rows.every(row=>row.bomStatus===status)).toBe(true);
   }
   const selectedBook=new ExcelJS.Workbook(),selectedBytes=await printing.exportXlsx('rd-order-bom-report',{context:{view:'detail',detailView:'all'},rangeType:'SELECTED',selectedIds:[no],columnKeys:['itemCode']},actor);
   await selectedBook.xlsx.load(selectedBytes as never);expect(selectedBook.worksheets[0]!.rowCount).toBe(2);expect(selectedBook.worksheets[0]!.getCell('A2').text).toBe('VIEW-N');
   await expect(printing.exportXlsx('rd-order-bom-report',{context:{view:'detail',detailView:'completed'},rangeType:'SELECTED',selectedIds:[no],columnKeys:['bomStatus']},actor)).rejects.toThrow('超出当前可导出范围');
   await reports.updateExpectedDate(no,{expectedVersion:Number((await state(no)).rd_expected_date_version),rdExpectedDate:'2026-12-20'},actor);
   expect((await controller.rows(query('all'),request)).rows.find(row=>row.id===no)?.rdExpectedDate).toBe('2026-12-20');
   await db.query("UPDATE rd_allocation_bom_state SET current_bom_status='Y' WHERE tenant_id=$1 AND allocation_id=$2",[tenant,no]);
   expect((await controller.rows(query('in-hand'),request)).total).toBe(1);expect((await controller.rows(query('completed'),request)).total).toBe(1);
   expect((await controller.rows(query('all'),{user:{...actor,sub:actor.userId,permissions:permissions.filter(p=>!p.endsWith(':update'))}} as never)).rows.every(row=>row.canEditExpectedDate===false)).toBe(true);
  }finally{
   if(previous===undefined)delete runtimeEnv.KDOS_DEFAULT_TENANT_CODE;else runtimeEnv.KDOS_DEFAULT_TENANT_CODE=previous;
   await db.query('DELETE FROM rd_allocation_bom_history WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,ids]);await db.query('DELETE FROM rd_allocation_bom_state WHERE tenant_id=$1 AND allocation_id=ANY($2::uuid[])',[tenant,ids]);await db.query('DELETE FROM mps_order_allocations WHERE tenant_id=$1 AND id=ANY($2::uuid[])',[tenant,ids]);
   await db.query('DELETE FROM finished_goods_inbound WHERE source_key=ANY($1::text[])',[originIds]);
   await db.query('DELETE FROM erp_staging_raw_records WHERE tenant_id=$1 AND source_id=ANY($2::text[])',[tenant,originIds]);
  }
 });
 it('counts E10 only with projected tenant lineage, approval, unique origin and historical coverage; returns reverse completion',async()=>{
  const ids=[await add('E10-FACT'),await add('E10-FACT')],origin=randomUUID(),receipt=randomUUID(),negative=randomUUID(),syncSource=randomUUID(),syncRun=randomUUID();
  const registry=new TableFilterRegistry(),reports=new RdOrderBomReportQueryService(db,registry,{} as never,{read:async()=>({enabled:true,match:createUnifiedBomMatcher([],true),syncText:'synthetic',warning:null})} as never);reports.onModuleInit();
  const controller=new TableFilterController(new FieldCandidateService(db),registry,{} as never,db);
  const actor:any={tenantId:tenant,userId:randomUUID(),permissions:['*'],isSystemAdmin:true};
  const query=(preset:string)=>({resource:'rd-order-bom-report',search:'E10-FACT',context:JSON.stringify({view:'detail',detailView:preset}),page:'1',pageSize:'50'});
  const count=async(preset:string)=>(await controller.rows(query(preset),{user:{...actor,sub:actor.userId}} as never)).total;
  try{
   await db.query('UPDATE mps_order_allocations SET allocated_quantity=1 WHERE id=ANY($1::uuid[])',[ids]);
   await db.query(`INSERT INTO erp_staging_raw_records(tenant_id,source_system,source_database,source_table,source_id,record_type,source_order_id,order_number,item_code,quantity,status_code,order_link_stable,raw_payload,content_hash)
     VALUES($1,'E10','SYNTHETIC','ORDER_LINE',$2,'ORDER_LINE','ORDER-E10','SAME-ORDER','E10-FACT',2,'Y',true,'{}','origin'),
       ($1,'E10','SYNTHETIC','MO_RECEIPT_D',$3,'INBOUND_LINE','ORDER-E10','SAME-ORDER','E10-FACT',2,'Y',true,'{"coverage_start":"2026-01-01","source_order_date":"2026-01-01"}','receipt')`,[tenant,origin,receipt]);
   expect(await count('completed')).toBe(0); // unprojected facts cannot claim completion
   await db.query(`INSERT INTO finished_goods_inbound SELECT 'E10','SYNTHETIC',source_id,item_code,quantity,tenant_id,id FROM erp_staging_raw_records WHERE source_id=$1`,[receipt]);
   expect(await count('completed')).toBe(0); // initialized coverage is required independently of a positive receipt
   await db.query(`INSERT INTO erp_projection_consumers(tenant_id,consumer_key,enabled,status) VALUES($1,'finished-goods-inbound-v1',true,'IDLE')`,[tenant]);
   await db.query(`INSERT INTO erp_sync_sources VALUES($1,$2,'e10-main','E10','SYNTHETIC','ACTIVE')`,[syncSource,tenant]);
   await db.query(`INSERT INTO erp_sync_batches(tenant_id,source_id,stream,status,cursor_after) VALUES($2,$1,'e10_inbound_bootstrap','COMMITTED','{"complete":true}')`,[syncSource,tenant]);
   await db.query(`INSERT INTO erp_sync_runs VALUES($1,$2,$3,'COMPLETED',clock_timestamp(),'{"streams":{"inbound_detail":{"status":"COMPLETED"}}}')`,[syncRun,tenant,syncSource]);
   expect(await count('completed')).toBe(2); // two allocation rows, one receipt, total demand=2
   await db.query("UPDATE erp_sync_runs SET status='RUNNING' WHERE id=$1",[syncRun]);expect(await count('completed')).toBe(0);await db.query("UPDATE erp_sync_runs SET status='COMPLETED' WHERE id=$1",[syncRun]);
   await db.query(`UPDATE erp_staging_raw_records SET status_code='UNVERIFIED' WHERE source_id=$1`,[receipt]);expect(await count('completed')).toBe(0);
   await db.query(`UPDATE erp_staging_raw_records SET status_code='Y',raw_payload=raw_payload||'{"source_order_date":"2025-12-31"}' WHERE source_id=$1`,[receipt]);expect(await count('completed')).toBe(0);
   await db.query(`UPDATE erp_staging_raw_records SET raw_payload=raw_payload||'{"source_order_date":"2026-01-01"}',order_link_stable=false WHERE source_id=$1`,[receipt]);expect(await count('completed')).toBe(0);
   await db.query('UPDATE erp_staging_raw_records SET order_link_stable=true WHERE source_id=$1',[receipt]);
   await db.query(`INSERT INTO erp_staging_raw_records(tenant_id,source_system,source_database,source_table,source_id,record_type,source_order_id,order_number,item_code,quantity,status_code,order_link_stable,raw_payload,content_hash)
     SELECT tenant_id,source_system,source_database,source_table,$2,record_type,source_order_id,order_number,item_code,-1,status_code,true,raw_payload,'return' FROM erp_staging_raw_records WHERE source_id=$1`,[receipt,negative]);
   await db.query(`INSERT INTO finished_goods_inbound SELECT 'E10','SYNTHETIC',source_id,item_code,quantity,tenant_id,id FROM erp_staging_raw_records WHERE source_id=$1`,[negative]);
   expect(await count('completed')).toBe(0);expect(await count('all')).toBe(await count('in-hand'));
   await db.query('UPDATE erp_staging_raw_records SET source_active=false WHERE source_id=$1',[negative]);expect(await count('completed')).toBe(2);
   await db.query(`INSERT INTO erp_change_events(tenant_id,source_system,source_database,record_type) VALUES($1,'E10','SYNTHETIC','INBOUND_LINE')`,[tenant]);expect(await count('completed')).toBe(0);
   await db.query(`UPDATE erp_projection_consumers SET last_event_created_at=clock_timestamp()+interval '1 second' WHERE tenant_id=$1`,[tenant]);expect(await count('completed')).toBe(2);
   await db.query("UPDATE finished_goods_inbound SET tenant_id='OTHER' WHERE source_key=$1",[receipt]);expect(await count('completed')).toBe(0);
  }finally{
   await db.query('DELETE FROM erp_projection_consumers WHERE tenant_id=$1',[tenant]);await db.query('DELETE FROM erp_change_events WHERE tenant_id=$1',[tenant]);
   await db.query('DELETE FROM erp_sync_runs WHERE id=$1',[syncRun]);await db.query('DELETE FROM erp_sync_batches WHERE source_id=$1',[syncSource]);await db.query('DELETE FROM erp_sync_sources WHERE id=$1',[syncSource]);
   await db.query('DELETE FROM finished_goods_inbound WHERE source_key=ANY($1::text[])',[[receipt,negative]]);
   await db.query('DELETE FROM erp_staging_raw_records WHERE source_id=ANY($1::text[])',[[origin,receipt,negative]]);
   await db.query('DELETE FROM rd_allocation_bom_history WHERE allocation_id=ANY($1::uuid[])',[ids]);await db.query('DELETE FROM rd_allocation_bom_state WHERE allocation_id=ANY($1::uuid[])',[ids]);await db.query('DELETE FROM mps_order_allocations WHERE id=ANY($1::uuid[])',[ids]);
  }
 });
 it('inserts before explicit activation remain historical and activation is idempotent',async()=>{
  const gap=await add('GAP');expect((await state(gap)).initial_capture_eligible).toBe(false);
  const first=await service.activate(tenant),again=await service.activate(tenant);expect(again).toEqual(first);expect(first.historical_count).toBe(4);
 });
 it('legacy Y retains provable old value without fake completion; all legacy initial states remain blank',async()=>{
  await valid('e10-main','OLD-Y');await process();
  expect(await state(historical)).toMatchObject({current_bom_status:'Y',locked_waiting_days:2,waiting_basis:'LEGACY_ORDER_APPROVAL',initial_bom_status:null,first_completed_at:null,latest_completed_at:null});
  expect((await history(historical))[0].event_kind).toBe('HISTORICAL_BASELINE');
 });
 it('new first Y captures initial Y once and locks zero',async()=>{
  const id=await add('OLD-Y');await process();expect(await state(id)).toMatchObject({initial_capture_eligible:true,initial_bom_status:'Y',current_bom_status:'Y',locked_waiting_days:0,allocation_date:day});
  expect((await state(id)).first_completed_at).not.toBeNull();
 });
 let cycle:string,firstAt:Date,firstWait:number;
 it('new N dynamically waits from allocation day and two records of same order/code never share identity',async()=>{
  cycle=await add('CYCLE',false);const another=await add('CYCLE');
  await db.query("UPDATE rd_allocation_bom_state SET allocation_date=($3::date-5),allocation_date_basis='SYNTHETIC_TEST_EVIDENCE' WHERE tenant_id=$1 AND allocation_id=$2",[tenant,cycle,day]);
  await db.query('UPDATE mps_order_allocations SET division_id=$2 WHERE id=$1',[cycle,division]);
  await process();expect((await state(cycle)).initial_bom_status).toBe('N');
  expect(allocationBomWaiting(await state(cycle),day)).toBe(5);expect(allocationBomWaiting(await state(another),day)).toBe(0);
 });
 it('keeps each allocation expected date independent through allocation updates, BOM refresh, and service recreation',async()=>{
  const another=(await db.query("SELECT id FROM mps_order_allocations WHERE tenant_id=$1 AND item_code='CYCLE' AND id<>$2 ORDER BY id LIMIT 1",[tenant,cycle]))[0].id;
  await db.query("UPDATE rd_allocation_bom_state SET rd_expected_date='2026-12-20' WHERE tenant_id=$1 AND allocation_id=$2",[tenant,cycle]);
  await db.query("UPDATE rd_allocation_bom_state SET rd_expected_date='2027-01-05' WHERE tenant_id=$1 AND allocation_id=$2",[tenant,another]);
  await db.query("UPDATE mps_order_allocations SET expected_shipping_date='2027-02-01',allocated_quantity=allocated_quantity+1 WHERE tenant_id=$1 AND id=$2",[tenant,cycle]);
  service=new RdAllocationBomService(db,new UnifiedBomQueryService(db));await process();
  expect((await state(cycle)).rd_expected_date).toBe('2026-12-20');expect((await state(another)).rd_expected_date).toBe('2027-01-05');
 });
 it('N to Y locks confirmation date and records source evidence',async()=>{
  await valid('tplus-kejia','CYCLE');await process();const s=await state(cycle);firstAt=s.first_completed_at;firstWait=s.first_completed_waiting_days;
  expect(s).toMatchObject({initial_bom_status:'N',current_bom_status:'Y',locked_waiting_days:5,first_completed_waiting_days:5,latest_completed_date:day});
  expect((await history(cycle)).at(-1).evidence.sources).toHaveLength(3);
 });
 it('continuous Y preserves lock, initial state, completion timestamp and history across version/approval/source changes',async()=>{
  const before=await state(cycle),count=(await history(cycle)).length;
  await valid('tplus-kainan','CYCLE');await valid('e10-main','CYCLE');await process();
  const after=await state(cycle);expect(after.first_completed_at).toEqual(before.first_completed_at);expect(after.latest_completed_at).toEqual(before.latest_completed_at);expect(after.locked_waiting_days).toBe(5);expect(await history(cycle)).toHaveLength(count);
 });
 it('removing one source leaves Y while another effective source exists',async()=>{
  await valid('tplus-kejia','CYCLE',false);await process();expect((await state(cycle)).current_bom_status).toBe('Y');
 });
 it.each(['FAILED','RUNNING','STALE','UNINITIALIZED'])('failure protection %s retains reliable Y and lock',async mode=>{
  await valid('tplus-kainan','CYCLE',false);await valid('e10-main','CYCLE',false);
  await db.query(`UPDATE rd_tplus_bom_sync_state SET last_status=$2,last_success_at=CASE WHEN $3 THEN now()-interval '40 hours' ELSE now() END,active_generation=CASE WHEN $4 THEN NULL ELSE $5::uuid END WHERE tenant_id=$1 AND source='tplus-kejia'`,[tenant,mode==='FAILED'?'FAILED':mode==='RUNNING'?'RUNNING':'SUCCESS',mode==='STALE',mode==='UNINITIALIZED',gen]);
  expect((await process()).deferred).toBe('SOURCE_NOT_RELIABLE');expect(await state(cycle)).toMatchObject({current_bom_status:'Y',locked_waiting_days:5,pending:true,last_error:'SOURCE_NOT_RELIABLE'});
 });
 it('a batch gate prevents observing serial source intermediate snapshots',async()=>{
  const gate=db.createQueryRunner();await gate.connect();
  try{await gate.query('SELECT pg_advisory_lock(hashtextextended($1,0))',[allocationBomGate(tenant)]);expect((await service.processPending(tenant)).deferred).toBe('BATCH_IN_PROGRESS');}finally{await gate.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[allocationBomGate(tenant)]);await gate.release();}
 });
 it('successful recovery confirms real Y to N, retaining completion history and original-date dynamic wait',async()=>{
  await db.query("UPDATE rd_tplus_bom_sync_state SET active_generation=$2,last_status='SUCCESS',last_success_at=now() WHERE tenant_id=$1",[tenant,gen]);await process();
  expect(await state(cycle)).toMatchObject({current_bom_status:'N',initial_bom_status:'N',locked_waiting_days:5,first_completed_waiting_days:firstWait});expect((await state(cycle)).first_completed_at).toEqual(firstAt);expect(allocationBomWaiting(await state(cycle),day)).toBe(5);
 });
 it('another N to Y adds a completion round and never overwrites first completion',async()=>{
  await valid('tplus-kainan','CYCLE');await process();const s=await state(cycle);expect(s.current_bom_status).toBe('Y');expect(s.first_completed_at).toEqual(firstAt);expect(s.latest_completed_at.getTime()).toBeGreaterThanOrEqual(firstAt.getTime());
  expect((await history(cycle)).map((h:any)=>h.bom_status)).toEqual(['N','Y','N','Y']);
 });
 it('duplicate and concurrent consumers do not add history or relock',async()=>{
  const before=await state(cycle),n=(await history(cycle)).length;
  await db.query('UPDATE rd_allocation_bom_state SET pending=true,last_attempt_at=NULL WHERE allocation_id=$1',[cycle]);
  const results=await Promise.allSettled([service.processPending(tenant),service.processPending(tenant)]);
  expect(results.some(r=>r.status==='fulfilled')).toBe(true);expect(await history(cycle)).toHaveLength(n);expect((await state(cycle)).latest_completed_at).toEqual(before.latest_completed_at);
 });
 it('legacy N to Y keeps initial blank after modifications, source retries and process restart',async()=>{
  const gap=(await db.query("SELECT allocation_id FROM rd_allocation_bom_state s JOIN mps_order_allocations a ON a.id=s.allocation_id WHERE a.item_code='GAP'"))[0].allocation_id;
  await valid('e10-main','GAP');await db.query("UPDATE mps_order_allocations SET expected_shipping_date='2027-01-01',division_id=$2,allocated_quantity=123 WHERE id=$1",[gap,randomUUID()]);
  service=new RdAllocationBomService(db,new UnifiedBomQueryService(db));await process();expect(await state(gap)).toMatchObject({initial_bom_status:null,current_bom_status:'Y'});
  const [n]=await db.query('SELECT count(*)::int n FROM rd_allocation_bom_state WHERE NOT initial_capture_eligible AND initial_bom_status IS NOT NULL');expect(n.n).toBe(0);
 });
 it('initial capture failures stay pending with actual recovery time and delay',async()=>{
  await db.query("UPDATE rd_bom_sync_state SET last_status='FAILED' WHERE tenant_id=$1",[tenant]);const id=await add('DELAY');await process();expect(await state(id)).toMatchObject({initial_bom_status:null,pending:true,last_error:'SOURCE_NOT_RELIABLE'});
  await db.query("UPDATE rd_allocation_bom_state SET first_eligible_at=now()-interval '2 hours' WHERE allocation_id=$1",[id]);
  await valid('e10-main','DELAY');await process();const s=await state(id);expect(s.initial_bom_status).toBe('Y');expect(s.initial_capture_delay_seconds).toBeGreaterThanOrEqual(7200);expect(s.initial_bom_checked_at.getTime()).toBeGreaterThan(s.first_eligible_at.getTime());
 });
 it('one reliable positive source can capture Y even if a different source fails',async()=>{
  await valid('e10-main','POSITIVE');await db.query("UPDATE rd_tplus_bom_sync_state SET last_status='FAILED' WHERE tenant_id=$1 AND source='tplus-kejia'",[tenant]);
  const id=await add('POSITIVE');await process();expect(await state(id)).toMatchObject({initial_bom_status:'Y',current_bom_status:'Y',locked_waiting_days:0});
  await db.query("UPDATE rd_tplus_bom_sync_state SET last_status='SUCCESS',last_success_at=now() WHERE tenant_id=$1",[tenant]);
 });
 it('first actual assignment is persisted once; reassignment/quantity/due changes never reset it',async()=>{
  const id=await add('UNASSIGNED',false);expect((await state(id)).allocation_date).toBeNull();
  await db.query('UPDATE mps_order_allocations SET division_id=$2 WHERE id=$1',[id,division]);expect((await state(id)).allocation_date).toBe(day);
  await db.query("UPDATE mps_order_allocations SET division_id=$2,allocated_quantity=42,expected_shipping_date='2027-02-01' WHERE id=$1",[id,randomUUID()]);expect((await state(id)).allocation_date).toBe(day);
 });
 it('database guards reject immutable initial/date/first-history rewrites and cross-tenant associations',async()=>{
  await expect(db.query("UPDATE rd_allocation_bom_state SET initial_bom_status='Y' WHERE allocation_id=$1",[cycle])).rejects.toThrow('IMMUTABLE');
  await expect(db.query("UPDATE rd_allocation_bom_state SET first_completed_at=now()+interval '1 day' WHERE allocation_id=$1",[cycle])).rejects.toThrow('IMMUTABLE');
  await expect(db.query("UPDATE rd_allocation_bom_state SET allocation_date=allocation_date+1 WHERE allocation_id=$1",[cycle])).rejects.toThrow('IMMUTABLE');
  await expect(db.query("INSERT INTO rd_allocation_bom_state(tenant_id,allocation_id)VALUES('OTHER',$1)",[cycle])).rejects.toThrow();
  await expect(db.query("UPDATE rd_allocation_bom_state SET initial_bom_status='Y' WHERE allocation_id=$1",[historical])).rejects.toThrow();
 });
 it('applies all three required migrations to an empty isolated schema',async()=>{
  const r=db.createQueryRunner();await r.connect();await r.startTransaction();
  try{
   await r.query('CREATE SCHEMA empty_migration');await r.query('SET LOCAL search_path=empty_migration,public');
   await r.query('CREATE TABLE empty_migration.mps_order_allocations (LIKE public.mps_order_allocations INCLUDING ALL)');
   await r.query('CREATE TABLE empty_migration.audit_logs (LIKE public.audit_logs INCLUDING ALL)');
   await new RdBomMasterIndex1722920127000().up(r);await new RdTplusBomIndex1722920135000().up(r);await new RdAllocationBomTracking1722920138000().up(r);await new RdExpectedBomDate1722920140000().up(r);await new RdExpectedBomBulkMaintenance1796180752904().up(r);await new RdPmcRequiredBomDate1796760000000().up(r);
   expect((await r.query('SELECT count(*)::int n FROM empty_migration.rd_allocation_bom_state'))[0].n).toBe(0);
  } finally {await r.rollbackTransaction();await r.release();}
 });
 it('RLS isolates tenant state/history/capture and migration is forward-only',async()=>{
  await db.query('DROP ROLE IF EXISTS rd_allocation_bom_rls');await db.query('CREATE ROLE rd_allocation_bom_rls');await db.query('GRANT SELECT ON rd_allocation_bom_state,rd_allocation_bom_history,rd_allocation_bom_capture TO rd_allocation_bom_rls');
  const r=db.createQueryRunner();await r.connect();await r.startTransaction();
  try{await r.query('SET LOCAL ROLE rd_allocation_bom_rls');await r.query("SELECT set_config('app.tenant_id','OTHER',true)");for(const t of ['state','history','capture'])expect((await r.query(`SELECT count(*)::int n FROM rd_allocation_bom_${t}`))[0].n).toBe(0);}finally{await r.rollbackTransaction();await r.release();}
  await expect(new RdAllocationBomTracking1722920138000().down()).rejects.toThrow('Forward-only');
 });
});
