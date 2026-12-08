import { isTableResourceModuleAdmin } from '@kdos/contracts';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { abnormalCostResources, abnormalCostFields, auditPermissionFields, type AbnormalCostResource } from '@kdos/contracts';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import type { TableFilterActor } from '../../common/filtering/table-filter.registry';
export type AbnormalActor = TableFilterActor & { requestId?: string };
export type CostRow = Record<string, any>;
/** Original row/workbook shape is retained only for historical compatibility.
 * Migrated basic writes/imports are closed at the old HTTP boundary; their
 * formal catalog and commands live in AbnormalExpenseBasicsApplication. */
export const legacyCostFields=(code:AbnormalCostResource)=>[...abnormalCostFields[code],...auditPermissionFields];
export function costResource(code: string) {
  const def = abnormalCostResources.find(r=>r.code===code);
  if (!def) throw new BadRequestException('异常费用资源无效');
  return def;
}
export function costAdmin(actor: AbnormalActor) { return actor.isSystemAdmin===true || actor.permissions.includes('*') || actor.moduleAdminCodes?.includes('workflow')===true; }
const JUDGMENT='abnormal-responsibility-judgments';
const ASSIGNEE_EDIT_FIELDS=new Set(['responsibility_allocations','responsibility_reason','judgment_evidence','loss_type','bearing_rule_id']);
const costResourceAdmin=(actor:AbnormalActor,code:string)=>costAdmin(actor)||isTableResourceModuleAdmin(code,actor.moduleAdminCodes);
const hasResourceGrant=(actor:AbnormalActor,code:string,action:string)=>costResourceAdmin(actor,code)||actor.permissions.includes(`${code}:*:${action}`);
const isAssignedJudge=(actor:AbnormalActor)=>Boolean(actor.userId);
export function costCan(actor: AbnormalActor, code: string, action: string) {
  if(code==='abnormal-cost-orders'&&!['read','export','batch_print'].includes(action))return false;
  if(hasResourceGrant(actor,code,action))return true;
  // A judgment assignment itself grants access to that user's own record only;
  // costScope below enforces the row boundary for every read/update query.
  return code===JUDGMENT&&isAssignedJudge(actor)&&(action==='read'||action==='update');
}
export function costField(actor: AbnormalActor, code: string, field: string, action: 'read'|'update') {
  if(costResourceAdmin(actor,code)||actor.permissions.includes(`${code}:${field}:${action}`))return true;
  if(code!==JUDGMENT||!isAssignedJudge(actor)||hasResourceGrant(actor,code,action))return false;
  return action==='read'||ASSIGNEE_EDIT_FIELDS.has(field);
}
export function costAssert(actor: AbnormalActor, code: string, action: string) { if(!costCan(actor,code,action)) throw new ForbiddenException('当前权限组没有此表的操作权限'); }
export const costColumns = (code: AbnormalCostResource) => Object.fromEntries([
  ['id','id'],['version','version'],...legacyCostFields(code).filter(f=>!['responsibility_judgments','abnormal_request_link'].includes(f.key)).map(f=>[f.key,({createdBy:'created_by',createdAt:'created_at',updatedBy:'updated_by',updatedAt:'updated_at'} as Record<string,string>)[f.key]??f.key])
]);
export function costScope(actor: AbnormalActor, code: AbnormalCostResource, action: string, params: unknown[]) {
  const base=code==='abnormal-cost-orders'?'record.deleted_at IS NULL AND record.is_active':'record.deleted_at IS NULL';
  if(costResourceAdmin(actor,code))return base;
  if(code===JUDGMENT&&!hasResourceGrant(actor,code,action)){
    params.push(actor.userId);
    return `(${base}) AND (record.judge_user_id=$${params.length}::uuid)`;
  }
  return `(${base}) AND (${buildDataScopeClause({resource:code,action,columns:{...costColumns(code),...(code==='abnormal-expense-categories'?{major_category:'major_category'}:{})},actor:{...actor,moduleAdminCodes:[]},params,numericFields:['estimated_amount','confirmed_amount','amount_min','amount_max','expense_bearing_ratio','required_quantity','abnormal_quantity','monthly_powder_kg','monthly_output_area','powder_coverage_rate','company_bearing_ratio','personnel_bearing_ratio','judgment_loss_amount','company_bearing_amount','personnel_bearing_amount']})})`;
}
export function costWriteFields(actor: AbnormalActor, code: AbnormalCostResource, body: CostRow, creating: boolean) {
  const fields=legacyCostFields(code);
  for(const key of Object.keys(body)) {
    const field=fields.find(f=>f.key===key);
    if(!field?.editable)throw new BadRequestException(`不可填写字段：${key}`);
    if(!(costField(actor,code,key,'update')&&(creating||costField(actor,code,key,'read'))) && !(creating && (costField(actor,code,key,'read') || !costCan(actor,code,'read'))))throw new ForbiddenException(`无字段编辑权限：${field.label}`);
  }
}
export function costCrop(actor: AbnormalActor, code: AbnormalCostResource, row: CostRow) {
  const columns=costColumns(code), out:CostRow={id:row.id,version:row.version};
  for(const field of legacyCostFields(code))if(costField(actor,code,field.key,'read'))out[field.key]=row[columns[field.key]??field.key];
  if(code===JUDGMENT&&Array.isArray(out.responsibility_allocations)&&!costField(actor,code,'personnel_bearing_amount','read'))out.responsibility_allocations=out.responsibility_allocations.map((allocation:CostRow)=>Object.fromEntries(Object.entries(allocation).filter(([key])=>!['responsibility_amount','adjusted_amount'].includes(key))));
  return out;
}
