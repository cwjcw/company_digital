import 'reflect-metadata';
import db from './data-source';
import { AbnormalExpenseBasicsApplication } from './modules/extra-logistics/abnormal-expense-basics.application';
import { ExtraLogisticsRoleInitialization } from './modules/extra-logistics/extra-logistics-role-initialization';
async function main(){
  const mode=process.argv[2]??'PLAN',username=process.env.ADMIN_USERNAME;
  if(!['PLAN','APPLY'].includes(mode)||!username?.trim())throw Error('WORKFLOW_DEFAULT_COMMAND_INVALID');
  await db.initialize();
  try{const result=await new ExtraLogisticsRoleInitialization(db,new AbnormalExpenseBasicsApplication(db)).initialize(process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN',username,mode==='APPLY');process.stdout.write(JSON.stringify(result)+'\n');}
  finally{await db.destroy();}
}
if(require.main===module)main().catch(error=>{process.stderr.write(error instanceof Error&&/^(WORKFLOW_DEFAULT|AI_READER)_[A-Z_]+$/.test(error.message)?error.message+'\n':'WORKFLOW_DEFAULT_CONFIGURATION_FAILED\n');process.exitCode=1;});
