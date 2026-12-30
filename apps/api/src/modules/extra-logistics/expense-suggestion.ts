import {isDesignReview} from './expense-design-routing';
import {expenseCenters,expensePosts,scaled,splitMoney} from '@kdos/contracts';
import {references,departmentAmounts} from './classified.domain';
import {instructions,validate,type PreviewInput} from './classified.preview';
import type {ExpenseRow as Row} from './abnormal-expense.policy';

export const ruleSql='SELECT id,version,rule_code,conditions,shares,split_mode FROM abnormal_department_responsibility_rules WHERE tenant_id=$1 AND is_enabled AND deleted_at IS NULL ORDER BY rule_code';
export function advicePrompt(rules:Row[]){
  const catalog=rules.map(r=>[r.rule_code,r.conditions,Object.values(references(r))]);
  return instructions.replace('金额比例、','个人处罚比例、').split('仅给JSON对象')[0]+
  instructions.slice(instructions.indexOf('仅给JSON对象')).replace('强度"]','强度",分类数组,制度编号,部门比例数组,岗位数组]').replace('每条7项','每条11项')+
  '\n新增字段均为审核草案，不能代表签批。分类数组为[["交期原因","100"]]这样的二维数组，限交期原因、品质原因、客户原因、客情维护。单分类比例填字符串"100"。kind明确为交期或品质时按该分类派发，即使无法归责仍须给出核查分类。kind为业务时根据事实细分，否则待核。确有多个独立费用来源且有比例依据才给多分类，各比例大于0，最多两位小数，合计100。无法拆分时给空数组并说明缺口，不猜比例。'+
  '制度编号只能选证据充分且全部必要条件符合的一条，部门比例数组按该行制度顺序输出百分数的字符串数组，必须与制度相同。只知破损、延期、缺货等结果，没有行为证据，或任何必要条件未知、多个分类、强度不为明确时，制度编号填"无"，部门比例数组填[]。岗位数组只建议核查的岗位代码，最多3项，限'+Object.keys(expensePosts).join('、')+'，无依据填[]，禁止推定个人有责。避免在文字中写比例。制度清单仅供匹配：'+JSON.stringify(catalog);
}
export function checkAdvice(input:PreviewInput,row:unknown,rules:Row[],loss:string){
  try{
    if(!Array.isArray(row)||row.length!==11)return;
    const base=validate(input,row.slice(0,7));
    if(!base?.materials.length)return;
    const [parts,code,values,posts]=row.slice(7);
    if(!Array.isArray(parts)||parts.length>4||!Array.isArray(values)||!Array.isArray(posts)||posts.length>3||
      posts.some(k=>typeof k!=='string'||!Object.hasOwn(expensePosts,k))||typeof code!=='string')return;
    const weights=parts.map(p=>{
      if(!Array.isArray(p)||p.length!==2||typeof p[0]!=='string'||!Object.hasOwn(expenseCenters,p[0])||
        !/^(?:[0-9]{1,2}|100)(?:\.\d{1,2})?$/.test(String(p[1])))throw Error();
      return {id:p[0] as string,ratio:String(p[1])};
    });
    if(new Set(weights.map(p=>p.id)).size!==weights.length)return;
    const amounts=weights.length?splitMoney(loss,weights,2,true):{};
    const categories=weights.map(p=>({name:p.id,ratio:p.ratio,amount:amounts[p.id]}));
    if(categories.some(c=>!c.amount||!scaled(c.amount,2)))return;
    const picked=rules.find(r=>r.rule_code===code);
    let rule;
    if(code!=='无'){
      const prefix=categories[0]?.name==='交期原因'?'DELIVERY_':categories[0]?.name==='品质原因'?'QUALITY_':null;
      if(!picked||!prefix||!code.startsWith(prefix)||categories.length!==1||base.strength!=='明确'||values.length!==picked.shares.length)return;
      const defaults=references(picked);
      const rows=picked.shares.map((s:Row,i:number)=>{
        const ratio=String(values[i]);
        if(scaled(ratio,4)!==scaled(defaults[s.role],4))throw Error();
        return {role:s.role,ratio};
      });
      rule={id:picked.id,version:picked.version,code,condition:picked.conditions,shares:departmentAmounts(loss,picked,rows)};
    }else if(values.length)return;
    return {...base,categories,rule,posts:base.strength==='待核'?[]:[...new Set<string>(posts)],model:'deepseek-flash'};
  }catch{return;}
}
export function phase(status:string,pending:string[]){
  if(status==='ARCHIVED')return '已完成';
  if(status==='RETURNED')return '申请阶段';
  if(status!=='ACTIVE')return '已终止';
  if(pending.includes('DEPARTMENT'))return '部门判定';
  if(pending.includes('PERSONAL'))return '个人判定';
  return '后续审批';
}
export function historicalDivision(name:unknown):number|null{
  if(typeof name!=='string')return null;
  const unit=name.trim();
  if(unit==='科加'||unit==='科加智能')return 4;
  if(unit==='凯南智能')return 3;
  const match=/^事业([一二三四])部$/.exec(unit);
  return match?'一二三四'.indexOf(match[1]!)+1:null;
}
export function routeProblem(source:Row,preview:Row){
  if(!preview.categories?.length)return '分类或分项金额依据不足，请核实费用来源';
  const kind=source.application.kind;
  if(['交期','品质'].includes(kind)&&!preview.categories.some((c:Row)=>c.name===kind+'原因'))return 'AI 分类与原申请冲突，请核实';
  if(preview.categories.some((c:Row)=>c.name==='品质原因')&&!isDesignReview(preview,String(source.application.fact??''))&&!historicalDivision(source.application.receiving))return '请确认接单事业部，才能确定对应品管部';
  return '';
}
