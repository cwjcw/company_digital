import { BadRequestException, ConflictException } from '@nestjs/common';
import { expensePosts,expenseLevel,splitEvenly,splitMoney,sumMoney,scaled,expenseChildNumber } from '@kdos/contracts';
import { expenseText,expenseUuid } from './abnormal-expense-basics.domain';
import type { ExpenseRow as Row } from './abnormal-expense.policy';

export function checked<T>(work:()=>T):T{
  try{return work();}catch(error){throw new BadRequestException(error instanceof Error?error.message:'数据格式无效');}
}
export function only(row:Row,keys:string[]){
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>!keys.includes(key)))throw new BadRequestException('存在无效或不可修改的字段');
}
export function references(rule:Row){
  return rule.split_mode==='EQUAL'?splitEvenly('100',rule.shares.map((s:Row)=>s.role),4):
    Object.fromEntries(rule.shares.map((s:Row)=>[s.role,s.ratio]));
}
export function departmentAmounts(amount:string,rule:Row,rows:Row[]){
  if(!Array.isArray(rows)||!rows.length||rows.length!==rule.shares.length)throw new BadRequestException('请完整填写制度部门');
  const defaults=references(rule);
  const parts=rows.map(row=>{
    only(row,['role','unitId','ratio','adjustment']);
    if(!Object.hasOwn(defaults,row.role))throw new BadRequestException('规则部门不符');
    const changed=checked(()=>scaled(row.ratio,4)!==scaled(defaults[row.role],4));
    return {id:row.role,role:row.role,reference:defaults[row.role],unitId:row.unitId?expenseUuid(row.unitId):null,
      ratio:row.ratio,adjustment:expenseText(row.adjustment,'比例调整原因',2000,changed)};
  });
  const amounts=checked(()=>splitMoney(amount,parts,4));
  return parts.map(row=>({...row,amount:amounts[row.id]!}));
}
export type Post={id:string;ratio:string;users:string[];active:boolean;label:string};
export function positions(loss:string,rules:Row[],input:Record<string,string[]>,confirmed:boolean){
  only(input,Object.keys(expensePosts));
  const level=expenseLevel(loss),column=({'一般事故':'general','严重事故':'serious','重大事故':'major','特大事故':'catastrophic'} as const)[level]+'_ratio';
  const seen=new Set<string>();
  const posts=Object.entries(expensePosts).map(([id,label],index)=>{
    const original=rules.find(r=>r.role_code===id);
    const active=index<4||(index===4&&level!=='一般事故')||['重大事故','特大事故'].includes(level);
    if(!original||active!==(original[column]!=null))throw new ConflictException('六岗制度配置无效');
    const people=input[id]??[];
    if(!Array.isArray(people)||people.length>(active?(id==='DIRECT'?94:1):0))throw new BadRequestException(label+'人数或适用级别错误');
    if(active&&!people.length&&!confirmed)throw new BadRequestException('存在无人岗位，须确认后继续提交');
    const users=people.map(person=>{const user=expenseUuid(person);if(seen.has(user))throw new BadRequestException('同一人员重复承担岗位，须人工核实');seen.add(user);return user;}).sort();
    return {id,label,active,users,ratio:String(original[column]??'0'),ruleVersion:original.policy_version};
  });
  checked(()=>splitMoney(loss,posts));
  return posts;
}
export function proposedDecisions(number:string,total:string,posts:Post[],output:Row,available:string[]){
  only(output,['nature','basis','facts','unknown','sop','skill','skillReason','history','special','review','evidence','posts']);
  if(!['A','B','C'].includes(output.nature)||output.review!==false||!['YES','NO','NOT_APPLICABLE'].includes(output.skill)||output.special!=='NONE')
    throw new ConflictException('待人工核验或补充证据');
  for(const key of ['basis','facts','unknown','sop','skillReason','history'])expenseText(output[key],key,4000,true);
  const evidence=(ids:unknown)=>Array.isArray(ids)&&ids.length>0&&ids.every(id=>available.includes(id));
  if(!evidence(output.evidence)||!Array.isArray(output.posts)||output.posts.length!==6||posts.length!==6)throw new BadRequestException('AI证据或六岗输出无效');
  const shares=posts.map(post=>{
    const row=output.posts.find((r:Row)=>r?.id===post.id);
    only(row,['id','ratio','reason','fact','clause','evidence']);
    if(!post.active&&scaled(row.ratio,2)!==0n)throw new BadRequestException('不适用岗位比例必须为0');
    if(scaled(row.ratio,2)!==scaled(post.ratio,2)){
      for(const key of ['reason','fact','clause'])expenseText(row[key],key,2000,true);
      if(!evidence(row.evidence)||!row.clause.includes('8.1'))throw new BadRequestException('岗位调整缺少第8.1条或有效证据');
    }
    return {id:post.id,ratio:row.ratio};
  });
  return allocatePersonnel(number,total,posts,output.nature,shares);
}

