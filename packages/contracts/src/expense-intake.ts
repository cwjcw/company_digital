import {expensePosts,fixed,scaled} from './classified-expense';

export const incidentStages=['需求变更','设计出图','采购到料','生产装配','检验放行','仓库交接','运输报关','其他','待核'];
export const incidentEvents=['延误','错漏','质量异常','破损','变更','额外收费','其他','待核'];
export const actionsAtWork=['执行操作','检查放行','交接传递','计划协调','预警升级','审批决策','资源保障','其他'];
export const performanceOptions=['未执行','存在偏差','按要求完成','客观受限','待核'];
export const impactOptions=['可以','部分可以','不能','待核'];
export const responseOptions=['已核无异议','已提交反证','尚未取得','存在争议'];
export const vacancyOptions=['外因或经营决定','经核实岗位空缺','人员尚未确认'];
export type JobChoice={id:string;name:string;title:string;owners:string;kind:string};
export type Incident={stage:string;event:string;impact?:string};
export function incidentText(f:Incident){
  return [f.stage,f.event,f.impact?.trim()].filter(Boolean).join(' · ');
}
export function intakeValue(value:unknown){
  const v=value as Incident;
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!['stage','event','impact'].includes(k))
    ||!incidentStages.includes(v.stage)||!incidentEvents.includes(v.event)||
      (v.impact!==undefined&&(typeof v.impact!=='string'||v.impact.length>500)))throw Error('请核对异常环节、偏差和影响');
  return {stage:v.stage,event:v.event,impact:v.impact?.trim()||undefined};
}
export function expenseAmounts(estimated:string,actual?:string){
  const estimate=scaled(estimated,2),loss=actual==null?estimate:scaled(actual,2);
  if(estimate<=0n||loss<=0n)throw Error('预估和实际损失须为正数');
  return {estimatedLoss:fixed(estimate),loss:fixed(loss)};
}
export function prioritizedUnits<T extends {id:string;name:string;level?:number}>(units:T[],bindings:Record<string,string>){
  const names=['事业一部','事业二部','事业三部','事业四部','采购部','研发中心'];
  const preferred=names.map((name,i)=>units.find(u=>u.id===bindings[i<4?'RECEIVING_DIVISION_'+(i+1):i===4?'RECEIVING_PURCHASING':'RD_CENTER'])??
    units.filter(u=>u.name===name).sort((a,b)=>(a.level??0)-(b.level??0))[0]).filter((v):v is T=>!!v);
  return [...new Set([...preferred,...units])];
}
export function dutyStatus(result:string,impact:string){
  if(!result||result==='待核'||!impact||impact==='待核')return '待核实';
  if(result==='客观受限')return '核查资源与管理条件';
  if(result==='按要求完成'||impact==='不能')return '未见可控偏差';
  return '建议核查责任';
}
export function dutyRoles(people:Record<string,unknown>){
  return Object.entries(expensePosts).filter(([k])=>[people[k]].flat().some(Boolean));
}
