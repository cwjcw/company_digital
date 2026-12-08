import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { abnormalDepartmentRoleOptions } from '@kdos/contracts';
import { expenseBasicFields, type ExpenseRow } from './abnormal-expense.policy';
import { expenseMoney } from './extra-logistics.domain';

export function expenseUuid(value:unknown,label='记录ID'):string {
  if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))throw new BadRequestException(`${label}无效`);return value.toLowerCase();
}
export function expenseText(value:unknown,label:string,max=4000,required=false):string|null {
  if(value===null||value===undefined||value===''){if(required)throw new BadRequestException(`请填写${label}`);return null;}
  if(typeof value!=='string'||value.length>max||!value.trim()&&required)throw new BadRequestException(`${label}必须为不超过${max}字的文本`);return value.trim()||null;
}
export function expenseDate(value:unknown,label='日期'):string {
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value.startsWith('0000')||!Number.isFinite(Date.parse(`${value}T00:00:00Z`))||new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)!==value)throw new BadRequestException(`${label}无效`);return value;
}
export function expenseRatio(value:unknown,label='承担比例'):string|null {
  if(value===null||value===undefined||value==='')return null;
  if(typeof value!=='string'&&typeof value!=='number')throw new BadRequestException(`${label}必须是百分比`);
  let n:Decimal;try{n=new Decimal(String(value));}catch{throw new BadRequestException(`${label}必须是有效数字`);}
  if(!n.isFinite()||n.lt(0)||n.gt(100)||n.decimalPlaces()>1)throw new BadRequestException(`${label}必须为0至100且最多一位小数`);return n.toFixed(1);
}
export function normalizeExpenseBasic(code:string,values:ExpenseRow):ExpenseRow {
  const write:ExpenseRow={};
  for(const field of expenseBasicFields(code).filter(f=>f.editable)){
    const value=values[field.key];
    if(field.type==='boolean'){
      if(typeof value!=='boolean')throw new BadRequestException(`请选择${field.label}`);write[field.key]=value;
    }else if(field.key==='shares'){
      if(!Array.isArray(value)||!value.length||value.length>30)throw new BadRequestException('请填写结构化责任部门比例');
      write.shares=value.map((share:unknown)=>{
        if(!share||typeof share!=='object'||Array.isArray(share)||Object.keys(share).some(key=>!['role','ratio'].includes(key)))throw new BadRequestException('部门角色及比例格式错误');
        const s=share as ExpenseRow;if(!abnormalDepartmentRoleOptions.some(role=>role.value===s.role))throw new BadRequestException('部门角色必须使用正式角色编码');
        return {role:s.role,ratio:expenseRatio(s.ratio,'部门参考比例')};
      });
      if(new Set(write.shares.map((s:ExpenseRow)=>s.role)).size!==write.shares.length)throw new BadRequestException('同一规则部门角色不能重复');
    }else if(field.key==='user_ids'){
      if(!Array.isArray(value)||value.length>200)throw new BadRequestException('审批人员配置无效');write.user_ids=[...new Set(value.map(id=>expenseUuid(id,'审批人员')))];
    }else if(field.type==='department'){
      write[field.key]=value==null||value===''?null:expenseUuid(value,field.label);
    }else if(field.type==='date'){
      write[field.key]=expenseDate(value,field.label);
    }else if(field.type==='number'){
      if(field.key==='amount_min'||field.key==='amount_max')write[field.key]=value==null||value===''?field.required?expenseMoney(value,field.label):null:expenseMoney(value,field.label);
      else if(field.format==='percentage')write[field.key]=expenseRatio(value,field.label);
      else{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new BadRequestException(`${field.label}必须为非负整数`);write[field.key]=value;}
    }else{
      write[field.key]=expenseText(value,field.label,['conditions','policy_description'].includes(field.key)?10000:field.key.endsWith('_code')?80:field.key.endsWith('_name')||field.key==='accident_type'||field.key.endsWith('_version')||field.key==='policy_clause'||field.key==='policy_number'?100:4000,field.required);
      if(field.type==='dictionary'&&!field.options?.some(option=>option.value===write[field.key]))throw new BadRequestException(`${field.label}选项无效`);
    }
  }
  for(const key of ['rule_code','role_code','stage_code'])if(write[key]!=null&&!/^[A-Z][A-Z0-9_]{0,79}$/.test(write[key]))throw new BadRequestException('规则/角色/环节编码必须为大写字母、数字及下划线');
  if(code==='incident-severity-levels'){
    if(write.amount_max===null&&write.include_max)throw new BadRequestException('无金额上限时不能包含上限');
    if(write.amount_max!==null){const lower=new Decimal(write.amount_min),upper=new Decimal(write.amount_max);if(upper.lt(lower)||upper.eq(lower)&&!(write.include_min&&write.include_max))throw new BadRequestException('事故级别金额范围无效');}
  }
  if(code==='abnormal-department-responsibility-rules'){
    if(write.split_mode==='EQUAL'){if(write.shares.some((s:ExpenseRow)=>s.ratio!==null))throw new BadRequestException('均摊规则应保留均摊语义，不填写虚构比例');}
    else if(write.shares.some((s:ExpenseRow)=>s.ratio===null)||!write.shares.reduce((sum:Decimal,s:ExpenseRow)=>sum.plus(s.ratio),new Decimal(0)).eq(100))throw new BadRequestException('各部门参考比例合计必须为100%');
  }
  return write;
}
/** The complete active configuration must cover [0,+infinity) exactly once. */
export function assertSeverityCoverage(rows:ExpenseRow[]){
  const active=rows.filter(row=>row.is_enabled&&row.deleted_at==null).sort((a,b)=>new Decimal(a.amount_min).cmp(b.amount_min));
  if(!active.length||!new Decimal(active[0].amount_min).eq(0)||active[0].include_min!==true)throw new BadRequestException('事故级别必须从0元开始连续覆盖');
  for(let i=1;i<active.length;i++){
    const previous=active[i-1],current=active[i];
    if(previous.amount_max===null||!new Decimal(previous.amount_max).eq(current.amount_min)||previous.include_max===current.include_min)throw new BadRequestException('事故级别有效区间不得重叠或留空档');
  }
  if(active[active.length-1].amount_max!==null)throw new BadRequestException('事故级别必须覆盖最高金额且不设上限');
}