export function allocatePersonnel(number:string,total:string,posts:Post[],nature:string,shares:{id:string;ratio:string}[]){
  if(!['A','B','C'].includes(nature))throw new BadRequestException('请选择有效事故性质');
  const personalRatio=nature==='A'?50:nature==='B'?30:0;
  const pool=splitMoney(total,[{id:'company',ratio:String(100-personalRatio)},{id:'persons',ratio:String(personalRatio)}]);
  const amounts=splitMoney(pool.persons!,shares);
  let serial=0;
  const finals=posts.flatMap(post=>{
    if(!post.active)return [];
    const ids=post.users.length?post.users:['NONE'],money=splitEvenly(amounts[post.id]!,ids);
    return ids.map(user=>({number:expenseChildNumber(number,++serial),role:post.id,label:post.label,userId:user==='NONE'?null:user,
      reference:post.ratio,ratio:shares.find(s=>s.id===post.id)!.ratio,count:post.users.length,amount:money[user]!}));
  });
  return {company:pool.company!,personalRatio,finals};
}

export function humanAllocation(personal:Row,finals:Row[],input:Row){
  only(input,['mode','nature','ratios','amounts']);
  if(input.mode==='KEEP'){
    only(input,['mode']);
    return {company:personal.payload.company,nature:finals[0]!.payload.nature,rows:finals.map(f=>({id:f.id,ratio:f.payload.ratio,amount:f.amount}))};
  }
  if(!['RATIO','AMOUNT'].includes(input.mode))throw new BadRequestException('请选择人工判定方式');
  only(input,input.mode==='RATIO'?['mode','nature','ratios']:['mode','nature','amounts']);
  const posts:Post[]=personal.payload.posts;
  const ratios=input.mode==='RATIO'?input.ratios:Object.fromEntries(finals.map(f=>[f.payload.role,f.payload.ratio]));
  if(input.mode==='RATIO')only(ratios,posts.filter(p=>p.active).map(p=>p.id));
  const calculation=checked(()=>allocatePersonnel(personal.number,personal.amount,posts,input.nature,
    posts.map(p=>({id:p.id,ratio:p.active?ratios[p.id]:'0'}))));
  const rows=finals.map(f=>{
    const row=calculation.finals.find(r=>r.number===f.number&&r.userId===f.assignee_id&&r.role===f.payload.role);
    if(!row)throw new ConflictException('责任岗位或人员已变更，请刷新');
    return {id:f.id,ratio:row.ratio,amount:row.amount};
  });
  if(input.mode==='AMOUNT'){
    only(input.amounts,rows.map(r=>r.id));
    for(const row of rows)row.amount=checked(()=>sumMoney([input.amounts[row.id]]));
    if(sumMoney([calculation.company,...rows.map(r=>r.amount)])!==personal.amount)
      throw new BadRequestException('人工确认金额与事故性质对应的个人承担总额不一致');
    for(const post of posts.filter(p=>p.active)){
      const members=rows.filter(row=>finals.find(f=>f.id===row.id)?.payload.role===post.id);
      const memberAmounts=members.map(row=>scaled(row.amount,2));
      if(memberAmounts.some(amount=>memberAmounts.some(other=>amount>other+1n)))
        throw new BadRequestException('同岗位人员金额须均摊，最多相差一分钱');
    }
  }
  return {company:calculation.company,nature:input.nature,rows};
}

export function appealDeadline(deliveredAt:Date){
  // Asia/Shanghai has no DST. Retain the local wall time on the fifth following date.
  return new Date(deliveredAt.getTime()+5*86400000);
}
// A responsibility matter has a stable root, actual department and person even when its number or role changes.
export const appealAlreadyFiled = `EXISTS (
  SELECT 1 FROM classified_tasks appeal JOIN classified_tasks source
    ON source.tenant_id=appeal.tenant_id AND source.root_id=appeal.root_id AND source.id=appeal.parent_id
  WHERE appeal.kind='APPEAL' AND appeal.tenant_id=t.tenant_id AND appeal.root_id=t.root_id
    AND source.unit_id IS NOT DISTINCT FROM t.unit_id AND source.assignee_id=t.assignee_id
)`;

export function canAppeal(final:Row,person:string,now:Date){

  return final.kind==='FINAL'&&final.status==='PROPOSED'&&!final.appeal_used&&!!person&&final.assignee_id===person&&!!final.delivered_at&&!!final.deadline&&
    now>=new Date(final.delivered_at)&&now<=new Date(final.deadline);
}
export function reconcile(loss:string,tasks:Row[],now:Date){
  const byKind=(kind:string)=>tasks.filter(t=>t.kind===kind);
  const departments=byKind('DEPARTMENT'),personal=byKind('PERSONAL'),finals=byKind('FINAL');
  if(!departments.length||!personal.length||!finals.length||[...departments,...personal].some(t=>t.status!=='DONE')||
    byKind('APPEAL').some(t=>!['REJECTED','RESOLVED'].includes(t.status))||
    finals.some(t=>!['PROPOSED','REJECTED'].includes(t.status)||t.assignee_id&&(!t.delivered_at||!t.deadline||now<=new Date(t.deadline))))
    throw new ConflictException('子表、送达、申诉期或重判未完成');
  const sum=(rows:Row[])=>sumMoney(rows.map(r=>r.amount));
  const company=sumMoney(personal.map(p=>p.payload.company)),assigned=sum(finals.filter(f=>f.assignee_id)),unassigned=sum(finals.filter(f=>!f.assignee_id));
  if(sum(departments)!==loss||sum(personal)!==loss||sumMoney([company,assigned,unassigned])!==loss||
    personal.some(p=>{const rows=finals.filter(f=>f.parent_id===p.id);return !rows.length||rows.length!==p.payload.finalCount||sumMoney([sum(rows),p.payload.company])!==p.amount;}))
    throw new ConflictException('整单金额或岗位记录不一致');
  return {company,assigned,unassigned};
}
