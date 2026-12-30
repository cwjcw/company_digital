import {drawing,unsafe,uncertain,designSource} from './expense-design-routing';
export {isDesignReview} from './expense-design-routing';
import {abnormalDepartmentRuleSeeds,expenseCenters,expenseDay} from '@kdos/contracts';
import {instructions,type PreviewInput} from './classified.preview';
import {checkAdvice} from './expense-suggestion';
import {departmentAmounts,references} from './classified.domain';
import type {ExpenseRow} from './abnormal-expense.policy';

export function maskedInput(a:ExpenseRow) {
  let fact = String(a.reason);
  if(a.intake?.impact)fact+='，'+a.intake.impact;
  for (const token of [a.initiator,a.shop_name,a.customer_code,a.order_number,a.documentNo,...(a.item_codes??[])]) {
    if (token) fact = fact.split(String(token)).join('□');
  }
  const cleaned = fact.replace(/(?:https?:\/\/|www\.)\S+|\S+@\S+/gi,'□')
    .replace(/[^，。；,;\n]{0,30}(?:有限公司|公司|专卖店|先生|女士|总监|经理)/g,'□')
    .split(/[，。；,;\n]/).filter(s=>!/(承担|扣罚|分摊|判责|电话|姓名|地址|判定为)/.test(s))
    .join('，').replace(/[^一-龥，。、；：（）！？]+/g,'□');
  const factText = cleaned.replace(/□+/g,'□');
  const kind = a.categories.map((item:ExpenseRow)=>item.sub_category).join('、');
  const fee = String(a.materials?.values?.fee??'').replace(/[^一-龥]/g,'').slice(0,24);
  const context=a.intake?{stage:a.intake.stage,event:a.intake.event,quantity:Number.isSafeInteger(a.quantity)?a.quantity:undefined,
    discovered:expenseDay(a.discoveredOn),shipped:expenseDay(a.shipping_on),itemCount:a.item_codes?.length,
    loss:a.loss,estimated:a.estimatedLoss}:undefined;
  return {x:1,kind,fee,...(context?{context}:{}),fact:factText.replace(/[^一-龥]/g,'').length>=4?factText:'描述不足'};
}

