import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { ExtraLogisticsWorkflow } from './extra-logistics.workflow';
import { ExtraLogisticsResponsibility } from './extra-logistics.responsibility';
import { ExtraLogisticsNotifications } from './extra-logistics.notifications';
import { expenseText } from './abnormal-expense-basics.domain';
import { expenseAdmin, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
import { LOGISTICS } from './extra-logistics.policy';
/** Exceptional compensation is an audited administrator command. It never
 * edits the initiator's originals or forges any approver's signature. */
@Injectable()
export class ExtraLogisticsLifecycle {
  constructor(private readonly app:ExtraLogisticsApplication,private readonly commands:AbnormalExpenseBasicsApplication,private readonly workflow:ExtraLogisticsWorkflow,private readonly responsibility:ExtraLogisticsResponsibility,private readonly notices:ExtraLogisticsNotifications){}
  async act(id:string,raw:unknown,key:unknown,actor:ExpenseActor){
    if(!expenseAdmin(actor))throw new ForbiddenException('撤销、作废和已归档改判须由获授权异常费用管理员执行');
    if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(key=>!['expectedVersion','action','reason'].includes(key)))throw new BadRequestException('生命周期操作内容无效');
    const body=raw as ExpenseRow;if(!['WITHDRAW','VOID','REJUDGE'].includes(body.action)||!Number.isInteger(body.expectedVersion))throw new BadRequestException('生命周期动作或版本无效');
    const reason=expenseText(body.reason,'撤销/作废/改判原因',4000,true);
    return this.app.transaction(actor,async m=>{
      await this.app.rowIn(m,id,actor);await this.app.rowIn(m,id,actor,'update');
      return this.commands.receiptIn(m,actor,key,{id,body,operation:'lifecycle'},async()=>{
        const row=await this.app.rowIn(m,id,actor,'update',body.expectedVersion,true);
        if(['DRAFT','VOID'].includes(row.status)||body.action==='WITHDRAW'&&row.status==='WITHDRAWN'||body.action==='REJUDGE'&&row.status!=='ARCHIVED')throw new ConflictException('当前状态不允许此操作；改判仅适用于已正式归档单据');
        if(row.workflow_instance_id)await m.query('SELECT id FROM abnormal_workflow_instances WHERE tenant_id=$1 AND id=$2::uuid FOR UPDATE',[actor.tenantId,row.workflow_instance_id]);
        const status=body.action==='REJUDGE'?'RETURNED':body.action==='WITHDRAW'?'WITHDRAWN':'VOID';
        await this.responsibility.retractIn(m,row,body.action==='REJUDGE'?'PENDING_REVIEW':body.action==='WITHDRAW'?'WITHDRAWN':'VOID',reason,actor);
        await m.query("UPDATE extra_logistics_ai_jobs SET status='STALE',lease_token=NULL,lease_until=NULL,finished_at=now() WHERE tenant_id=$1 AND expense_id=$2::uuid AND status IN('QUEUED','RETRY','PROCESSING')",[actor.tenantId,id]);
        await m.query("UPDATE extra_logistics_approval_tasks SET status='CANCELLED',completed_at=now(),updated_by=$3::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND expense_id=$2::uuid AND status='PENDING'",[actor.tenantId,id,actor.userId]);
        // A request for rejudgment preserves the original completed instance;
        // resubmission creates another instance and AI input/content version.
        if(body.action!=='REJUDGE'&&row.workflow_instance_id)await m.query('UPDATE abnormal_workflow_instances SET status=$3,current_stage=NULL,completed_at=now(),updated_by=$4::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,row.workflow_instance_id,status,actor.userId]);
        await m.query('UPDATE extra_logistics_expenses SET status=$3,current_stage=NULL,archived_at=NULL,updated_by=$4::text,updated_at=now(),version=version+1 WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,id,status,actor.userId]);
        const [after]=await m.query('SELECT * FROM extra_logistics_expenses WHERE tenant_id=$1 AND id=$2::uuid',[actor.tenantId,id]);
        await this.workflow.eventIn(m,row,body.action==='REJUDGE'?'REJUDGMENT_REQUESTED':status,actor.userId,{reason,before:{status:row.status},after:{status}});
        await this.notices.enqueueIn(m,after,body.action==='REJUDGE'?'RETURNED':'RETRACTED',row.initiator_id,actor,{message:body.action==='REJUDGE'?'原责任认定已停止纳入有效历史。请补充材料后重新提交AI和完整人工审批。':status==='WITHDRAWN'?'本单已由获授权人员撤销，原责任记录停止纳入有效历史，既有事实及审批记录继续保留。':'本单已由获授权人员作废，原责任记录停止纳入有效历史，既有事实及审批记录继续保留。'});
        await this.commands.auditIn(m,actor,LOGISTICS,id,'extra_logistics.lifecycle_changed',row,{status,reason,action:body.action},'workflow');return {id,version:after.version,status};
      });
    });
  }
}
