import { BadRequestException, ConflictException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { coalesceApprovalAssignees, parallelApprovalDisposition } from '@kdos/workflow-sdk';
import { allocateCents } from '../abnormal-cost/abnormal-cost-p0-calculation';
const Exact=Decimal.clone({precision:50,rounding:Decimal.ROUND_HALF_UP});
export const expenseParties=['company','department','personnel','third_party'] as const;
export type ExpenseParty=typeof expenseParties[number];
export type ExpenseRatios=Record<ExpenseParty,string|null>;
export function expenseMoney(value:unknown,label='实际金额'){
  let n:Decimal;try{if(!['number','string'].includes(typeof value)||String(value).trim()==='')throw Error();n=new Exact(String(value));}catch{throw new BadRequestException(`${label}必须是有效金额`);}
  if(!n.isFinite()||n.isNegative()||n.decimalPlaces()>2||n.gt('9999999999999999.99'))throw new BadRequestException(`${label}必须大于等于0且最多两位小数`);return n.toFixed(2);
}
export function expenseSeverity(amount:string){
  const value=new Exact(expenseMoney(amount));return value.lte(10000)?'一般事故':value.lte(50000)?'严重事故':value.lte(100000)?'重大事故':'特大事故';
}
export function fourPartyAmounts(amount:string,ratios:ExpenseRatios,final=false):Record<ExpenseParty,string|null>{
  const total=expenseMoney(amount),parts=expenseParties.map(id=>{
    const raw=ratios[id];if(raw===null)return {id,ratio:null};
    let n:Decimal;try{n=new Exact(raw);}catch{throw new BadRequestException('承担比例必须是有效数字');}
    if(!n.isFinite()||n.lt(0)||n.gt(100)||n.decimalPlaces()>1)throw new BadRequestException('承担比例必须为0至100且最多一位小数');
    return {id,ratio:n.toFixed(1)};
  });
  if(parts.some(p=>p.ratio===null)){
    if(final)throw new BadRequestException('四方承担比例必须全部明确');
    return Object.fromEntries(expenseParties.map(p=>[p,null])) as Record<ExpenseParty,null>;
  }
  if(!parts.reduce((sum,p)=>sum.plus(p.ratio!),new Exact(0)).eq(100)){
    if(final)throw new BadRequestException('公司、部门、个人及第三方承担比例合计必须为100%');
    return Object.fromEntries(expenseParties.map(p=>[p,null])) as Record<ExpenseParty,null>;
  }
  return allocateCents(total,parts as Array<{id:ExpenseParty;ratio:string}>) as Record<ExpenseParty,string>;
}
export type EconomicSubject={id:string;party:Exclude<ExpenseParty,'company'>;subjectId:string;ratio:string;facts:string;humanConfirmed:boolean};
export function validateEconomicSubjects(amount:string,ratios:ExpenseRatios,subjects:EconomicSubject[],involvedPersonnelIds:Set<string>){
  const pools=fourPartyAmounts(amount,ratios,true);
  if(new Set(subjects.map(s=>s.id)).size!==subjects.length)throw new BadRequestException('责任明细行ID重复');
  const amounts:Record<string,string>={};
  for(const party of ['department','personnel','third_party'] as const){
    const group=subjects.filter(s=>s.party===party),pool=pools[party]!;
    if(new Exact(pool).gt(0)&&!group.length)throw new BadRequestException(`${party==='department'?'部门':party==='personnel'?'个人':'第三方'}承担主体及责任依据必须明确`);
    for(const s of group){
      if(!s.subjectId||!s.facts.trim())throw new BadRequestException('责任主体和事实依据不能为空');
      if(party==='personnel'&&(!involvedPersonnelIds.has(s.subjectId)||!s.humanConfirmed))throw new BadRequestException('个人经济责任必须有明确人员及有效人工确认');
      if(new Exact(pool).gt(0)&&!s.humanConfirmed)throw new BadRequestException('经济责任必须完成人工确认');
    }
    if(group.length){try{Object.assign(amounts,allocateCents(pool,group.map(s=>({id:s.id,ratio:s.ratio}))));}catch{throw new BadRequestException('责任主体比例及明细金额必须与对应承担金额一致');}}
  }
  return {pools,amounts};
}
const shanghai=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
/** User correction, 2026-12-07: five calendar days, including weekends/holidays. */
export function approvalDeadline(start:Date){
  if(!Number.isFinite(start.getTime()))throw new BadRequestException('审批截止时间参数无效');
  const wall=shanghai.format(start),date=wall.slice(0,10),time=wall.slice(11);
  const dueDate=new Date(new Date(`${date}T00:00:00Z`).getTime()+5*86400000).toISOString().slice(0,10);
  return new Date(`${dueDate}T${time}.${String(start.getUTCMilliseconds()).padStart(3,'0')}+08:00`);
}
export const logisticsApprovalStages=['DEPARTMENT','MARKETING_FINANCE','ZHU_YONGYUAN','LIU_LIQIU','LIU_YIXIANG'] as const;
export type LogisticsApprovalStage=typeof logisticsApprovalStages[number];
export type ApprovalTaskState={id:string;assigneeId:string;representedRoles:string[];stage:LogisticsApprovalStage;contentVersion:number;status:'PENDING'|'APPROVED'|'RETURNED'|'TIMED_OUT'|'CANCELLED';dueAt:string};
export function approvalAssignees(entries:Array<{userId:string;role:string}>){
  try{return coalesceApprovalAssignees(entries);}catch{throw new ConflictException('审批人员配置缺失');}
}
export function nextApproval(stage:LogisticsApprovalStage,tasks:ApprovalTaskState[],contentVersion:number,actualAmount:string,canArchive:boolean):LogisticsApprovalStage|'ARCHIVED'|'PENDING_REVIEW'|null{
  let result:ReturnType<typeof parallelApprovalDisposition>;
  try{result=parallelApprovalDisposition(tasks.filter(t=>t.stage===stage),contentVersion);}catch{throw new ConflictException('当前审批阶段没有有效任务或人员重复');}
  if(result.status==='RETURNED')throw new ConflictException('当前流程已退回');
  if(result.status!=='COMPLETE')return null;
  if(stage==='DEPARTMENT')return 'MARKETING_FINANCE';if(stage==='MARKETING_FINANCE')return 'ZHU_YONGYUAN';if(stage==='ZHU_YONGYUAN')return 'LIU_LIQIU';
  if(stage==='LIU_LIQIU'&&new Exact(expenseMoney(actualAmount)).gt(5000))return 'LIU_YIXIANG';
  return canArchive?'ARCHIVED':'PENDING_REVIEW';
}
export function assertApprovalTask(task:ApprovalTaskState,actorId:string,expectedContentVersion:number,now:Date){
  if(task.assigneeId!==actorId)throw new ConflictException('当前操作人不是有效审批人');
  if(task.status!=='PENDING'||task.contentVersion!==expectedContentVersion||new Date(task.dueAt).getTime()<=now.getTime())throw new ConflictException('审批任务已变更、完成或超时，请刷新');
}
export function approvalChangeReason(before:Record<string,unknown>,after:Record<string,unknown>,reason:unknown){
  const changed=['actual_amount','company_ratio','department_ratio','personnel_ratio','third_party_ratio'].filter(key=>before[key]==null||after[key]==null?before[key]!==after[key]:!new Exact(String(before[key])).eq(String(after[key])));
  if(changed.length&&(typeof reason!=='string'||!reason.trim()))throw new BadRequestException('修改实际金额或承担比例必须填写修改原因');
  return changed;
}
