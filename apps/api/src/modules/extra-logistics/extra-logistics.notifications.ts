import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { NotificationService } from '../notifications/notification.service';
import { EXTRA_LOGISTICS_EVENT } from '../notifications/notification-event.registry';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';
import { extraLogisticsFields } from '@kdos/contracts';
export type LogisticsNoticeKind='ASSIGNED'|'RECONFIRM'|'AI_RETURNED'|'RETURNED'|'COMPLETED'|'CC'|'CONFIG_ERROR'|'RETRACTED';
const titles:Record<LogisticsNoticeKind,string>={RETRACTED:'额外运杂费责任认定已撤销或作废',ASSIGNED:'额外运杂费待审批',RECONFIRM:'审批内容已变更，请重新确认',AI_RETURNED:'额外运杂费需补充信息',RETURNED:'额外运杂费已退回',COMPLETED:'额外运杂费流程处理完成',CC:'额外运杂费归档抄送',CONFIG_ERROR:'额外运杂费审批配置异常'};
@Injectable()
export class ExtraLogisticsNotifications {
  constructor(private readonly notifications:NotificationService){}
  async enqueueIn(m:EntityManager,row:ExpenseRow,kind:LogisticsNoticeKind,recipientId:string,actor:ExpenseActor,context:{taskId?:string;archiveCopyId?:string;dueAt?:Date|string;message?:string}={}){
    const root=(process.env.PUBLIC_WEB_URL??process.env.WEB_BASE_URL??'https://knplan.cuixiaoyuan.cn').replace(/\/$/,'');
    // Economic details stay in the authorized detail page; links grant no access.
    const dueAt=context.dueAt?new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(context.dueAt)):'';
    return this.notifications.enqueueEvent(actor.tenantId,{eventType:EXTRA_LOGISTICS_EVENT,channel:'WECHAT_WORK',dedupKey:`extra:${actor.tenantId}:${row.id}:${row.content_version}:${kind}:${row.status}:${row.version??0}:${row.current_stage??'none'}:${context.taskId??'record'}:${recipientId}`,createdBy:actor.userId,
      payload:{expenseId:row.id,contentVersion:row.content_version,recipientId,kind,taskId:context.taskId??null,title:titles[kind],documentNo:row.document_no??'',stage:extraLogisticsFields.find(field=>field.key==='current_stage')?.options?.find(option=>option.value===row.current_stage)?.label??'',dueAt,message:context.message??'请登录KDOS查看获权详情并处理。',link:`${root}/abnormal-expense/extra-logistics/${row.id}${context.taskId?`?task=${context.taskId}`:context.archiveCopyId?`?copy=${context.archiveCopyId}`:''}`}},m);
  }
}
