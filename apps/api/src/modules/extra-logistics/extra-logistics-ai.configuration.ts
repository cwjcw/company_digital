import type { DataSource } from 'typeorm';
import { v7 as uuidv7 } from 'uuid';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import type { ExpenseActor } from './abnormal-expense.policy';
export async function configuredExpenseAdmin(db:DataSource,tenantId:string,username:string):Promise<ExpenseActor>{
  if(!tenantId||tenantId!==(process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN')||typeof username!=='string'||!username.trim())throw Error('AI_READER_ADMIN_CONFIGURATION_REQUIRED');
  const users=await db.query(`SELECT person.id,person.username,person.display_name FROM users person JOIN administrator_grants grant_row ON grant_row.tenant_id=person.tenant_id AND grant_row.user_id=person.id AND grant_row.system_admin=true WHERE person.tenant_id=$1 AND person.username=$2 AND person.enabled=true`,[tenantId,username]);
  if(users.length!==1)throw Error('AI_READER_ADMIN_IDENTITY_INVALID');
  const user=users[0];return {tenantId,userId:user.id,username:user.username,displayName:user.display_name,permissions:[],isSystemAdmin:true,requestId:uuidv7()};
}
/** Explicit deployment/operator command: bind the existing env-selected admin.
 * No account, password, administrator grant or permission group is created. */
export class ExtraLogisticsAiConfiguration {
  constructor(private readonly db:DataSource,private readonly basics:AbnormalExpenseBasicsApplication){}
  async configureAdminReader(tenantId:string,username:string){
    const actor=await configuredExpenseAdmin(this.db,tenantId,username),user={id:actor.userId};
    const roles=await this.basics.transaction(actor,m=>m.query("SELECT id,version,user_ids,is_enabled FROM abnormal_workflow_roles WHERE tenant_id=$1 AND role_code='AI_ANALYST' AND deleted_at IS NULL",[tenantId]));
    if(roles.length>1)throw Error('AI_READER_PROFILE_AMBIGUOUS');
    if(roles[0]?.is_enabled&&roles[0].user_ids?.length===1&&roles[0].user_ids[0]===user.id)return {configured:true,changed:false};
    await this.basics.save('abnormal-workflow-roles',roles[0]?.id??null,{role_code:'AI_ANALYST',user_ids:[user.id],is_enabled:true,...(roles[0]?{expectedVersion:roles[0].version}:{})},uuidv7(),actor);
    return {configured:true,changed:true};
  }
}
