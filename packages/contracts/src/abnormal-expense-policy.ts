/** Reviewed against all eight scanned pages, 2026-12-07. No employee/organization name is an authorization key. */
export const abnormalPolicySource={documentNo:'GL-ZJ-02',version:'1.0',issuedOn:'2025-10-22',sha256:'a986ef310740e02f54828e67ba1fb623286f66be79c17377a001eb13b53a7c93',coverDocumentNo:'GL-ZJB-02'} as const;
export const abnormalSeverityBands=[
  {code:'GENERAL',name:'一般事故',lower:'0.00',includeLower:true,upper:'10000.00',includeUpper:true,source:'第3.4条；0–1000为V5.1用户补足口径'},
  {code:'SERIOUS',name:'严重事故',lower:'10000.00',includeLower:false,upper:'50000.00',includeUpper:true,source:'第3.4条'},
  {code:'MAJOR',name:'重大事故',lower:'50000.00',includeLower:false,upper:'100000.00',includeUpper:true,source:'第3.4条'},
  {code:'CATASTROPHIC',name:'特大事故',lower:'100000.00',includeLower:false,upper:null,includeUpper:false,source:'第3.4条'}
] as const;
export const abnormalNatureRules=[
  {code:'A',name:'A类',conditions:'1、特别明显的工作失职造成根本不该发生的事故损失。2、完全可以采取纠正预防措施但仍连续犯错、重复发生的事故损失。',companyRatio:'50.0',responsibleUnitRatio:'50.0',thirdPartyRule:null,clause:'5'},
  {code:'B',name:'B类',conditions:'因日常管理不当、流程执行及监督不到位、工作疏失等产生的品质、交期和工作、管理事故损失。',companyRatio:'70.0',responsibleUnitRatio:'30.0',thirdPartyRule:null,clause:'5'},
  {code:'C',name:'C类',conditions:'1、潜在问题不能发现（重复问题除外）、行业内缺乏有效甄别手段或预防方法、资源限制经决策层特别批准或允许等产生的事故损失。2、因不可抗因素发生的事故损失，如自然灾害、政治变化等原因造成的损失。',companyRatio:'100.0',responsibleUnitRatio:'0.0',thirdPartyRule:null,clause:'5'},
  {code:'SUPPLIER',name:'供应商原因',conditions:'当源头是供应商原因产生的事故费用，如品质、交期，事故费用原则上需按照《采购基础合同》由供应商100%承担。内部相关职能部门负责人仍需承担管理责任（行政处罚）。',companyRatio:null,responsibleUnitRatio:null,thirdPartyRule:'按实际采购基础合同，原则供应商承担100%；不得重复计费或自动执行行政处罚。',clause:'5.1'},
  {code:'DISPUTED',name:'争议情形',conditions:'当出现难以界定或分歧严重的事故性质判断，由总经办或高管委员会评审裁定。',companyRatio:null,responsibleUnitRatio:null,thirdPartyRule:'待评审裁定，不设固定比例。',clause:'5.2'}
] as const;
export const abnormalDepartmentRoles=[['DESIGN','设计部'],['TECHNICAL','技术综合部'],['QUALITY','品管部'],['PRODUCTION','生产部'],['SALES','业务部'],['MATERIALS','资材部'],['PMC','生管部'],['RESPONSIBLE_UNIT','责任单位'],['PURCHASING','采购部'],['EQUIPMENT','设备课'],['HR','人力行政部'],['EMPLOYING_UNIT','用人单位'],['OCCURRENCE_DEPARTMENT','发生部门'],['USING_UNIT','使用单位'],['PRIMARY_MANAGEMENT','主责管理单位'],['SUPERVISION','监管单位'],['FINANCE','财务部'],['HANDLING_UNIT','处理单位']] as const;
export type AbnormalDepartmentRole=typeof abnormalDepartmentRoles[number][0];
type DepartmentShare={role:AbnormalDepartmentRole;ratio:string|null};
type DepartmentRule={code:string;accidentType:string;conditions:string;clause:string;splitMode:'PERCENT'|'EQUAL';shares:DepartmentShare[]};
const departmentRule=(code:string,accidentType:string,conditions:string,clause:string,shares:Array<[AbnormalDepartmentRole,string|null]>,splitMode:'PERCENT'|'EQUAL'='PERCENT'):DepartmentRule=>({code,accidentType,conditions,clause,splitMode,shares:shares.map(([role,ratio])=>({role,ratio}))});
export const abnormalDepartmentRuleSeeds:DepartmentRule[]=[
  departmentRule('QUALITY_DESIGN_01','设计标准类损失','设计技术资料错误、未及时变更等造成的批量产品质量事故损失。','7.1.设计1',[['DESIGN','100.0']]),
  departmentRule('QUALITY_DESIGN_02','设计标准类损失','因样品评审不到位、不充分、工艺不可控以致在试产或量产阶段发生的批量性质量事故。','7.1.设计2',[['TECHNICAL','60.0'],['QUALITY','20.0'],['PRODUCTION','20.0']]),
  departmentRule('QUALITY_DESIGN_03','设计标准类损失','量产或出货后发现源头设计属于不符合国家、行业标准或客户要求而造成的批量质量事故。','7.1.设计3',[['DESIGN','50.0'],['QUALITY','50.0']]),
  departmentRule('QUALITY_DESIGN_04','设计标准类损失','未将客户特殊标准要求、样品等有效交接清楚造成的批量质量事故。','7.1.设计4',[['SALES','100.0']]),
  departmentRule('QUALITY_PROCESS_01','制程批量损失','未经首件确认、自检不到位（品管巡检时段外）发生的批量异常损失。','7.1.制程1',[['PRODUCTION','100.0']]),
  departmentRule('QUALITY_PROCESS_02','制程批量损失','若有品管巡检要求的，超过2小时生产数的批量异常事故。','7.1.制程2',[['PRODUCTION','80.0'],['QUALITY','20.0']]),
  departmentRule('QUALITY_PROCESS_03','制程批量损失','后工序检验发现的批量性品质事故责任损失。','7.1.制程3',[['PRODUCTION','70.0'],['QUALITY','30.0']]),
  departmentRule('QUALITY_PROCESS_04','制程批量损失','可以改善，但改善执行不到位造成重复发生的品质事故责任损失。','7.1.制程4',[['PRODUCTION','60.0'],['QUALITY','40.0']]),
  departmentRule('QUALITY_PROCESS_05','制程批量损失','因制造问题未能发现在发货后客户投诉索赔或退货。','7.1.制程5',[['PRODUCTION','50.0'],['QUALITY','50.0']]),
  departmentRule('QUALITY_AFTERSALES_01','售后服务损失','因售后维修、补货不及时造成的额外损失。','7.1.售后1',[['SALES',null],['QUALITY',null],['HANDLING_UNIT',null]],'EQUAL'),
  departmentRule('QUALITY_STOCK_01','呆滞、过期报废','因未执行先进先出、库存管理混乱造成的呆滞、过期报废损失。','7.1.库存1',[['MATERIALS','100.0']]),
  departmentRule('QUALITY_STOCK_02','呆滞、过期报废','BOM用料错误造成的呆滞报废或折价损失。','7.1.库存2',[['DESIGN','100.0']]),
  departmentRule('DELIVERY_01','交期事故','计划漏下单、未排物料需求及生产计划，导致交期延误。','7.2.1',[['PMC','100.0']]),
  departmentRule('DELIVERY_02','交期事故','问题跟踪协调不到位（单个问题跟催反馈未达到两次以上）、未预警、职权范围外未升级处理等造成交期延误损失。','7.2.2',[['PMC','50.0'],['RESPONSIBLE_UNIT','50.0']]),
  departmentRule('DELIVERY_03','交期事故','生产原因造成的交期延误损失。','7.2.3',[['PRODUCTION','80.0'],['PMC','20.0']]),
  departmentRule('DELIVERY_04','交期事故','采购问题造成的交期延误损失。','7.2.4',[['PURCHASING','80.0'],['PMC','20.0']]),
  departmentRule('DELIVERY_05','交期事故','因客户原因产生的交期异常费用。','7.2.5',[['SALES','100.0']]),
  departmentRule('DELIVERY_06','交期事故','仓储管理混乱：仓库货物摆放混乱，导致发货时找不到货物，或库存记录不准确，造成发货延迟。','7.2.6',[['MATERIALS','100.0']]),
  departmentRule('DELIVERY_07','交期事故','因设备维修不及时，导致交期延误。','7.2.7',[['EQUIPMENT','80.0'],['PRODUCTION','20.0']]),
  departmentRule('MANAGEMENT_INJURY_01','工伤事故','未能按相关流程制度及时办理员工保险造成公司赔偿损失（除保险理赔外）。','7.3.工伤1',[['HR','100.0']]),
  departmentRule('MANAGEMENT_INJURY_02','工伤事故','1、未按流程违规入职，以致未能及时给员工办理保险，造成公司赔偿损失（保险理赔外）；2、同一个问题点重复发生的工伤事故损失（除保险理赔外）。','7.3.工伤2',[['EMPLOYING_UNIT','80.0'],['HR','20.0']]),
  departmentRule('MANAGEMENT_FIRE_01','消防安全事故','因消防、环保监管不到位造成事故损失（除保险理赔外）。','7.3.消防1',[['HR','50.0'],['OCCURRENCE_DEPARTMENT','50.0']]),
  departmentRule('MANAGEMENT_EQUIPMENT_01','设备损坏','明显因操作使用不当造成设备维修、报废的事故损失。','7.3.设备1',[['USING_UNIT','100.0']]),
  departmentRule('MANAGEMENT_ASSET_01','财产损失','因管理不善，发生公司资产丢失、非正常报废的金额损失。','7.3.财产1',[['PRIMARY_MANAGEMENT','80.0'],['SUPERVISION','20.0']]),
  departmentRule('MANAGEMENT_FINANCE_01','财税事故','因资金操作错误、税务申报问题、未及时结汇等造成公司经济损失。','7.3.财税1',[['FINANCE','100.0']])
];
export const abnormalPersonnelReferences=[
  {code:'DIRECT',name:'直接责任人',general:'30.0',serious:'20.0',major:'15.0',catastrophic:'15.0'},
  {code:'TEAM_LEAD',name:'组长级',general:'30.0',serious:'25.0',major:'15.0',catastrophic:'15.0'},
  {code:'SUPERVISOR',name:'主管级',general:'20.0',serious:'25.0',major:'20.0',catastrophic:'15.0'},
  {code:'MANAGER',name:'经理级',general:'20.0',serious:'20.0',major:'20.0',catastrophic:'15.0'},
  {code:'DIRECTOR',name:'总监级',general:null,serious:'10.0',major:'20.0',catastrophic:'20.0'},
  {code:'EXECUTIVE',name:'特助/副总',general:null,serious:null,major:'10.0',catastrophic:'20.0'}
] as const;
export const abnormalPersonnelAdjustment='第8.1条：原则上按照以上有关参考确定有关责任分配处罚比例，但也需根据实际情况处理，如一般质量事故属于较明显的管理责任问题，则管理层应担当更多的责任处罚。';
export const abnormalPersonnelLimit='原制度备注：各类异常事故处罚总额原则上不超过各级责任人一个月的标准工资，可以分期扣罚。本系统不自动执行工资扣除或实际个人经济处罚。';
export const abnormalJudgmentFactors=[
  {code:'EXISTING_RULE',name:'规则存在',condition:'有适用SOP或操作要求',principle:'核实有效规则、告知情况及实际执行；按要求执行仍异常时考虑制度、资源及管理因素',evidence:'生效版本、告知培训、实际执行及因果证据',origin:'USER_CONFIRMED'},
  {code:'BASIC_SKILL',name:'无专门SOP：基本技能',condition:'已核实属于行业及岗位基本常识和技能',principle:'根据实际职责、履职偏差及损失因果分析人员责任，不因无书面SOP直接免责',evidence:'可靠岗位/行业依据、实际职责、行为及因果',origin:'USER_CONFIRMED'},
  {code:'NON_BASIC_SKILL',name:'无专门SOP：非基本技能',condition:'不属于岗位应具备的常识技能且无特殊规则培训',principle:'优先分析部门制度建设、培训及管理责任，不以不存在的特殊规则认定个人失职',evidence:'岗位要求、制度与培训情况、组织职责',origin:'USER_CONFIRMED'},
  {code:'INSUFFICIENT',name:'信息不足',condition:'无法核实关键事实或基本技能要求',principle:'提出具体补充问题，必要时退回，不直接推定责任',evidence:'缺失事实、影响及可补充材料清单',origin:'USER_CONFIRMED'},
  {code:'REPEATED_CAUSE',name:'同类重复',condition:'有正式确认的相近原因历史责任',principle:'核实真实责任、整改及告知与再次履职偏差，不能把总次数或当前大类次数当累犯次数',evidence:'历史结案、原因、整改要求/落实/告知',origin:'POLICY_AND_USER'},
  {code:'MANAGEMENT',name:'管理职责',condition:'制度建设、培训、监督或资源配置存在履职偏差',principle:'根据实际管理职责、行为、过失及因果分析，不仅按职位高低分配责任',evidence:'组织职责、实际履职与资源/培训证据',origin:'POLICY_AND_USER'},
  {code:'THIRD_PARTY',name:'第三方',condition:'存在实际外部责任方',principle:'依据合同、沟通、费用与责任事实区分外部经济责任和内部管理责任，避免重复计费',evidence:'合同、沟通、费用凭证及因果证据',origin:'POLICY_AND_USER'}
] as const;
export const abnormalOccurrenceStages=['客户需求与业务接单','设计研发','计划与生管','采购及外协','生产制造','品质检验','包装','仓储与发货','物流与报关','客户安装与使用','售后服务','其它'].map((name,index)=>({code:`STAGE_${String(index+1).padStart(2,'0')}`,name,sortOrder:index+1,enabled:true}));
