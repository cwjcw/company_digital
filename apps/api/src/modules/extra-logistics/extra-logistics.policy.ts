import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { extraLogisticsComputedFields, extraLogisticsFields, extraLogisticsResource } from '@kdos/contracts';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import { expenseAdmin, type ExpenseActor, type ExpenseRow } from './abnormal-expense.policy';
export const LOGISTICS=extraLogisticsResource;
export const logisticsColumns:Record<string,string>={...Object.fromEntries(extraLogisticsFields.filter(f=>!extraLogisticsComputedFields.has(f.key)).map(f=>[f.key,f.key])),id:'id',version:'version',createdBy:'created_by',createdAt:'created_at',updatedBy:'updated_by',updatedAt:'updated_at'};
export const logisticsCan=(actor:ExpenseActor,action='read')=>expenseAdmin(actor)||actor.permissions.includes(`${LOGISTICS}:*:${action}`);
export const logisticsField=(actor:ExpenseActor,key:string,action='read')=>expenseAdmin(actor)||actor.permissions.includes(`${LOGISTICS}:${key}:${action}`);
export function logisticsAssert(actor:ExpenseActor,action='read'){
  if(!actor.userId||!actor.tenantId||!logisticsCan(actor,action))throw new ForbiddenException('无额外运杂费操作权限');
}
export function logisticsScope(actor:ExpenseActor,params:unknown[],action='read'){
  return expenseAdmin(actor)?'record.deleted_at IS NULL':`record.deleted_at IS NULL AND (${buildDataScopeClause({resource:LOGISTICS,action,columns:logisticsColumns,actor:{...actor,moduleAdminCodes:[]},params,numericFields:['quantity','estimated_amount','actual_amount',...['company','department','personnel','third_party'].flatMap(p=>[p+'_ratio',p+'_amount'])]})})`;
}
export function logisticsCrop(actor:ExpenseActor,row:ExpenseRow){
  const result:ExpenseRow={id:row.id,version:row.version,contentVersion:row.content_version};
  if(logisticsField(actor,'actual_amount'))result.actualAmountManuallyChanged=row.actual_amount_manually_changed===true;
  for(const field of extraLogisticsFields)if(logisticsField(actor,field.key)&&Object.hasOwn(row,field.key))result[field.key]=row[field.key];
  if(logisticsField(actor,'sales_delivery_id')&&row.sales_delivery_id)result.salesDeliveryLabel=row.sales_delivery_label??'已保存销货关联';
  for(const key of ['createdBy','createdAt','updatedBy','updatedAt'])if(logisticsField(actor,key))result[key]=row[logisticsColumns[key]];
  return result;
}
export function logisticsWriteFields(actor:ExpenseActor,input:ExpenseRow,creating:boolean){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new BadRequestException('表单内容无效');
  for(const key of Object.keys(input)){
    const field=extraLogisticsFields.find(f=>f.key===key);if(!field?.editable)throw new BadRequestException(`不可填写字段：${key}`);
    if(!(logisticsField(actor,key,'update')&&(creating||logisticsField(actor,key))||creating&&(logisticsField(actor,key)||!logisticsCan(actor))))throw new ForbiddenException(`无字段编辑权限：${field.label}`);
  }
}
