import {prioritizedUnits,incidentText} from '@kdos/contracts';
import {IncidentFields,JobFacts,LossFields,DutyLookup} from './ExpenseIntake';
import {HistoryAssessment} from './HistoryAssessment';
import {materialContext} from './expense-material-context';
import {EvidencePanel,MaterialHeader,MaterialItem,MaterialSources,MaterialSummary} from './ExpenseMaterials';
import {materialFields,materialInput} from '@kdos/contracts';
import { ExpenseHistory } from './ExpenseHistory';
import { useRef,useState } from 'react';
import { Alert,App,Button,Checkbox,Collapse,Descriptions,Form,Input,InputNumber,Modal,Radio,Space,Tag,Upload } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { abnormalDepartmentRoleOptions,expenseLevel,expensePosts,mappedUnit,scaled,fixed,sopChoices,splitMoney,virtualExpense,virtualLabels,type ResponsibilitySubject } from '@kdos/contracts';
import { api } from '../../api';
import { KdosDataTable,hasResourcePermission,TablePermissionButton } from '../../shared/KdosDataTable';
import { ReadableSelect } from '../../shared/ReadableSelect';
import { LogisticsOrderSelect } from './LogisticsOrderSelect';
import { LogisticsSalesSelect } from './LogisticsSalesSelect';
import { ExtraLogisticsConfiguration } from './ExtraLogisticsConfiguration';
import { LegacyAbnormalHistory } from '../abnormal-cost/AbnormalCostPage';
import { ResponsibilityHistoryNumber, ResponsibilityHistoryProvider } from './ResponsibilityHistory';
import {ApprovalAssignment} from './ApprovalAssignment';
import {DepartmentAdvice,PreviewCard} from './ExpensePreview';
import {ExpenseProcess} from './ExpenseProcess';
import './classified.css';

