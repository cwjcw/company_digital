import {requiresGeneralManager, materialFields, virtualExpense,virtualLabels, sumMoney} from '@kdos/contracts';
import {combinedManagerReview} from './approval-merge';
import type {ExpenseRow as Row} from './abnormal-expense.policy';

const stage:Record<string,string>={
  DEPARTMENT:'部门责任判定表',PERSONAL:'个人费用判定表',FINAL:'岗位最终判定表',
  APPEAL:'申诉单',REVIEW:'整单责任汇总审批'
};
const state:Record<string,string>={
  AI_EVIDENCE:'AI 待补证',ARCHIVED:'已归档',ACTIVE:'处理中',RETURNED:'待重提',WITHDRAWN:'已撤销',VOID:'已作废',SUPERSEDED:'历史版本',
  CONFIG:'待配置',MAPPING:'待匹配',PENDING:'待处理',PROPOSED:'拟判定',DONE:'已完成',FAILED:'技术失败',MANUAL:'待人工核验',
  AI_PENDING:'等待分析',RUNNING:'分析中',EFFECTIVE:'已生效',APPEALING:'申诉中',REJECTED:'申诉驳回',RESOLVED:'已处理',
  VERIFY_SOURCE:'原部门待核',CORRECTION_REQUIRED:'待更正',REJUDGE:'待重判'
};
type Field=[string,string];
const label=(v:unknown)=>String(v??'').replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi,'[内部编号]').trim()||'—';
const pairs=(obj:Row):Field[]=>Object.entries(obj).map(([k,v])=>[k,label(v)]);
const money=(x:unknown)=>x!=null&&/^\d+([.]\d{1,2})?$/.test(String(x))?String(x)+' 元':'—';
const date=(x:unknown)=>{
  if(!x||!Number.isFinite(Date.parse(String(x))))return '—';
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(String(x)));
};
const material=(s?:Row):Field[]=>materialFields.filter(f=>s?.values?.[f.id]!=null).map(f=>{
  const v=s!.values[f.id];
  return [f.label,label(Array.isArray(v)?v.map(a=>a.join(' · ')).join('\n'):v)];
});

