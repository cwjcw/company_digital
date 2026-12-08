import { canonicalSalesDelivery } from './sales-delivery.facts';
const id='019b0000-0000-7000-8000-000000000001';
const e10={source_table:'SALES_DELIVERY_D',source_document_id:id,source_line_id:id,document_no:'SYNTHETIC-DELIVERY',document_on:'2026-12-08',shipping_on:'2026-12-07',customer_code:'SYNTHETIC',customer_name:'合成客户',order_customer_code:'SYNTHETIC',source_order_id:id,source_order_line_id:id,order_number:'SYNTHETIC-ORDER',item_code:'SYNTHETIC-ITEM',item_name:'合成产品',native_quantity:'0.00000001',business_code:'24',header_state:'Y',line_state:'Y',order_link_verified:1,modified_at:'2026-12-08T08:00:00.123456'};
const tplus={...e10,source_table:'SA_SaleDelivery_b',source_document_id:'100',source_line_id:'101',source_order_id:'102',source_order_line_id:'103',business_code:'65',header_state:'189',line_state:null,settlement_state:'428',shipping_on:null};
describe('verified sales-document source semantics',()=>{
  it('preserves exact native and signed net quantities, with actual shipping dates separate from document dates',()=>{
    const sale=canonicalSalesDelivery('e10-main',e10);expect(sale).toMatchObject({businessKind:'SALE',sourceStatus:'VALID',quantity:'0.00000001',shippingOn:'2026-12-07',orderLinkVerified:true,modifiedAt:'2026-12-08T08:00:00.123456+08:00'});
    expect(canonicalSalesDelivery('e10-main',{...e10,source_table:'SALES_RETURN_D',business_code:'26',native_quantity:'2.50',shipping_on:null})).toMatchObject({businessKind:'RETURN',nativeQuantity:'2.5',quantity:'-2.5',shippingOn:null});
    expect(canonicalSalesDelivery('e10-main',{...e10,native_quantity:null})).toMatchObject({nativeQuantity:null,quantity:null});
    expect(canonicalSalesDelivery('e10-main',{...e10,native_quantity:'0'}).quantity).toBe('0');
    expect(canonicalSalesDelivery('e10-main',{...e10,native_quantity:'-2'})).toMatchObject({businessKind:'SALE',quantity:'-2'});
  });
  it('uses formal T+ business and voucher enums without interpreting settlement as cancellation or negative quantities as business types',()=>{
    for(const settlement_state of ['428','180'])expect(canonicalSalesDelivery('tplus-kainan',{...tplus,settlement_state,native_quantity:'-1'})).toMatchObject({sourceStatus:'VALID',businessKind:'SALE',quantity:'-1',shippingOn:null});
    expect(canonicalSalesDelivery('tplus-kejia',{...tplus,business_code:'66',native_quantity:'-3.25'})).toMatchObject({businessKind:'RETURN',quantity:'-3.25'});
    for(const [header_state,sourceStatus] of [['607','VOID'],['181','DRAFT'],['231','STOPPED'],['50041','UNKNOWN']])expect(canonicalSalesDelivery('tplus-kainan',{...tplus,header_state}).sourceStatus).toBe(sourceStatus);
  });
  it('requires actual source identities and independently verified exact order/item linkage',()=>{
    expect(canonicalSalesDelivery('e10-main',{...e10,source_order_line_id:null}).orderLinkVerified).toBe(false);expect(canonicalSalesDelivery('e10-main',{...e10,order_link_verified:0}).orderLinkVerified).toBe(false);
    expect(canonicalSalesDelivery('e10-main',{...e10,line_state:'V'}).sourceStatus).toBe('VOID');expect(canonicalSalesDelivery('e10-main',{...e10,business_code:'UNKNOWN'}).businessKind).toBe('UNKNOWN');
    expect(()=>canonicalSalesDelivery('e10-main',{...e10,source_line_id:'not-a-real-id'})).toThrow('INVALID_SOURCE_ID');expect(()=>canonicalSalesDelivery('tplus-kainan',{...tplus,source_table:'ST_RDRecord_b'})).toThrow('INVALID_SOURCE_TABLE');
    expect(()=>canonicalSalesDelivery('e10-main',{...e10,document_on:'2026-02-30'})).toThrow('INVALID_DATE');expect(()=>canonicalSalesDelivery('e10-main',{...e10,native_quantity:0.1})).toThrow('SOURCE_TEXT');
  });
});