type Row=Record<string,any>;
const base='/abnormal-expense/classified',filesUrl='/abnormal-expense/extra-logistics/files';
const labels:Record<string,string>={DEPARTMENT:'部门责任判定表',PERSONAL:'个人费用判定表',FINAL:'最终判定表',APPEAL:'申诉单',REVIEW:'整单责任汇总审批'};
const status:Record<string,string>={AI_EVIDENCE:'AI 待补证',RETURNED:'待重新提交',WITHDRAWN:'已撤销',VOID:'已作废',SUPERSEDED:'历史版本',VERIFY_SOURCE:'原部门待复核',CORRECTION_REQUIRED:'原判定需更正',ACTIVE:'处理中',ARCHIVED:'已归档',CONFIG:'待配置',PENDING:'待处理',PROPOSED:'拟判定',DONE:'已完成',MAPPING:'待匹配部门',AI_PENDING:'待分析',RUNNING:'分析中',MANUAL:'待人工核验',FAILED:'分析失败',APPEALING:'申诉中',REJUDGE:'待重新判定',REJECTED:'申诉驳回',EFFECTIVE:'已生效',RESOLVED:'已处理'};
const actions:Record<string,string>={CONFIRM_AI:'审核 AI 分摊建议',RECHECK:'返回岗位核查',QUALITY_REVIEW:'质量中心总监审批',VERIFY_SOURCE:'复核原部门责任',REASSESS:'补充证据重新判定',ASSIGN:'设置审批人',DEPARTMENT:'部门责任判定表',MAP:'确认部门匹配',PERSONAL:'个人责任判定表',APPEAL:'发起申诉流程',DECIDE:'提交审批意见',APPROVE:'整单审核通过',RETRY:'重试 AI 判定'};
const roleName=(id:string)=>abnormalDepartmentRoleOptions.find(r=>r.value===id)?.label??id;
const choices=(rows:Row[])=>rows.map(u=>({value:u.id,label:u.pathLabel}));
const required=[{required:true,message:'请填写此项'}];
function attempt<T>(fn:()=>T){try{return fn();}catch{return undefined;}}
function local(value:string){return value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';}
async function download(path:string,name:string,preview=false){
  const blob=await api<Blob>(path),url=URL.createObjectURL(blob);
  if(preview&&['image/jpeg','image/webp','image/png','application/pdf'].includes(blob.type))window.open(url,'_blank','noopener,noreferrer');
  else{const a=document.createElement('a');a.href=url;a.download=name;a.click();}
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function Files({purpose,task,value=[],onChange,root}:{purpose?:string;task?:string;value?:Row[];onChange?:(rows:Row[])=>void;root?:string}){
  const {message}=App.useApp(),[busy,setBusy]=useState(false);
  return <Space wrap>{purpose&&<Upload disabled={busy} showUploadList={false} beforeUpload={file=>{
    setBusy(true);const data=new FormData();data.append('file',file);
    void api<Row>(filesUrl+'?purpose='+purpose+(task?'&task='+task:''),{method:'POST',body:data}).then(row=>onChange?.([...value,row])).catch(e=>message.error(e.message)).finally(()=>setBusy(false));return false;
  }}><Button loading={busy}>上传附件</Button></Upload>}{value.map(f=><Space key={f.id}>
    {root?<Button type="link" onClick={()=>void download(filesUrl+'/'+f.id+'?case='+root,f.name,true).catch(e=>message.error(e.message))}>{f.name}</Button>:f.name}
    {root?<Button size="small" onClick={()=>void download(filesUrl+'/'+f.id+'?case='+root,f.name).catch(e=>message.error(e.message))}>下载</Button>:<Button type="link" onClick={()=>onChange?.(value.filter(x=>x.id!==f.id))}>移除</Button>}
  </Space>)}</Space>;
}
function ApplicationFields({options:o,original,testClock}:{options:Row;original?:Row;testClock?:string}){
  const form=Form.useFormInstance(),v=Form.useWatch([],{form,preserve:true})??{};
  const [thinking,setThinking]=useState(false),[answer,setAnswer]=useState<{key:string;value?:Row;error?:string}>();
  const simple=original?!!original.application.intake:!!o.structuredMaterials;
  const draft=(row:Row)=>JSON.stringify({...(simple?{intake:row.intake,quantity:row.quantity,estimatedLoss:row.estimatedLoss,
    shipping_on:row.shipping_on,discoveredOn:row.discoveredOn}:{}),sales_delivery_id:row.sales_delivery_id,reason:row.reason,loss:row.loss,fee:row.materials?.values?.fee,shop_name:row.shop_name,
    customer_code:row.customer_code,order_number:row.order_number,item_codes:row.item_codes??[]});
  const suggested=answer?.key===draft(v)?answer:undefined;
  const autoCategory=useRef<string|undefined>(undefined);
  const guard=useRef(false);
  async function suggest(){
    if(guard.current)return;
    if(!v.reason?.trim()||!v.loss||!v.customer_code||!v.order_number||!v.item_codes?.length){
      setAnswer({key:draft(v),error:'请先选择客户、订单和图号，填写损失金额及异常经过。'});return;
    }
    if(simple){
      try{await form.validateFields(['estimatedLoss','loss','reason',['intake','stage'],['intake','event']]);}
      catch{return;}
    }
    const key=draft(v);
    guard.current=true;setThinking(true);setAnswer(undefined);form.setFieldValue('manualReview',undefined);
    try{
      const value=await api<Row>('/abnormal-expense/classified/suggest',{method:'POST',body:key});
      if(key!==draft(form.getFieldsValue(true)))return;
      setAnswer({key,value});form.setFieldValue('manualReview',value.manualReview);
      if(autoCategory.current&&form.getFieldValue('selected')?.[0]===autoCategory.current){
        form.setFieldsValue({selected:[],ratios:{}});
        autoCategory.current=undefined;
      }
      const parts=value.categories.map((c:Row)=>({id:o.categories.find((k:Row)=>c.name===k.sub_category)?.id,ratio:c.ratio}));
      if(parts.length&&parts.every((c:Row)=>c.id)&&!form.getFieldValue('selected')?.length){
        autoCategory.current=parts[0]?.id;
        form.setFieldsValue({selected:parts.map((c:Row)=>c.id),ratios:Object.fromEntries(parts.map((c:Row)=>[c.id,c.ratio]))});
      }
    }catch(e){setAnswer({key,error:(e as Error).message});}finally{guard.current=false;setThinking(false);}
  }
  const categories:Row[]=o.categories.filter((c:Row)=>v.selected?.includes(c.id));
  const parts=categories.map(c=>({id:c.id,ratio:categories.length===1?'100':v.ratios?.[c.id]}));
  const amounts=attempt(()=>splitMoney(v.loss,parts,2,true));
  const total=attempt(()=>fixed(parts.reduce((n,c)=>n+scaled(c.ratio??'0',2),0n)));
  const clear=()=>form.setFieldsValue({shipping_on:null,sales_delivery_id:null});
  const receiving=prioritizedUnits<Row & {id:string;name:string}>(o.units,o.bindings);
  return <>
    <Form.Item name="manualReview" hidden><Input/></Form.Item>
    <h3>基本信息</h3><div className="classified-grid">
      <Form.Item label="发起人"><Input disabled value={original?.application.initiator??o.initiator}/></Form.Item>
      <Form.Item name="departmentId" label="发起部门" rules={required}><ReadableSelect options={choices(o.own)}/></Form.Item>
      <Form.Item name="receivingId" label="接单部门" rules={required}><ReadableSelect options={choices(receiving)}/></Form.Item>
      <Form.Item label="发起日期"><Input disabled value={original?.application.initiatedOn??(testClock?new Date(testClock):new Date()).toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})}/></Form.Item>
      <Form.Item label="异常大类"><Input disabled value="额外运杂费"/></Form.Item><Form.Item label="异常单号"><Input disabled value={original?.document_no??'首次提交生成'}/></Form.Item>
    </div>
    <h3>异常信息</h3><div className="classified-grid">
      <Form.Item name="customer_code" label="客户" rules={required}><LogisticsOrderSelect allowVirtual kind="customers" onChange={()=>{form.setFieldsValue({order_number:null,item_codes:[]});clear();}}/></Form.Item>
      <Form.Item name="order_number" label="销售订单号" rules={required}><LogisticsOrderSelect allowVirtual kind="orders" disabled={!v.customer_code} customerCode={v.customer_code} onChange={()=>{form.setFieldValue('item_codes',[]);clear();}}/></Form.Item>
      <Form.Item name="item_codes" label="产品图号" rules={required}><LogisticsOrderSelect allowVirtual mode="multiple" kind="items" disabled={!v.order_number} customerCode={v.customer_code} orderNumber={v.order_number} onChange={clear}/></Form.Item>
      <Form.Item name="sales_delivery_id" label="销货单号"><LogisticsSalesSelect originalDocument={o.originalDocument} currentLabel={original?.application.documentNo} disabled={!v.item_codes?.length||v.order_number===virtualExpense.orders} customerCode={v.customer_code} orderNumber={v.order_number===virtualExpense.orders?undefined:v.order_number} itemCodes={v.item_codes??[]} onSelected={(_,date)=>form.setFieldValue('shipping_on',date??null)} allowClear/></Form.Item>
      <Form.Item name="shop_name" label="店铺名称"><Input maxLength={200}/></Form.Item>
      <Form.Item name="shipping_on" label="发货日期"><Input disabled/></Form.Item>
      <Form.Item name="product_files" label="产品图片（每件最多10 MB）"><Files purpose="PRODUCT"/></Form.Item>
      <Form.Item name="evidence_files" label="相关证据"><Files purpose="EVIDENCE"/></Form.Item>
      <Form.Item name="occurrenceId" label="异常发生部门" rules={required}><ReadableSelect options={choices(o.units)}/></Form.Item>
      <Form.Item name="discoveredOn" label="异常发现日期" rules={required}><Input type="date" min="1900-01-02" max={new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'})}/></Form.Item>
      <Form.Item name="quantity" label="数量" rules={required}><InputNumber min={0} step={1}/></Form.Item>
      {simple?<LossFields locked={!!o.historyCopy}/>:<Form.Item name="loss" label="损失金额（元）" rules={required}><InputNumber stringMode min="0.01" step="0.01"/></Form.Item>}
      <Form.Item label="事故级别"><Input disabled value={attempt(()=>expenseLevel(v.loss))??''}/></Form.Item>
      {simple?<IncidentFields values={v} units={o.units}/>:<Form.Item name="reason" label="异常发生原因" className="span-all" rules={required}><Input.TextArea rows={3} maxLength={4000}/></Form.Item>}
      <div className="span-all"><Space wrap>
        <Button htmlType="button" loading={thinking} onClick={()=>void suggest()}>AI 判定（申请分类）</Button>
        <span>填写完成后点击判定，核对分类再提交。修改判定依据后需重新判定。</span>
      </Space>{suggested?.error&&<Alert type="warning" message={suggested.error}/>}
      {answer?.value&&!suggested&&<Alert type="warning" message="判定依据已变更，请重新点击 AI 判定。"/>}
      {suggested?.value&&<PreviewCard value={suggested.value as import('./ExpensePreview').PreviewResult}/>}</div>
      <Form.Item name="selected" label="异常二级分类" className="span-all" rules={simple?[]:required}><Checkbox.Group options={o.categories.map((c:Row)=>({label:c.sub_category,value:c.id}))} onChange={()=>{autoCategory.current=undefined;form.setFieldValue('ratios',{});}}/></Form.Item>
    </div>
    {!!parts.length&&<div className="classified-scroll"><table><thead><tr><th>二级分类</th><th>分类分摊比例（%）</th><th>分类损失金额（元）</th></tr></thead><tbody>
      {categories.map(c=><tr key={c.id}><td>{c.sub_category}</td><td>{parts.length===1?'100%':<Form.Item name={['ratios',c.id]} rules={required}><InputNumber stringMode aria-label={c.sub_category+'比例'} min="0.01" max="100"/></Form.Item>}</td><td>{amounts?.[c.id]??'—'}</td></tr>)}
      <tr><th>合计</th><th>{total??'比例无效'}%</th><th>{amounts?fixed(scaled(v.loss,2)):'请核对比例与金额'}</th></tr>
    </tbody></table></div>}
    {!simple&&(original?original.application.materials?.version===1:o.structuredMaterials)&&
      <MaterialItem ctx={materialContext('application',v)} stored={original?.application.materials?.values?.mlines?.length}/>}
  </>;
}
function HistoryCells({subjects}:{subjects:ResponsibilitySubject[]}){
  return <>{(['total','category'] as const).map(metric=><td key={metric}>{subjects.map(subject=><div key={subject.id}><ResponsibilityHistoryNumber subject={subject} metric={metric}/></div>)}</td>)}</>;
}
function departmentDraft(root:Row,t:Row,o:Row,ai=root.application.aiPreview){
  const candidate=ai?.rule;
  if(!candidate||root.application.categories.length!==1||ai.categories?.[0]?.name!==t.payload.category)return;
  const rule=o.rules?.find((r:Row)=>r.id===candidate.id&&r.version===candidate.version);
  if(!rule)return;
  return {type:rule.accident_type,ruleId:rule.id,
    shares:candidate.shares.map((s:Row)=>({role:s.role,ratio:s.ratio,unitId:mappedUnit(s.role,root.application.receivingId,o.units,o.bindings)}))};
}
function DecisionFields({task:t,root,options:o,refresh}:{task:Row;root:Row;options:Row;refresh:()=>Promise<unknown>}){
  const form=Form.useFormInstance(),v=Form.useWatch([],{form,preserve:true})??{};
  const shares:Row[]=v.shares??[];
  const rule=o.rules.find((r:Row)=>r.id===v.ruleId);
  const primary=(id:string)=>{
    let unit=o.units.find((u:Row)=>u.id===id);
    for(let i=0;i<6&&unit?.level>2;i++)unit=o.units.find((u:Row)=>u.id===unit.parent_id);
    return unit?.id;
  };
  const amounts=attempt(()=>splitMoney(t.amount,shares.map(s=>({id:s.role,ratio:s.ratio})),4));
  const subjects=shares.filter(s=>s.unitId).map(s=>({type:'PRIMARY_DEPARTMENT' as const,id:primary(s.unitId)}));
  const {modal,message}=App.useApp();
  if(t.action==='MAP')return <>{root.shares.filter((s:Row)=>s.department_id===t.id&&!s.unit_id).map((s:Row)=><Form.Item key={s.id} name={s.role} label={roleName(s.role)} rules={required}><ReadableSelect options={choices(o.units)}/></Form.Item>)}</>;
  const draft=t.action==='DEPARTMENT'&&departmentDraft(root,t,o);
  const apply=(data?:Row)=>{
    if(!data){message.warning('制度版本或分类已变更，请刷新核对。');return;}
    const put=()=>form.setFieldsValue(data);
    if(v.ruleId||v.shares?.length)modal.confirm({title:'替换当前制度及部门分摊？',content:'保留已填核查材料，请重新核对实际部门。',onOk:put});
    else put();
  };
  if(t.action==='DEPARTMENT')return <>
    {draft&&<Space><span>请核对制度、实际部门及分摊金额，缺少对应部门时请手动选择。</span>
      <Button htmlType="button" onClick={()=>apply(draft)}>采用申请阶段建议</Button></Space>}
    {root.application.historySample&&<div className="classified-grid">
      <Form.Item label="异常发生部门" name="occurrenceId" rules={required}><ReadableSelect options={choices(o.units)}/></Form.Item>
      <Form.Item label="异常发现日期" name="discoveredOn" rules={required}><Input type="date"/></Form.Item>
      <Form.Item label="审核事实与依据" name="reviewBasis" className="span-all" rules={[{required:true,whitespace:true}]}><Input.TextArea rows={3} maxLength={2000} placeholder="核实订单、实际环节、时间记录和费用凭证，说明确认或修改 AI 建议的理由"/></Form.Item>
    </div>}
    <div className="classified-grid">
      <Form.Item name="type" label="事故类型" rules={required}><ReadableSelect options={Array.from(new Set<string>(o.rules.map((r:Row)=>r.accident_type))).map(value=>({value,label:value}))} onChange={()=>form.setFieldsValue({ruleId:null,shares:[]})}/></Form.Item>
      <Form.Item name="ruleId" label="适用情形" rules={required}><ReadableSelect disabled={!v.type} options={o.rules.filter((r:Row)=>r.accident_type===v.type).map((r:Row)=>({value:r.id,label:r.conditions}))} onChange={id=>{
        const r=o.rules.find((entry:Row)=>entry.id===id);
        form.setFieldValue('shares',r.shares.map((s:Row)=>({role:s.role,ratio:r.defaults[s.role],unitId:mappedUnit(s.role,root.application.receivingId,o.units,o.bindings)})));
      }}/></Form.Item>
      <Form.Item name="sopStatus" label="适用规则 / SOP"><ReadableSelect allowClear options={sopChoices.map(value=>({value,label:value}))}/></Form.Item>
      <Form.Item name="supplier" label="涉事供应商"><Input/></Form.Item>
      <Form.Item name="sop" label="制度说明" className="span-all"><Input.TextArea placeholder="有明确规则时，请填写制度内容或上传文件"/></Form.Item>
      <Form.Item name="sopFiles" label="制度附件"><Files purpose="SOP" task={t.id}/></Form.Item>
    </div>
    {root.application.materials&&<MaterialItem ctx={materialContext('department',v,root,t,o)}/>}
    <DepartmentAdvice refresh={refresh} key={t.id} root={root} task={t} onApply={value=>apply(departmentDraft(root,t,o,value))}/>
    {rule&&<ResponsibilityHistoryProvider input={{subjects,categoryCode:'EXTRA_LOGISTICS'}} identityKey={t.id}>
      <div className="classified-scroll"><table><thead><tr>{['规则部门','匹配实际部门','权限审批人','一级部门总次数','该类次数','参考 %','分担 %','调整原因','部门承担（元）'].map(key=><th key={key}>{key}</th>)}</tr></thead>
      <tbody>{shares.map((s,i)=><tr key={s.role}><td><Form.Item hidden name={['shares',i,'role']}><Input/></Form.Item>{roleName(s.role)}</td>
        <td><Form.Item name={['shares',i,'unitId']}><ReadableSelect allowClear style={{minWidth:200}} placeholder="待匹配" options={choices(o.units)}/></Form.Item></td>
        <td>{o.approvers[s.unitId]??'待配置'}</td><HistoryCells subjects={s.unitId?[{type:'PRIMARY_DEPARTMENT',id:primary(s.unitId)}]:[]}/>
        <td>{rule.defaults[s.role]}</td><td><Form.Item name={['shares',i,'ratio']} rules={required}><InputNumber min="0" max="100" stringMode/></Form.Item></td>
        <td><Form.Item name={['shares',i,'adjustment']}><Input placeholder="偏离参考必填"/></Form.Item></td><td>{amounts?.[s.role]??'—'}</td></tr>)}</tbody></table></div>
    </ResponsibilityHistoryProvider>}
  </>;
  if(t.action==='PERSONAL'){
    const selected=(key:string):string[]=>[v.people?.[key]??[]].flat();
    const people=(ids:string[])=>ids.map(id=>({type:'PERSONNEL' as const,id}));
    const all=Object.keys(expensePosts).flatMap(selected);
    return <ResponsibilityHistoryProvider input={{subjects:people(all),categoryCode:'EXTRA_LOGISTICS'}} identityKey={t.id}>
      {root.application.aiPreview&&<PreviewCard value={root.application.aiPreview}/>}
      {root.application.evidenceVersion===2&&<DutyLookup choices={o.duties??[]} value={v.functionId}/>}
      {root.application.evidenceVersion!==2&&<Form.Item label="本部门职责与事实" name="departmentFact" extra={root.application.evidenceVersion===2?'已按下方岗位记录生成事实摘要，仅需补充其他事实。':'请填写本部门应做的动作、实际执行情况、时间和损失因果。'}
        rules={[{required:root.application.evidenceVersion!==2&&(!!t.requiresDepartmentFact||!!root.application.materials&&all.length>0),whitespace:true,message:'请填写本部门职责、实际履职与可控条件'},{min:4,max:2000,message:'请填写 4 至 2,000 字的事实说明'}]}>
        <Input.TextArea autoSize={{minRows:2,maxRows:6}} maxLength={2000} showCount/>
      </Form.Item>}
      <div className="classified-scroll">
      <table><thead><tr>{['岗位','责任人员','历史总次数','该类次数','参考 %','承担金额'].map(s=><th key={s}>{s}</th>)}</tr></thead>
        <tbody>{Object.entries(expensePosts).map(([key,name])=>{
          const ratio=postRatio(o,key,root.application.severity);
          return <tr key={key}><td>{name}</td><td><Form.Item name={['people',key]}><ReadableSelect style={{minWidth:290}} allowClear onChange={()=>{if(root.application.evidenceVersion===2){form.setFieldValue(['duties','jobs',key],undefined);form.setFieldValue(['duties','statement'],undefined);form.setFieldValue(['duties','record'],undefined);}}} disabled={ratio==null} mode={key==='DIRECT'?'multiple':undefined} options={o.users.map((u:Row)=>({value:u.id,label:[u.display_name,u.employee_no||u.username,u.department_paths.map((path:string[])=>path.join('/')).join('、')].join(' · ')}))}/></Form.Item></td>
            <HistoryCells subjects={people(selected(key))}/><td>{ratio??'不适用'}</td><td>{ratio==null?'—':'待计算'}</td></tr>;
        })}</tbody></table>
    </div>
      {root.application.evidenceVersion===2?<JobFacts values={v}/>:root.application.materials&&<MaterialItem ctx={materialContext('personal',v,root,t)}/>}
    </ResponsibilityHistoryProvider>;
  }
  return null;
}
function postRatio(o:Row,key:string,severity:string){
  const column=['general','serious','major','catastrophic'][['一般事故','严重事故','重大事故','特大事故'].indexOf(severity)]+'_ratio';
  return o.posts.find((p:Row)=>p.role_code===key)?.[column];
}
export function ReadonlyApplication({root}:{root:Row}){
  const a=root.application;
  const values:Row={'发起人':a.initiator,'发起日期':a.initiatedOn,'发起部门':a.department,'接单部门':a.receiving,'异常大类':'额外运杂费','异常单号':root.document_no,
    '客户':a.customer_code===virtualExpense.customers?virtualLabels.customers:a.customer_code,'销售订单号':a.order_number===virtualExpense.orders?virtualLabels.orders:a.order_number,
    ...(a.historyReference?{'原表销货单':a.historyReference.delivery,'原表发货日（未核实）':a.historyReference.statedDay,'订单分配匹配':a.historyReference.orderUnmatched?'未匹配，仅作历史线索':'已关联'}:{}),
    '销货单号':a.documentNo,'发货日期':a.shipping_on,'图号':a.item_codes.map((i:string)=>i===virtualExpense.items?virtualLabels.items:i).join('|'),'店铺':a.shop_name,
    '发生部门':a.occurrence,'发现日期':a.discoveredOn,'数量':a.quantity,...(a.intake?{'预估损失':a.estimatedLoss,'实际损失':root.loss,'异常环节与影响':incidentText(a.intake)}:{'损失金额':root.loss}),'事故级别':a.severity,'异常发生原因':a.reason,
    '分类分摊':a.categories.map((c:Row)=>c.sub_category+' '+c.ratio+'% · '+c.amount+' 元').join('，'),
    '产品图片':<Files value={a.product_files} root={root.id}/>,'证据':<Files value={a.evidence_files} root={root.id}/>};
  return <Collapse defaultActiveKey={a.materials?[]:['root']} items={[{key:'root',label:'异常费用申请表 · '+root.document_no,children:<><Descriptions column={{xs:1,sm:2,md:2,lg:3,xl:4,xxl:4}} items={Object.entries(values).map(([label,value])=>({label,key:label,children:value??'—'}))}/><MaterialSummary title="申请费用依据" value={a.materials}/></>}]}/>;
}
export function JudgmentReview({analysis}:{analysis:Row}){
  const a=analysis.assessment;
  const summary=a.second?'初判 '+a.first+' 类，复核 '+a.second+' 类':a.first?'初判 '+a.first+' 类':'尚无有效建议';
  return <div>
    <p>DeepSeek Flash · {summary} · 共调用 {a.calls} 次{a.retried?'（含自动重试）':''}</p>
    {a.reasons?.length>0&&<p>独立复核依据 · {a.reasons.join('、')}</p>}
    {a.stages?.some((c:Row)=>c.stage==='REVIEW'&&c.status==='MANUAL')&&<p>复核要求补证，初判建议尚未采用。</p>}
    {a.differences?.length>0&&<p>待核对 · {a.differences.join('、')}。未生成拟判定，请先核实并补充依据。</p>}
    {analysis.severityProof&&<p>A 类复核 · “{analysis.severityProof.quote}” · {analysis.severityProof.preventable} · {analysis.severityProof.bExcluded}</p>}
    {a.cases>0&&<p>匹配到 {a.cases} 组已归档的申诉改判，仅供参考，不作为本次定责依据。</p>}
    {analysis.findings?.map((f:Row)=><p key={f.id}>{roleName(f.role)} · 制度 {f.clause} · “{f.quote}” · {f.cause}</p>)}
    {analysis.error&&<p>技术故障，未生成判定。请人工检查服务、权限及证据后再重试。</p>}
  </div>;
}
function TaskDetails({root,task:t}:{root:Row;task:Row}){
  const p=t.payload;
  if(p.aiOnly)return <><p>{t.number} · AI 测试 · {status[t.status]}</p>
    <p>{p.aiAssessment.finding} · {p.aiAssessment.basis}</p>
    {p.aiReview&&<p>复核 {p.aiReview.finding} · {p.aiReview.basis}</p>}
    {p.personalAmount&&<p>个人承担 {p.personalAmount} 元</p>}</>;
  return <>
    <p>{[t.number,t.recipient??(t.kind==='FINAL'?'无':t.status==='CONFIG'?null:'待配置'),p.category,p.category?t.ratio+'%':null,p.unit,p.label,t.amount+' 元',status[t.status]].filter(Boolean).join(' · ')}</p>
    {p.role&&['APPEAL','REVIEW'].includes(t.kind)&&<p>审批环节 · {({LIU_LIQIU:'刘丽秋',ZHU_YONGYUAN:'朱永远',GENERAL_MANAGER:'总经理'} as Row)[p.role]}</p>}
    {p.qualityRoute&&<p>品管判定 · {p.qualityRoute.name||'待匹配品管部'} · {p.qualityReview?.merged?'首审与总监同人，合并审批一次':p.qualityRoute.requiresDirector?'超过限额，首审与总监同人时只审一次':'品管部负责人判定'}</p>}
    {p.functional&&p.approver?.levelsUp>0&&<p>向上匹配 · {p.approver.departmentName}负责人 · {t.recipient}</p>}
    {p.qualityReview?.firstApprover&&<p>品管首审 · {p.qualityReview.firstApprover.departmentName} · {p.qualityReview.firstApprover.display_name}</p>}
    {p.qualityHistory?.map((r:Row,i:number)=><p key={i}>总监退回 · {local(r.at)} · {r.opinion}</p>)}
    {p.qualityReview&&<p>品管部提交 · {local(p.qualityReview.submittedAt)} {p.qualityReview.merged?'已完成合并审批':p.qualityReview.pending?'待质量中心总监审批':'总监通过 · '+p.qualityReview.opinion}</p>}
    <MaterialSummary value={p.duties?undefined:p.materials} title={t.kind==='PERSONAL'?'岗位依据':'分类材料'}/>
    <MaterialSummary value={p.supplement?.materials} title="本次补证"/>
    {p.reviewReason&&<p>复核原因 · {p.reviewReason}</p>}
    {p.supplement&&<><p>补充依据 · {p.supplement.opinion}</p><Files value={p.sopFiles} root={root.id}/></>}
    {p.rule&&<><p>{p.rule.accident_type} · {p.rule.conditions} · {p.sopStatus} {p.sop} {p.supplier}</p>
      <Files value={p.sopFiles} root={root.id}/>
      {root.shares.filter((s:Row)=>s.department_id===t.id).map((s:Row)=><p key={s.id}>{roleName(s.role)} → {s.name??'待匹配'} · 参考 {s.reference}% · 实际 {s.ratio}% · {s.amount} 元 · {s.adjustment}</p>)}</>}
    {t.kind==='PERSONAL'&&<div className="classified-scroll"><table><thead><tr>{['部门判定单号','二级分类','分类金额','制度部门','分担比例','部门承担金额'].map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>
      {root.shares.filter((s:Row)=>s.personal_id===t.id).map((s:Row)=>{
        const source=root.tasks.find((d:Row)=>d.id===s.department_id);
        return <tr key={s.id}><td>{source?.number}</td><td>{source?.payload.category}</td><td>{source?.amount}</td><td>{roleName(s.role)}</td><td>{s.ratio}%</td><td>{s.amount}</td></tr>;
      })}</tbody></table></div>}
    {p.departmentFact&&!p.automaticFact&&<p>本部门职责与事实 · {p.departmentFact}</p>}
    {p.proposalReview&&<p>建议审核 · {p.proposalReview.approved?'确认':'退回'} · {p.proposalReview.opinion} · {local(p.proposalReview.at)}</p>}
    {p.proposal&&<><p>待审核，尚未生成拟判定表</p>{p.proposal.finals.map((f:Row)=><p key={f.number}>{f.label} · {p.members.find((u:Row)=>u.id===f.userId)?.display_name??'岗位空缺，保留金额'} · {f.amount} 元</p>)}</>}
    {p.analysis?.questions?.length>0&&<ol>{p.analysis.questions.map((q:string)=><li key={q}>{q}</li>)}</ol>}
    {p.analysis?.assessment&&<JudgmentReview analysis={p.analysis}/>}
    {p.posts?.map((post:Row)=>post.active&&<p key={post.id}>{post.label} · {post.users.map((id:string)=>p.members.find((m:Row)=>m.id===id)?.display_name).join('、')||'无'} · 参考 {post.ratio}% · 建议 {p.analysis?.posts?.find((r:Row)=>r.id===post.id)?.ratio??'待计算'} · {p.analysis?.posts?.find((r:Row)=>r.id===post.id)?.reason}</p>)}
    {p.analysis&&<Alert type={p.analysis.nature?'info':'warning'} message={p.analysis.nature?'AI建议 · '+p.analysis.nature+'类'+(p.humanDecision?'':'，公司承担 '+p.company+' 元'):p.analysis.reason??p.analysis.error} description={[p.analysis.basis,p.analysis.facts,p.analysis.sop,p.analysis.skillReason,p.analysis.history,p.analysis.unknown].filter(Boolean).join(' · ')}/>}
    {t.kind==='PERSONAL'&&p.humanDecision&&<p>人工确认 · {p.humanDecision.after.nature}类 · 公司承担 {p.company} 元 · {local(p.humanDecision.at)} · {p.humanDecision.opinion}</p>}
    {t.kind==='FINAL'&&<><p>{p.nature}类 · 公司 {p.companyRatio}% · 责任人 {p.personalRatio}% · 岗位参考 {p.reference}% · {p.humanDecision?.mode==='AMOUNT'?'逐项确认金额':(p.humanDecision?'确认 ':'建议 ')+p.ratio+'%'} · 岗位人数 {p.count} · 判定版本 {t.decision_version}</p><p>{p.basis}</p>
      {t.assignee_id&&<p>{t.delivered_at?'首次送达 '+local(t.delivered_at)+' · 申诉截止 '+local(t.deadline):'待送达，申诉期尚未开始'}{t.appeal_used?' · 已提交申诉':''}</p>}
      {p.humanDecision&&<p>人工确认 · {local(p.humanDecision.at)} · {p.humanDecision.opinion}</p>}
      {p.humanHistory?.map((h:Row)=><p key={h.version}>第 {h.version} 版 · {h.nature}类 · {h.ratio}% · {h.amount} 元</p>)}</>}
    {t.kind==='APPEAL'&&<><p>{p.appellantName} · 来源 {p.originalNumber} · 发起时间 {local(t.created_at)} · 原判定版本 {p.originalRevision} · 申诉理由 {p.reason}</p><Files value={p.files} root={root.id}/><p>一审 {p.firstOpinion?.opinion??'—'} · 二审 {p.secondOpinion?.opinion??'—'}</p>{p.correctionRequired&&<p>原部门责任需更正，金额确认待后续处理。</p>}</>}
    {t.kind==='REVIEW'&&<><p>金额核验通过 · 按整单损失 {root.loss} 元审批 · 第三方责任未自动抵减</p><p>公司承担 {p.company} 元 · 实名人员 {p.assigned} 元 · 无明确人员 {p.unassigned} 元</p><p>整单审核 {p.LIU_LIQIU?.opinion??'—'} ·  总经理 {p.mergedApproval?'同人合并审批一次':p.GENERAL_MANAGER?.opinion??'—'}</p></>}
  </>;
}
// The API evaluates test deadlines against the batch clock. The browser clock
// can be several days ahead or behind. Submission revalidates the task in SQL.
function appealIsOpen(task:Row,testBatchId?:string|null){
  const now=Date.now();
  return task.action==='APPEAL'&&!task.appeal_used&&!!task.delivered_at&&!!task.deadline&&
    (!!testBatchId||(now>=Date.parse(task.delivered_at)&&now<=Date.parse(task.deadline)));
}

export function AppealEvidence({check}:{check:Row}){
  return <div>
    <p>申诉核对 · {check.secondPass?'原建议已独立复核':'原建议无独立复核记录'} · {check.hasDepartmentFact?'已填写部门事实':'请核实本部门事实'}</p>
    {check.references.map((r:Row,i:number)=><p key={i}>{roleName(r.role)} · {r.clause??'条款待核实'} · {r.matched?'原判引用一致':'原判缺少对应引用，请核对'}</p>)}
    {check.highRisk&&<p>请先核实 A 类的可预防性和本岗职责。涉及重复时，请核对同因、整改告知及再次偏差。</p>}
  </div>;
}
function HumanDecisionFields({review}:{review:Row}){
  const form=Form.useFormInstance();
  const approve=Form.useWatch('approve',form);
  const mode=Form.useWatch(['allocation','mode'],form);
  if(!approve)return null;
  return <>
    <p>部门承担 {review.amount} 元 · 当前性质 {review.nature} 类 · 公司承担 {review.company} 元</p>
    <Form.Item label="人工判定影响范围" name="scope" rules={required}>
      <Radio.Group options={[{value:'ANALYSIS',label:'确认本部门个人判定'},{value:'UPSTREAM',label:'先交原部门复核事实及分担'}]}/>
    </Form.Item>
    <Form.Item label="人工确认方式" name={['allocation','mode']} rules={required}>
      <Radio.Group options={[{value:'KEEP',label:'确认现有比例与金额'},{value:'RATIO',label:'调整岗位比例'},{value:'AMOUNT',label:'确认逐项金额'}]}/>
    </Form.Item>
    {mode&&mode!=='KEEP'&&<Form.Item preserve={false} initialValue={review.nature} name={['allocation','nature']} label="事故性质" rules={required}>
      <Radio.Group options={['A','B','C'].map(value=>({value,label:value+'类'}))}/>
    </Form.Item>}
    {mode==='RATIO'&&<div className="classified-grid">{review.posts.map((post:Row)=><Form.Item key={post.id} preserve={false}
      name={['allocation','ratios',post.id]} initialValue={review.finals.find((f:Row)=>f.role===post.id)?.ratio} label={post.label+'比例（%）'} rules={required}>
      <InputNumber stringMode min="0" max="100" step="0.01"/>
    </Form.Item>)}</div>}
    {mode==='AMOUNT'&&<div className="classified-grid">{review.finals.map((final:Row)=><Form.Item key={final.id} preserve={false}
      name={['allocation','amounts',final.id]} initialValue={final.amount} label={final.label+' · '+(final.recipient??'无人')+'（元）'} rules={required}>
      <InputNumber stringMode min="0" step="0.01"/>
    </Form.Item>)}</div>}
  </>;
}
const isChecked=[{validator:(_:unknown,value:boolean)=>value?Promise.resolve():Promise.reject(Error('请核验后勾选'))}];
export function ClassifiedPage(){
  const {message,modal}=App.useApp(),[form]=Form.useForm(),[id,setId]=useState(new URLSearchParams(location.search).get('case'));
  const [task,setTask]=useState<Row>(),[creating,setCreating]=useState(false),[busy,setBusy]=useState(false);
  const key=useRef(''),[error,setError]=useState('');
  const testMode=useQuery({queryKey:['classified-test-mode'],queryFn:()=>api<Row>(base+'/test-mode'),retry:false,refetchOnWindowFocus:true});
  const rows=useQuery({queryKey:['classified'],queryFn:()=>api<Array<Row & {id:string}>>(base),refetchOnWindowFocus:true});
  const detail=useQuery({queryKey:['classified',id],enabled:!!id,queryFn:()=>api<Row>(base+'/'+id),refetchInterval:15000,staleTime:0});
  const options=useQuery({queryKey:['classified-options',task?.id??'create'],enabled:creating||['PERSONAL','DEPARTMENT','MAP'].includes(task?.action),
    queryFn:()=>api<Row>(base+'/options'+(task?'?task='+task.id:'')),staleTime:0,refetchOnWindowFocus:false});
  const root=detail.data,o=options.data;
  const requestedAI=useRef(false);
  const aiAction=['PERSONAL','REASSESS','RETRY'].includes(task?.action);
  const currentValues=Form.useWatch([],{form,preserve:true})??{};
  const batch=testMode.data?.batch;
  const [phase,setPhase]=useState('全部'),[find,setFind]=useState(''),[archivedNo,setArchivedNo]=useState('');
  const [archive,setArchive]=useState(false),[source,setSource]=useState<Row>();
  const history=useQuery({queryKey:['expense-history',batch?.id],queryFn:()=>api<Row[]>('/abnormal-expense/history-run'),
    enabled:!!testMode.data?.history,staleTime:0,retry:false,gcTime:0});
  const initial=()=>{
    if(!o||!source)return {};
    const f=source.application;
    const category=o.categories.find((c:Row)=>c.sub_category===f.kind+'原因');
    const preview:Row[]=source.preview?.categories??[];
    const parts=preview.map(p=>({id:o.categories.find((c:Row)=>c.sub_category===p.name)?.id,ratio:p.ratio}));
    const selected=parts.length&&parts.every(p=>p.id&&p.ratio)?parts:category?[{id:category.id,ratio:'100'}]:[];
    const fee=materialFields.find(k=>k.id==='fee')?.options?.find(k=>k===f.fee);
    const unit=(name:string)=>{
      const matches=o.units.filter((u:Row)=>u.name===name);
      return matches.length===1?matches[0].id:undefined;
    };
    return {departmentId:unit(f.dept),receivingId:({'科加':o.bindings.RECEIVING_DIVISION_4,'科加智能':o.bindings.RECEIVING_DIVISION_4,'凯南智能':o.bindings.RECEIVING_DIVISION_3} as Row)[f.receiving]??unit(f.receiving),customer_code:f.client,order_number:f.order,
      item_codes:f.item?[f.item]:[],shop_name:f.shop,quantity:f.count,estimatedLoss:f.price,loss:f.price,reason:f.fact,selected:selected.map(p=>p.id),ratios:Object.fromEntries(selected.map(p=>[p.id,p.ratio])),
      materials:{values:{basis:'预估',fee}}};
  };
  const resumeJob=()=>{
    const p=task?.payload;
    if(task?.action==='DEPARTMENT'&&root&&o){
      const a=root.application;
      if(a.evidenceVersion!==2||a.categories.length!==1)return {};
      const reason=String(a.reason??'');
      const values:Row={};
      if(p.category==='品质原因'&&/不合格|缺陷|不良|划痕|发霉|损坏|脱落|图号错误|售后维修/.test(reason)){
        const ticket=reason.match(/(?:售后工单号|维修工单号|维修单号)[：: ]*[A-Za-z0-9-]{3,40}/)?.[0];
        if(ticket)values.qstep=ticket;
        if(reason.length<=500)values.qobs=reason;
        const batch=reason.match(/(?:工单号|批次号|批号)[：: ]*[A-Za-z0-9-]{3,40}/)?.[0];
        if(batch&&/后工序检验/.test(reason))values.qstep='后工序检验 · '+batch;
        const check=reason.match(/(?:检验单号|检验记录编号|检验报告编号)[：: ]*[A-Za-z0-9-]{3,40}/)?.[0];
        if(check)values.qinspect=check;
        const job=reason.match(/(?:返工单号|返修单号)[：: ]*[A-Za-z0-9-]{3,40}/)?.[0];
        if(job&&!/无需|未返|非返|取消|待核|可能|拟返|未发生/.test(reason)){values.qjob=job;values.qrework='是';}
      }
      if(p.category==='交期原因'&&reason.length<=500&&/延误|逾期/.test(reason)&&/加急|增费|费用|运费/.test(reason))values.tlink=reason;
      return Object.keys(values).length?{materials:{values}}:{};
    }
    if(task?.action!=='PERSONAL'||root?.application.evidenceVersion!==2||!p?.posts||p.sourcesChanged)return {};
    return {people:Object.fromEntries(p.posts.map((r:Row)=>[r.id,r.id==='DIRECT'?r.users:r.users[0]])),
      functionId:p.duties?.functionId,
      duties:p.duties?{vacancy:p.duties.vacancy,statement:p.duties.statement,record:p.duties.record,
        jobs:Object.fromEntries(Object.entries(p.duties.jobs??{}).map(([k,x]:[string,any])=>[k,{action:x.action,result:x.result,impact:x.impact,ability:x.ability}]))}:undefined,
      materials:p.materials?{values:p.materials.values,extra:p.materials.extra}:undefined,
      departmentFact:p.automaticFact?undefined:p.departmentFact};
  };
  const openTestBatch=async()=>{try{await api(base+'/test-batches',{method:'POST'});await testMode.refetch();}catch(e){message.error((e as Error).message);}};
  const advanceTestClock=()=>{
    if(!batch)return;
    let value=new Date(batch.test_clock_at).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}).replace(' ','T');
    modal.confirm({title:'推进测试时钟',content:<Input type="datetime-local" step="1" defaultValue={value} onChange={event=>{value=event.target.value;}}/>,okText:'确认推进',cancelText:'取消',onOk:async()=>{
      try{await api(base+`/test-batches/${batch.id}/clock`,{method:'PATCH',body:JSON.stringify({testClockAt:new Date(value+'+08:00').toISOString(),expectedVersion:batch.version})});await testMode.refetch();await Promise.all([rows.refetch(),detail.refetch()]);}
      catch(e){message.error((e as Error).message);throw e;}
    }});
  };
  const revision=creating&&root?.canRevise?root:undefined;
  const control=(action:string,label:string)=>{
    const receipt=crypto.randomUUID();let reason='';
    modal.confirm({title:label,okText:'确认处理',cancelText:'取消',okButtonProps:{danger:true},content:<><p>本次操作将停止原责任统计，历史版本及附件保留。</p><Input.TextArea placeholder="请填写处理原因" onChange={e=>{reason=e.target.value;}}/></>,
      onOk:async()=>{
        try{
          await api(base+'/'+id+'/lifecycle',{method:'POST',headers:{'Idempotency-Key':receipt},body:JSON.stringify({expectedVersion:root?.version,reason,action})});
          await Promise.all([rows.refetch(),detail.refetch()]);
        }catch(e){message.error((e as Error).message);throw e;}
      }});
  };
  const start=(selected?:Row)=>{key.current=crypto.randomUUID();setError('');setTask(selected);setCreating(!selected);};
  const close=()=>{setSource(undefined);setTask(undefined);setCreating(false);setError('');};
  const blocked=(why:string)=>{setError(why);modal.error({title:'暂时无法提交',content:why,okText:'返回修改'});};
  const submit=async(values:Row,confirmed=false):Promise<void>=>{
    if(busy)return;
    if(task?.action==='APPEAL'){
      const current=root?.tasks.find((row:Row)=>row.id===task.id);
      if(!current||!appealIsOpen(current,root?.test_batch_id)){blocked('结果未送达、已申诉或超过申诉期');return;}
    }
    const data:Row={...values};
    if(values.materials||(task?.action==='PERSONAL'&&root?.application.materials&&!values.duties)){
      const stage=creating?'application':task?.action==='DEPARTMENT'?'department':task?.action==='PERSONAL'?'personal':'more';
      data.materials=materialInput(materialContext(stage,values,root,task,o),values.materials);
    }
    for(const field of ['product_files','evidence_files','sopFiles','files'])if(data[field])data[field]=data[field].map((f:Row)=>f.id);
    if(creating){
      if(source){data.historyId=source.run.id;data.historyVersion=source.run.version;if(source.historyCopy)data.historyCopy=true;}
      if(!data.manualReview){blocked('请先点击“AI 判定（申请分类）”，核对建议后再提交。');return;}
      if(values.intake){delete data.materials;delete data.followEstimate;}
      delete data.amountVerified;
      delete data.shipping_on;delete data.selected;delete data.ratios;
      data.categories=(values.selected??[]).map((category:string)=>({id:category,ratio:values.selected.length===1?'100':values.ratios?.[category]}));
    }else if(task?.action==='PERSONAL'){
      const people:Record<string,string[]>={},missing:string[]=[];
      for(const [role,name] of Object.entries(expensePosts)){
        const raw=values.people?.[role];people[role]=raw?[raw].flat():[];
        if(!people[role]!.length&&postRatio(o!,role,root!.application.severity)!=null)missing.push(name);
      }
      const ids=Object.values(people).flat();
      if(ids.length!==new Set(ids).size){blocked('同一人员重复选择，请核实岗位');return;}
      if(missing.length&&!confirmed){modal.confirm({title:'以下岗位尚未填写人员',content:missing.join('、')+'。继续提交将保留岗位金额，不分给其他人。',cancelText:'返回填写',okText:'继续提交',onOk:()=>submit(values,true)});return;}
      if(root!.application.evidenceVersion===2){
        delete data.materials;delete data.departmentFact;
        const duties=values.duties??{};
        delete data.functionId;
        data.duties=ids.length?{jobs:Object.fromEntries(Object.keys(people).filter(k=>people[k]!.length).map(k=>[k,duties.jobs?.[k]])),statement:duties.statement,record:duties.record}:{vacancy:duties.vacancy};
        if(values.functionId)data.duties.functionId=values.functionId;
      }
      data.people=people;data.confirmed=confirmed;
    }else if(task?.action==='DEPARTMENT'){
      delete data.type;if(root?.application.evidenceVersion===2)data.compact=true;
    }
    if(task?.action==='DECIDE'){
      if(task.humanReview&&data.approve){
        data.personalVersion=task.humanReview.version;
        const {mode,nature,ratios,amounts}=data.allocation??{};
        data.allocation=mode==='KEEP'?{mode}:mode==='RATIO'?{mode,nature,ratios}:{mode,nature,amounts};
      }else{
        delete data.scope;
        delete data.allocation;
      }
    }
    setBusy(true);setError('');
    try{
      const body=revision?{expectedVersion:revision.version,values:data}:creating?data:{taskId:task?.id,action:task?.action,expectedVersion:task?.version,data};
      const saved=await api<Row>(base+(revision?'/'+id+'/resubmit':creating?'':'/'+id+'/actions'),{method:'POST',headers:{'Idempotency-Key':key.current},body:JSON.stringify(body)});
      if(source&&saved.id)void history.refetch();
      message.success(creating?'已提交，部门责任判定表已生成'+(saved.number?' · '+saved.number:''):task?.action==='ASSIGN'?'已确认审批安排':'已提交');
      close();if(creating)setId(null);await rows.refetch();if(id&&!creating)await detail.refetch();
    }catch(e){blocked((e as Error).message);}finally{setBusy(false);}
  };
  const taskOptions=['PERSONAL','DEPARTMENT','MAP'].includes(task?.action);
  const ready=!(creating||taskOptions)||!!o&&!options.isError;
  const records:Row[]=(testMode.data?.history&&history.data)||[];
  const waiting=records.filter(r=>!r.run.root_id&&!rows.data?.some((v:Row)=>v.historyNo===r.no)).map(r=>({id:r.run.id,document_no:r.no,historyNo:r.no,day:r.application.day,initiator:r.application.initiator,
    loss:r.application.price,status:'PENDING',phase:'申请阶段',draft:true,block:r.run.block??r.run.stage}));
  const all: Array<Row & {id:string}>=[...waiting,...(rows.data??[])].filter((r:Row)=>[r.historyNo,r.document_no].join(' ').toUpperCase().includes(find.trim().toUpperCase()));
  const list=all.filter(r=>phase==='全部'||r.phase===phase);
  const refreshAll=()=>{void rows.refetch();if(testMode.data?.history)void history.refetch();};
  if(archive&&testMode.data?.history){
    const leave=()=>setArchive(false);
    if(history.error||!history.data)return <Space><Button onClick={leave}>返回异常费用</Button>{history.error?.message??'正在加载历史单据…'}</Space>;
    return <ExpenseHistory records={history.data} initialSearch={archivedNo} onLeave={leave} onRefresh={()=>void history.refetch()}
      onResume={row=>{leave();if(row.run.root_id&&!row.historyCopy){setId(row.run.root_id);return;}setSource(row);start();}}/>;
  }
  return <div className="classified-page">
    <Space wrap><h2>异常费用申请表</h2>
      {testMode.data?.history&&<Button onClick={()=>{setArchivedNo('');setArchive(true);}}>历史单据与预判</Button>}
      {testMode.data?.enabled&&(!batch?<Button onClick={()=>void openTestBatch()}>开启异常费用测试批次</Button>:<><Tag color="volcano">测试模式 · {batch.batch_code}</Tag><Tag>测试时钟 {local(batch.test_clock_at)}</Tag><Button onClick={advanceTestClock}>调整测试时钟</Button></>)}
      {hasResourcePermission('extra-logistics-expenses','create')&&<Button type="primary" onClick={()=>start()}>新增申请</Button>}
      <Button onClick={refreshAll}>刷新</Button>
      {hasResourcePermission('extra-logistics-expenses','export')&&<Button onClick={()=>void download(base+'/export','classified_expenses.xlsx').catch(e=>message.error(e.message))}>导出 Excel</Button>}
      <TablePermissionButton resource="extra-logistics-expenses"/><ExtraLogisticsConfiguration/><LegacyAbnormalHistory/>
    </Space>
    {testMode.data?.enabled&&<Alert showIcon type="warning" style={{marginBottom:12}} message="当前账号处于异常费用测试模式" description={batch?`测试批次 ${batch.batch_code}。历史重跑和静默验收不发企微、不计入正式责任。其他测试单沿用指定测试接收人。`:'请先开启测试批次。测试时钟仅影响测试批次，不修改服务器时间。'}/>}
    <Space wrap style={{marginBottom:12}}>
      <Input allowClear placeholder="搜索原单号或流程单号" value={find} onChange={e=>setFind(e.target.value)}/>
      {['全部','申请阶段','部门判定','个人判定','后续审批','已完成','已终止'].map(k=><Button key={k} type={phase===k?'primary':'default'}
        onClick={()=>setPhase(k)}>{k} {k==='全部'?all.length:all.filter(r=>r.phase===k).length}</Button>)}
    </Space>
    {testMode.data?.history&&history.error&&<Alert type="warning" message={history.error.message}/>}
    {rows.error&&<Alert type="error" message={rows.error.message}/>}
    <KdosDataTable<Row & {id:string}> simple systemFields={false} selectable={false} viewKey="classified" resource={hasResourcePermission('extra-logistics-expenses','read')?'extra-logistics-expenses':'extra-logistics-approval-tasks'} rowKey="id"  dataSource={list} loading={rows.isFetching} scroll={{x:1260}} columns={[
      {title:'异常单号',dataIndex:'document_no',render:(value:string,r:Row)=><Button type="link" onClick={()=>{if(r.draft){setArchivedNo(r.historyNo);setArchive(true);}else setId(r.id);}}>{value}</Button>},
      {title:'原单号',dataIndex:'historyNo',permissionField:'document_no'},
      {title:'当前环节',dataIndex:'phase',render:(v:string,r:Row)=><span>{v}{r.aiConclusion&&<div>AI 测试 · {r.aiConclusion}</div>}{r.block&&<div>{r.block}</div>}</span>},
      {title:'发起人',dataIndex:'initiator',permissionField:'initiator_id'},{title:'发起日期',dataIndex:'day',permissionField:'initiated_on'},{title:'预估损失（元）',dataIndex:'estimatedLoss',permissionField:'estimated_amount'},{title:'实际损失（元）',dataIndex:'loss',permissionField:'actual_amount'},{title:'事故级别',dataIndex:'severity',permissionField:'severity_level_id'},
      {title:'状态',dataIndex:'status',render:(s:string,r:Row)=><Space>{r.draft?'待补充 · 历史测试':status[s]}{r.test_batch_id&&<Tag color="volcano">TEST · {r.batch_code}</Tag>}</Space>},{title:'我的任务',dataIndex:'mine',permissionField:'document_no',render:(items:string[])=>items?.map(k=><Tag key={k} color="blue">{labels[k]}</Tag>)}]}/>
    <Modal destroyOnHidden width={1240} className="classified-modal" title="异常费用详情" open={!!id} onCancel={()=>setId(null)} footer={<Space><Button onClick={()=>void detail.refetch()}>刷新</Button><Button onClick={()=>setId(null)}>关闭</Button></Space>}>
      {detail.error?<Alert type="error" message={detail.error.message}/>:root?<><Space wrap><Tag>{status[root.status]} · 第 {root.revision} 版</Tag>{root.test_batch_id&&<Tag color="volcano">TEST · {root.batch_code}</Tag>}
        {root.canRevise&&<Button type="primary" onClick={()=>start()}>修订并重新提交</Button>}
        {root.canManage&&<>
          {(root.status==='ARCHIVED'||root.tasks.some((t:Row)=>t.status==='CORRECTION_REQUIRED'))&&<Button onClick={()=>control('REJUDGE','退回重新判定')}>退回重新判定</Button>}
          <Button onClick={()=>control('WITHDRAW','撤销本单')}>撤销本单</Button><Button danger onClick={()=>control('VOID','作废本单')}>作废本单</Button>
        </>}
      </Space>
      {root.lifecycle&&<Alert type="warning" message={root.lifecycle.reason}/>}
      {root.previous?.map((v:Row)=><Collapse key={v.revision} items={[{key:'history',label:'历史申请 · 第 '+v.revision+' 版',children:<ReadonlyApplication root={{...root,application:v.application,loss:v.application.loss}}/>}]}/>)}
      <nav aria-label="过程单索引" style={{marginBlock:'12px'}}>
        <Space wrap>
          <strong>关联过程单 · {root.tasks.length} 份</strong>
          <ExpenseProcess key={root.id} id={root.id} revision={root.revision} canPrint={root.canPrint===true}/>
          {Object.keys(labels).map(kind=>{
            const count=root.tasks.filter((v:Row)=>v.kind===kind).length;
            return count?<Button key={kind} size="small" onClick={()=>document.getElementById('process-'+kind)?.focus()}>{labels[kind]}（{count}）</Button>:null;
          })}
        </Space>
      </nav>
      <ReadonlyApplication root={root}/>
      <HistoryAssessment value={root.application.aiFlow}/>
      {root.application.historySample&&!root.application.aiFlow&&root.status==='ACTIVE'&&root.tasks.some((t:Row)=>t.kind==='DEPARTMENT'&&['PENDING','CONFIG','MAPPING','VERIFY_SOURCE'].includes(t.status))&&
        <Alert type="warning" message="部门表已生成，尚不能生成个人表" description="原单按预估金额核查。请核实发生部门、发现日期与订单信息，审核部门分摊。全部部门判定及必要加签通过后，才按实际部门生成个人表。"/>}
      {root.application.silentRun&&<Alert type="info" message={'静默验收 · 不发企微 · 不得扣款 '+(root.application.historyNo??'')}/>}

        {Object.keys(labels).map(kind=>{
          const tasks=root.tasks.filter((t:Row)=>t.kind===kind);
          return !!tasks.length&&<section key={kind}><h3 tabIndex={-1} id={'process-'+kind}>{labels[kind]}</h3>{tasks.map((t:Row)=><div key={t.id} className="classified-task">
            <TaskDetails root={root} task={t}/>{t.payload.historyReview&&<p>审核依据 {t.payload.historyReview.basis} · 发现日期 {t.payload.historyReview.discoveredOn}</p>}{t.kind==='PERSONAL'&&t.status==='AI_PENDING'&&root.application.evidenceVersion===2&&root.tasks.some((s:Row)=>s.kind==='DEPARTMENT'&&s.status!=='DONE')&&<p>本部门已核岗，等待其他分类完成后核算金额。</p>}{t.action&&(t.action!=='APPEAL'||appealIsOpen(t,root.test_batch_id))&&<Button type="primary" onClick={()=>start(t)}>{actions[t.action]}</Button>}{t.action==='REASSESS'&&root.application.evidenceVersion===2&&<Button onClick={()=>start({...t,action:'RECHECK'})}>返回岗位核查</Button>}
          </div>)}</section>;
        })}</>:'正在读取…'}
    </Modal>
    {task?.action==='ASSIGN'&&id&&<ApprovalAssignment key={task.id} rootId={id} task={task} busy={busy} error={error}
      onCancel={close} onConfirm={data=>void submit(data)} clearError={()=>setError('')}/>}
    <Modal open={creating||!!task&&task.action!=='ASSIGN'} maskClosable={false} destroyOnHidden centered width={1240} className="classified-modal"
      title={source?'补充历史申请 '+source.no:revision?'修订异常费用申请':creating?'新增异常费用申请':actions[task?.action]} okText={task?.action==='DEPARTMENT'?'提交判定结果':task?.action==='PERSONAL'?'AI 判定（含必要复核）':task?.action==='REASSESS'?'补证后 AI 判定':task?.action==='RETRY'?'重试 AI 判定':'确认提交'} cancelText="取消" onCancel={close}
      confirmLoading={busy} okButtonProps={{disabled:!ready||busy}} onOk={()=>{requestedAI.current=aiAction;form.submit();}} closable={!busy} keyboard={!busy} cancelButtonProps={{disabled:busy}}>
      {error&&<Alert type="error" message={error}/>}
      {(creating||taskOptions)&&options.error&&<Alert type="error" message={options.error.message}/>}
      {source&&<Alert type="info" message="静默历史重跑，请逐项核实。预估金额保持原值，保留原描述并追加证据。"
        description={source.preview?.materials?.join('、')}/>}
      {ready&&<Form layout="vertical" form={form} clearOnDestroy
        onValuesChange={changed=>{if(creating&&Object.keys(changed).some(k=>['intake','quantity','estimatedLoss','loss','reason','shipping_on','sales_delivery_id','discoveredOn','customer_code','order_number','item_codes','shop_name'].includes(k)))form.setFieldValue('manualReview',undefined);}}
        onFinish={values=>{
          if(aiAction&&!requestedAI.current){blocked('请点击下方 AI 判定按钮启动判定。');return;}
          requestedAI.current=false;void submit(values);
        }}
        onFinishFailed={({errorFields})=>{
          requestedAI.current=false;
          const first=errorFields[0];if(first)form.scrollToField(first.name,{block:'center'});
          const issues=errorFields.map(field=>{
            const el=form.getFieldInstance(field.name)?.nativeElement??document.getElementById(field.name.join('_'));
            const label=el?.closest?.('.ant-form-item')?.querySelector('label')?.textContent;
            return (label?label+' · ':'')+field.errors.join('，');
          });
          blocked([...new Set(issues)].join('；')||'请检查标红的必填项');
        }} initialValues={source?initial():revision?{...revision.application,followEstimate:revision.application.loss===revision.application.estimatedLoss,selected:revision.application.categories.map((c:Row)=>c.id),ratios:Object.fromEntries(revision.application.categories.map((c:Row)=>[c.id,c.ratio]))}:creating?{quantity:0,departmentId:o!.own.length===1?o!.own[0].id:undefined}:resumeJob()}>
        {creating?<ApplicationFields options={source?{...o,historyCopy:true,originalDocument:source.application.delivery}:o!} original={revision} testClock={batch?.test_clock_at}/>:task&&task.action!=='ASSIGN'&&root&&<>
          {root.application.historyReference?.orderUnmatched&&<Alert type="warning" message="订单分配未匹配。原单信息仅供核对，不能作为发货或定责证明。"/>}
          {root.application.materials&&['DEPARTMENT','PERSONAL','REASSESS'].includes(task.action)&&<MaterialHeader root={root} task={task}/>}
          <nav aria-label="过程单索引" style={{marginBlock:'12px'}}>
        <Space wrap>
          <strong>关联过程单 · {root.tasks.length} 份</strong>
          <ExpenseProcess key={root.id} id={root.id} revision={root.revision} canPrint={root.canPrint===true}/>
          {Object.keys(labels).map(kind=>{
            const count=root.tasks.filter((v:Row)=>v.kind===kind).length;
            return count?<Button key={kind} size="small" onClick={()=>document.getElementById('process-'+kind)?.focus()}>{labels[kind]}（{count}）</Button>:null;
          })}
        </Space>
      </nav>
      <ReadonlyApplication root={root}/>
          {root.application.materials&&['PERSONAL','REASSESS'].includes(task.action)&&<MaterialSources root={root} task={task}/>}
          {['REVIEW','APPEAL'].includes(task.kind)&&<Collapse items={[{key:'related',label:task.kind==='REVIEW'?'查看部门、人员、最终判定和全部申诉明细':'原判定及责任依据',children:root.tasks.filter((other:Row)=>task.kind==='REVIEW'?other.kind!=='REVIEW':other.id===task.parent_id).map((other:Row)=><div className="classified-task" key={other.id}><b>{labels[other.kind]}</b><TaskDetails task={other} root={root}/></div>)}]}/>}
          {task.action==='DEPARTMENT'&&root.application.aiPreview&&<Collapse items={[{key:'prior',label:'查看申请阶段 AI 预判（已保存）',children:<PreviewCard value={root.application.aiPreview} department/>}]}/>}
          <TaskDetails root={root} task={task}/>
          {taskOptions&&<EvidencePanel support={o?.support} root={root} task={task}/>}
          {['PERSONAL','REASSESS','RETRY'].includes(task.action)&&<Alert type="info" message="核对资料后点击下方 AI 判定。若需要二次复核，将在本次判定内一并执行。" description={task.payload.analysis?.questions?.join('、')}/>}
          {task.action==='CONFIRM_AI'&&<>
            <Form.Item label="审核结果" name="approve" rules={required}><Radio.Group options={[{label:'核实通过，生成拟判定表',value:true},{label:'退回重新核岗',value:false}]}/></Form.Item>
            <Form.Item name="opinion" label="审核说明" rules={[{required:currentValues.approve===false,whitespace:true,max:2000}]}><Input.TextArea/></Form.Item>
          </>}
          {task.action==='RECHECK'&&<Alert type="warning" message="返回核对人员与履职记录，原 AI 运行保留在审核记录中。"/>}
          {taskOptions&&<DecisionFields refresh={()=>detail.refetch()} task={task} root={root} options={o!}/>}
          {task.action==='REASSESS'&&<><Form.Item name="confirmed" valuePropName="checked" rules={isChecked}><Checkbox>已复核原业务事实、部门金额和责任人员，仍然适用</Checkbox></Form.Item>{task.payload.analysis?.questions?.length>1?task.payload.analysis.questions.map((q:string,i:number)=>
            <Form.Item label={q} name={['opinion',i]} key={q} rules={[{required:true,whitespace:true,min:4,max:800}]}><Input.TextArea placeholder="核实结果及凭证位置" autoSize={{minRows:2}}/></Form.Item>):
            <Form.Item label="补充依据" name="opinion" rules={required}><Input.TextArea placeholder="核实结果及凭证位置" autoSize={{minRows:3}}/></Form.Item>}<Form.Item label="补充附件" name="sopFiles"><Files purpose="SOP" task={task.id}/></Form.Item></>}
          {task.action==='REASSESS'&&root.application.materials&&<MaterialItem ctx={materialContext('more',currentValues,root,task)}/>}
          {task.action==='VERIFY_SOURCE'&&<><Form.Item name="confirmed" label="原部门责任" rules={required}><Radio.Group options={[{value:true,label:'原判定仍适用'},{value:false,label:'需更正，暂停审核'}]}/></Form.Item><Form.Item name="opinion" label="复核意见" rules={required}><Input.TextArea/></Form.Item></>}
          {task.action==='APPEAL'&&<><Form.Item label="申诉理由" name="reason" rules={required}><Input.TextArea rows={4}/></Form.Item><Form.Item label="补充证据" name="files"><Files task={task.id} purpose="EVIDENCE"/></Form.Item></>}
          {task.action==='DECIDE'&&task.appealCheck&&<AppealEvidence check={task.appealCheck}/>}
          {task.action==='DECIDE'&&<Form.Item label="申诉审批" name="approve" rules={required}><Radio.Group options={[{value:true,label:'通过'},{value:false,label:'驳回'}]}/></Form.Item>}
          {task.action==='DECIDE'&&task.humanReview&&<HumanDecisionFields review={task.humanReview}/>}
          {task.action==='APPROVE'&&Object.entries({checked:'已核实整单责任、证据及各项金额',limitsChecked:'已核验个人标准工资上限、分期和特殊制度约束',vacantChecked:'已单独核实无人岗位金额，不转嫁其他人员'}).map(([keyName,text])=><Form.Item key={keyName} name={keyName} valuePropName="checked" rules={isChecked}><Checkbox>{text}</Checkbox></Form.Item>)}
          {task.action==='QUALITY_REVIEW'&&<Form.Item name="approve" label="质量中心总监审批" rules={required}>
            <Radio.Group options={[{value:true,label:'同意部门判定'},{value:false,label:'退回品管部'}]}/>
          </Form.Item>}
          {['DECIDE','APPROVE','QUALITY_REVIEW'].includes(task.action)&&<Form.Item name="opinion" label="审核意见" rules={required}><Input.TextArea rows={4}/></Form.Item>}
        </>}
      </Form>}
    </Modal>
  </div>;
}
