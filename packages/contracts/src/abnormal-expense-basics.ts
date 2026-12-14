import type { TablePermissionFieldDefinition } from './index';
import { abnormalMajorCategories } from './abnormal-responsibility-history';
import { abnormalSeverityOptions } from './abnormal-cost';
import { abnormalDepartmentRoles } from './abnormal-expense-policy';

export const abnormalExpenseBasicResources=[
  {code:'incident-severity-levels',label:'事故级别',table:'incident_severity_levels',kind:'severities'},
  {code:'abnormal-expense-categories',label:'异常费用分类',table:'abnormal_expense_categories',kind:'expense-categories'},
  {code:'abnormal-cost-orders',label:'独立订单表',table:'abnormal_cost_order_items',kind:'orders',readOnly:true},
  {code:'abnormal-cost-bearing-rules',label:'事故性质及费用承担规则',table:'abnormal_cost_bearing_rules',kind:'nature-rules'},
  {code:'abnormal-department-responsibility-rules',label:'部门责任划分规则',table:'abnormal_department_responsibility_rules',kind:'department-rules'},
  {code:'abnormal-personnel-responsibility-rules',label:'人员责任比例规则（现行参考）',table:'abnormal_personnel_responsibility_rules',kind:'personnel-rules'},
  {code:'abnormal-judgment-factors',label:'责任判定因素',table:'abnormal_judgment_factors',kind:'judgment-factors'},
  {code:'abnormal-ai-amount-rules',label:'AI判定金额规则',table:'abnormal_ai_amount_rules',kind:'ai-amount-rules'}
] as const;
export type AbnormalExpenseBasicResource=typeof abnormalExpenseBasicResources[number]['code'];
export const abnormalExpenseConfigurationResources=[
  {code:'abnormal-occurrence-stages',label:'异常发生环节',table:'abnormal_occurrence_stages',kind:'occurrence-stages'},
  {code:'abnormal-work-calendar',label:'公司工作日历',table:'abnormal_work_calendar',kind:'calendar'},
  {code:'abnormal-workflow-roles',label:'异常费用审批配置',table:'abnormal_workflow_roles',kind:'workflow-roles'}
] as const;
export type AbnormalExpenseConfigurationResource=typeof abnormalExpenseConfigurationResources[number]['code'];
const text=(key:string,label:string,required=true):TablePermissionFieldDefinition=>({key,label,type:'text',required,editable:true});
const enabled:TablePermissionFieldDefinition={key:'is_enabled',label:'是否启用',type:'boolean',required:true,editable:true};
const percent=(key:string,label:string,editable=true):TablePermissionFieldDefinition=>({key,label,type:'number',format:'percentage',percentageScale:'percent',editable,exactNumeric:true});
const policy=[text('policy_number','制度编号'),text('policy_version','制度版本'),text('policy_clause','对应条款')];
export const abnormalWorkflowRoleOptions=[
  ...['1','2','3','4'].map(value=>({value:`RECEIVING_DIVISION_${value}`,label:`接收部门：事业${value}部`})),
  {value:'RECEIVING_PURCHASING',label:'接收部门：采购部'},
  ...[['QUALITY_CENTER','品质原因判定中心'],['PLANNING_CENTER','交期原因判定中心'],['CUSTOMER_CENTER','客情与客户原因判定中心'],['GENERAL_MANAGER','总经理'],['MARKETING','营销中心负责人'],['FINANCE','财务中心负责人'],['ZHU_YONGYUAN','终审角色：朱永远'],['LIU_LIQIU','终审角色：刘丽秋'],['LIU_YIXIANG','条件终审：刘义响'],['CC_HUANG_KAILIANG','归档抄送：黄开亮'],['CC_JIANG_CAI_E','归档抄送：蒋彩娥'],['CONFIG_ADMIN','流程配置管理员'],['AI_ANALYST','AI服务读取主体']].map(([value,label])=>({value:value!,label:label!})),
  ...abnormalDepartmentRoles.map(([value,label])=>({value:`DEPARTMENT_ROLE_${value}`,label:`制度部门角色：${label}`}))
];
export const abnormalExpenseNewBasicFields:Record<Exclude<AbnormalExpenseBasicResource,'abnormal-cost-orders'>|AbnormalExpenseConfigurationResource,TablePermissionFieldDefinition[]>={
  'incident-severity-levels':[
    {key:'severity_name',label:'事故级别',type:'dictionary',editable:true,required:true,options:abnormalSeverityOptions},
    {key:'amount_min',label:'金额下限',type:'number',format:'currency',editable:true,required:true,exactNumeric:true},
    {key:'include_min',label:'是否包含下限',type:'boolean',editable:true,required:true},
    {key:'amount_max',label:'金额上限',type:'number',format:'currency',editable:true,exactNumeric:true},
    {key:'include_max',label:'是否包含上限',type:'boolean',editable:true,required:true},text('policy_reference','制度依据'),enabled
  ],
  'abnormal-expense-categories':[
    {key:'major_category_code',label:'异常大类',type:'dictionary',required:true,editable:true,options:abnormalMajorCategories.map(c=>({value:c.code,label:c.name}))},text('sub_category','异常二级分类'),enabled
  ],
  'abnormal-cost-bearing-rules':[
    text('rule_code','规则编码'),text('rule_name','事故性质'),text('conditions','适用条件'),text('policy_description','完整制度描述'),
    percent('company_bearing_ratio','公司承担比例'),percent('responsible_unit_ratio','责任单位（人）承担比例',false),
    text('third_party_rule','第三方承担规则',false),text('policy_reference','制度依据'),...policy,enabled,text('remark','备注',false)
  ],
  'abnormal-department-responsibility-rules':[
    text('rule_code','规则编码'),text('accident_type','事故类型'),text('conditions','适用条件'),text('policy_description','原制度描述'),
    {key:'split_mode',label:'分摊方式',type:'dictionary',editable:true,required:true,options:[{value:'PERCENT',label:'按比例'},{value:'EQUAL',label:'均摊'}]},
    {...text('shares','责任部门角色及比例'),filterable:false},...policy,enabled
  ],
  'abnormal-personnel-responsibility-rules':[
    text('role_code','角色编码'),text('role_name','责任角色'),...(['general','serious','major','catastrophic'] as const).map((key,i)=>percent(`${key}_ratio`,['一般','严重','重大','特大'][i]+'事故参考比例')),
    text('adjustment_rule','允许调整说明'),text('limit_rule','上限及分期说明'),text('policy_version','制度版本'),text('policy_clause','对应条款'),enabled
  ],
  'abnormal-judgment-factors':[
    text('rule_code','规则编码'),text('factor_name','判定因素'),text('conditions','适用条件'),text('principle','判定原则'),text('required_evidence','所需证据'),
    {key:'origin',label:'规则来源',type:'dictionary',required:true,editable:true,options:[{value:'POLICY',label:'原制度'},{value:'USER_CONFIRMED',label:'用户确认原则'},{value:'POLICY_AND_USER',label:'原制度及用户原则'}]},text('rule_version','规则版本'),enabled
  ],
  'abnormal-ai-amount-rules':[
    text('rule_code','规则编码'),text('rule_name','规则名称'),text('step','判定步骤'),text('conditions','适用条件'),
    text('principle','判定逻辑'),text('calculation','计算规则'),text('allowed_fields','允许调整'),text('forbidden_fields','禁止调整'),
    text('required_evidence','证据要求'),text('policy_reference','制度依据'),text('rule_version','规则版本'),enabled,
    {key:'sort_order',label:'排序',type:'number',format:'integer',required:true,editable:true}
  ],
  'abnormal-occurrence-stages':[text('stage_code','环节编码'),text('stage_name','异常发生环节'),enabled,{key:'sort_order',label:'排序',type:'number',format:'integer',required:true,editable:true},text('remark','备注',false)],
  'abnormal-work-calendar':[
    {key:'calendar_date',label:'日期',type:'date',required:true,editable:true},{key:'is_workday',label:'是否工作日',type:'boolean',required:true,editable:true},text('source','公司日历依据'),text('calendar_version','日历版本'),text('note','备注',false)
  ],
  'abnormal-workflow-roles':[
    {key:'role_code',label:'审批角色',type:'dictionary',required:true,editable:true,options:abnormalWorkflowRoleOptions},{key:'department_id',label:'对应部门',type:'department',editable:true},
    {key:'user_ids',label:'对应人员',type:'member',multiple:true,editable:true},enabled,text('remark','备注',false)
  ]
};
export const abnormalDepartmentRoleOptions=abnormalDepartmentRoles.map(([value,label])=>({value,label}));
