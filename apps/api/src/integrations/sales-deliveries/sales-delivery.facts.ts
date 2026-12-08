import Decimal from 'decimal.js';
import type { CanonicalSalesDeliveryLine } from '@kdos/canonical-model';
export const salesDeliverySources={
  'e10-main':{system:'E10',database:'E10_6.0.0.1.NEW.CHS',label:'鼎捷E10'},
  'tplus-kainan':{system:'T+',database:'UFTData741219_000012',label:'T+凯南智能'},
  'tplus-kejia':{system:'T+',database:'UFTData418971_000003',label:'T+科加智能'}
} as const;
export type SalesDeliverySource=keyof typeof salesDeliverySources;
const zero='00000000-0000-0000-0000-000000000000';
function text(raw:unknown,max=256):string|null{if(raw==null)return null;if(typeof raw!=='string'||raw.length>max)throw Error('SALES_DELIVERY_INVALID_SOURCE_TEXT');return raw.trim()||null;}
function identity(raw:unknown,source:SalesDeliverySource,required=false){const value=text(raw,100);if(!value||value===zero){if(required)throw Error('SALES_DELIVERY_MISSING_SOURCE_ID');return null;}if(source==='e10-main'?!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value):!/^\d{1,20}$/.test(value)||/^0+$/.test(value))throw Error('SALES_DELIVERY_INVALID_SOURCE_ID');return source==='e10-main'?value.toLowerCase():value;}
function dateOnly(raw:unknown,required=false){const value=text(raw,10);if(!value){if(required)throw Error('SALES_DELIVERY_MISSING_DATE');return null;}if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)throw Error('SALES_DELIVERY_INVALID_DATE');return value<'1900-01-01'?null:value;}
/** Exact source semantics, validated against the three real schemas and enum
 * dictionaries. Settlement state is deliberately separate from voucher state. */
export function canonicalSalesDelivery(source:SalesDeliverySource,raw:Record<string,unknown>):CanonicalSalesDeliveryLine{
  const config=salesDeliverySources[source];if(!config)throw Error('SALES_DELIVERY_INVALID_SOURCE');
  const sourceTable=text(raw.source_table,80)!;if(!(source==='e10-main'?['SALES_DELIVERY_D','SALES_RETURN_D']:['SA_SaleDelivery_b']).includes(sourceTable))throw Error('SALES_DELIVERY_INVALID_SOURCE_TABLE');
  const documentNo=text(raw.document_no);if(!documentNo)throw Error('SALES_DELIVERY_MISSING_DOCUMENT_NUMBER');
  const native=text(raw.native_quantity,80);if(native!==null&&!/^[-+]?\d{1,22}(?:\.\d{1,12})?$/.test(native))throw Error('SALES_DELIVERY_INVALID_QUANTITY');const nativeQuantity=native===null?null:new Decimal(native).toFixed();
  const businessCode=text(raw.business_code,30)??'',businessKind=source==='e10-main'?(sourceTable==='SALES_RETURN_D'&&businessCode==='26'?'RETURN':sourceTable==='SALES_DELIVERY_D'&&businessCode==='24'?'SALE':'UNKNOWN'):businessCode==='65'?'SALE':businessCode==='66'?'RETURN':'UNKNOWN';
  const headerState=text(raw.header_state,30),lineState=text(raw.line_state,30),sourceStatus=source==='e10-main'?(headerState==='V'||lineState==='V'?'VOID':headerState==='Y'&&lineState==='Y'?'VALID':headerState==='N'&&lineState==='N'?'DRAFT':'UNKNOWN'):headerState==='189'?'VALID':headerState==='181'?'DRAFT':headerState==='607'?'VOID':headerState==='231'?'STOPPED':'UNKNOWN';
  const sourceOrderId=identity(raw.source_order_id,source),sourceOrderLineId=identity(raw.source_order_line_id,source),orderNumber=text(raw.order_number),itemCode=text(raw.item_code),orderCustomerCode=text(raw.order_customer_code),modified=text(raw.modified_at,40);
  if(modified&&!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(modified))throw Error('SALES_DELIVERY_INVALID_MODIFIED_TIME');
  return {sourceKey:source,sourceSystem:config.system,sourceDatabase:config.database,sourceTable,
    sourceDocumentId:identity(raw.source_document_id,source,true)!,sourceLineId:identity(raw.source_line_id,source,true)!,lineNumber:text(raw.line_number,80),documentNo,businessKind,businessCode,
    customerCode:text(raw.customer_code),customerName:text(raw.customer_name,500),orderCustomerCode,sourceOrderId,sourceOrderLineId,orderNumber,itemCode,itemName:text(raw.item_name,1000),
    nativeQuantity,quantity:nativeQuantity!==null&&source==='e10-main'&&businessKind==='RETURN'?new Decimal(nativeQuantity).negated().toFixed():nativeQuantity,
    documentOn:dateOnly(raw.document_on,true)!,shippingOn:dateOnly(raw.shipping_on),modifiedAt:modified?modified+'+08:00':null,
    sourceStatus,sourcePresent:true,orderLinkVerified:(raw.order_link_verified===true||raw.order_link_verified===1)&&Boolean(sourceOrderId&&sourceOrderLineId&&orderNumber&&itemCode&&orderCustomerCode),originalDocumentNo:text(raw.original_document_no),headerState,lineState,settlementState:text(raw.settlement_state,30)
  };
}

/** Re-validate the staging contract before projecting it. A generic ERP import
 * cannot turn an unknown voucher state into VALID by supplying a display flag. */
export function validatedSalesDelivery(value:unknown):CanonicalSalesDeliveryLine{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('SALES_DELIVERY_INVALID_CANONICAL');const input=value as Record<string,any>,source=input.sourceKey as SalesDeliverySource;
  const row=canonicalSalesDelivery(source,{source_table:input.sourceTable,source_document_id:input.sourceDocumentId,source_line_id:input.sourceLineId,line_number:input.lineNumber,document_no:input.documentNo,document_on:input.documentOn,shipping_on:input.shippingOn,customer_code:input.customerCode,customer_name:input.customerName,order_customer_code:input.orderCustomerCode,source_order_id:input.sourceOrderId,source_order_line_id:input.sourceOrderLineId,order_number:input.orderNumber,item_code:input.itemCode,item_name:input.itemName,native_quantity:input.nativeQuantity,business_code:input.businessCode,header_state:input.headerState,line_state:input.lineState,settlement_state:input.settlementState,order_link_verified:input.orderLinkVerified,original_document_no:input.originalDocumentNo,modified_at:typeof input.modifiedAt==='string'?input.modifiedAt.replace(/\+08:00$/,''):input.modifiedAt});
  if(typeof input.sourcePresent!=='boolean'||input.sourceSystem!==row.sourceSystem||input.sourceDatabase!==row.sourceDatabase||input.businessKind!==row.businessKind||input.sourceStatus!==row.sourceStatus||input.quantity!==row.quantity)throw Error('SALES_DELIVERY_CANONICAL_MISMATCH');return {...row,sourcePresent:input.sourcePresent};
}
