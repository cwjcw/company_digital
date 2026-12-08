export interface CanonicalCustomer { code?: string; name: string; }
export interface CanonicalSupplier { code?: string; name: string; }
export interface CanonicalItem { number: string; name?: string; specification?: string; unit?: string; }
export interface CanonicalSalesOrderLine {
  lineNumber: number;
  item: CanonicalItem;
  quantity: string;
  deliveryDate?: string;
  remark?: string;
  sourcePayload?: Record<string, unknown>;
}
export interface CanonicalSalesOrder {
  sourceSystem: string;
  sourceKey: string;
  sourceDatabase?: string;
  orderNumber: string;
  orderDate?: string;
  customer?: CanonicalCustomer;
  salesperson?: string;
  enabled: boolean;
  sourceUpdatedAt?: string;
  lines: CanonicalSalesOrderLine[];
}

/** Sales documents are distinct from warehouse outbound movements. Every
 * physical source detail remains independently traceable across split shipments. */
export interface CanonicalSalesDeliveryLine {
  sourceKey: 'e10-main'|'tplus-kainan'|'tplus-kejia';
  sourceSystem: 'E10'|'T+'; sourceDatabase:string; sourceTable:string;
  sourceDocumentId:string; sourceLineId:string; lineNumber:string|null; documentNo:string;
  businessKind:'SALE'|'RETURN'|'UNKNOWN'; businessCode:string;
  customerCode:string|null; customerName:string|null; orderCustomerCode:string|null;
  sourceOrderId:string|null; sourceOrderLineId:string|null; orderNumber:string|null;
  itemCode:string|null; itemName:string|null;
  nativeQuantity:string|null; quantity:string|null;
  documentOn:string; shippingOn:string|null; modifiedAt:string|null;
  sourceStatus:'VALID'|'DRAFT'|'VOID'|'STOPPED'|'UNKNOWN'; sourcePresent:boolean;
  orderLinkVerified:boolean; originalDocumentNo:string|null;
  headerState:string|null; lineState:string|null; settlementState:string|null;
}
