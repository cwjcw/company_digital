import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { abnormalCostFields, abnormalExpenseBasicResources, abnormalExpenseConfigurationResources, abnormalExpenseNewBasicFields, auditPermissionFields, type TablePermissionFieldDefinition } from '@kdos/contracts';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import type { TableFilterActor } from '../../common/filtering/table-filter.registry';

export type ExpenseActor=TableFilterActor;
export type ExpenseRow=Record<string,any>;
const legacyBasicCodes=new Set(['incident-severity-levels','abnormal-expense-categories','abnormal-cost-orders','abnormal-cost-bearing-rules']);
export const expenseAdmin=(actor:ExpenseActor)=>actor.isSystemAdmin===true||actor.permissions.includes('*')||actor.moduleAdminCodes?.includes('abnormal-expense')===true;
export function expenseBasicDefinition(code:string){
  const definition=[...abnormalExpenseBasicResources,...abnormalExpenseConfigurationResources].find(row=>row.code===code);
  if(!definition)throw new BadRequestException('异常费用基础资料无效');return definition;
}
export function expenseBasicFields(code:string):TablePermissionFieldDefinition[]{
  expenseBasicDefinition(code);
  return code==='abnormal-cost-orders'?abnormalCostFields['abnormal-cost-orders']:abnormalExpenseNewBasicFields[code as keyof typeof abnormalExpenseNewBasicFields];
}
/** Retained workflow module administration applies only to the four migrated
 * tables it already managed, never to new history, AI, approvals or new tables. */
export const expenseResourceAdmin=(actor:ExpenseActor,code:string)=>expenseAdmin(actor)||legacyBasicCodes.has(code)&&actor.moduleAdminCodes?.includes('workflow')===true;
export function expenseCan(actor:ExpenseActor,code:string,action='read'){
  if(code==='abnormal-cost-orders'&&!['read','export','batch_print'].includes(action))return false;
  return expenseResourceAdmin(actor,code)||actor.permissions.includes(`${code}:*:${action}`);
}
export const expenseField=(actor:ExpenseActor,code:string,key:string,action:'read'|'update'='read')=>expenseResourceAdmin(actor,code)||actor.permissions.includes(`${code}:${key}:${action}`);
export function expenseAssert(actor:ExpenseActor,code:string,action='read'){
  if(!actor.userId||!actor.tenantId||!expenseCan(actor,code,action))throw new ForbiddenException('无此表操作权限');
}
export function expenseBasicColumns(code:string):Record<string,string>{
  return {...Object.fromEntries(['id','version','created_by','created_at','updated_by','updated_at',...expenseBasicFields(code).map(field=>field.key)].map(key=>[key,key])),createdBy:'created_by',createdAt:'created_at',updatedBy:'updated_by',updatedAt:'updated_at'};
}
/** Shared by table queries and update templates so a Chinese dictionary search
 * selects precisely the same records in both paths. */
export function expenseBasicSearch(code:string,search:unknown,actor:ExpenseActor,params:unknown[]){
  if(typeof search!=='string'||search.length>500)throw new BadRequestException('搜索条件无效');
  const fields=[...expenseBasicFields(code),...auditPermissionFields],columns=expenseBasicColumns(code);
  params.push(`%${search.replace(/[\\%_]/g,'\\$&')}%`);const index=params.length;
  const terms=fields.filter(f=>expenseField(actor,code,f.key)&&['text','number','dictionary','date','datetime'].includes(f.type)&&f.key!=='shares').map(f=>`record.${columns[f.key]}::text ILIKE $${index}`);
  for(const field of fields.filter(f=>f.type==='dictionary'&&expenseField(actor,code,f.key))){
    const matches=field.options?.filter(o=>o.label.includes(search)).map(o=>o.value)??[];
    if(matches.length){params.push(matches);terms.push(`record.${columns[field.key]}::text=ANY($${params.length}::text[])`);}
  }
  return terms.length?`(${terms.join(' OR ')})`:'false';
}
export function expenseBasicScope(actor:ExpenseActor,code:string,params:unknown[],action='read'){
  const base=code==='abnormal-cost-orders'?'record.deleted_at IS NULL AND record.is_active':'record.deleted_at IS NULL';
  return expenseResourceAdmin(actor,code)?base:`(${base}) AND (${buildDataScopeClause({resource:code,action,actor:{...actor,moduleAdminCodes:[]},params,columns:{...expenseBasicColumns(code),...(code==='abnormal-expense-categories'?{major_category:'major_category'}:{})},numericFields:expenseBasicFields(code).filter(f=>f.type==='number').map(f=>f.key),memberArrayFields:['user_ids']})})`;
}
export function expenseBasicCrop(actor:ExpenseActor,code:string,row:ExpenseRow){
  const result:ExpenseRow={id:row.id,version:row.version};
  for(const field of expenseBasicFields(code))if(expenseField(actor,code,field.key))result[field.key]=row[field.key];
  for(const [field,column] of Object.entries({createdBy:'created_by',createdAt:'created_at',updatedBy:'updated_by',updatedAt:'updated_at'}))if(expenseField(actor,code,field))result[field]=row[column];
  return result;
}
export function expenseWriteFields(actor:ExpenseActor,code:string,body:ExpenseRow,creating:boolean){
  for(const key of Object.keys(body)){
    const field=expenseBasicFields(code).find(f=>f.key===key);
    if(!field?.editable)throw new BadRequestException(`不可填写字段：${key}`);
    if(!(expenseField(actor,code,key,'update')&&(creating||expenseField(actor,code,key)))&&!(creating&&(expenseField(actor,code,key)||!expenseCan(actor,code,'read'))))throw new ForbiddenException(`无字段编辑权限：${field.label}`);
  }
}
export function expenseBasicDeletionSql(code:string){
  expenseBasicDefinition(code);
  const clauses=[`NOT EXISTS(SELECT 1 FROM abnormal_policy_references ref WHERE ref.tenant_id=record.tenant_id AND ref.resource='${code}' AND ref.record_id=record.id)`];
  const reference=code==='incident-severity-levels'?[['abnormal_responsibility_requests','severity_level_id'],['extra_logistics_expenses','severity_level_id']]:code==='abnormal-cost-bearing-rules'?[['abnormal_responsibility_judgments','bearing_rule_id']]:code==='abnormal-expense-categories'?[['extra_logistics_expenses','subcategory_id']]:code==='abnormal-occurrence-stages'?[['extra_logistics_expense_stages','stage_id']]:[];
  for(const [table,column] of reference)clauses.push(`NOT EXISTS(SELECT 1 FROM ${table} ref WHERE ref.tenant_id=record.tenant_id AND ref.${column}=record.id)`);
  if(code==='abnormal-expense-categories')clauses.push('NOT EXISTS(SELECT 1 FROM abnormal_responsibility_requests ref WHERE ref.tenant_id=record.tenant_id AND ref.major_category=record.major_category AND ref.sub_categories ? record.sub_category)');
  if(code==='incident-severity-levels')clauses.push('record.is_enabled=false');
  return clauses.join(' AND ');
}
