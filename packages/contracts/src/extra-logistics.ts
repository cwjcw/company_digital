import type { TablePermissionFieldDefinition } from './index';
export const extraLogisticsResource='extra-logistics-expenses';
export const extraLogisticsStatuses=[['DRAFT','草稿'],['AI_PENDING','AI判责中'],['AI_RETURNED','AI信息退回'],['AI_FAILED','AI技术故障'],['APPROVING','审批中'],['RETURNED','人工退回'],['CONFIG_ERROR','审批配置异常'],['PENDING_REVIEW','待人工核验'],['ARCHIVED','已归档'],['WITHDRAWN','已撤销'],['VOID','已作废']] as const;
const text=(key:string,label:string,editable=true,required=false):TablePermissionFieldDefinition=>({key,label,type:'text',editable,required});
const member=(key:string,label:string,editable=true):TablePermissionFieldDefinition=>({key,label,type:'member',editable});
const department=(key:string,label:string,editable=true):TablePermissionFieldDefinition=>({key,label,type:'department',editable});
const money=(key:string,label:string,editable=true):TablePermissionFieldDefinition=>({key,label,type:'number',format:'currency',editable,exactNumeric:true});
const structured=(key:string,label:string,editable=true):TablePermissionFieldDefinition=>({key,label,type:'structured',editable,filterable:false});
export const extraLogisticsFields:TablePermissionFieldDefinition[]=[
  text('document_no','异常单号',false),{key:'status',label:'流程状态',type:'dictionary',editable:false,options:extraLogisticsStatuses.map(([value,label])=>({value,label}))},
  member('initiator_id','发起人',false),department('initiator_department_id','发起部门'),department('receiving_department_id','接单部门'),
  {key:'initiated_on',label:'发起日期',type:'date',editable:false},text('category_code','异常大类',false),
  text('customer_code','客户',true,true),text('order_number','销售订单号',true,true),text('sales_delivery_id','销货单',true),text('shop_name','店铺名称'),
  {key:'shipping_on',label:'发货日期',type:'date',editable:true}, {...text('item_codes','产品图号',true,true),multiple:true,filterable:false},
  {key:'product_files',label:'产品图片',type:'attachment',editable:true,multiple:true,filterable:false},
  {key:'evidence_files',label:'相关证据',type:'attachment',editable:true,multiple:true,filterable:false},
  text('description','异常内容',true,true),{key:'quantity',label:'数量',type:'number',format:'integer',editable:true,required:true},money('estimated_amount','预估金额'),money('actual_amount','实际金额'),
  text('severity_level_id','事故级别',false),text('subcategory_id','异常二级分类'),{...text('stage_ids','异常发生环节'),multiple:true,filterable:false},text('supplier_name','涉事供应商'),
  {key:'sop_situation',label:'适用规则/SOP情况',type:'dictionary',editable:true,options:([['RULE_DEVIATION','有明确规则执行偏差'],['RULE_FOLLOWED','有明确规则已执行'],['RULE_UNCLEAR','规则缺失不明确'],['UNKNOWN','尚未确认'],['NOT_APPLICABLE','不适用']] as const).map(([value,label])=>({value,label}))},
  {key:'sop_files',label:'制度/SOP',type:'attachment',editable:true,multiple:true,filterable:false},structured('departments','涉及责任部门'),structured('personnel','涉及责任人员'),
  ...([['primary_department_total_responsibility_count','一级部门历史责任总次数'],['primary_department_category_responsibility_count','一级部门该类责任次数'],['secondary_department_total_responsibility_count','二级部门历史责任总次数'],['secondary_department_category_responsibility_count','二级部门该类责任次数'],['personnel_total_responsibility_count','人员历史责任总次数'],['personnel_category_responsibility_count','人员该类责任次数']] as const).map(([key,label])=>({key,label,type:'number' as const,format:'integer' as const,editable:false,filterable:false})),
  ...(['company','department','personnel','third_party'] as const).flatMap((party,i)=>[{key:`${party}_ratio`,label:['公司','部门','个人','第三方'][i]!+'承担比例',type:'number' as const,format:'percentage' as const,percentageScale:'percent' as const,exactNumeric:true,editable:false},money(`${party}_amount`,['公司','部门','个人','第三方'][i]!+'承担金额',false)]),
  structured('ai_feedback','AI反馈',false),structured('ai_record','AI判责记录',false),
  text('incident_nature','事故性质',false),text('reasoning','判定依据',false),text('corrective_action','改善对策',false),{key:'corrective_due_on',label:'整改时间',type:'date',editable:false},
  {key:'current_stage',label:'当前审批阶段',type:'dictionary',editable:false,options:[['DEPARTMENT','责任部门负责人会签'],['MARKETING_FINANCE','营销及财务负责人会签'],['ZHU_YONGYUAN','朱永远审批'],['LIU_LIQIU','刘丽秋审批'],['LIU_YIXIANG','刘义响审批']].map(([value,label])=>({value:value!,label:label!}))},{key:'submitted_at',label:'提交时间',type:'datetime',editable:false},{key:'archived_at',label:'归档时间',type:'datetime',editable:false}
];
export const extraLogisticsComputedFields=new Set(['ai_feedback','ai_record','departments','personnel','stage_ids',...extraLogisticsFields.filter(f=>f.key.endsWith('_responsibility_count')).map(f=>f.key)]);
