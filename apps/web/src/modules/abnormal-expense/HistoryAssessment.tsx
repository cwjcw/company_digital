import {Tag} from 'antd';
type Row=Record<string,any>;
export function HistoryAssessment({value:f}:{value?:Row}){
  if(!f)return null;
  const rounds:[string,Row|undefined][]=[['部门核查',f.department],['部门复核',f.review],
    ['个人责任判断',f.personal],['个人责任复核',f.verify],['终审',f.decision]];
  return <section aria-label="AI 测试过程" style={{overflowWrap:'anywhere',paddingBlock:12}}>
    <h3>AI 测试过程 · {f.no} <Tag color={f.closed?'green':'orange'}>{f.conclusion}</Tag></h3>
    <p>DeepSeek Flash · 按预估金额 · 已跳过人工签批 · 不得扣款</p>
    <p>{f.division&&<b>{f.division} · </b>}模型读取的事实 {f.fact}</p>
    {f.closed?<p><strong>个人承担 0.00 元</strong> 测试结案仅确认无个人责任。费用结算与收款仍需另行核实。</p>:<p><strong>待补材料 </strong>{f.missing}</p>}
    {rounds.map(([name,r])=>r?<article key={name} style={{borderTop:'1px solid #dce5eb',paddingBlock:10}}>
      <strong>{name} · {r.finding}</strong> <small>{new Date(r.at).toLocaleString('zh-CN')} · {(r.ms/1000).toFixed(1)} 秒</small>
      <p>{r.basis}</p><p>原文 {[r.quote,r.expense].filter(Boolean).join(' / ')}</p><p>核查事项 {r.need}</p>
    </article>:null)}
    {f.obsolete&&<details><summary>已作废的终审记录 · 输入缺少补充事实</summary><p>{f.obsolete.basis}</p></details>}
    {f.prior&&<details><summary>补充数量及金额前的核查记录</summary><HistoryAssessment value={{...f.prior,conclusion:'原判断 · 待补证',missing:f.prior.decision.need}}/></details>}
  </section>;
}