// No raw payload, contact directory, storage path, internal account ID or mutation target is printed.
export function expensePacket(root:Row,header:{printedBy:string;printedAt:string}){
  const a=root.application,all:Row[]=root.tasks.filter((t:Row)=>t.status!=='SUPERSEDED');
  const kind=(k:string)=>all.filter(t=>t.kind===k);
  const review=kind('REVIEW')[0],p=review?.payload??{},finals=kind('FINAL');
  const named=finals.filter(t=>t.assignee_id),vacant=finals.filter(t=>!t.assignee_id);
  const signed=(x:Row)=>!!x?.actor&&!!x.at&&date(x.at)!=='—'&&!!x.opinion?.trim()&&x.limitsChecked===true&&x.vacantChecked===true&&
    ['company','assigned','unassigned'].every(k=>x[k]===p[k]);
  const test=!!root.test_batch_id,basis=a.materials?.values?.basis;
  let ok=false;
  try{
    const sum=(ts:Row[])=>sumMoney(ts.map(t=>t.amount));
    const checked=(ts:Row[])=>ts.length>0&&ts.every(t=>t.status==='DONE')&&sum(ts)===root.loss;
    ok=!test&&root.status==='ARCHIVED'&&basis==='实际'&&kind('REVIEW').length===1&&review.status==='DONE'
      &&signed(p.LIU_LIQIU)&&(!requiresGeneralManager(root.loss)||signed(p.GENERAL_MANAGER)||combinedManagerReview(p))
      &&checked(kind('DEPARTMENT'))&&checked(kind('PERSONAL'))
      &&kind('APPEAL').every(t=>['RESOLVED','REJECTED'].includes(t.status))
      &&finals.length>0&&finals.every(t=>t.status==='EFFECTIVE')
      &&named.every(t=>t.recipient&&date(t.delivered_at)!=='—'&&date(t.deadline)!=='—'&&new Date(t.deadline).getTime()<Date.now())
      &&kind('PERSONAL').every(t=>{
        const rows=finals.filter(f=>f.parent_id===t.id);
        return rows.length>0&&rows.length===t.payload.finalCount&&sumMoney([sum(rows),t.payload.company])===t.amount;
      })&&sumMoney(kind('PERSONAL').map(t=>t.payload.company))===p.company&&sum(named)===p.assigned&&sum(vacant)===p.unassigned
      &&sumMoney([p.company,p.assigned,p.unassigned])===root.loss;
  }catch{ok=false;}
  const flag=test?'测试单 · 不得扣款':ok?'正式归档 · 财务及人力核对件':'过程记录 · 不得扣款';
  const sections:{title:string;number:string;status:string;fields:Field[]}[]=[];
  const add=(title:string,number:string,status:string,fields:Field[])=>sections.push({title,number:label(number),status:state[status]??'待核',fields});
  add('异常费用申请表',root.document_no,root.status,[...pairs({
    发起人:a.initiator,发起日期:a.initiatedOn,发起部门:a.department,接单部门:a.receiving,发生部门:a.occurrence,发现日期:a.discoveredOn,
    销售订单:a.order_number===virtualExpense.orders?virtualLabels.orders:a.order_number,销货单:a.documentNo,
    图号:a.item_codes?.map((v:string)=>v===virtualExpense.items?virtualLabels.items:v).join('、'),...(a.intake?{预估损失:a.estimatedLoss?money(a.estimatedLoss):'—',实际损失:money(root.loss),异常环节:a.intake.stage,偏差:a.intake.event,影响:a.intake.impact}:{损失金额:money(root.loss)}),
    分类分摊:a.categories?.map((c:Row)=>c.sub_category+' '+c.ratio+'% · '+money(c.amount)).join('；'),
    异常原因:a.reason,附件索引:[...(a.product_files??[]),...(a.evidence_files??[])].map(f=>f.name).join('、')
  }),...material(a.materials)]);
  for(const k of Object.keys(stage))for(const t of kind(k)){
    const v=t.payload;
    const fields=pairs({'办理状态':state[t.status],单据金额:money(t.amount)});
    if(test&&a.aiFlow){
      const f=a.aiFlow;
      fields.push(...pairs({模式:'DeepSeek Flash · 免人工签批 · 仅测试 · 预估金额',原单:a.historyNo,测试结论:f.conclusion}));
      if(k==='DEPARTMENT')fields.push(...pairs({接单事业部:f.division,核查部门:v.qualityRoute?.name||v.approver?.departmentName,
        预判依据:a.aiPreview?.reason,模型事实:f.fact}));
      if(k==='PERSONAL')fields.push(...pairs({个人金额:f.closed?'0.00 元':'未定'}));
      const rounds: [string,Row][] = k==='DEPARTMENT'?[['部门核查',f.department],['部门复核',f.review],...(!f.clear&&f.personal?
        [['个人责任筛查',f.personal],['筛查复核',f.verify]] as [string,Row][]:[])]:
        k==='PERSONAL'?[['个人判断',f.personal],['个人复核',f.verify]]:[['AI 终审',f.decision]];
      for(const [name,r] of rounds)fields.push(...pairs({[name]:r.finding+' · '+date(r.at),原文:[r.quote,r.expense].filter(Boolean).join(' / '),依据:r.basis,核查事项:r.need}));
      add(stage[k]!,t.number,t.status,fields);
      continue;
    }
    if(k==='DEPARTMENT'){
      if(v.functional){
        const first=v.qualityReview?.firstApprover??v.approver;
        fields.push(...pairs({首审路径:first?.path?.map((unit:Row)=>unit.name).join(' → '),职能负责人:first?.display_name??'待配置'}));
        if(v.qualityReview)fields.push(...pairs({加签人:v.approver?.display_name??'待配置',
          加签状态:v.qualityReview.merged?'同人合并审批一次':v.qualityReview.pending?'待审批':'已审批',加签意见:v.qualityReview.opinion}));
      }
      fields.push(...pairs({原因分类:v.category,制度条款:v.rule?.policy_clause,判定条件:v.rule?.conditions,制度说明:v.sop,
        责任分担:root.shares.filter((s:Row)=>s.department_id===t.id).map((s:Row)=>(s.name||'待匹配')+' '+s.ratio+'% · '+money(s.amount)).join('；')
      }),...material(v.materials));
    }else if(k==='PERSONAL'){
      const ai=v.analysis;
      fields.push(...pairs({部门:v.unit,职责事实:v.automaticFact?'见下方岗位核查记录':v.departmentFact,
        初判:ai?.assessment?.first,二判:ai?.assessment?.second,判定依据:ai?.basis,核验事项:ai?.reason,具体待核:ai?.questions?.join('\n'),建议审核:v.proposal?'待审核':v.proposalReview?(v.proposalReview.approved?'确认通过':'退回核岗'):undefined,
        审核说明:v.proposalReview?.opinion,建议审核时间:v.proposalReview?date(v.proposalReview.at):undefined,补证说明:v.supplement?.opinion,
        人工调整:v.humanDecision?.opinion,确认时间:date(v.humanDecision?.at)
      }),...material(v.materials),...material(v.supplement?.materials));
    }else if(k==='FINAL'){
      fields.push(...pairs({岗位:v.label,姓名:t.assignee_id?t.recipient:'空岗保留',部门:v.unit,性质:v.nature,
        送达时间:date(t.delivered_at),申诉期限:date(t.deadline),计算依据:v.basis,人工意见:v.humanDecision?.opinion}));
    }else if(k==='APPEAL'){
      fields.push(...pairs({来源:v.originalNumber,申诉时间:date(t.created_at),申诉理由:v.reason,
        一审意见:v.firstOpinion?.opinion,一审时间:date(v.firstOpinion?.at),二审意见:v.secondOpinion?.opinion,二审时间:date(v.secondOpinion?.at)}));
    }else if(k==='REVIEW'){
      fields.push(...pairs({整单审核:v.LIU_LIQIU?.opinion,审核时间:date(v.LIU_LIQIU?.at),
        总经理意见:requiresGeneralManager(root.loss)?combinedManagerReview(v)?'同人合并，沿用整单审核意见':v.GENERAL_MANAGER?.opinion:'无需加签',加签时间:date(v.GENERAL_MANAGER?.at),
        公司承担:money(v.company),具名岗位:money(v.assigned),空岗保留:money(v.unassigned)}));
    }
    add(stage[k]!,t.number,t.status,fields);
  }
  if(ok){
    add('财务及人力核对单',root.document_no,root.status,[...pairs({
      实际损失:money(root.loss),公司承担:money(p.company),具名岗位:money(p.assigned),空岗保留:money(p.unassigned),
      审核单号:review.number,审核时间:date(p.LIU_LIQIU.at),总经理加签:requiresGeneralManager(root.loss)?combinedManagerReview(p)?'同人合并审批一次':date(p.GENERAL_MANAGER.at):'无需加签'
    }),...named.map((t):Field=>[label(t.number),[t.payload.unit,t.payload.label,t.recipient,money(t.amount)].map(label).join(' · ')])]);
  }
  return {...header,flag,settlement:ok,number:label(root.document_no),revision:root.revision,status:state[root.status]??'待核',basis:label(basis),sections};
}
