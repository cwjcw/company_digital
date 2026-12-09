import { RdOrderBomReportQueryService } from './rd-order-bom-report.query.service';

describe('R&D order BOM report query source', () => {
  const division='11111111-1111-4111-8111-111111111111', tenant='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const itemId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const actor: any={tenantId:tenant,userId:'u1',permissions:[],moduleAdminCodes:['rd'],isSystemAdmin:false,tableDataScopes:[]};
  const allocations=[
    {id:'allocation-1',tenantId:tenant,divisionId:division,divisionName:'事业一部',orderNumber:'SO-1',itemCode:'ITEM-1',itemName:'品项',orderDate:'2026-11-01',expectedShippingDate:'2026-12-01'},
    {id:'allocation-2',tenantId:tenant,divisionId:division,divisionName:'事业一部',orderNumber:'SO-1',itemCode:'ITEM-1',itemName:'品项',orderDate:'2026-11-01',expectedShippingDate:'2026-12-01'}
  ];
  const e10={read:jest.fn().mockResolvedValue({sourceSnapshotAt:'2026-11-10',items:[{item_id:itemId,item_code:'ITEM-1'}],boms:[{bom_id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',item_id:itemId,approve_status:'Y'}]})};
  const registry={register:jest.fn()} as any;
  const state:any={activeGeneration:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',lastSuccessAt:new Date().toISOString(),lastStatus:'SUCCESS',lastErrorCode:null};
  const heads=[{bom_id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',item_id:itemId,item_code:'ITEM-1',version_times:'1',approve_status:'Y',approved_at:'2026-11-03 10:00:00'}];
  const dataSource={transaction:async (...args:any[])=>{const callback=args.at(-1);return callback({query:async(sql:string)=>{
    if(sql.includes('set_config')||sql.includes('SET TRANSACTION')||sql.includes('SET LOCAL enable_nestloop'))return [];
    if(sql.includes('DISTINCT record.division_id'))return [{value:division}];
    if(sql.includes('jsonb_to_recordset'))return [];
    if(sql.includes('FROM mps_order_allocations'))return allocations;
    if(sql.includes('FROM rd_bom_sync_state'))return [state];
    if(sql.includes('FROM rd_bom_master_heads'))return heads;
    throw new Error(`unexpected query: ${sql}`);
  }});}} as any;
  const service=new RdOrderBomReportQueryService(dataSource,registry,e10 as any);service.onModuleInit();
  beforeEach(()=>e10.read.mockClear());

  it('uses only approved allocations, reads due date from expected_shipping_date and joins local approved headers',async()=>{
    const source=registry.register.mock.calls[0][0];
    const result=await source.listRows({actor,page:1,pageSize:20,search:'',filterGroup:null,context:{view:'detail'},fieldKeys:['divisionId','orderNumber','itemCode','itemName','orderDate','customerDueDate','bomStatus','bomApprovalDate','bomWaitingDays','currentWaitingDays'],action:'read'});
    expect(e10.read).toHaveBeenCalledWith(['ITEM-1','ITEM-1']);
    expect(result.total).toBe(2);
    expect(result.rows[0]).toMatchObject({orderNumber:'SO-1',itemCode:'ITEM-1',itemName:'品项',orderDate:'2026-11-01 00:00:00',customerDueDate:'2026-12-01 00:00:00',bomStatus:'HAS_BOM'});
    expect(result.rows[0].bomWaitingDays).toBeNull(); // no reliable persisted completion: never derive new waits from ERP approval
    expect(result).not.toHaveProperty('matchIssue');
  });

  it('ANDs detail presets after effective status resolution before totals, candidates, exports and pagination',async()=>{
    const fixture=[{...allocations[0],trackedBomStatus:'Y',initialBomStatus:'N',rdExpectedDate:null,canEditExpectedDate:true},{...allocations[1],orderNumber:'SO-2',itemCode:'ITEM-2',trackedBomStatus:'N',initialBomStatus:'Y',rdExpectedDate:'2026-12-20',canEditExpectedDate:false}],completionSql:string[]=[],querySql:string[]=[];
    const db:any={transaction:async(...args:any[])=>args.at(-1)({query:async(sql:string)=>{querySql.push(sql);if(sql.includes('jsonb_to_recordset')){completionSql.push(sql);return[{order_number:'SO-1',item_code:'ITEM-1',completed:true}];}return sql.includes('FROM mps_order_allocations')?fixture:[];}})};
    const reg={register:jest.fn()},sourceService=new RdOrderBomReportQueryService(db,reg as any,{} as any,{read:async()=>({enabled:true,match:()=>({status:'HAS_BOM',approvalDate:null,bomVerified:true}),syncText:'synthetic',warning:null})} as any);sourceService.onModuleInit();const source=reg.register.mock.calls[0][0];
    const query:any={actor,page:1,pageSize:1,search:'',context:{view:'detail'},fieldKeys:['bomStatus','initialBomStatus','rdExpectedDate'],action:'read'};
    const all=await source.listRows(query),done=await source.listRows({...query,context:{view:'detail',detailView:'completed'}}),hand=await source.listRows({...query,context:{view:'detail',detailView:'in-hand'}});
    expect(completionSql[0]).toContain("JOIN LATERAL (");expect(completionSql[0]).toContain("r.order_number=t.order_number AND r.item_code=t.item_code");expect(completionSql[0]).toContain("i.source_order_id=o.source_order_id AND i.item_code=o.item_code");
    const completionIndex=querySql.findIndex(sql=>sql.includes('jsonb_to_recordset'));
    expect(querySql[completionIndex-1]).toBe('SET LOCAL enable_nestloop = off');
    expect(all.total).toBe(done.total+hand.total);expect(done.rows[0]).toMatchObject({id:'allocation-1',bomStatus:'Y',canEditExpectedDate:true});expect(hand.rows[0]).toMatchObject({id:'allocation-2',bomStatus:'N',canEditExpectedDate:false});
    const or={logic:'OR',rules:[{field:'bomStatus',operator:'eq',value:'N'},{field:'initialBomStatus',operator:'eq',value:'N'}]};
    expect((await source.listRows({...query,context:{view:'detail',detailView:'completed'},filterGroup:or})).rows[0].id).toBe('allocation-1');
    const candidates=await source.candidateValues({actor,context:{view:'detail',detailView:'in-hand'},fieldKey:'bomStatus',search:'',tableSearch:'',limit:50});expect(candidates.options).toEqual([{value:'N',label:'N'}]);
    expect((await source.printRows({...query,context:{view:'detail',detailView:'in-hand'},action:'export'})).rows[0].id).toBe('allocation-2');
    fixture[1].trackedBomStatus='Y';expect((await source.listRows({...query,context:{view:'detail',detailView:'in-hand'}})).total).toBe(1);expect((await source.listRows({...query,context:{view:'detail',detailView:'completed'}})).total).toBe(1);
    await expect(source.listRows({...query,context:{view:'detail',detailView:'invalid'}})).rejects.toThrow('二级视图无效');
    await expect(source.listRows({...query,context:{view:'orders',detailView:'completed'}})).rejects.toThrow('二级视图无效');
  });
  it('deduplicates summary item counts and excludes null statuses from the completion denominator',async()=>{
    const source=registry.register.mock.calls[0][0];
    const result=await source.listRows({actor,page:1,pageSize:20,search:'',filterGroup:null,context:{view:'orders'},fieldKeys:['orderNumber','itemCount','existingBomItemCount','missingBomItemCount','unmatchedBomItemCount','completionRate','orderBomStatus'],action:'read'});
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({itemCount:1,existingBomItemCount:1,missingBomItemCount:0,unmatchedBomItemCount:0,completionRate:100,orderBomStatus:'全部完成'});
    const selected=await source.printRows({actor,page:1,pageSize:20,search:'',context:{view:'orders'},ids:[String(result.rows[0].id)],fieldKeys:['orderNumber'],action:'export'});
    expect(selected.total).toBe(1);
  });

  it('keeps three report views and does not read E10 sales-order sources',async()=>{
    const source=registry.register.mock.calls[0][0];
    await expect(source.listRows({actor,page:1,pageSize:20,search:'',filterGroup:null,context:{view:'sales-orders'},fieldKeys:[],action:'read'})).rejects.toThrow('视图无效');
    expect(source.table).toBe('mps_order_allocations');
    expect(e10.read).not.toHaveBeenCalled();
  });

  it('candidate queries keep RLS tenant context and use stable division ids',async()=>{
    const source=registry.register.mock.calls[0][0];
    const rows=await source.runQuery('SELECT DISTINCT record.division_id::text value FROM mps_order_allocations record WHERE record.tenant_id=$1',[tenant]);
    expect(rows).toEqual([{value:division}]);
  });

  it('exports and prints BOM report dates as Shanghai calendar dates while preserving local source dates',()=>{
    const source=registry.register.mock.calls[0][0];
    expect(source.exportDisplayValue({key:'orderDate'},'2026-11-10 00:00:00')).toBe('2026-11-10');
    expect(source.exportDisplayValue({key:'bomApprovalDate'},'2026-11-09T16:30:00.000Z')).toBe('2026-11-10');
    expect(source.exportDisplayValue({key:'customerDueDate'},null)).toBe('');
    expect(source.exportDisplayValue({key:'bomWaitingDays'},12)).toBeUndefined();
    expect(source.printDisplayValue({key:'bomApprovalDate'},'2026-11-03 10:00:00')).toBe('2026-11-03');
    expect(source.exportDisplayValue({key:'initialBomStatus'},null)).toBe('');
    expect(source.printDisplayValue({key:'initialBomStatus'},null)).toBe('');
    expect(source.exportDisplayValue({key:'initialBomStatus'},'Y')).toBeUndefined();
  });

  it('preserves the last usable index on sync failure and returns a visible freshness warning',async()=>{
    state.lastStatus='FAILED';state.lastErrorCode='E10_READ_OR_SYNC_FAILURE';
    const source=registry.register.mock.calls[0][0];
    const result=await source.listRows({actor,page:1,pageSize:20,search:'',filterGroup:null,context:{view:'detail'},fieldKeys:['orderNumber'],action:'read'});
    expect(result.total).toBe(2);expect(result.syncWarning).toContain('E10 BOM索引');
    state.lastStatus='SUCCESS';state.lastErrorCode=null;
  });

  it('resolves order progress status from exact E10 item code and any approved E10 BOM head',async()=>{
    const result=await service.resolveBomStatuses(['ITEM-1','NOT-IN-E10'],tenant);
    expect(e10.read).toHaveBeenCalledWith(['ITEM-1','NOT-IN-E10'],true);
    expect(result.statuses.get('ITEM-1')).toBe('HAS_BOM');
    expect(result.statuses.get('NOT-IN-E10')).toBe('NO_BOM');
  });

  it('returns N and logs through the resolver contract when E10 query fails',async()=>{
    e10.read.mockRejectedValueOnce(new Error('synthetic query failure'));
    const result=await service.resolveBomStatuses(['ITEM-1'],tenant);
    expect(result.statuses.get('ITEM-1')).toBe('NO_BOM');
    expect(result.warning).toContain('查询失败');
  });
});
