import 'reflect-metadata';
import db from './data-source';
import { AbnormalExpenseBasicsApplication } from './modules/extra-logistics/abnormal-expense-basics.application';
import { ExtraLogisticsAiConfiguration } from './modules/extra-logistics/extra-logistics-ai.configuration';
async function main(){
  const tenant=process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN',username=process.env.ADMIN_USERNAME;
  if(!username?.trim())throw Error('AI_READER_ADMIN_CONFIGURATION_REQUIRED');
  await db.initialize();
  try{const result=await new ExtraLogisticsAiConfiguration(db,new AbnormalExpenseBasicsApplication(db)).configureAdminReader(tenant,username);process.stdout.write(JSON.stringify(result)+'\n');}
  finally{await db.destroy();}
}
if(require.main===module)main().catch(error=>{process.stderr.write(error instanceof Error&&/^AI_READER_[A-Z_]+$/.test(error.message)?error.message+'\n':'AI_READER_CONFIGURATION_FAILED\n');process.exitCode=1;});
