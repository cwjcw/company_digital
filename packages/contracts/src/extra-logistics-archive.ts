import { extraLogisticsFields, extraLogisticsStatuses } from './extra-logistics';
import type { TablePermissionFieldDefinition } from './index';
export const extraLogisticsArchiveResource='extra-logistics-archive-copies';
export const extraLogisticsArchiveFields:TablePermissionFieldDefinition[]=[
  ...extraLogisticsFields.map(field=>({...field,...(['member','department','reference'].includes(field.type)||field.key==='stage_ids'?{type:'text' as const,multiple:false}:{}),editable:false})),
  {key:'current_expense_status',label:'当前异常单状态',type:'dictionary',editable:false,options:extraLogisticsStatuses.map(([value,label])=>({value,label}))},
  {key:'archive_valid',label:'当前归档有效',type:'boolean',editable:false},
  {key:'responsibility_decisions',label:'正式责任主体及事实',type:'structured',editable:false,filterable:false},
  {key:'approval_history',label:'归档审批记录',type:'structured',editable:false,filterable:false},
  {key:'opinion',label:'审批意见',type:'text',editable:false,filterable:false}
];
