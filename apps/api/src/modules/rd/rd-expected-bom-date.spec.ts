import { ConflictException, ForbiddenException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RdOrderBomReportQueryService } from './rd-order-bom-report.query.service';

const allocationId='11111111-1111-4111-8111-111111111111';
const actor:any={tenantId:'TENANT_A',userId:'22222222-2222-4222-8222-222222222222',username:'研發',permissions:['rd-order-bom-report:*:read','rd-order-bom-report:*:update','rd-order-bom-report:rdExpectedDate:read','rd-order-bom-report:rdExpectedDate:update'],moduleAdminCodes:[],isSystemAdmin:false,tableDataScopes:[{resource:'rd-order-bom-report',scope:'ALL',actions:['read','update']}],requestId:'request-1',source:'web'};

function service(currentDate:string|null='2026-12-01') {
  let storedDate:string|null|undefined=currentDate,storedVersion=currentDate==='2026-12-02'?2:1;
  const audit=jest.fn().mockResolvedValue([]);
  const manager={query:jest.fn(async(...args:any[])=>{
    const sql=String(args[0]);
    if(sql.includes('SELECT set_config'))return [];
    if(sql.includes('SELECT tracking.rd_expected_date'))return storedDate===undefined?[]:[{rdExpectedDate:storedDate,version:storedVersion}];
    if(sql.includes('UPDATE rd_allocation_bom_state')){storedDate=args[1][3];storedVersion++;return [[{rdExpectedDate:storedDate,version:storedVersion}],1];}
    if(sql.includes('INSERT INTO audit_logs'))return audit(sql);
    throw new Error(`unexpected SQL ${sql}`);
  })};
  const db:any={transaction:jest.fn(async(callback:any)=>callback(manager))};
  const instance=new RdOrderBomReportQueryService(db,{register:jest.fn()} as any,{} as any);
  return {instance,manager,audit};
}