// Categories describe what is being investigated. Only a separately corroborated
// policy clause can propose departmental liability.
const quality='品质原因',delivery='交期原因';
const predicates:Record<string,RegExp>={
  品质原因:/划痕|损坏|破损|变形|发霉|脱落|掉落|开裂|漏装|漏发|售后补货|库存管理混乱|呆滞报废|过期报废|工艺不可控|短装|错发|错料|图号错误|不合格|渗漏|尺寸不符|返修|售后维修|设计错误|图纸.{0,8}(?:错|漏|不符)|源头设计.{0,12}不符合|批量.{0,10}(?:缺陷|异常|不良|质量)/,
  交期原因:/来不及入仓|交期延误|发货延迟|发货延误|逾期|延期|延迟发货|误船|晚交|未赶上|赶不上|错过.{0,12}(?:班车|入仓|截止|船期|发车|截单|交期)|超过.{0,8}交期/,
  客户原因:/客户(?:临时|主动|要求|提出|指定)?(?:追加|新增|增加|变更|取消|改期|变动|更改|更换|加单)/,
  客情维护:/客情维护|维护客户关系|客户关怀|主动赠送/
};
const policies:Record<string,[string[],RegExp[]]>={
  DELIVERY_01:[['生管'],[/计划员|计划中心|计划岗|计划人员|生管/,/漏下.{0,6}(?:单|计划)|漏排|未下达/,/未排|漏排/,/物料/,/生产计划/]],
  DELIVERY_02:[['生管'],[/跟踪|跟催|协调/,/不到位|未预警|未升级/,/计划|生管/]],
  DELIVERY_05:[['客户'],[/客户.{0,10}(?:要求|变更|指定|推迟)/]],
  DELIVERY_03:[['生产'],[/生产|车间|装配/,/(?:车间|生产|装配).{0,8}(?:未按计划|漏排|漏做|进度延误|未如期|未按时|未完成|超时|晚完工|晚开工)/]],
  DELIVERY_04:[['采购'],[/采购/,/漏下|漏订|未按期|未下单|未及时|下单延迟|延迟下单|逾期下单|下单过晚/]],
  DELIVERY_06:[['物流'],[/仓库|仓储/,/摆放混乱.{0,15}找不到货物|库存记录不准/]],
  DELIVERY_07:[['生产','其他外因'],[/设备/,/维修不及时|未及时维修/]],
  QUALITY_DESIGN_01:[['设计'],[drawing,/批量|整批|全批/]],
  QUALITY_DESIGN_02:[['设计','生产','品管'],[/样品评审.{0,8}(?:不到位|不充分)|工艺不可控/,/试产|量产/,/批量|整批/]],
  QUALITY_DESIGN_04:[['业务'],[/客户.{0,5}(?:特殊标准|样品|特殊要求)/,/交接不清|未交接|未.{0,10}交接清楚/,/批量|整批/]],
  QUALITY_DESIGN_03:[['设计'],[drawing,/量产后|出货后|批量出货后/,/客户要求|国家标准|行业标准|客户标准/,/批量|整批|全批/]],
  QUALITY_PROCESS_01:[['生产'],[/首件未确认|未经首件确认|自检不到位/,/巡检时段外/,/批量|整批/]],
  QUALITY_PROCESS_04:[['生产','品管'],[/可以改善|可改善/,/改善.{0,8}不到位/,/重复发生/]],
  QUALITY_STOCK_01:[['物流'],[/未执行先进先出|库存管理混乱/,/积压|报废|过期|呆滞/]],
  QUALITY_STOCK_02:[['设计'],[/物料清单.{0,5}(?:错误|有误)/,/报废|呆滞|折价/]],
  QUALITY_PROCESS_02:[['生产','品管'],[/要求.{0,6}巡检|巡检要求|规定.{0,6}巡检/,/超过两小时|超过二小时/,/批量|整批/]],
  QUALITY_PROCESS_03:[['生产','品管'],[/后工序.{0,6}(?:检验|检测|检查).{0,5}发现/,/批量|整批/]],
  QUALITY_PROCESS_05:[['生产','品管'],[/(?:制造|生产|装配).{0,6}(?:问题|缺陷|错误|不良|不合格)/,/漏检|未发现|未能发现/,/出货后|发货后/,/客户.{0,5}(?:投诉索赔|退货)/]],
  QUALITY_AFTERSALES_01:[['业务','品管','物流'],[/售后/,/(?:维修|补货).{0,4}(?:不及时|延误|逾期)/]]
};
export function firstPrompt(rules:ExpenseRow[]){
  const choices=rules.filter(r=>Object.hasOwn(policies,r.rule_code)).map(r=>[r.rule_code,r.conditions]);
  return instructions.replace('申请后、部门正式判定前','首次派单前').split('仅给JSON对象')[0]+
    '先独立区分费用核查类别和责任。kind是申请人选择，不是事实；分类不等于归责。即使责任方向为待核，事实能识别类别仍要给类别。'+
    '产品损坏、质保缺陷、图纸图号或规格不符、缺件等归品质原因。计划、采购、生产、出运超期造成的新增支出归交期原因。客户实际新增需求或主动变更归客户原因，客户投诉本身不等于客户原因。明确主动维护客户关系才选客情维护。仅称未收到、不明改款或附件不详不猜。多个独立费用来源且不能拆分填无。'+
    '设计源头、图号标错等优先由设计核查，不要求已满足批量定责条件；车间用错正确图纸不属于设计。'+
    '先提取已发生的事件，再判断责任主体。明确延误且产生加急等影响，即使责任方未查清仍给交期原因，方向待核，制度无。'+
    '后工序检验发现批量不合格且造成返修损失时，按检出情形匹配制度，检出者不等于致因人。售后维修不及时造成额外支出时按售后条款匹配，未知承接人不得猜为外部或内部。'+
    '这两种制度情形可以明确而责任人待核，此时保留待核方向，给出条款及覆盖全部条件的连续原文，包含损失。明确外包、质保争议或无实际损失时不套用内部制度。'+
    '仅当明确行为、因果与所有条款条件逐一符合时推荐唯一制度编号。没有充分事实、跨类或有冲突填无。禁止生成比例、金额和部门ID，制度角色比例由程序核算。有效情形'+JSON.stringify(choices)+
    '。只返回JSON对象 {"r":[[序号,"首要环节","次要环节","原文摘录","依据","所需材料","强度","核查类别","制度编号","条款证据"]]}。每条10项。首要取生产、设计、包装、品管、生管、业务、物流、采购、供应商、客户、承运方、其他外因、待核之一。次要无独立证据填无。序号用整数x；摘录从fact连续逐字复制4至40字符。依据8至60字。材料一到三项，顿号隔开。强度明确、线索或待核，待核时首要填待核，次要填无。描述不足时摘录描述不足。核查类别只能是品质原因、交期原因、客户原因、客情维护、无。制度编号为无时条款证据填无，否则从fact逐字连续复制包含行为和因果的原文，保留标点。';
}
const downstream=/后工序.{0,6}(?:检验|检测|检查).{0,5}发现.{0,18}(?:整批|批量|全批).{0,18}(?:不合格|缺陷|不良|尺寸不符)/;
const repair=/售后维修(?:不及时|延误|逾期)/;
const external=/外包|委外|第三方|外协|供方|供应商|客户自己|客户自行|客户拒绝|客户原因|客户改期|非我司|免责|已排除|质保争议|无损失|未损失|未发生|不产生|未产生|无额外|没有额外/;
function matchesEvent(code:string,quote:string,fact:string){
  if(external.test(fact)||/并非|不是|不存在|没有|未导致|未造成|仅抽样|单件|未批量|非批量|推测|谣传|假设/.test(fact))return false;
  if(code==='DELIVERY_07')return /(?:生产设备|机台|设备)维修不及时(?:直接)?(?:导致|造成)交期延误.{0,12}(?:加急|增费|额外).{0,8}(?:费|支出|损失)/.test(quote);
  if(code==='QUALITY_PROCESS_03')return downstream.test(quote)&&/(?:导致|造成|产生|致使).{0,18}(?:返修|返工|报废|损失|费用)/.test(quote);
  if(code==='QUALITY_AFTERSALES_01')return repair.test(quote)&&/(?:导致|造成|产生|致使).{0,10}(?:额外|增加|新增).{0,12}(?:费|损失|支出)/.test(quote);
  return false;
}
function confirmedDelay(fact:string){
  const segments=fact.split(/[，。；]/).filter(Boolean);
  return segments.some(s=>/交期延误|发货延误|未赶上|错过.{0,8}发车/.test(s)&&
    /额外|加急|改派|费用|运费/.test(s)&&!uncertain.test(s))&&
    segments.every(s=>!uncertain.test(s)||/谁造成|责任人|责任部门|责任方|何方负责|归责/.test(s)&&!/(?:延误|费用|交期|逾期)/.test(s))&&
    !/并非|并未|没有|未发生|不存在|假设|疑似|已排除|未延误|无延误|未产生|无额外|不属实|不成立/.test(fact);
}
function materialTips(fact:string,code:string){
  if(code==='DELIVERY_07')return ['核对设备维修工单、承接单位和停机时段'];
  if(downstream.test(fact)||code==='QUALITY_PROCESS_03')return ['核对检出工序、受影响批次与检验记录，区分检出和致因'];
  if(repair.test(fact)||code==='QUALITY_AFTERSALES_01')return ['确认维修承接单位及工单约定和实际完成时间'];
  if(confirmedDelay(fact)&&uncertain.test(fact))return ['核对计划交期、实际交接时间及延误责任部门'];
  return [];
}
export function firstAdvice(input:PreviewInput,row:unknown,rules:ExpenseRow[],loss:string){
  if(!Array.isArray(row)||row.length!==10||row.slice(7).some(v=>typeof v!=='string'))return;
  const [cat,code,quote]=row.slice(7) as [string,string,string];
  if(cat!=='无'&&!Object.hasOwn(expenseCenters,cat))return;
  const fact=input.fact,design=designSource(fact);
  const unresolved=uncertain.test(fact);
  const delay=cat===delivery&&confirmedDelay(fact);
  const conflict=unsafe.test(fact)||(unresolved&&!delay)||/另有|另一起|两种费用|另产生|分别产生|另计|两笔|两项独立/.test(fact);
  const supports=cat!== '无'&&!conflict&&!/未发生交期延误|没有交期延误|未造成交期延误|未导致交期延误/.test(fact)&&(predicates[cat]!.test(fact)||cat===quality&&design);
  const parts=supports?[[cat,'100']]:[];
  const base=checkAdvice(input,[...row.slice(0,7),parts,'无',[],[]],rules,loss);
  if(!base)return;
  const tips=materialTips(fact,code);
  const noRule={...base,materials:[...new Set([...tips,...base.materials])].slice(0,5),stage:'BEFORE_DISPATCH',basis:'仅供核查'};
  if(base.secondary!=='无'&&!['QUALITY_DESIGN_03','QUALITY_PROCESS_02','QUALITY_PROCESS_03','QUALITY_PROCESS_05'].includes(code))return noRule;
  if(/没有造成|没有导致|没有产生|未造成|未产生|未导致|未引起|并非|未发生|不存在|不属实/.test(fact))return noRule;
  const eventOnly=matchesEvent(code,quote,fact);
  if(unresolved||!supports||(base.strength!=='明确'&&!eventOnly)||code==='无'||!Object.hasOwn(policies,code)||
    quote.length<4||quote.length>500||!fact.includes(quote)||!/(?:导致|造成|以致|致使|因此|引起|致|从而|产生|引发|错过)/.test(fact))return noRule;
  const [directions,criteria]=policies[code]!;
  const matches=rules.filter(r=>r.rule_code===code);
  if(matches.length!==1)return noRule;
  const rule=matches[0];
  const standard=abnormalDepartmentRuleSeeds.find(r=>r.code===code);
  if(!rule||!standard||standard.conditions!==rule.conditions||rule.split_mode!==standard.splitMode||!Array.isArray(rule.shares)||rule.shares.length!==standard.shares.length||
    rule.shares.some((s:ExpenseRow,i:number)=>s?.role!==standard.shares[i]!.role)||(!directions.includes(base.direction)&&!(eventOnly&&base.direction==='待核'))||!criteria.every(re=>re.test(quote))||!/(?:导致|造成|以致|致使|因此|引起|致|从而|产生|引发|错过)/.test(quote)||
    (cat===delivery&&!predicates[delivery]!.test(fact))||['QUALITY_DESIGN_01','QUALITY_DESIGN_03'].includes(code)&&!design||
    code==='QUALITY_DESIGN_01'&&/客户要求|国家标准|行业标准|客户标准/.test(fact)||
    code==='DELIVERY_03'&&/采购延迟|设备维修不及时|漏下生产订单/.test(fact))return noRule;
  if(code.startsWith('DELIVERY_')&&!predicates[delivery]!.test(quote))return noRule;
  // A second applicable clause for the same expense needs a human choice.
  if(Object.entries(policies).some(([other,[,checks]])=>other!==code&&other.split('_')[0]===code.split('_')[0]&&
    !(code==='QUALITY_DESIGN_03'&&other==='QUALITY_DESIGN_01')&&
    rules.some(r=>r.rule_code===other)&&checks.every(re=>re.test(fact))))return noRule;
  const shares=references(rule);
  if(['QUALITY_PROCESS_03','QUALITY_AFTERSALES_01','DELIVERY_07'].includes(code)){
    if(base.direction==='其他外因'||!eventOnly||cat!==(code==='DELIVERY_07'?delivery:quality)||base.secondary!=='无')return noRule;
    try{
      const rows=rule.shares.map((s:ExpenseRow)=>({role:s.role,ratio:shares[s.role]}));
      const proposal={id:rule.id,version:rule.version,code,condition:rule.conditions,shares:departmentAmounts(loss,rule,rows)};
      return {...noRule,rule:proposal,basis:'制度情形匹配，实际承担单位待核',policyEvidence:quote};
    }catch{return noRule;}
  }
  const result=checkAdvice(input,[...row.slice(0,7),parts,code,rule.shares.map((s:ExpenseRow)=>shares[s.role]),[]],rules,loss);
  return result?.rule?{...result,stage:'BEFORE_DISPATCH',basis:'有效制度',policyEvidence:quote}:noRule;
}
