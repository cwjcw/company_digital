import {expenseDay} from '@kdos/contracts';
import {HistoryAssessment} from './HistoryAssessment';
import {useMemo,useState} from 'react';
import {Button,ConfigProvider,App,Tag} from 'antd';
import {ReadonlyApplication} from './ClassifiedPage';
import {PreviewCard} from './ExpensePreview';
import './expense-history.css';

type Row=Record<string,any>;
const money=(n:number)=>(n/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const format=(row:Row)=>['公司','部门','个人'].map((key,i)=>key+' '+money(row.sums[i])+' 元').join(' ');
const labels=['全部单据','部门记录','个人承担','超额品质单','原金额不平'];
const match=[
  ()=>true,(r:Row)=>r.departments.some((e:Row)=>e.company||e.team),
  (r:Row)=>r.personal.length>0,(r:Row)=>r.analysis.route.director,(r:Row)=>r.analysis.delta!==0
];
function buildApplication(r:Row){
  const f=r.application;
  return {id:r.no,document_no:r.no,loss:f.price+' 元（预估）',application:{
    initiator:f.initiator,initiatedOn:f.day,department:f.dept,receiving:f.receiving,customer_code:f.client,
    order_number:f.order,documentNo:f.delivery,shipping_on:expenseDay(f.shipped,f.day),item_codes:[f.item],shop_name:f.shop,
    quantity:f.count,reason:f.fact,categories:r.preview?.categories?.map((c:Row)=>({sub_category:c.name,ratio:c.ratio,amount:c.amount}))??[{sub_category:f.kind,ratio:100,amount:f.price}],
  }};
}
function Forms({row:r}:{row:Row}){
  const f=r.application,a=r.analysis,route=a.route;
  return <div className="forms">
    <div className="paper-top"><div><h2>{r.no} {f.fee}</h2><span>{f.day} {f.initiator} / {f.dept} · 原异常单号 {f.ref||'—'}</span></div>
    <strong>¥ {money(route.estimated)}</strong></div>
    <div className="notice">历史原单 · 预估金额 · 核查件 · 不得扣款</div>
    <ReadonlyApplication root={buildApplication(r)}/>
    <section id="pre"><HistoryAssessment value={r.aiFlow}/>
      {r.initialPreview&&<p>补充前预判 {r.initialPreview.raw[4]}</p>}<h3>本次 AI 预判</h3>
      {r.run&&<><p><b>当前环节 {r.run.stage}</b> {r.run.document_no} 预判尝试 {r.run.attempts} 次</p>
        {r.run.stage==='技术失败'&&<p>模型调用或校验失败，未作业务判定。</p>}
        {r.run.stage==='预判待补证'&&<p>申请描述尚不足以定位责任，已停在预判，未创建部门待办。</p>}
        {r.run.stage==='申请待补充'&&<p>已有核查方向，发生部门及发现日期等必填信息待核实，尚未提交审批。</p>}
        <p>订单与图号 {r.checks.orderVerified?'系统精确匹配':'未精确匹配，请核实原对应关系'}</p>
                {r.run.block&&<p>无法生成部门表 {r.run.block}</p>}
        {!r.aiFlow&&r.run.stage==='部门判定'&&<p>部门责任判定表已生成，等待核实及审核，个人表尚未生成。</p>}</>}
      {r.preview?<PreviewCard value={r.preview}/>:<p>等待 DeepSeek Flash 预判</p>}
      {!r.run?.root_id&&!r.run?.block&&<><p><b>原分类预计审批路径</b> 仅供核查，实际流转以已生成的过程单为准。</p>
      <div className="process">
        <span>申请资料</span><i>→</i><span>{route.destination}</span>
        {route.blocked?<span>申请受阻</span>:<>
          {route.path.slice(1).map((name:string,i:number)=><span key={i}>向上匹配至{name}</span>)}
          <span>负责人 · {route.leader||'待配置'}</span>
          {route.merged?<span>首审与总监同人，合并审批一次</span>:route.director&&<><i>→</i><span>加签 · {route.reviewer||'待配置'}</span></>}
        </>}
        <i>→</i><span>责任部门确认岗位</span><i>→</i><span>正式 AI 判定</span><i>→</i><span>整单审批</span>
      </div>
      <p>当前缺项 发生部门、发现日期{route.gaps.length?'。'+route.gaps.join('。'):''}</p>
      {route.fields.length>0&&<p>分类材料 {route.fields.join('、')}</p>}
      <small>根据原接单单位和预估金额推演，新流程待补充资料。原审批记录见下方。</small></>}
    </section>
    <section id="dep"><h3>原部门责任判定表 <small>原记录 {r.departments.length} 行</small></h3>
      {r.departments.map((e:Row)=><div className="detail" key={e.id}>
        <div className="line"><b>{e.company||'责任部门未填'} / {e.team||'责任单位未填'}</b><small>{e.id} · 原表第 {e.row} 行</small></div>
        <p>原判定依据 {e.basis||'原表未填'}</p>
        <p>改善对策 {e.fix||'—'}  整改时间 {e.date||'—'}</p>
        <table><thead><tr><th>承担方</th><th>公司</th><th>部门</th><th>个人</th></tr></thead>
        <tbody><tr><th>原比例</th>{e.rubric.map((v:number,i:number)=><td key={i}>{v}%</td>)}</tr>
        <tr><th>原金额（元）</th>{e.sums.map((v:number,i:number)=><td key={i}>{money(v)}</td>)}</tr></tbody></table>
      </div>)}
    </section>
    <section id="person"><h3>原个人责任判定表</h3>
      {r.personal.length?r.personal.map((e:Row)=><div key={e.id} className="detail">
        <div className="line"><b>{e.id} {e.unit||e.company}</b><strong>{e.ratio}% {money(e.amount)} 元</strong></div>
        <p>关联部门表 {e.department} · 原表第 {e.source} 行</p>
        <p>责任人员及岗位 待核原始签批和个人明细</p>
      </div>):<p>{a.ratio.reduce((x:number,y:number)=>x+y,0)?'原表个人分摊为零。':'原表缺少有效分摊比例，个人责任待核。'}</p>}
    </section>
    <section id="approval"><h3>原审批流</h3>
      {r.approvals.map((v:Row)=><div key={v.order} className="opinion">
        <b>{v.stage}</b><div>{v.opinion||'原表未填'}</div>
      </div>)}
    </section>
    <section id="comp"><h3>AI 与原人工判定对照</h3>
      <p>原责任环节 {a.directions.join('、')||'无法从责任部门和单位确定'}</p>
      <p>AI 核查方向 {r.preview?[r.preview.direction,r.preview.secondary].filter(v=>v!=='无').join('、'):'待运行'}</p>
      <b>{a.verdict}</b>
      <p>原分摊合计 {format(a)}</p>
      <p>预估减原分摊 {money(a.delta)} 元</p>
      <small>方向按责任部门或课级单位名称归类。表内 D、P 编号用于本批关联，个人金额来自原分摊，审批意见为原文。</small>
    </section>
  </div>;
}
function Overview({rows}:{rows:Row[]}){
  const values=[...new Set(rows.map(r=>r.analysis.verdict))];
  const done=rows.filter(r=>r.preview);
  const count=(name:string)=>rows.filter(r=>r.analysis.verdict===name).length;
  const paired=count('方向相同')+count('部分相同')+count('方向不同');
  return <div className="forms">
    <h2>历史单据核查汇总</h2>
    <p>12 月 18 日批次 · 原申请 {rows.length} 张 · 部门明细 {rows.flatMap(r=>r.departments).length} 行 · 个人分摊 {rows.flatMap(r=>r.personal).length} 行</p>
    <p>DeepSeek Flash 预判 {done.length} 张 · 方向可比 {paired} 张 · 可比单中完全相同 {paired?(100*count('方向相同')/paired).toFixed(1)+'%':'不适用'}</p>
    <table><thead><tr><th>对比结果</th><th>单据数</th><th>占全量</th><th>预估金额（元）</th></tr></thead><tbody>
      {values.map(v=>{const rs=rows.filter(r=>r.analysis.verdict===v);return <tr key={v}><th>{v}</th><td>{rs.length}</td><td>{(100*rs.length/rows.length).toFixed(1)}%</td><td>{money(rs.reduce((s,r)=>s+r.analysis.route.estimated,0))}</td></tr>})}
    </tbody></table>
    <h3>按异常类型</h3>
    <table><thead><tr><th>类型</th><th>单据数</th><th>原个人承担（元）</th><th>另行加签</th><th>同人合并</th></tr></thead><tbody>
      {['品质','交期','业务'].map(v=>{const rs=rows.filter(r=>r.application.kind===v);return <tr key={v}><th>{v}</th><td>{rs.length}</td><td>{money(rs.reduce((s,r)=>s+r.analysis.sums[2],0))}</td><td>{rs.filter(r=>r.analysis.route.director&&!r.analysis.route.blocked&&!r.analysis.route.merged).length}</td><td>{rs.filter(r=>r.analysis.route.merged).length}</td></tr>})}
    </tbody></table>
    <h3>按现有组织架构推演品管首审</h3>
    <table><thead><tr><th>直属部门</th><th>匹配路径</th><th>负责人</th><th>单数</th></tr></thead>
      <tbody>{[...new Set(rows.filter(r=>r.application.kind==='品质'&&!r.analysis.route.blocked).map(r=>r.analysis.route.destination))].map(unit=>{
        const group=rows.filter(r=>r.analysis.route.destination===unit&&!r.analysis.route.blocked);
        const route=group[0]!.analysis.route;
        return <tr key={unit}><th>{unit}</th><td>{route.path.join(' → ')}</td><td>{route.leader||'待配置'}</td><td>{group.length}</td></tr>;
      })}</tbody></table>
    <p>从质量中心直属品管部开始，缺少在职负责人时沿上级逐级查找。路径仅展示本批次有单据的部门。</p>
    <h3>比较口径</h3>
    <p>仅使用原异常内容、类型和费用项目做预判。原责任部门为供应商或客户时按对应外部主体归类，其余按课级名称匹配生产、包装、品管、设计、生管、采购、业务和物流。只写事业部或公司名称的保留待核。</p>
    <p>AI 待核时优先归入待核。模型给出方向但原单位归类缺失时，按原方向不明或不全单列。</p>
    <p>可比样本要求 AI 给出方向，且原单每行都能确定环节。方向集合相等为相同，有交集为部分相同，无交集为不同。方向可比仅衡量环节重合程度。人工金额保留原数。</p>
    <p>按接单事业部选择品管部，品质分摊金额超过 5,000 元需总监审批，首审与总监同人时只审批一次。历史申请缺发生部门及发现日期，所有新审批路径仅供核查。</p>
  </div>;
}
export function ExpenseHistory({records,onLeave,onResume,onRefresh,initialSearch=''}:{records:Row[];initialSearch?:string;onLeave?:()=>void;onResume?:(r:Row)=>void;onRefresh?:()=>void}){
  const [phase,setPhase]=useState('');
  const [query,setQuery]=useState(initialSearch),[direction,setDirection]=useState(''),[type,setType]=useState(''),[mode,setMode]=useState(0);
  const [offset,setOffset]=useState(0),[selected,select]=useState(''),[overview,show]=useState(false);
  const counts=useMemo(()=>match.map(m=>records.filter(m).length),[records]);
  const rows=useMemo(()=>records.filter(r=>(!phase||r.run?.stage===phase)&&match[mode]!(r)&&(!type||r.application.kind===type)&&
    (!direction||direction===r.analysis.verdict)&&(!query||[r.no,...Object.values(r.application),...r.departments.flatMap((e:Row)=>[e.company,e.team,e.basis,e.id]),
      ...r.personal.map((e:Row)=>e.id),r.preview?.direction,r.preview?.reason,r.preview?.materials?.join(' '),r.analysis.route.merged?'同人合并':'',r.analysis.route.destination,r.analysis.route.leader,r.analysis.route.reviewer].join(' ').toLowerCase().includes(query.trim().toLowerCase()))),[records,query,type,mode,direction,phase]);
  const list=rows.slice(offset,offset+25),current=list.find(r=>r.no===selected)??list[0];
  function move(n=0){setOffset(n);select('');show(false);document.querySelector('.case-list')?.scrollTo(0,0);document.querySelector('.expense-history main')?.scrollTo(0,0);}
  return <ConfigProvider button={{autoInsertSpace:false}} theme={{token:{colorPrimary:'#006d71',fontFamily:'Microsoft YaHei, sans-serif'}}}><App><div className="expense-history">
    <header><b>KDOS / 异常费用 / 历史单据</b><span>{onLeave?'静默重跑':'本机隔离版'} · 2026 年 12 月 18 日</span>
      {onLeave&&<><Button onClick={onLeave}>返回异常费用</Button><Button onClick={onRefresh}>刷新进度</Button></>}
      <Button onClick={()=>show(!overview)}>{overview?'返回单据':'统计分析'}</Button>
      <Button type="primary" disabled={!current&&!overview} onClick={()=>window.print()}>打印 / 另存 PDF</Button></header>
    <nav>{labels.map((v,i)=><button key={i} className={i===mode?'active':''} onClick={()=>{setMode(i);move()}}>{v}<b>{counts[i]}</b></button>)}</nav>
    <div className="workspace"><aside>
      {onLeave&&<select aria-label="当前环节" style={{flex:'none'}} value={phase} onChange={e=>{setPhase(e.target.value);move()}}>
        <option value="">全部环节</option>{[...new Set(['申请阶段','部门判定','个人判定','后续审批','已完成',...records.map(r=>r.run.stage)])].map(k=><option key={k} value={k}>{k}（{records.filter(r=>r.run.stage===k).length}）</option>)}</select>}
      <input type="search"  placeholder="查单号、部门、发起人或异常内容" aria-label="搜索" value={query} onChange={e=>{setQuery(e.target.value);move()}}/>
      <div className="line"><select aria-label="异常类型" value={type} onChange={e=>{setType(e.target.value);move()}}><option value="">全部类型</option>{['品质','交期','业务'].map(v=><option key={v}>{v}</option>)}</select>
      <select aria-label="比较结果" value={direction} onChange={e=>{setDirection(e.target.value);move()}}><option value="">全部结果</option>{[...new Set(records.map(r=>r.analysis.verdict))].map(v=><option key={v}>{v}</option>)}</select>
      <Button onClick={()=>{setQuery('');setPhase('');setDirection('');setMode(0);setType('');move()}}>重置</Button></div>
      <div className="case-list">{list.map(r=><button className={r===current&&!overview?'active':''} key={r.no} onClick={()=>{select(r.no);show(false);document.querySelector('.expense-history main')?.scrollTo(0,0)}}>
        <div className="line"><b>{r.no}</b><span>¥ {money(r.analysis.route.estimated)}</span></div>
        <div className="line"><small>{r.application.kind} · {r.application.fee}</small><Tag>{r.aiFlow?r.run.stage:r.analysis.verdict}</Tag></div>
      </button>)}</div>
      <div className="line"><small>{rows.length} 张 · {rows.length?1+offset/25:0}/{Math.ceil(rows.length/25)}</small>
        <Button disabled={!offset} onClick={()=>move(offset-25)}>上页</Button><Button disabled={offset+25>=rows.length} onClick={()=>move(offset+25)}>下页</Button></div>
    </aside>
    <main>{overview?<Overview rows={records}/>:current?<><div className="anchors">{[['pre','预判与路径'],['dep','部门表'],['person','个人表'],['approval','审批流'],['comp','对照']].map(([key,label])=>
      <Button key={key} onClick={()=>document.querySelector('.expense-history #'+key)?.scrollIntoView()}>{label}</Button>)}</div>
      {onResume&&current.preview&&(!current.aiFlow||current.run.root_id)&&<div className="continue"><Button type="primary" onClick={()=>onResume(current)}>{current.run.root_id?'查看现行过程单':'补充申请资料'}</Button> {current.run.stage}</div>}
      {onResume&&current.preview&&current.aiFlow&&!current.aiFlow.closed&&<Button onClick={()=>onResume({...current,historyCopy:true})}>按原单新建静默补证单</Button>}
      <Forms key={current.no} row={current}/></>:<p>未找到匹配单据</p>}</main>
    </div></div></App></ConfigProvider>;
}
