import {abnormalDepartmentRoleOptions,expensePosts} from '@kdos/contracts';
import {Alert, Button, Form} from 'antd';
import {useRef,useState} from 'react';
import {api} from '../../api';

export type PreviewResult={
  categories?:{name:string;ratio:string;amount:string}[];
  rule?:{code:string;condition:string;shares:{role:string;ratio:string;amount:string}[]};
  posts?:(keyof typeof expensePosts)[];
  stage?:string;basis?:string;research?:boolean;policyEvidence?:string;
  direction:string; secondary:string; evidence:string; reason:string; materials:string[]; strength:string;
};
export function PreviewCard({value,department=false}:{value:PreviewResult;department?:boolean}){
  const target=value.direction+(value.secondary==='无'?'':'、'+value.secondary);
  return <Alert style={{marginBlock:12}} type={value.strength==='待核'?'warning':'info'}
    message={<strong>{value.stage==='DEPARTMENT'?'部门 AI 判定':'申请 AI 预判'} · {target} {value.strength==='待核'?'':value.strength}</strong>}
    description={<>
      {value.research&&<div>品质原因 · 首次送研发中心核查</div>}
      <div>原文摘录 “{value.evidence}”</div>
      <div>核查依据 {value.reason}</div>
      <div>建议补充 {value.materials.join('、')}</div>
      {value.categories&&<div><strong>分类建议 </strong>{value.categories.map(c=>c.name+' '+c.ratio+'%（'+c.amount+' 元）').join('、')||'待核实分类或费用明细'}</div>}
      {department&&value.categories&&<div><strong>部门建议 </strong>{value.rule?<>{value.rule.condition}{value.basis&&<div>{value.basis}</div>}
        {value.policyEvidence&&<div>制度匹配原文 “{value.policyEvidence}”</div>}
        <div>{value.rule.shares.map(s=>(abnormalDepartmentRoleOptions.find(r=>r.value===s.role)?.label??s.role)+' '+s.ratio+'%（'+s.amount+' 元）').join('、')}</div></>:'暂不分配责任比例，待负责人核实事实'}</div>}
      {department&&!!value.posts?.length&&<div>建议核查岗位 {value.posts.map(k=>expensePosts[k]).join('、')}（未认定责任人）</div>}
      <small>DeepSeek Flash · 供部门核查，责任分摊以正式审批为准</small>
    </>}/>;
}

type Row=Record<string,any>;
function departmentInput(root:Row,t:Row,v:Row){
  const facts:Row={reviewBasis:v.reviewBasis,supplier:v.supplier?.trim()?'是':undefined};
  for(const k of ['qstep','qobs','qinspect','qjob','qrework','tlink']){
    const val=v.materials?.values?.[k];
    if(val&&typeof val==='string')facts[k]=val;
  }
  return JSON.stringify({taskId:t.id,version:t.version,revision:root.revision,facts});
}
export function DepartmentAdvice({root,task,onApply,refresh}:{root:Row;task:Row;onApply:(value:Row)=>void;refresh?:()=>Promise<unknown>}){
  const form=Form.useFormInstance(),values=Form.useWatch([],{form,preserve:true})??{};
  const [answer,setAnswer]=useState<{key:string;value:Row}>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const lock=useRef(false),key=departmentInput(root,task,values);
  const current=answer?.key===key?answer.value:undefined;
  async function run(){
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');setAnswer(undefined);
    try{
      if(root.application?.historyNo&&!root.application.aiPreview){
        await api('/abnormal-expense/classified/'+encodeURIComponent(root.id)+'/preview',{method:'POST',body:JSON.stringify({revision:root.revision})});
        await refresh?.();return;
      }
      const value=await api<Row>('/abnormal-expense/classified/'+encodeURIComponent(root.id)+'/department-advice',{method:'POST',body:key});
      setAnswer({key,value});
    }catch(e){setError(e instanceof Error?e.message:'AI 判定未完成，请稍后再试');}
    finally{lock.current=false;setBusy(false);}
  }
  if(!root.canPreview)return null;
  const initial=root.application?.historyNo&&!root.application?.aiPreview;
  return <div style={{marginBlock:12}}>
    <Button htmlType="button" loading={busy} onClick={()=>void run()}>{initial?'AI 判定（补做历史预判）':'AI 判定（部门责任）'}</Button>
    <span>{' '}{initial?'先补齐旧单的申请预判，随后可结合本次核查记录再次判定。':'沿用申请事实和本表已填核查记录，不会自动提交。'}</span>
    {error&&<Alert type="error" message={error}/>}
    {answer&&!current&&<Alert type="warning" message="核查内容已变更，请重新点击 AI 判定。"/>}
    {current&&<><PreviewCard value={current as PreviewResult} department/>
      {current.rule&&<Button htmlType="button" onClick={()=>onApply(current)}>采用本次建议并核对部门</Button>}</>}
  </div>;
}
