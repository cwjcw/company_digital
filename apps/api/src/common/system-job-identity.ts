import type { DataSource } from 'typeorm';
/** Existing retained non-login system identity, created by Migration48. */
export const KDOS_SYSTEM_TASK_USER_ID='0199e000-0000-7000-8000-000000000001';
export async function systemJobIdentity(db:Pick<DataSource,'query'>,tenantId:string){
  if(!tenantId||tenantId!==(process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN'))throw Error('SYSTEM_JOB_TENANT_INVALID');
  const [user]=await db.query('SELECT id,username,enabled,tenant_id FROM users WHERE id=$1::uuid',[KDOS_SYSTEM_TASK_USER_ID]);
  if(user?.username!=='__kdos_system__'||user.enabled!==false||user.tenant_id!==tenantId)throw Error('SYSTEM_JOB_IDENTITY_INVALID');
  return {userId:KDOS_SYSTEM_TASK_USER_ID,tenantId,displayName:'KDOS系统任务'};
}
