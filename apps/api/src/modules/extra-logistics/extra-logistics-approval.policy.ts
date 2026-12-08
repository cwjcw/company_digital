import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { extraLogisticsApprovalEditKeys, extraLogisticsApprovalFields, extraLogisticsApprovalResource } from '@kdos/contracts';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import { expenseAdmin, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
export const APPROVAL=extraLogisticsApprovalResource;
export const approvalResourceGrant=(actor:ExpenseActor,action='read')=>expenseAdmin(actor)||actor.permissions.includes(`${APPROVAL}:*:${action}`);
/** Same narrow assignment authorization as the existing judgment module. An
 * explicit table grant uses its own fields/scope instead of this fallback. */
export const approvalCan=(actor:ExpenseActor,action='read')=>approvalResourceGrant(actor,action)||Boolean(actor.userId)&&['read','update'].includes(action);
export function approvalField(actor:ExpenseActor,key:string,action='read'){
  if(expenseAdmin(actor)||actor.permissions.includes(`${APPROVAL}:${key}:${action}`))return true;
  if(!actor.userId||approvalResourceGrant(actor,action))return false;
  return action==='read'||(extraLogisticsApprovalEditKeys as readonly string[]).includes(key);
}
export function approvalAssert(actor:ExpenseActor,action='read'){
  if(!actor.userId||!actor.tenantId||!approvalCan(actor,action))throw new ForbiddenException('无此审批任务操作权限');
}
export const approvalColumns:Record<string,string>={...Object.fromEntries(extraLogisticsApprovalFields.map(field=>[field.key,field.key])),id:'id',version:'version',createdBy:'created_by',createdAt:'created_at',updatedBy:'updated_by',updatedAt:'updated_at'};
export function approvalScope(actor:ExpenseActor,params:unknown[],action='read'){
  if(expenseAdmin(actor))return 'true';
  if(!approvalResourceGrant(actor,action)){params.push(actor.userId);return `record.assignee_id=$${params.length}::uuid AND record.status<>'CANCELLED'`;}
  return buildDataScopeClause({resource:APPROVAL,action,actor:{...actor,moduleAdminCodes:[]},columns:approvalColumns,params,numericFields:extraLogisticsApprovalFields.filter(field=>field.type==='number').map(field=>field.key)});
}
export function approvalWriteFields(actor:ExpenseActor,values:ExpenseRow){
  for(const key of Object.keys(values)){
    const field=extraLogisticsApprovalFields.find(field=>field.key===key);
    if(!field?.editable)throw new BadRequestException(`不可修改审批字段：${key}`);
    if(!approvalField(actor,key)||!approvalField(actor,key,'update'))throw new ForbiddenException(`无审批字段编辑权限：${field.label}`);
  }
}
