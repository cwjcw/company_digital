import { ConflictException, ForbiddenException } from '@nestjs/common';
import { RdOrderBomReportQueryService } from './rd-order-bom-report.query.service';

const allocationId='11111111-1111-4111-8111-111111111111';
const actor:any={tenantId:'TENANT_A',userId:'22222222-2222-4222-8222-222222222222',username:'研發',permissions:['rd-order-bom-report:*:read','rd-order-bom-report:*:update','rd-order-bom-report:rdExpectedDate:read','rd-order-bom-report:rdExpectedDate:update'],moduleAdminCodes:[],isSystemAdmin:false,tableDataScopes:[{resource:'rd-order-bom-report',scope:'ALL',actions:['read','update']}],requestId:'request-1',source:'web'};

function service(currentDate:string|null='2026-12-01') {
  const audit=jest.fn().mockResolvedValue([]);
  const manager={query:jest.fn(async(...args:any[])=>{
    const sql=String(args[0]);
    if(sql.includes('SELECT set_config'))return [];
    if(sql.includes('SELECT tracking.rd_expected_date'))return currentDate===undefined?[]:[{rdExpectedDate:currentDate}];
    if(sql.includes('UPDATE rd_allocation_bom_state'))return [{rdExpectedDate:'2026-12-20'}];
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
    await expect(instance.getExpectedDate(allocationId,actor)).resolves.toEqual({allocationId,rdExpectedDate:'2026-12-01'});
    expect(manager.query.mock.calls.some(([sql])=>sql.includes('tracking.allocation_id=$2::uuid'))).toBe(true);
  });
  it('does not expose the field without resource and field read permission',async()=>{
    const {instance,manager}=service();
    await expect(instance.getExpectedDate(allocationId,{...actor,permissions:[]})).rejects.toBeInstanceOf(ForbiddenException);
    expect(manager.query).not.toHaveBeenCalled();
  });
  it('requires both resource update and field update permission',async()=>{
    const {instance,manager}=service();
    await expect(instance.updateExpectedDate(allocationId,{expectedDate:'2026-12-01',rdExpectedDate:'2026-12-20'},{...actor,permissions:[]})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(instance.updateExpectedDate(allocationId,{expectedDate:'2026-12-01',rdExpectedDate:'2026-12-20'},{...actor,permissions:actor.permissions.filter((permission:string)=>!permission.endsWith(':update'))})).rejects.toBeInstanceOf(ForbiddenException);
    expect(manager.query).not.toHaveBeenCalled();
  });
  it('rejects invalid calendar dates and saves/clears with tenant, allocation identity, scope, and audit',async()=>{
    const {instance,manager,audit}=service();
    await expect(instance.updateExpectedDate(allocationId,{expectedDate:'2026-12-01',rdExpectedDate:'2026-02-30'},actor)).rejects.toThrow('有效的');
    const saved=await instance.updateExpectedDate(allocationId,{expectedDate:'2026-12-01',rdExpectedDate:'2026-12-20'},actor);
    expect(saved).toEqual({allocationId,rdExpectedDate:'2026-12-20'});
    const calls=manager.query.mock.calls as unknown as [string,unknown[]][];
    const update=calls.find(([sql])=>sql.includes('UPDATE rd_allocation_bom_state'))!;
    expect(update[0]).toContain('tenant_id=$1');expect(update[0]).toContain('allocation_id=$2::uuid');expect(update[1]).toEqual(['TENANT_A',allocationId,'2026-12-20']);
    expect(calls.find(([sql])=>sql.includes('INSERT INTO audit_logs'))?.[1]).toEqual(expect.arrayContaining(['TENANT_A',allocationId]));
    expect(audit).toHaveBeenCalledTimes(1);
  });
  it('rejects stale edits instead of overwriting a concurrent manual change',async()=>{
    const {instance,manager}=service('2026-12-02');
    await expect(instance.updateExpectedDate(allocationId,{expectedDate:'2026-12-01',rdExpectedDate:null},actor)).rejects.toBeInstanceOf(ConflictException);
    expect((manager.query.mock.calls as unknown as [string,unknown[]][]).some(([sql])=>sql.includes('UPDATE rd_allocation_bom_state'))).toBe(false);
  });
});
