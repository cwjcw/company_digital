import {useEffect,useState} from 'react';
import {Alert,Button,Collapse,Descriptions,Empty,Input,Spin,Typography} from 'antd';
import {abnormalDepartmentRoleOptions} from '@kdos/contracts';
import {api} from '../../api';

type Row=Record<string,any>;
const kinds:Record<string,string>={DEPARTMENT:'部门责任判定表',PERSONAL:'个人责任判定表',REVIEW:'汇总审批',FINAL:'最终判定表'};
const states:Record<string,string>={PENDING:'待审核',CONFIG:'待配置审批人',DONE:'已完成',MAPPING:'待匹配部门'};
export function SampleReview(){
  const [rows,setRows]=useState<Row[]>(),[error,setError]=useState(''),[search,setSearch]=useState('');
  useEffect(()=>{
    let live=true;
    api<Row[]>('/abnormal-expense/classified/sample-review').then(r=>{if(live)setRows(r);},
      ()=>{if(live)setError('无法查看本批测试单，请核对登录账号和只读权限。');});
    return ()=>{live=false;};
  },[]);
  const matches=rows?.filter(r=>[r.original,r.number,r.application.fact,...r.tasks.map((t:Row)=>t.number)]
    .some(s=>s?.toLowerCase().includes(search.trim().toLowerCase())));
  const sent=rows?.filter(r=>r.tasks.length).length??0;
  return <main style={{padding:'24px 4%',maxWidth:1180,margin:'auto',background:'white',height:'100vh',overflow:'auto'}}>
    <Button href="/">返回工作台</Button>
    <Typography.Title level={2}>异常费用历史单核查</Typography.Title>
    <Alert type="info" showIcon message="测试单只读查看。AI 建议待核实，未代签或执行扣款。"/>
    {error?<Alert type="error" message={error}/>:!rows?<Spin/>:<>
      <Typography.Paragraph style={{marginTop:16}}>共 {rows.length} 张，已生成部门表 {sent} 张，申请阶段 {rows.length-sent} 张。展开查看原始申请、AI 依据与审批流程。</Typography.Paragraph>
      <Input.Search allowClear placeholder="搜索原始单号、过程单号或异常经过" value={search} onChange={e=>setSearch(e.target.value)} style={{marginBottom:16,maxWidth:480}}/>
      {!matches?.length?<Empty description="没有匹配的单据"/>:<Collapse items={matches.map(({original,number,application:f,ai,tasks})=>({
        key:original,label:<strong>{original} {tasks.length?tasks.map((t:Row)=>(t.unit??'部门')+' '+(states[t.status]??t.status)).join('、'):ai?'申请待补充':'待预判'} {f.loss} 元</strong>,
        children:<>
          <Descriptions title={'异常费用申请表 '+(number??'未派单')} bordered size="small" column={{xs:1,sm:2,lg:3}}
            items={Object.entries({'原始单号':original,'发起日期':f.date,'原发起人':f.initiator,'原发起部门':f.department,'接单部门':f.receiving,'客户':f.customer,'订单':f.order,'图号':f.item,'数量':f.quantity,'预估损失（元）':f.loss,'异常经过':f.fact})
              .map(([label,value])=>({key:label,label,children:value??'—',span:label==='异常经过'?3:1}))}/>
          <Typography.Title level={5}>DeepSeek Flash 申请预判</Typography.Title>
          {ai?<><p>分类 {ai.category??'暂无法分类'} 核查方向 {ai.direction}</p>
            <p>判断依据 {ai.reason}</p><p>建议补充 {ai.materials?.join('、')||'无'}</p>
            {ai.condition&&<p>制度建议 {ai.condition} {ai.shares?.map((s:Row)=>(abnormalDepartmentRoleOptions.find(o=>o.value===s.role)?.label??s.role)+' '+s.ratio+'%（'+s.amount+' 元）').join('、')}</p>}</>:<p>尚未取得有效判定</p>}
          <Typography.Title level={5}>审批流程</Typography.Title>
          {!tasks.length?<p>申请阶段，尚未生成部门责任判定表。</p>:tasks.map((t:Row)=>
            <Descriptions key={t.number} title={(kinds[t.kind]??t.kind)+' '+t.number} size="small" bordered column={2}
              items={Object.entries({'核查类别':t.category,'金额（元）':t.amount,'核查部门':t.unit,'经办人':t.recipient,'审批状态':states[t.status]??t.status}).map(([label,value])=>({key:label,label,children:value??'待配置'}))}/>)}
        </>
      }))}/>}
    </>}
  </main>;
}
