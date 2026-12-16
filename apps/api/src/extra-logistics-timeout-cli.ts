import { ClassifiedApplication } from './modules/extra-logistics/classified.application';
import { ExtraLogisticsSalesQuery } from './modules/extra-logistics/extra-logistics-sales.query';
import 'reflect-metadata';
import db from './data-source';
import { NotificationService } from './modules/notifications/notification.service';
import { AbnormalExpenseBasicsApplication } from './modules/extra-logistics/abnormal-expense-basics.application';
import { ExtraLogisticsApplication } from './modules/extra-logistics/extra-logistics.application';
import { ExtraLogisticsWorkflow } from './modules/extra-logistics/extra-logistics.workflow';
import { ExtraLogisticsNotifications } from './modules/extra-logistics/extra-logistics.notifications';
import { ExtraLogisticsResponsibility } from './modules/extra-logistics/extra-logistics.responsibility';
import { ExtraLogisticsApprovalApplication } from './modules/extra-logistics/extra-logistics-approval.application';
import { ExtraLogisticsScheduledCommands } from './modules/extra-logistics/extra-logistics-scheduled.commands';
async function main(){
  const tenant=process.env.KDOS_ABNORMAL_TIMEOUT_TENANT_ID,mode=process.argv[2]??'DUE';
  if(!tenant||tenant!==(process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN'))throw Error('EXTRA_LOGISTICS_TIMEOUT_TENANT_REQUIRED');
  if(mode!=='DUE'&&mode!=='REPORT_INTERRUPTED'&&mode!=='REPORT_SCHEDULER')throw Error('EXTRA_LOGISTICS_TIMEOUT_COMMAND_INVALID');
  await db.initialize();
  try{
    const basics=new AbnormalExpenseBasicsApplication(db),main=new ExtraLogisticsApplication(basics),notifications=new NotificationService(db),notices=new ExtraLogisticsNotifications(notifications),workflow=new ExtraLogisticsWorkflow(main,basics,notices);
    const approval=new ExtraLogisticsApprovalApplication(main,basics,workflow,new ExtraLogisticsResponsibility(basics),notices);
    const commands=new ExtraLogisticsScheduledCommands(db,approval,basics,notifications,new ClassifiedApplication(basics,main,new ExtraLogisticsSalesQuery(),notifications));
    const result=mode==='REPORT_SCHEDULER'?await commands.reportSchedulerFailure(tenant,process.argv[3]??'',process.argv[4]??''):await commands.run(tenant,mode,process.argv[3]||null);
    process.stdout.write(JSON.stringify({mode,...result})+'\n');
  }finally{await db.destroy();}
}
if(require.main===module)main().catch(error=>{const message=error instanceof Error&&/^(EXTRA_LOGISTICS_TIMEOUT|SYSTEM_JOB)_[A-Z_]+$/.test(error.message)?error.message:'EXTRA_LOGISTICS_TIMEOUT_FAILED';process.stderr.write(message+'\n');process.exitCode=1;});