describe('研发预计日期分配级维护',()=>{
  it('reloads the latest date by tenant and stable allocation ID before opening edit',async()=>{
    const {instance,manager}=service();
    await expect(instance.getExpectedDate(allocationId,actor)).resolves.toEqual({allocationId,rdExpectedDate:'2026-12-01',version:1});
    expect(manager.query.mock.calls.some(([sql])=>sql.includes('tracking.allocation_id=$2::uuid'))).toBe(true);
  });
  it('does not expose the field without resource and field read permission',async()=>{
    const {instance,manager}=service();
    await expect(instance.getExpectedDate(allocationId,{...actor,permissions:[]})).rejects.toBeInstanceOf(ForbiddenException);
    expect(manager.query).not.toHaveBeenCalled();
  });
  it('requires both resource update and field update permission',async()=>{
    const {instance,manager}=service();
    await expect(instance.updateExpectedDate(allocationId,{expectedVersion:1,rdExpectedDate:'2026-12-20'},{...actor,permissions:[]})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(instance.updateExpectedDate(allocationId,{expectedVersion:1,rdExpectedDate:'2026-12-20'},{...actor,permissions:actor.permissions.filter((permission:string)=>!permission.endsWith(':update'))})).rejects.toBeInstanceOf(ForbiddenException);
    expect(manager.query).not.toHaveBeenCalled();
  });
  it('rejects invalid calendar dates and saves/clears with tenant, allocation identity, scope, and audit',async()=>{
    const {instance,manager,audit}=service();
    await expect(instance.updateExpectedDate(allocationId,{expectedVersion:1,rdExpectedDate:'2026-02-30'},actor)).rejects.toThrow('有效的');
    const saved=await instance.updateExpectedDate(allocationId,{expectedVersion:1,rdExpectedDate:'2026-12-20'},actor);
    expect(saved).toEqual({allocationId,rdExpectedDate:'2026-12-20',version:2});
    const calls=manager.query.mock.calls as unknown as [string,unknown[]][];
    const update=calls.find(([sql])=>sql.includes('UPDATE rd_allocation_bom_state'))!;
    expect(update[0]).toContain('tenant_id=$1');expect(update[0]).toContain('allocation_id=$2::uuid');expect(update[1]).toEqual(['TENANT_A',allocationId,1,'2026-12-20']);
    expect(calls.find(([sql])=>sql.includes('INSERT INTO audit_logs'))?.[1]).toEqual(expect.arrayContaining(['TENANT_A',allocationId]));
    expect(audit).toHaveBeenCalledTimes(1);
  });
  it('accepts a null original date for first entry and clearing followed by re-entry',async()=>{
    const {instance,manager,audit}=service(null);
    await expect(instance.updateExpectedDate(allocationId,{expectedVersion:1,rdExpectedDate:'2026-12-20'},actor))
      .resolves.toEqual({allocationId,rdExpectedDate:'2026-12-20',version:2});
    expect(manager.query.mock.calls.some(([sql,args])=>String(sql).includes('UPDATE rd_allocation_bom_state')&&args?.[3]==='2026-12-20')).toBe(true);
    expect(audit).toHaveBeenCalledTimes(1);
    await expect(instance.updateExpectedDate(allocationId,{expectedVersion:2,rdExpectedDate:null},actor))
      .resolves.toEqual({allocationId,rdExpectedDate:null,version:3});
    expect(audit).toHaveBeenCalledTimes(2);
    await expect(instance.updateExpectedDate(allocationId,{expectedVersion:3,rdExpectedDate:'2026-12-21'},actor))
      .resolves.toEqual({allocationId,rdExpectedDate:'2026-12-21',version:4});
    expect(audit).toHaveBeenCalledTimes(3);
  });
  it('rejects missing original value and malformed allocation identity before opening a transaction',async()=>{
    const {instance,manager}=service(null);
    await expect(instance.updateExpectedDate(allocationId,{rdExpectedDate:'2026-12-20'},actor)).rejects.toThrow('必须提供');
    await expect(instance.updateExpectedDate('bad-id',{expectedVersion:1,rdExpectedDate:'2026-12-20'},actor)).rejects.toThrow('记录ID或版本无效');
    expect(manager.query).not.toHaveBeenCalled();
  });
  it('does not create audit churn when null remains null',async()=>{
    const {instance,audit}=service(null);
    await expect(instance.updateExpectedDate(allocationId,{expectedVersion:1,rdExpectedDate:null},actor))
      .resolves.toEqual({allocationId,rdExpectedDate:null,version:1});
    expect(audit).not.toHaveBeenCalled();
  });
  it('rejects stale edits instead of overwriting a concurrent manual change',async()=>{
    const {instance,manager}=service('2026-12-02');
    await expect(instance.updateExpectedDate(allocationId,{expectedVersion:1,rdExpectedDate:null},actor)).rejects.toBeInstanceOf(ConflictException);
    expect((manager.query.mock.calls as unknown as [string,unknown[]][]).some(([sql])=>sql.includes('UPDATE rd_allocation_bom_state'))).toBe(false);
  });
  it('keeps web date batch at 50000, accepts exactly 50000 idempotently, and rejects 50001 with its actual count',async()=>{
    const records=Array.from({length:50000},(_,index)=>({id:`00000000-0000-4000-8000-${(index+1).toString(16).padStart(12,'0')}`,expectedVersion:1}));
    const body={records,rdExpectedDate:null,idempotencyKey:'33333333-3333-4333-8333-333333333333'};
    const requestHash=createHash('sha256').update(JSON.stringify({records,rdExpectedDate:null})).digest('hex');
    const manager={query:jest.fn(async(sql:string)=>sql.includes('SELECT request_hash,response_json')?[{request_hash:requestHash,response_json:{succeeded:0,unchanged:50000,failed:0}}]:[])};
    const db:any={transaction:jest.fn(async(callback:any)=>callback(manager))};
    const instance=new RdOrderBomReportQueryService(db,{register:jest.fn()} as any,{} as any);
    const batchActor={...actor,permissions:[...actor.permissions,'rd-order-bom-report:*:batch_update'],tableDataScopes:[{resource:'rd-order-bom-report',scope:'ALL',actions:['read','update','batch_update']}]};
    await expect(instance.batchUpdateExpectedDates(body,batchActor)).resolves.toMatchObject({succeeded:0,unchanged:50000,repeated:true});
    const overflow={...body,records:[...records,{id:'00000000-0000-4000-8000-000000000001',expectedVersion:1}]};
    await expect(instance.batchUpdateExpectedDates(overflow,batchActor)).rejects.toThrow('当前请求包含50001条记录，超过单次日期批量修改上限50000条');
    expect(db.transaction).toHaveBeenCalledTimes(1);
  });
});
