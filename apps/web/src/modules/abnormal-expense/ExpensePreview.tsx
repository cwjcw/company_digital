import {abnormalDepartmentRoleOptions,expensePosts} from '@kdos/contracts';
import {Alert, Button} from 'antd';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../../api';

export type PreviewResult={
  categories?:{name:string;ratio:string;amount:string}[];
  rule?:{code:string;condition:string;shares:{role:string;ratio:string;amount:string}[]};
  posts?:(keyof typeof expensePosts)[];
  direction:string; secondary:string; evidence:string; reason:string; materials:string[]; strength:string;
};
export function PreviewCard({value,department=false}:{value:PreviewResult;department?:boolean}){
  const target=value.direction+(value.secondary==='无'?'':'、'+value.secondary);
  return <Alert style={{marginBlock:12}} type={value.strength==='待核'?'warning':'info'}
    message={<strong>AI 预判 · {target} {value.strength==='待核'?'':value.strength}</strong>}
    description={<>
      <div>原文摘录 “{value.evidence}”</div>
      <div>核查依据 {value.reason}</div>
      <div>建议补充 {value.materials.join('、')}</div>
      {value.categories&&<div><strong>分类建议 </strong>{value.categories.map(c=>c.name+' '+c.ratio+'%（'+c.amount+' 元）').join('、')||'待核实分类或费用明细'}</div>}
      {department&&value.categories&&<div><strong>部门建议 </strong>{value.rule?<>{value.rule.condition}
        <div>{value.rule.shares.map(s=>(abnormalDepartmentRoleOptions.find(r=>r.value===s.role)?.label??s.role)+' '+s.ratio+'%（'+s.amount+' 元）').join('、')}</div></>:'暂不分配责任比例，待负责人核实事实'}</div>}
      {department&&!!value.posts?.length&&<div>建议核查岗位 {value.posts.map(k=>expensePosts[k]).join('、')}（未认定责任人）</div>}
      <small>DeepSeek Flash · 供部门核查，责任分摊以正式审批为准</small>
    </>}/>;
}

export function ExpensePreview({root,refresh,department=false}:{department?:boolean;root:Record<string,any>;refresh:()=>Promise<unknown>}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const started=useRef('');
  const auto=department&&root.canPreview&&!root.application.aiPreview;
  const token=root.id+'/'+root.revision;
  const run=useCallback(async()=>{
    setBusy(true);setError('');
    try{
      await api('/abnormal-expense/classified/'+encodeURIComponent(root.id)+'/preview',
        {method:'POST',body:JSON.stringify({revision:root.revision})});
      await refresh();
    }catch(e){setError(e instanceof Error?e.message:'预判失败，请重试');}
    finally{setBusy(false);}
  },[root.id,root.revision,refresh]);
  useEffect(()=>{
    if(!auto||started.current===token)return;
    started.current=token;void run();
  },[auto,token,run]);
  if(root.application.aiPreview)return <PreviewCard value={root.application.aiPreview} department={department}/>;
  if(!department||!root.canPreview)return null;
  return <div style={{marginBlock:12}}>
    <Button loading={busy} onClick={()=>void run()}>生成部门责任建议</Button>
    {error&&<Alert type="error" message={error}/>}
  </div>;
}
