import { RdOrderBomReportQueryService } from './rd-order-bom-report.query.service';
import { createUnifiedBomMatcher, type UnifiedBomHead } from './unified-bom.matcher';
import { TablePrintService } from '../../common/printing/table-print.service';
import ExcelJS from 'exceljs';
import { rdOrderBomDetailColumns, rdOrderBomDivisionColumns, rdOrderBomOrderColumns, rdOrderBomReportFields } from '@kdos/contracts';

describe('Three-source existing report views',()=>{
 const heads:UnifiedBomHead[]=[
  {source:'tplus-kejia',bomId:'1',itemCode:'TPLUS-ONLY',version:'A',approved:true,disabled:false,modifiedAt:'2026-11-01',auditedAt:'2026-11-02'},
  {source:'tplus-kainan',bomId:'2',itemCode:'MULTI',version:'A',approved:true,disabled:false,modifiedAt:'2026-11-04',auditedAt:'2026-11-05'},
  {source:'e10-main',bomId:'3',itemCode:'MULTI',version:'B',approved:true,disabled:false,modifiedAt:'2026-11-01',auditedAt:'2026-11-02'}];
 const actor:any={tenantId:'TEST',userId:'u',permissions:['*'],isSystemAdmin:true,tableDataScopes:[]};
 const allocations=['TPLUS-ONLY','TPLUS-ONLY','MULTI','MISSING'].map((itemCode,i)=>({id:String(i),tenantId:'TEST',divisionId:'d',divisionName:'部门',orderNumber:'ORDER',itemCode,itemName:'产品',orderDate:'2026-11-01',allocationDate:'2026-11-01',rdExpectedDate:i===0?'2026-12-15':null,trackedBomStatus:itemCode==='MISSING'?'N':'Y',lockedWaitingDays:itemCode==='TPLUS-ONLY'?1:null,initialBomStatus:null,expectedShippingDate:'2026-12-01'}));
 const sqls:string[]=[];
 const db:any={transaction:async(...args:any[])=>args.at(-1)({query:async(sql:string)=>{sqls.push(sql);return sql.includes('FROM mps_order_allocations')?allocations.map(row=>({...row,rdExpectedDate:row.rdExpectedDate??null,canEditExpectedDate:sql.includes('AND (1=1)) AS "canEditExpectedDate"')})):[];}})};
 const registry:any={register:jest.fn()};const e10:any={read:jest.fn()};
 const unified:any={read:jest.fn().mockResolvedValue({enabled:true,match:createUnifiedBomMatcher(heads,true),syncText:'E10：正常；科加智能：正常；凯南智能：正常',warning:null})};
 const service=new RdOrderBomReportQueryService(db,registry,e10,unified);service.onModuleInit();
 const source=registry.register.mock.calls[0][0];
 const list=(view:string,extra:any={})=>source.listRows({actor,page:1,pageSize:100,search:'',filterGroup:null,context:{view},fieldKeys:['allocationDate','rdExpectedDate','initialBomStatus','itemCode','bomStatus','bomSources','bomApprovalDate','bomWaitingDays','currentWaitingDays','bomSourceNote','sourceSyncStatus','itemCount','existingBomItemCount','missingBomItemCount','completionRate'],action:'read',...extra});
 it('uses local exact-code snapshots for T+ only, with Y/N and no live E10 prerequisite',async()=>{
  const result=await list('detail');expect(result.total).toBe(4);
  expect(result.rows[0]).toMatchObject({itemCode:'TPLUS-ONLY',bomStatus:'Y',bomSources:'科加智能',bomWaitingDays:1});
  expect(result.rows[0].canEditExpectedDate).toBe(true);
  expect(result.rows.find((row:any)=>row.id==='0')?.rdExpectedDate).toBe('2026-12-15');expect(result.rows.find((row:any)=>row.id==='1')?.rdExpectedDate).toBeNull();
  expect(result.rows[2]).toMatchObject({itemCode:'MULTI',bomStatus:'Y',bomSources:'E10、凯南智能',bomApprovalDate:'2026-11-05 00:00:00',bomWaitingDays:null});
  expect(result.rows[3]).toMatchObject({bomStatus:'N'});expect(e10.read).not.toHaveBeenCalled();
 });
 it('returns a false row edit affordance when resource or field update permission is absent',async()=>{
  const readOnly={...actor,isSystemAdmin:false,permissions:['rd-order-bom-report:*:read','rd-order-bom-report:rdExpectedDate:read'],tableDataScopes:[{resource:'rd-order-bom-report',scope:'ALL',actions:['read']}]};
  const result=await list('detail',{actor:readOnly});
  expect(result.rows[0].canEditExpectedDate).toBe(false);
  expect(sqls.some(sql=>sql.includes('tracking.allocation_id IS NOT NULL AND (FALSE)'))).toBe(true);
 });
 it('deduplicates both sources and duplicate allocations consistently across all views',async()=>{
  for(const view of ['orders','divisions']){
   const result=await list(view);expect(result.total).toBe(1);
   expect(result.rows[0]).toMatchObject({itemCount:3,existingBomItemCount:2,missingBomItemCount:1,completionRate:66.67});
  }
 });
 it('uses new fields in shared advanced filters and complete export paging',async()=>{
  const result=await list('detail',{filterGroup:{logic:'AND',rules:[{field:'bomSources',operator:'contains',value:'科加智能'},{field:'bomStatus',operator:'eq',value:'Y'}]}});
  expect(result.total).toBe(2);
  const exported=await list('detail',{action:'export',filterGroup:{logic:'AND',rules:[{field:'bomStatus',operator:'eq',value:'N'}]}});
  expect(exported.rows).toHaveLength(1);expect(exported.rows[0].bomStatus).toBe('N');
 });
 it('filters and sorts the manual expected date by calendar date',async()=>{
  const result=await list('detail',{filterGroup:{logic:'AND',rules:[{field:'rdExpectedDate',operator:'eq',value:'2026-12-15'}]},sortField:'rdExpectedDate',sortOrder:'asc'});
  expect(result.rows).toHaveLength(1);expect(result.rows[0]).toMatchObject({id:'0',rdExpectedDate:'2026-12-15'});
 });
 it('does not return hidden fields or allow hidden-field filter/sort; applies read and export scopes',async()=>{
  const restricted={...actor,hasFieldPermission:(_r:string,key:string)=>key==='bomStatus'};
  const result=await list('detail',{actor:restricted});expect(Object.keys(result.rows[0]).sort()).toEqual(['bomStatus','canEditExpectedDate','canEditPmcRequiredDate','id']);
  await expect(list('detail',{actor:restricted,filterGroup:{logic:'AND',rules:[{field:'bomSources',operator:'contains',value:'科加'}]}})).rejects.toThrow('不能按该字段筛选');
  await expect(list('detail',{actor:restricted,sortField:'bomSources'})).rejects.toThrow('不能按该字段排序');
  const scoped={...actor,isSystemAdmin:false,permissions:['rd-order-bom-report:*:read','rd-order-bom-report:*:export'],tableDataScopes:[{resource:'rd-order-bom-report',actions:['read'],scope:'OWN'},{resource:'rd-order-bom-report',actions:['export'],scope:'OWN'}]};
  await list('detail',{actor:scoped,action:'export'});const allocationQuery=sqls.filter(sql=>sql.includes('FROM mps_order_allocations record')).at(-1)!;expect(allocationQuery).toContain('record.tenant_id=$1');
  expect(allocationQuery.match(/record.created_by/g)).toHaveLength(2);
 });
 it('unverified N stays N and does not accumulate a claimed confirmed missing-BOM wait',async()=>{
  unified.read.mockResolvedValueOnce({enabled:true,match:createUnifiedBomMatcher(heads,false),syncText:'科加智能：异常',warning:'科加智能：异常'});
  const result=await list('detail');expect(result.rows[3]).toMatchObject({bomStatus:'N',initialBomStatus:null});expect(result.syncWarning).toContain('异常');
 });
 it('removes retired detail fields from export/print and rejects their filter and sort',async()=>{
  const keys=['sourceModifiedTimes','sourceSyncStatus','bomSourceNote','currentWaitingDays'];
  for(const method of ['exportVariant','printVariant'])expect(source[method]({view:'detail'}).fields.map((f:any)=>f.key)).not.toEqual(expect.arrayContaining(keys));
  for(const key of keys){
   await expect(list('detail',{sortField:key})).rejects.toThrow('排序字段无效');
   await expect(list('detail',{filterGroup:{logic:'AND',rules:[{field:key,operator:'is_empty'}]}})).rejects.toThrow('不属于当前');
  }
  expect((await list('detail')).rows[0]).not.toHaveProperty('sourceSyncStatus');
 });
 it('filters initial blank separately from Y/N and sorts numeric waiting values',async()=>{
  const result=await list('detail',{filterGroup:{logic:'AND',rules:[{field:'initialBomStatus',operator:'is_empty'}]},sortField:'bomWaitingDays',sortOrder:'desc'});
  expect(result.total).toBe(4);expect(result.rows[0].bomWaitingDays).toBeGreaterThanOrEqual(1);
 });
 it('exports a real workbook with department display aliases and all matching Y/N rows',async()=>{
  const exports=new TablePrintService({has:()=>true,get:()=>source} as never,db);
  const buffer=await exports.exportXlsx('rd-order-bom-report',{context:{view:'detail'},columnKeys:['divisionId','itemCode','bomStatus','bomSources','allocationDate','initialBomStatus'],rangeType:'FILTERED'},actor);
  const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(buffer as never);const sheet=workbook.worksheets[0];
  expect(sheet.rowCount).toBe(5);expect(sheet.getCell('A2').text).toBe('部门');
  expect(sheet.getCell('C2').text).toBe('Y');expect(sheet.getCell('C5').text).toBe('N');
  expect(sheet.getCell('D2').text).toBe('科加智能');
 });
 it('exports each report tab with only that view’s registered columns',async()=>{
  const exports=new TablePrintService({has:()=>true,get:()=>source} as never,db);
  const views=[
   ['detail',rdOrderBomDetailColumns],['orders',rdOrderBomOrderColumns],['divisions',rdOrderBomDivisionColumns]
  ] as const;
  for(const [view,contract] of views){
   const expectedKeys=contract.map(([key])=>key);
   expect(source.exportVariant({view}).fields.map((field:any)=>field.key)).toEqual(expectedKeys);
   const buffer=await exports.exportXlsx('rd-order-bom-report',{context:{view},rangeType:'FILTERED'},actor);
   const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(buffer as never);
   const headers=workbook.worksheets[0]!.getRow(1).values as unknown[];
   expect(headers.slice(1)).toEqual(contract.map(([,label])=>label));
   if(view!=='detail'){
    const percentCol=contract.findIndex(([key])=>key==='completionRate')+1;
    expect(Number(workbook.worksheets[0]!.getCell(2,percentCol).value)).toBeCloseTo(0.6667,8);
    expect(workbook.worksheets[0]!.getColumn(percentCol).numFmt).toBe('0.00%');
   }
  }
 });
 it('exports opted-in percent cells as numeric ratios and preserves zero, 100%, and blank',async()=>{
  const fields=rdOrderBomReportFields.filter(field=>field.key==='completionRate');
  const percentSource={...source,exportVariant:()=>({fields,columns:{completionRate:'completion_rate'}}),printRows:async({page}:any)=>page===1?{rows:[{id:'p0',completionRate:0},{id:'p100',completionRate:100},{id:'pnull',completionRate:null}],total:3}: {rows:[],total:3}};
  const exports=new TablePrintService({has:()=>true,get:()=>percentSource} as never,db);
  const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(await exports.exportXlsx('rd-order-bom-report',{context:{view:'detail'},columnKeys:['completionRate']},actor) as never);
  const sheet=workbook.worksheets[0]!;
  expect([sheet.getCell('A2').value,sheet.getCell('A3').value,sheet.getCell('A4').value]).toEqual([0,1,'']);
  expect(sheet.getColumn(1).numFmt).toBe('0.00%');
 });
 it('returns typed candidates from all authorized computed rows with current filters and stable department ids',async()=>{
  expect(await source.candidateValues({actor,context:{view:'detail'},tableSearch:'',search:'科加',limit:50,fieldKey:'bomSources',filterGroup:{logic:'AND',rules:[{field:'bomStatus',operator:'eq',value:'Y'}]}})).toEqual({options:[{value:'科加智能',label:'科加智能'}],hasMore:false});
  expect(await source.candidateValues({actor,context:{view:'divisions'},tableSearch:'',search:'',limit:50,fieldKey:'divisionId',filterGroup:null})).toEqual({options:[{value:'d',label:'部门'}],hasMore:false});
  expect(await source.printResolvers.divisionId([{id:'row1',divisionId:'部门'}])).toEqual(new Map([['row1','部门']]));
 });
});
