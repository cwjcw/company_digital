import type { TablePermissionFieldDefinition } from './index';
import { extraLogisticsFields, extraLogisticsStatuses } from './extra-logistics';
export const extraLogisticsApprovalResource='extra-logistics-approval-tasks';
export const extraLogisticsApprovalEditKeys=['actual_amount','company_ratio','department_ratio','personnel_ratio','third_party_ratio','reasoning','corrective_action','corrective_due_on','responsibility_decisions','opinion','financial_confirmation'] as const;
export const extraLogisticsApprovalFields:TablePermissionFieldDefinition[]=[
  {key:'stage_key',label:'审批节点',type:'dictionary',editable:false,options:extraLogisticsFields.find(field=>field.key==='current_stage')!.options},
  {key:'assignee_id',label:'审批人员',type:'member',editable:false},
  {key:'status',label:'任务状态',type:'dictionary',editable:false,options:[['PENDING','待审批'],['APPROVED','已人工确认'],['RETURNED','已退回'],['TIMED_OUT','已超时'],['CANCELLED','已取消']].map(([value,label])=>({value:value!,label:label!}))},
  {key:'due_at',label:'截止时间',type:'datetime',editable:false},{key:'completed_at',label:'处理时间',type:'datetime',editable:false},
  {key:'represented_roles',label:'代表部门及角色',type:'structured',editable:false,filterable:false},
  {key:'expense_status',label:'异常单状态',type:'dictionary',editable:false,options:extraLogisticsStatuses.map(([value,label])=>({value,label}))},
  ...extraLogisticsFields.filter(field=>!['status','current_stage'].includes(field.key)).map(field=>({...field,editable:(extraLogisticsApprovalEditKeys as readonly string[]).includes(field.key)})),
  {key:'responsibility_decisions',label:'责任主体及事实确认',type:'structured',editable:true,filterable:false},
  {key:'opinion',label:'审批意见',type:'text',editable:true,filterable:false},
  {key:'financial_confirmation',label:'人工复核经济责任',type:'boolean',editable:true,filterable:false},
  {key:'approval_history',label:'审批历史及版本差异',type:'structured',editable:false,filterable:false}
];
