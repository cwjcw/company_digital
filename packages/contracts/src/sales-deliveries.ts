import type { TablePermissionFieldDefinition } from './index';
export const salesDeliveryResource='sales-delivery-lines';
export const salesDeliverySourceOptions=[{value:'e10-main',label:'鼎捷E10'},{value:'tplus-kainan',label:'T+凯南智能'},{value:'tplus-kejia',label:'T+科加智能'}];
export const salesDeliveryHealthOptions=[['READY','核验完成'],['UNVERIFIED','尚未完成核验'],['SYNCING','正在核验'],['PROJECTING','正在更新投影'],['FAILED','来源同步失败'],['STALE','核验已过期']].map(([value,label])=>({value:value!,label:label!}));
export const salesDeliveryFields:TablePermissionFieldDefinition[]=[
  {key:'sourceAccount',label:'来源账套',type:'dictionary',editable:false,options:salesDeliverySourceOptions},
  {key:'documentNo',label:'销货单号',type:'text',editable:false},{key:'lineNumber',label:'单据行号',type:'text',editable:false},
  {key:'businessKind',label:'业务类型',type:'dictionary',editable:false,options:[{value:'SALE',label:'普通销货'},{value:'RETURN',label:'销售退货'},{value:'UNKNOWN',label:'未核实类型'}]},
  ...([['customerCode','客户编码'],['customerName','客户名称'],['orderNumber','销售订单号'],['itemCode','产品图号'],['itemName','产品名称']] as const).map(([key,label])=>({key,label,type:'text' as const,editable:false})),
  ...([['nativeQuantity','原始数量'],['quantity','净销货数量']] as const).map(([key,label])=>({key,label,type:'number' as const,exactNumeric:true,editable:false})),
  {key:'documentOn',label:'销货日期',type:'date',editable:false},{key:'shippingOn',label:'实际发货日期',type:'date',editable:false},
  {key:'sourceStatus',label:'单据状态',type:'dictionary',editable:false,options:[['VALID','有效'],['DRAFT','未审'],['VOID','作废'],['STOPPED','中止'],['UNKNOWN','未核实']].map(([value,label])=>({value:value!,label:label!}))},
  {key:'sourcePresent',label:'仍在核验范围内',type:'boolean',editable:false},
  {key:'orderLinkVerified',label:'订单关联已核验',type:'boolean',editable:false},
  {key:'originalDocumentNo',label:'原销货单号',type:'text',editable:false},
  {key:'syncState',label:'来源同步状态',type:'dictionary',editable:false,options:salesDeliveryHealthOptions},
  {key:'lastVerifiedAt',label:'来源最近核验时间',type:'datetime',editable:false},
  {key:'syncedAt',label:'本行最近更新时间',type:'datetime',editable:false}
];
