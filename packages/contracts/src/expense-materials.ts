import {factFields,followUpValues,expenseDay} from './expense-assist';
import { materialFields as baseFields, materialGroups as baseGroups } from './expense-material-fields';
import { fixed as amountText, scaled } from './classified-expense';
export const materialFields:readonly MaterialField[]=[...baseFields,...factFields];
export const materialGroups:Record<string,string>={...baseGroups,vacant:'岗位与外部原因'};
export type MaterialField = {
  id:string; group:string; label:string; type:string; rule:string; hint:string; options?:string[];
};
export type MaterialValues = Record<string,string|string[][]>;
export type MaterialDraft = { extra?:string[]; values?:MaterialValues };
export type MaterialSnapshot = {version:1; extra:string[]; groups:string[]; values:MaterialValues};
export type MaterialContext = {
  stage:'application'|'department'|'personal'|'more';
  compact?:boolean;guided?:boolean;asOf?:string;itemUnit?:string;reason?:string;category?:string; categories?:string[]; fee?:string; condition?:string; supplier?:string;
  amount?:string; loss?:string; singleCharge?:boolean; named?:boolean; hasFile?:boolean; fact?:string;
};
export const extraScenes=['P','D','H','V','X','L','Q','T','C'];
const sceneRules:Record<string,RegExp>={
  P:/漏[包装配发]|错[装发]|缺件|短装|少发|拣货/,D:/图纸|设计|换版|版本错误/,H:/运输损坏|保管|装卸|遗失|搬运/,
  V:/供应商责任|外协不良|供方违约/,X:/报关|海关|商检|申报|提单|封签/,
};
const money=(s:unknown)=>typeof s==='string'&&/^\d{1,11}(\.\d{1,2})?$/.test(s)?scaled(s,2):null;
const plain=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const blank=(s:string)=>!s.trim()||/^(未知|待补|待定|不详|待核|无|N\/A|[-—.。?？]+)$/i.test(s.trim());
export function fixedScenes(c:MaterialContext){
  if(c.stage!=='department')return [];
  const groups=new Set<string>();
  const rule=c.condition??'';
  if(c.category==='品质原因')groups.add('Q');
  else if(c.category==='交期原因')groups.add('T');
  else if(c.category==='客户原因'||c.category==='客情维护')groups.add('C');
  else throw Error('分类无效，请刷新');
  for(const [k,r] of Object.entries(sceneRules))if(r.test(rule))groups.add(k);
  if(c.supplier?.trim())groups.add('V');
  const owner=['交期原因','品质原因','客户原因','客情维护'].find(k=>c.categories?.includes(k))??c.category;
  if(owner===c.category){
    if(/运费|港杂|进场费|空跑费|超期使用费|退柜费/.test(c.fee??''))groups.add('L');
    if(sceneRules.X!.test(c.fee??''))groups.add('X');
  }
  return [...groups];
}
export function materialPlan(c:MaterialContext,d:MaterialDraft={}){
  const v=d.values??{};
  const fixed=fixedScenes(c);
  const split=(c.categories?.length??0)>1;
  const groups=c.stage==='application'?['base',...(v.multi==='是'||split?['M']:[])]:
    c.stage==='department'?[...new Set([...fixed,...(d.extra??[])])]:
    c.stage==='personal'?(c.named?['personal']:c.guided?['vacant']:[]):['more'];
  const fields:MaterialField[]=[];
  for(const g of groups){
    for(const f of materialFields.filter(x=>x.group===g&&(c.guided||!factFields.includes(x)))){
      if(c.compact&&['firstStep','tno'].includes(f.id))continue;
      if(c.guided&&f.id==='defence'&&['尚未取得','待核'].includes(String(v.statement)))continue;
      if(g==='M'&&v.multi!=='是'&&f.id!=='mreason')continue;
      if(f.rule==='confirmProof'){
        if(c.hasFile&&v.basis==='实际'&&v.multi!=='是')fields.push(f);
      }else if(f.rule==='proof'){
        // For itemised actual costs the per-line references already locate the evidence.
        if(v.basis==='预估'||(v.basis==='实际'&&v.multi!=='是'&&(!c.hasFile||v.feeProof==='否')))fields.push(f);
      }else if(f.rule==='newProof'){
        if(!c.hasFile&&v.verified==='已补齐')fields.push(f);
      }else if(f.rule.includes('=')){
        const [k,opts]=f.rule.split('=');
        if(fields.some(x=>x.id===k)&&opts!.split(',').includes(String(v[k!]??'')))fields.push(f);
      }else fields.push(f);
    }
  }
  const unresolved=fields.some(f=>f.type==='select'&&followUpValues.has(String(v[f.id])))||v.verified==='仍需核实';
  const gap=unresolved||v.conflict==='是';
  for(const f of materialFields.filter(f=>f.group==='gap')){
    if(f.id==='conflict'){
      if(c.stage==='application')fields.push({...f,rule:'required'});
      else if(c.stage!=='more')fields.push(f);
    }else if(gap)fields.push(f);
  }
  return {fixed,groups,fields,gap};
}
// Deliberately strip stale, unmounted fields only on the client. The API rejects them.
export function materialInput(c:MaterialContext,d:MaterialDraft={}):MaterialDraft{
  const {fixed,fields}=materialPlan(c,d);
  const active=new Set(fields.map(f=>f.id));
  const values={...d.values};
  if(c.guided&&c.stage==='department'){
    if(active.has('pitem')&&c.itemUnit&&!values.pitem)values.pitem=c.itemUnit;
    const normal=money(values.lnormal),loss=money(c.loss);
    if(active.has('lnormal')&&active.has('lprice')&&c.singleCharge&&normal!==null&&loss!==null&&!values.lprice)values.lprice=amountText(normal+loss);
  }
  return {extra:c.stage==='department'?(d.extra??[]).filter(k=>!fixed.includes(k)):[],
    values:Object.fromEntries(Object.entries(values).filter(([k,v])=>active.has(k)&&v!=null&&v!==''))};
}
export function materialIssues(c:MaterialContext,d:MaterialDraft){
  const errors:Record<string,string>={},v=d.values??{};
  const {fields,groups}=materialPlan(c,d);
  const has=(k:string)=>fields.some(f=>f.id===k);
  if(groups.includes('V')&&!c.supplier?.trim())errors.supplier='请在上方选择或填写涉事供应商';
  if(!c.guided&&c.stage==='personal'&&c.named&&(!c.fact||blank(c.fact)||c.fact.trim().length<4))errors.departmentFact='请在原栏填写本部门职责、履职及可控条件';
  for(const f of fields){
    const k=f.id,x=v[k];
    if(f.type==='rows'){
      if(!Array.isArray(x)||!x.length||x.length>60){errors[k]='请填写 1 至 60 条费用明细';continue;}
      const seen=new Set<string>();
      let sum=0n;
      for(const row of x){
        if(!Array.isArray(row)||row.length!==3||!row.every(t=>typeof t==='string'&&!blank(t)&&t.length<=180)||money(row[2])===null){
          errors[k]='逐行填写项目、凭证行号及金额';break;
        }
        const id=row[1]!.replace(/\s/g,'').toUpperCase();
        if(seen.has(id)){errors[k]='凭证行号重复，请核对';break;}
        seen.add(id);sum+=money(row[2])!;
      }
      if(!errors[k]&&sum!==money(c.amount))errors[k]='分项合计须等于申请损失金额';
      continue;
    }
    if(x===undefined&&f.rule==='optional')continue;
    if(typeof x!=='string'||!x.trim()||(!f.options&&blank(x))){errors[k]='请填写'+f.label;continue;}
    if(x.length>(f.type==='long'?1600:240))errors[k]='内容过长';
    if(f.options&&!f.options.includes(x))errors[k]='请选择有效选项';
    if(f.type==='money'&&money(x)===null)errors[k]='仅限非负金额，最多两位小数';
    if(['integer','count'].includes(f.type)&&(!/^\d{1,10}$/.test(x)||(f.type==='integer'&&Number(x)<1)))errors[k]='请核对数量';
    if(['datetime','date'].includes(f.type)){
      const stamp=x+(f.type==='date'?'T00:00': '')+':00.000Z';
      const date=new Date(stamp);
      if(!expenseDay(x.slice(0,10))||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(stamp)||isNaN(date.valueOf())||date.toISOString()!==stamp)errors[k]='请核对北京时间';
    }
  }
  if(c.guided&&has('validFrom')&&c.asOf&&v.validFrom&&v.validFrom>c.asOf)errors.validFrom='制度晚于发现日期，请核对事发版本';
  if(c.guided&&has('twarn')&&v.twarn&&v.tend&&v.twarn>v.tend)errors.twarn='预警晚于实际完成，请核对来源或改为待核';
  if(c.guided&&has('ability')&&v.performance==='客观受限'&&v.ability==='是')errors.ability='实际履职与执行条件冲突，请核实';
  if(has('qbad')&&Number(v.qbad)>Number(v.qtotal))errors.qbad='不良数不能超过核查量';
  if(has('hfirst')&&v.hfirst&&v.hlast&&v.hfirst<v.hlast)errors.hfirst='不得早于最后完好时间';
  const a=money(c.amount),b=money(v.vaccept),p=money(v.vpaid);
  if(has('vaccept')&&b!==null&&(b===0n||a!==null&&b>a))errors.vaccept='确认金额应为正且不超过本分类金额';
  if(has('vpaid')&&b!==null&&p!==null&&(v.vclaim==='部分结算'?p<=0n||p>=b:p!==b))errors.vpaid='到账金额与追偿进度不符';
  const actual=money(v.lprice),normal=money(v.lnormal),loss=money(c.loss??c.amount);
  if(has('lprice')&&c.singleCharge&&actual!==null&&normal!==null&&loss!==null&&actual-normal!==loss)
    errors.lprice='本次费用减正常成本须等于单笔损失，请核对费用范围';
  return errors;
}
export function localDutySummary(snapshot:MaterialSnapshot){
  return materialFields.filter(f=>['personal','vacant'].includes(f.group)&&snapshot.values[f.id])
    .map(f=>f.label+'：'+snapshot.values[f.id]).join('。');
}
export function validateMaterials(c:MaterialContext,input:unknown):MaterialSnapshot{
  if(!plain(input)||Object.keys(input).some(k=>!['values','extra'].includes(k))||
     !plain(input.values)||!Array.isArray(input.extra)||new Set(input.extra).size!==input.extra.length||
     input.extra.some(k=>c.stage!=='department'||!extraScenes.includes(k)))throw Error('补充材料格式或权限不正确');
  const d=input as MaterialDraft;
  const plan=materialPlan(c,d);
  if(Object.keys(input.values).some(k=>!plan.fields.some(f=>f.id===k)))throw Error('包含当前环节不可填写或已隐藏的材料');
  const errors=materialIssues(c,d),first=Object.keys(errors)[0];
  if(first)throw Error((plan.fields.find(f=>f.id===first)?.label??'补充材料')+' · '+errors[first]);
  const clean=materialInput(c,d);
  return {version:1,groups:plan.groups,extra:clean.extra!,values:clean.values!};
}
