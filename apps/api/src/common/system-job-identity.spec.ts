import { KDOS_SYSTEM_TASK_USER_ID,systemJobIdentity } from './system-job-identity';
describe('retained non-login system job identity',()=>{
  const tenant=process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN';
  const user={id:KDOS_SYSTEM_TASK_USER_ID,username:'__kdos_system__',enabled:false,tenant_id:tenant};
  it('uses the existing disabled identity without manufacturing administrator grants',async()=>{
    const query=jest.fn(async(sql:string)=>{void sql;return [user];});expect(await systemJobIdentity({query} as never,tenant)).toMatchObject({userId:KDOS_SYSTEM_TASK_USER_ID,tenantId:tenant});expect(query).toHaveBeenCalledTimes(1);expect(query.mock.calls[0]?.[0]).not.toMatch(/INSERT|UPDATE|administrator_grants/);
  });
  it.each([null,{...user,enabled:true},{...user,username:'admin'},{...user,tenant_id:'OTHER_TENANT'}])('rejects a missing, enabled, substituted or foreign-tenant identity',async replacement=>{
    await expect(systemJobIdentity({query:async()=>replacement?[replacement]:[]} as never,tenant)).rejects.toThrow('SYSTEM_JOB_IDENTITY_INVALID');
  });
  it('rejects tenant switching before querying any identity',async()=>{
    const query=jest.fn();await expect(systemJobIdentity({query} as never,'OTHER_TENANT')).rejects.toThrow('SYSTEM_JOB_TENANT_INVALID');expect(query).not.toHaveBeenCalled();
  });
});
