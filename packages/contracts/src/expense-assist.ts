import type {MaterialField} from './expense-materials';

/** Dates from source systems are calendar days. A placeholder is not an event. */
export function expenseDay(raw:unknown,asOf?:string):string|null {
  const day=raw instanceof Date&&Number.isFinite(raw.getTime())?raw.toISOString().slice(0,10):raw;
  if(typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<='1900-01-01'||day==='9999-12-31'||(asOf&&day>asOf))return null;
  const dt=new Date(day+'T00:00:00Z');
  return Number.isFinite(dt.getTime())&&dt.toISOString().startsWith(day)?day:null;
}
export const evidenceVersion=2;
const pick=(id:string,label:string,options:string[],hint:string,rule='required'):MaterialField=>
  ({id,label,options:[...options,'待核'],hint,type:'select',group:'personal',rule});
const proof=(id:string,label:string,rule:string,hint:string):MaterialField=>({id,label,hint,rule,type:'text',group:'personal'});
export const factFields:MaterialField[]=[
  {...pick('firstStep','最早偏差环节',['客户变更','出图','采购或到料','生产','检验放行','出库交接','车辆或进场','无偏差'],'由时间记录支持，不能从迟交倒推责任。'),group:'T'},
  {...pick('drawingIssue','图纸对照结果',['设计遗漏或错误','未按有效图执行','换版未传达','客户变更','未发现差异'],'对照原始输入、受控图和现场用图。'),group:'D'},
  {...pick('packingIssue','核对型号',['一致','不一致','不适用'],'按批次核实实物和单据。'),group:'P'},
  pick('dutyKind','事发时岗位依据',['有效制度','基本技能','临时授权','无明确制度'],'按实际分工核对，不以现任职务认定。'),
  proof('trainingRef','生效、告知或培训凭据','dutyKind=有效制度,基本技能','引用岗位适用记录及凭证编号，不需抄写制度。'),
  proof('delegationRef','事发时授权记录','dutyKind=临时授权','授权范围、授权人和时间。'),
  proof('sopVersion','适用制度编号与版本','dutyKind=有效制度','已有部门制度可直接引用，确认该岗位适用。'),
  {...proof('validFrom','该版本生效日','dutyKind=有效制度','须核对事发当日是否有效。'),type:'date'},
  pick('performance','实际履职',['按要求完成','未执行','存在偏差','客观受限'],'选择有执行记录支持的事实。'),
  pick('ability','时间与资源是否具备',['是','否','不适用'],'客观条件不具备时需核查管理责任。'),
  pick('causality','依规执行能否避免本笔损失',['可以','部分可以','不能'],'区分发生原因和可以避免的损失。'),
  pick('statement','当事人陈述情况',['已核无异议','已提交反证','尚未取得','存在争议'],'尚未回应不是承认。'),
  proof('jobRef','当时岗位与操作记录','required','关联排班、工单、任务授权或操作记录编号，注明当时分工。'),
  {...pick('vacancy','没有具名人员的原因',['外因或经营决定','经核实岗位空缺','人员尚未确认'],'未确认人员不能当作无责。'),group:'vacant'},
  {...proof('externalProof','外因及排除内部偏差的凭据','vacancy=外因或经营决定','给出外部事件及内部按时履职的记录号。'),group:'vacant'},
  {...proof('emptyProof','事发时空岗核验依据','vacancy=经核实岗位空缺','引用当班安排及交接记录。'),group:'vacant'},
];
export const followUpValues=new Set(['尚未取得','存在争议','已提交反证','人员尚未确认','待核']);
export const evidenceHints:Record<string,string>={
  Q:'品管核对批次标准、首件和放行结果，区分制造偏差和漏检。',
  P:'仓库按同一物料和批次核对应发、实装、实收，不以销货量代替。',
  D:'研发比对应执行图版和现场用图。设计错误与未按图制作分开核查。',
  T:'计划核对首个影响免损时限的节点，计划日期不等于实际完成时间。',
  V:'采购核对合同与供方交付，另查内部催交和替代措施。',
  H:'物流核对最后完好和首次异常之间的保管交接。',
  L:'物流按运单或柜号核实免收时限和新增运费。',
  X:'单证核对监管通知与申报底单，处罚或争议转人工。',
  C:'业务对照客户原约定与新增要求，排除内部纠错。',
  M:'按凭证行拆分，合计必须与本单一致，避免重复计费。',
  personal:'实际经办人由当时任务和授权确认，逐岗核对，不默认选择负责人。',
  vacant:'空岗与尚未确认要分开，外因必须有排除内部失误的证据。'
};
export function suggestedScenes(text:string){
  return Object.entries({D:/图纸|设计|换版|出图|图号|技术清单/,P:/漏发|漏装|漏包|缺件|少配|错发|少发/,
    V:/外协|供应商|供方/,H:/破损|交接|丢件|运输损坏/,X:/查验|海关|报关|提单|申报/,
    T:/延期|延误|来不及|晚进场|交期/,L:/进场|关闸|空车|运费|专车|加急|空运/,C:/客户变更|客人要求|客户要求|客户新增/,
    Q:/不良|返修|漏检|质量问题/}).filter(([,pattern])=>pattern.test(text)).map(([key])=>key);
}
