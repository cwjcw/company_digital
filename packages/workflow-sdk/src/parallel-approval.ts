export type ParallelApprovalTask={id:string;assigneeId:string;contentVersion:number;status:'PENDING'|'APPROVED'|'RETURNED'|'TIMED_OUT'|'CANCELLED'};
export type ParallelApprovalDisposition={status:'WAITING'|'RECONFIRM'|'RETURNED'|'COMPLETE';currentHumanApprovals:number;timeouts:number};
/** Shared server policy. Timeouts terminate waiting but never become human
 * approvals; archive/economic validation remains with the business command. */
export function parallelApprovalDisposition(tasks:readonly ParallelApprovalTask[],contentVersion:number):ParallelApprovalDisposition{
  const active=tasks.filter(task=>task.status!=='CANCELLED');
  if(!Number.isInteger(contentVersion)||contentVersion<1||!active.length||new Set(active.map(task=>task.assigneeId)).size!==active.length)throw new Error('无效的并行审批阶段或重复审批人');
  const counts={currentHumanApprovals:active.filter(task=>task.status==='APPROVED'&&task.contentVersion===contentVersion).length,timeouts:active.filter(task=>task.status==='TIMED_OUT').length};
  if(active.some(task=>task.status==='RETURNED'))return {status:'RETURNED',...counts};
  if(active.some(task=>task.status==='APPROVED'&&task.contentVersion!==contentVersion))return {status:'RECONFIRM',...counts};
  return {status:active.some(task=>task.status==='PENDING')?'WAITING':'COMPLETE',...counts};
}
export function coalesceApprovalAssignees(entries:readonly {userId:string;role:string}[]){
  if(!entries.length||entries.some(entry=>!entry.userId||!entry.role))throw new Error('审批人员配置缺失');
  const byUser=new Map<string,Set<string>>();for(const entry of entries){if(!byUser.has(entry.userId))byUser.set(entry.userId,new Set());byUser.get(entry.userId)!.add(entry.role);}
  return [...byUser].sort(([left],[right])=>left.localeCompare(right)).map(([userId,roles])=>({userId,roles:[...roles].sort()}));
}
