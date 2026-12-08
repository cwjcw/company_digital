import { ForbiddenException } from '@nestjs/common';
import { salesDeliveryResource, salesDeliveryFields } from '@kdos/contracts';
import { buildDataScopeClause } from '../../common/filtering/data-scope';
import type { TableFilterActor } from '../../common/filtering/table-filter.registry';
export const salesDeliveryColumns:Record<string,string>={id:'id',version:'version',sourceAccount:'source_key',documentNo:'document_no',lineNumber:'line_number',businessKind:'business_kind',customerCode:'customer_code',customerName:'customer_name',orderNumber:'order_number',itemCode:'item_code',itemName:'item_name',nativeQuantity:'native_quantity',quantity:'quantity',documentOn:'document_on',shippingOn:'shipping_on',sourceStatus:'source_status',sourcePresent:'source_present',orderLinkVerified:'order_link_verified',originalDocumentNo:'original_document_no',syncState:'sync_state',lastVerifiedAt:'last_verified_at',syncedAt:'synced_at',createdBy:'created_by',createdAt:'created_at',updatedBy:'updated_by',updatedAt:'updated_at'};
export const salesDeliveryAdmin=(actor:TableFilterActor)=>actor.isSystemAdmin===true||actor.permissions.includes('*')||actor.moduleAdminCodes?.includes('data')===true;
export const salesDeliveryCan=(actor:TableFilterActor,action='read')=>['read','export','batch_print'].includes(action)&&(salesDeliveryAdmin(actor)||actor.permissions.includes(`${salesDeliveryResource}:*:${action}`));
export const salesDeliveryField=(actor:TableFilterActor,key:string)=>salesDeliveryAdmin(actor)||actor.permissions.includes(`${salesDeliveryResource}:${key}:read`);
export function salesDeliveryAssert(actor:TableFilterActor,action='read') {if(!actor.tenantId||!actor.userId||!salesDeliveryCan(actor,action))throw new ForbiddenException('无销货表操作权限');}
export function salesDeliveryScope(actor:TableFilterActor,params:unknown[],action='read') {
  return salesDeliveryAdmin(actor)?'true':buildDataScopeClause({resource:salesDeliveryResource,action,actor:{...actor,moduleAdminCodes:[]},params,columns:salesDeliveryColumns,numericFields:salesDeliveryFields.filter(field=>field.type==='number').map(field=>field.key)});
}
