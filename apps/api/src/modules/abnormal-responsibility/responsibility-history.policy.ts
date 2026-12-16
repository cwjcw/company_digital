import { ForbiddenException } from '@nestjs/common';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import type { TableFilterActor } from '../../common/filtering/table-filter.registry';

export const HISTORY = 'abnormal-responsibility-history';
export const HISTORY_DETAILS = 'abnormal-responsibility-history-details';
export const HISTORY_FACTS = 'abnormal-responsibility-history-facts';
export type HistoryActor = TableFilterActor & { abnormalExpenseTestMode?: boolean };
export const historyAdmin = (actor: HistoryActor) => actor.isSystemAdmin === true || actor.permissions.includes('*') || actor.moduleAdminCodes?.includes('abnormal-expense') === true || actor.abnormalExpenseTestMode === true;
export const historyCan = (actor: HistoryActor, resource: string, action = 'read') => historyAdmin(actor) || actor.permissions.includes(`${resource}:*:${action}`);
export const historyField = (actor: HistoryActor, resource: string, field: string) => historyAdmin(actor) || actor.permissions.includes(`${resource}:${field}:read`);
export function historyAssert(actor: HistoryActor, resource: string, action = 'read') {
  if (!actor.userId || !actor.tenantId || !historyCan(actor,resource,action)) throw new ForbiddenException('无历史责任查询权限');
}
export const historyColumns = Object.fromEntries(['id','document_no','category_code','category_name','subcategory_names','initiated_on','confirmed_at','primary_department_id','reason','bearing_amount'].map(key=>[key,key]));
export function historyScope(actor: HistoryActor, resource: string, params: unknown[], action='read') {
  if(historyAdmin(actor)) return "record.status='CONFIRMED' AND record.test_batch_id IS NULL";
  return `record.status='CONFIRMED' AND record.test_batch_id IS NULL AND (${buildDataScopeClause({resource,action,columns:historyColumns,actor:{...actor,moduleAdminCodes:[]},params,numericFields:['bearing_amount']})})`;
}
