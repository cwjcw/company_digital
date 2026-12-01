import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Collapse, Dropdown, Form, Input, InputNumber, Modal, Select, Space, Switch, Tag, Typography, Upload } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import Decimal from 'decimal.js';
import { abnormalAllowsVirtual, abnormalCostFields, abnormalCostResources, abnormalPersonnelLevels, abnormalPersonnelOptions, tablePermissionFieldsFor, type AbnormalCostResource, type TablePermissionFieldDefinition } from '@kdos/contracts';
import { api } from '../../api';
import { KdosDataTable, deleteTableRowsSequentially, hasFieldPermission, hasResourcePermission } from '../../shared/KdosDataTable';
import { blankPlatformQuery, platformRowsKey, platformRowsUrl, type PlatformTablePage, type PlatformTableQuery } from '../../shared/platform-table';
import './abnormal-cost.css';
import {OrderSelect,ReadableSelect} from './OrderSelect';
import {allocationPreview,costDisplay,judgmentPreview} from './abnormal-cost-amount-preview';
type Row=Record<string,any>&{id:string;version:number};
type FileRef={id:string;name:string;parsed_rows?:Record<string,unknown>[]};
type Options={users:Array<{id:string;name:string;username:string;enabled:boolean;position?:string}>;departments:Array<{id:string;name:string;pathLabel:string}>;categories:Array<{id:string;category_name:string}>;severities:Array<{id:string;severity_name:string;amount_min:string;amount_max:string}>;expenseCategories:Array<{major_category:string;sub_category:string}>;bearingRules?:Array<{id:string;rule_name:string;version:number;company_bearing_ratio:string;personnel_bearing_ratio:string;policy_reference:string}>;systemAdminId:string|null};
const REQUEST='abnormal-responsibility-requests',JUDGMENT='abnormal-responsibility-judgments';
const ExactDecimal=Decimal.clone({precision:50,rounding:Decimal.ROUND_HALF_UP});
const errorText=(error:unknown)=>error instanceof Error?error.message:'操作失败';
const sessionUser=()=>{try{return JSON.parse(localStorage.getItem('sessionUser')??'{}');}catch{return {};}};
const ASSIGNEE_EDIT_FIELDS=new Set(['responsibility_allocations','responsibility_reason','judgment_evidence','loss_type','bearing_rule_id']);
const hasOwnJudgmentAccess=(code:string)=>code===JUDGMENT&&Boolean(sessionUser().sub??sessionUser().userId);
const canReadResource=(code:string)=>hasResourcePermission(code,'read')||hasOwnJudgmentAccess(code);
const canUpdateResource=(code:string)=>hasResourcePermission(code,'update')||hasOwnJudgmentAccess(code);
const canWrite=(code:string,key:string,creating:boolean)=>hasFieldPermission(code,key,'update')||!creating&&hasOwnJudgmentAccess(code)&&ASSIGNEE_EDIT_FIELDS.has(key)||creating&&(hasFieldPermission(code,key,'read')||!hasResourcePermission(code,'read'));
function matchAbnormalSeverity(amount:unknown,levels:Options['severities']){
  try{if(amount==null||amount==='')return null;const number=new Decimal(String(amount));const matches=levels.filter(level=>number.gte(level.amount_min)&&number.lte(level.amount_max));return matches.length===1?matches[0]:null;}catch{return null;}
}
async function download(path:string,filename:string){const blob=await api<Blob>(path);if(!(blob instanceof Blob))throw new Error('下载失败');const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),0);}
function MemberSelect({options,onlyLeaders=false,...props}: {options:Options|undefined;onlyLeaders?:boolean;value?:string;onChange?:(value:string)=>void;disabled?:boolean}){return <ReadableSelect options={options?.users.filter(u=>(u.enabled!==false||u.id===props.value)&&(!onlyLeaders||/(组长|课长)/.test(u.position??'')||u.id===props.value)).map(u=>({value:u.id,label:`${u.name}（${u.username}）`,disabled:u.enabled===false}))} {...props}/>;}
function DepartmentSelect({options,...props}: {options:Options|undefined;value?:string;onChange?:(value:string)=>void;disabled?:boolean}){return <ReadableSelect options={options?.departments.map(d=>({value:d.id,label:d.pathLabel??d.name}))} {...props}/>;}
function FileInput({value,onChange,purpose,disabled=false,multipleDetail=false}:{value?:FileRef[];onChange?:(value:FileRef[])=>void;purpose:'DETAIL'|'OTHER'|'EVIDENCE';disabled?:boolean;multipleDetail?:boolean}){
  const {message}=App.useApp();const [busy,setBusy]=useState(false);
  return <Space direction="vertical" style={{width:'100%'}}>
    {purpose==='DETAIL'&&<Button onClick={()=>void download('/abnormal-cost/detail-template','abnormal_detail_template.xlsx').catch(e=>message.error(errorText(e)))}>下载明细附件模板</Button>}
    <Upload showUploadList={false} disabled={disabled||busy} accept={purpose==='DETAIL'?'.xlsx':'.xlsx,.pdf,.png,.jpg,.jpeg,.gif,.webp,.docx,.txt,.csv'} beforeUpload={file=>{
      if(file.size>20*1024*1024){message.error('附件不能超过20MB');return false;}setBusy(true);const form=new FormData();form.append('file',file);form.append('originalName',file.name);
      void api<FileRef>(`/abnormal-cost/attachments?purpose=${purpose}`,{method:'POST',body:form}).then(result=>{onChange?.(purpose==='DETAIL'&&!multipleDetail?[result]:[...(value??[]),result]);message.success('附件校验通过');}).catch(error=>message.error(errorText(error))).finally(()=>setBusy(false));return false;
    }}><Button icon={<UploadOutlined/>} loading={busy} disabled={disabled}>上传{purpose==='DETAIL'?'明细':'附件'}</Button></Upload>
    {(value??[]).map(file=><Space key={file.id}><Typography.Text>{file.name}</Typography.Text>{!disabled&&<Button type="link" onClick={()=>onChange?.(value?.filter(v=>v.id!==file.id)??[])}>移除</Button>}</Space>)}
    {purpose==='DETAIL'&&value?.[0]?.parsed_rows&&<div style={{maxHeight:180,overflow:'auto'}}><table className="abnormal-detail-preview"><thead><tr>{Object.keys(value[0].parsed_rows[0]??{}).map(key=><th key={key}>{key}</th>)}</tr></thead><tbody>{value[0].parsed_rows.slice(0,20).map((row,index)=><tr key={index}>{Object.entries(row).map(([key,v])=><td key={key}>{String(v??'')}</td>)}</tr>)}</tbody></table><Typography.Text type="secondary">已校验{value[0].parsed_rows.length}行，预览前20行</Typography.Text></div>}
  </Space>;
}
export function ResponsibilityAllocationEditor({options,form,canDelete,disabled=false,newModel=false,pool=null,showAmounts=true,frozen=false}:{options?:Options;form:ReturnType<typeof Form.useForm>[0];canDelete:boolean;disabled?:boolean;newModel?:boolean;pool?:string|null;showAmounts?:boolean;frozen?:boolean}){
  const {modal}=App.useApp();const rows=Form.useWatch('responsibility_allocations',form)??[];
  const adjustedManually=useRef(new Set<number>());
  const rowId=(row:Row,index:number)=>String(row?.id??`~${String(index).padStart(6,'0')}`);
  const originalAmounts=allocationPreview(pool,rows.map((row:Row,index:number)=>({id:rowId(row,index),ratio:row?.responsibility_ratio})));
  const adjustedAmounts=allocationPreview(pool,rows.map((row:Row,index:number)=>({id:rowId(row,index),ratio:row?.adjusted_ratio??row?.responsibility_ratio})));
  const sumAmounts=(values:Record<string,string|null>)=>pool==null||Object.values(values).some(value=>value==null)?null:Object.values(values).reduce((sum:Decimal,value)=>sum.plus(value!),new ExactDecimal(0)).toFixed(2);
  const total=(key:string)=>{try{return rows.reduce((s:Decimal,row:Row)=>s.plus(row?.[key]??(key==='adjusted_ratio'?row?.responsibility_ratio:0)??0),new Decimal(0)).toFixed(1);}catch{return '—';}};
  return <>
    <Alert type="info" showIcon message="当人员类型为一线员工时，填写一线员工姓名，责任人员选择对应组长或课长，并在备注中说明通知安排。历史模型的公司类型无需填写个人姓名，责任人员由系统自动设置。新模型的公司份额在上层独立计算。"/>
    <Form.List name="responsibility_allocations">{(fields,{add,remove})=><div className="abnormal-allocation-scroll"><table className="abnormal-allocation-table"><thead><tr>{['序号','人员类型','一线员工姓名 / 公司说明','责任人员','人员层级','责任比例',...(newModel&&showAmounts?['责任金额']:[]),'申诉后责任比例',...(newModel&&showAmounts?['申诉后责任金额']:[]),'备注'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{fields.map(field=>{
      const type=rows[field.name]?.personnel_type;
      if(rows[field.name]?.adjusted_manually===true||(rows[field.name]?.adjusted_manually==null&&rows[field.name]?.adjusted_ratio!=null&&rows[field.name]?.responsibility_ratio!=null&&String(rows[field.name].adjusted_ratio)!==String(rows[field.name].responsibility_ratio)))adjustedManually.current.add(field.key);
      return <tr key={field.key}><td className="abnormal-row-number"><Form.Item name={[field.name,'id']} hidden><Input type="hidden"/></Form.Item><Form.Item name={[field.name,'adjusted_manually']} hidden><Input type="hidden"/></Form.Item><span>{field.name+1}</span>{canDelete&&!disabled&&!frozen&&<Button danger type="text" className="abnormal-row-delete" aria-label={`删除责任划分第${field.name+1}行`} icon={<DeleteOutlined/>} onClick={()=>modal.confirm({title:'确认删除该责任划分行？',okText:'删除',cancelText:'取消',okButtonProps:{danger:true},onOk:()=>remove(field.name)})}/>}</td>
        <td><Form.Item name={[field.name,'personnel_type']} rules={[{required:true}]}><Select disabled={disabled||frozen} options={newModel?abnormalPersonnelOptions.filter(option=>option.value!=='公司'):abnormalPersonnelOptions} onChange={value=>{
          form.setFieldValue(['responsibility_allocations',field.name,'frontline_name'],null);form.setFieldValue(['responsibility_allocations',field.name,'company_description'],value==='公司'?'公司':null);form.setFieldValue(['responsibility_allocations',field.name,'responsible_user_id'],value==='公司'?options?.systemAdminId:null);
        }}/></Form.Item></td>
        <td>{type==='一线员工'?<Form.Item name={[field.name,'frontline_name']} rules={[{required:true,message:'请填写一线员工姓名'}]}><Input disabled={disabled||frozen}/></Form.Item>:type==='公司'?<Form.Item name={[field.name,'company_description']}><Input disabled={disabled||frozen}/></Form.Item>:'—'}</td>
        <td><Form.Item name={[field.name,'responsible_user_id']} rules={[{required:true,message:'请选择责任人员'}]}><MemberSelect options={options} onlyLeaders={type==='一线员工'} disabled={disabled||frozen||type==='公司'}/></Form.Item></td>
        <td><Form.Item name={[field.name,'personnel_level']} rules={[{required:true}]}><Select disabled={disabled||frozen} options={abnormalPersonnelLevels}/></Form.Item></td>
        <td><Form.Item name={[field.name,'responsibility_ratio']} rules={[{required:true}]}><InputNumber stringMode disabled={disabled||frozen} precision={1} min={0} max={100} suffix="%" onChange={value=>{if(!adjustedManually.current.has(field.key))form.setFieldValue(['responsibility_allocations',field.name,'adjusted_ratio'],value);}}/></Form.Item></td>
        {newModel&&showAmounts&&<td>{costDisplay(disabled&&rows[field.name]?.responsibility_amount!=null?rows[field.name].responsibility_amount:originalAmounts[rowId(rows[field.name],field.name)])}</td>}
        <td><Form.Item name={[field.name,'adjusted_ratio']} rules={[{required:true}]}><InputNumber stringMode disabled={disabled} precision={1} min={0} max={100} suffix="%" onChange={()=>{adjustedManually.current.add(field.key);form.setFieldValue(['responsibility_allocations',field.name,'adjusted_manually'],true);}}/></Form.Item></td>
        {newModel&&showAmounts&&<td>{costDisplay(disabled&&rows[field.name]?.adjusted_amount!=null?rows[field.name].adjusted_amount:adjustedAmounts[rowId(rows[field.name],field.name)])}</td>}
        <td><Form.Item name={[field.name,'remark']} rules={[{required:type==='一线员工',message:'请说明组长或课长通知安排'}]}><Input.TextArea disabled={disabled} autoSize={{minRows:1,maxRows:3}}/></Form.Item></td>
      </tr>;
    })}</tbody></table><Space wrap style={{marginTop:8}}>{!disabled&&!frozen&&<Button icon={<PlusOutlined/>} onClick={()=>add({personnel_type:'管理/职能岗'})}>添加</Button>}<Typography.Text>责任比例合计：{total('responsibility_ratio')}%；申诉后责任比例合计：{total('adjusted_ratio')}%</Typography.Text>{newModel&&showAmounts&&<Typography.Text>未分配比例：{(()=>{try{return new ExactDecimal(100).minus(total('responsibility_ratio')).toFixed(1);}catch{return '—';}})()}%；未分配金额：{(()=>{try{return pool==null?'待计算':sumAmounts(originalAmounts)==null?'待计算':costDisplay(new ExactDecimal(pool).minus(sumAmounts(originalAmounts)!).toFixed(2));}catch{return '待计算';}})()}；责任金额合计：{costDisplay(sumAmounts(originalAmounts))}；申诉后金额合计：{costDisplay(sumAmounts(adjustedAmounts))}</Typography.Text>}</Space></div>}</Form.List>
  </>;
}
function fieldLabel(field:TablePermissionFieldDefinition,value:any,options?:Options){
  if(value==null||value==='')return '—';
  if(field.key==='abnormal_request_link')return <a href={String(value)} target="_blank" rel="noreferrer">查看异常信息</a>;
  if(field.type==='member'||['createdBy','updatedBy'].includes(field.key))return options?.users.find(u=>u.id===value)?.name??'—';
  if(field.type==='department')return options?.departments.find(d=>d.id===value)?.pathLabel??'—';
  if(field.key==='category_id')return options?.categories.find(c=>c.id===value)?.category_name??'—';
  if(field.key==='bearing_rule_id')return options?.bearingRules?.find(rule=>rule.id===value)?.rule_name??'已保存的规则';
  if(field.key==='severity_level_id')return options?.severities.find(s=>s.id===value)?.severity_name??'—';
  if(field.key==='judgment_status')return <Tag color={value==='COMPLETED'?'green':'orange'}>{value==='COMPLETED'?'已判定':'待判定'}</Tag>;
  if(['item_codes','sub_categories'].includes(field.key))return Array.isArray(value)?value.join('、'):'—';
  if(field.type==='boolean')return value?'开启':'关闭';
  if(field.type==='date')return String(value).slice(0,10);
  if(field.key==='abnormal_quantity')return String(value);
  if(field.key==='required_quantity')return new Decimal(String(value)).toFixed();
  if(field.type==='structured'||field.type==='attachment')return Array.isArray(value)?`${value.length}条`:'查看详情';
  if(field.type==='number'){try{return new Decimal(value).toFixed(field.key==='expense_bearing_ratio'?0:field.key.endsWith('_ratio')?1:2).replace(/\B(?=(\d{3})+(?!\d))/g,',')+(field.key.endsWith('_ratio')?'%':'');}catch{return '—';}}
  if(field.type==='datetime')return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(value));
  return String(value);
}
export function AbnormalCostPage(){
  const {kind='requests',id}=useParams();const def=abnormalCostResources.find(r=>r.kind===kind);
  if(!def)return <Alert type="error" message="页面不存在"/>;
  if(def.code===JUDGMENT?!canReadResource(def.code):!hasResourcePermission(def.code,'read')&&!hasResourcePermission(def.code,'create'))return <Alert type="error" message="没有此页面的访问权限"/>;
  return <AbnormalCostTable key={def.code} resource={def.code} initialId={id}/>;
}
export function AbnormalCostTable({resource,requestId,initialId}:{resource:AbnormalCostResource;requestId?:string;initialId?:string}){
  const {message,modal}=App.useApp(),client=useQueryClient(),readOnly=resource==='abnormal-cost-orders',basic=['abnormal-categories','incident-severity-levels','abnormal-expense-categories','abnormal-cost-bearing-rules'].includes(resource);
  const [query,setQuery]=useState<PlatformTableQuery>(()=>blankPlatformQuery());
  const context=requestId?{requestId}:undefined;
  const listUrl=(q:PlatformTableQuery)=>platformRowsUrl(resource,q)+(context?`&context=${encodeURIComponent(JSON.stringify(context))}`:'');
  const rows=useQuery({queryKey:[...platformRowsKey(resource,query),requestId],queryFn:()=>api<PlatformTablePage<Row>>(listUrl(query)),enabled:canReadResource(resource)});
  const options=useQuery({queryKey:['abnormal-cost-options'],queryFn:()=>api<Options>('/abnormal-cost/options')});
  const [editing,setEditing]=useState<Row|null|undefined>(undefined),[formMode,setFormMode]=useState<'create'|'view'|'edit'>('create'),[saving,setSaving]=useState(false),[formReady,setFormReady]=useState(false),[form]=Form.useForm();
  const [newModel,setNewModel]=useState(false);
  const [refreshRule,setRefreshRule]=useState(false);
  const [linkedJudgments,setLinkedJudgments]=useState<Row[]>([]),[linkedJudgmentsDirty,setLinkedJudgmentsDirty]=useState(false);
  const previousCategory=useRef<{major:unknown;sub:unknown}>({major:null,sub:[]}),powderCleared=useRef(false),allocationsCleared=useRef(false);
  const previousLossType=useRef<string|null>(null);
  useEffect(()=>{if(formReady){form.setFieldsValue(editing?{...editing}:resource===REQUEST?{initiator_id:sessionUser().id??sessionUser().sub,responsibility_judgments:[{}],abnormal_quantity:0,item_codes:[],sub_categories:[]}:['abnormal-expense-categories','abnormal-cost-bearing-rules'].includes(resource)?{is_enabled:true}:{});previousCategory.current={major:editing?.major_category??null,sub:editing?.sub_categories??[]};previousLossType.current=editing?.loss_type??null;powderCleared.current=false;allocationsCleared.current=false;setNewModel(editing?.calculation_model===1);setRefreshRule(false);}},[editing,form,formReady,resource]);
  const [preview,setPreview]=useState<Row|null>(null),[importing,setImporting]=useState(false),[preparing,setPreparing]=useState(false),[preparedOther,setPreparedOther]=useState<FileRef[]>([]);const idempotency=useRef(crypto.randomUUID()),confirmedManually=useRef(false);
  const fieldDefs=abnormalCostFields[resource];
  const orderNo=Form.useWatch('order_no',form),majorCategory=Form.useWatch('major_category',form),subCategories=Form.useWatch('sub_categories',form);
  const monthlyPowder=Form.useWatch('monthly_powder_kg',form),monthlyArea=Form.useWatch('monthly_output_area',form),ruleCompany=Form.useWatch('company_bearing_ratio',form);
  const lossType=Form.useWatch('loss_type',{form,preserve:true}),bearingRuleId=Form.useWatch('bearing_rule_id',{form,preserve:true});
  const responsibilityRows=Form.useWatch('responsibility_allocations',form)??[];
  const lossRatio=Form.useWatch('expense_bearing_ratio',{form,preserve:true});
  const selectedRule=options.data?.bearingRules?.find(rule=>rule.id===bearingRuleId);
  const companyRatio=lossType==='正常损耗'?'100.0':lossType==='异常损耗'?(bearingRuleId===editing?.bearing_rule_id&&!refreshRule?editing?.company_bearing_ratio:selectedRule?.company_bearing_ratio):null;
  const calculated=editing?.judgment_status==='COMPLETED'&&editing?.calculation_model===1?{loss:editing.judgment_loss_amount??null,company:editing.company_bearing_amount??null,personnel:editing.personnel_bearing_amount??null}:judgmentPreview(editing?.request_context?.confirmed_amount,lossRatio,companyRatio);
  const amountsVisible=Object.hasOwn(editing??{},'personnel_bearing_amount');
  const orderStatus=useQuery({queryKey:['abnormal-order-status'],queryFn:()=>api<{lastResult:string;lastSuccessAt:string|null;lastStartedAt:string|null}>('/abnormal-cost/order-status'),enabled:readOnly,refetchInterval:60000});
  const baseLocked=resource===REQUEST&&editing?.base_info_locked===true;

  const refresh=async()=>{await client.invalidateQueries({predicate:q=>String(q.queryKey[0]).startsWith('abnormal-')||['incident-severity-levels','abnormal-cost-options'].includes(String(q.queryKey[0]))});};
  const begin=(record:Row|null)=>{form.resetFields();setLinkedJudgmentsDirty(false);confirmedManually.current=false;idempotency.current=crypto.randomUUID();setFormMode(record?'edit':'create');setFormReady(!record);setLinkedJudgments(Array.isArray(record?.responsibility_judgments)?record.responsibility_judgments:record?[]:[{}]);setEditing(record);};
  const beginEdit=async(record:Row)=>{
    setEditing(undefined);setFormReady(false);form.resetFields();
    message.loading({content:'正在读取最新记录…',key:'abnormal-cost-record-load',duration:0});
    try{
      const fresh=await api<Row>(`/abnormal-cost/resources/${resource}/${record.id}`);
      confirmedManually.current=true;idempotency.current=crypto.randomUUID();setFormMode('edit');if(resource===REQUEST){setLinkedJudgments(Array.isArray(fresh.responsibility_judgments)?fresh.responsibility_judgments:[]);setLinkedJudgmentsDirty(false);}setEditing(fresh);
    }catch(error){message.error(`读取最新记录失败，未打开编辑表单：${errorText(error)}`);}finally{message.destroy('abnormal-cost-record-load');}
  };
  const beginView=useCallback(async(record:Row)=>{
    setEditing(undefined);setFormReady(false);form.resetFields();
    message.loading({content:'正在读取最新记录…',key:'abnormal-cost-record-load',duration:0});
    try{const fresh=await api<Row>(`/abnormal-cost/resources/${resource}/${record.id}`);setFormMode('view');if(resource===REQUEST){setLinkedJudgments(Array.isArray(fresh.responsibility_judgments)?fresh.responsibility_judgments:[]);setLinkedJudgmentsDirty(false);}setEditing(fresh);}
    catch(error){message.error(`读取最新记录失败，未打开查看表单：${errorText(error)}`);}finally{message.destroy('abnormal-cost-record-load');}
  },[resource,message,form]);
  useEffect(()=>{if(initialId)void beginView({id:initialId,version:0});},[initialId,beginView]); // resource remounts the table at the route boundary
  const closeEditor=()=>{if(form.isFieldsTouched()||linkedJudgmentsDirty){modal.confirm({title:'放弃未保存的修改？',content:'当前修改尚未保存，确定放弃吗？',okText:'放弃修改',cancelText:'继续编辑',onOk:()=>setEditing(undefined)});return;}setEditing(undefined);};

  const save=async(complete=false)=>{
    if(saving||formMode==='view')return;setSaving(true);try{
      if(resource===JUDGMENT&&complete&&newModel){
        const current=form.getFieldsValue(true),fail=(name:string,text:string)=>{form.setFields([{name,errors:[text]}]);form.scrollToField(name);throw new Error(text);};
        if(!current.loss_type)fail('loss_type','请选择异常费用类型');
        if(current.loss_type==='异常损耗'&&!current.bearing_rule_id)fail('bearing_rule_id','请选择有效的费用承担规则');
        if(!String(current.responsibility_reason??'').trim())fail('responsibility_reason','请填写责任划分理由');
        if(current.loss_type==='异常损耗'&&companyRatio!=null&&new Decimal(String(companyRatio)).lt(100)){
          const rows=current.responsibility_allocations??[];if(!rows.length)fail('responsibility_allocations','请至少填写一条责任划分');
          for(const [key,label] of [['responsibility_ratio','责任比例'],['adjusted_ratio','申诉后责任比例']] as const){const sum=rows.reduce((v:Decimal,row:Row)=>v.plus(row?.[key]??0),new ExactDecimal(0));if(!sum.eq(100))fail('responsibility_allocations',`当前${label}合计为${sum.toFixed(1)}%，还需分配${new ExactDecimal(100).minus(sum).toFixed(1)}%`);}
        }
      }
      const values=resource===JUDGMENT&&!complete?form.getFieldsValue(true):await form.validateFields();const body:Record<string,unknown>={};
      if(resource===REQUEST&&linkedJudgments.some(child=>!child.category_id||!child.judgment_department_id||!child.judge_user_id))throw new Error('请补全每条责任判定的异常类别、判定部门和判定人');
      for(const field of fieldDefs.filter(f=>f.editable&&canWrite(resource,f.key,!editing)&&(!baseLocked||f.key==='other_attachments'))){if(values[field.key]!==undefined&&field.key!=='responsibility_judgments')body[field.key]=values[field.key];}
      if(resource===REQUEST){if(Array.isArray(body.detail_attachment))body.detail_attachment=body.detail_attachment[0]?.id;if('other_attachments' in body)body.other_attachments=(body.other_attachments as FileRef[]|undefined)?.map(f=>f.id)??[];if(!baseLocked&&canWrite(REQUEST,'responsibility_judgments',!editing))body.responsibility_judgments=linkedJudgments.map(child=>Object.fromEntries(['id','version','category_id','judgment_department_id','judge_user_id','expense_bearing_ratio'].filter(k=>child[k]!==undefined).map(k=>[k,child[k]])));}
      if(resource===REQUEST&&powderCleared.current)for(const key of ['powder_period','monthly_powder_kg','monthly_output_area'])body[key]=null;
      if(resource===JUDGMENT){if('judgment_evidence' in body)body.judgment_evidence=(body.judgment_evidence as FileRef[]|undefined)?.map(f=>f.id)??[];if(allocationsCleared.current&&lossType==='正常损耗')body.responsibility_allocations=[];body.complete=complete;if(newModel&&editing?.calculation_model===0)body.activateNewModel=true;if(refreshRule)body.refreshBearingRule=true;}
      if(editing)body.expectedVersion=editing.version;
      const route=basic?`/abnormal-cost/resources/${resource}${editing?`/${editing.id}`:''}`:`/abnormal-cost/${resource===REQUEST?'requests':'judgments'}${editing?`/${editing.id}`:''}`;
      await api(route,{method:editing?'PATCH':'POST',headers:{'Idempotency-Key':idempotency.current},body:JSON.stringify(body)});message.success(complete?'责任判定已完成':'保存成功');setLinkedJudgmentsDirty(false);setEditing(undefined);await refresh();
    }catch(error){if(error instanceof Error)message.error(error.message);}finally{setSaving(false);}
  };
  const creating=formMode==='create';
  const canDisplay=(key:string)=>formMode==='view'?(resource===JUDGMENT?Object.hasOwn(editing??{},key):hasFieldPermission(resource,key,'read')):canWrite(resource,key,creating);
  const renderInput=(f:TablePermissionFieldDefinition)=>{
    if(f.key==='order_no'&&resource===REQUEST)return <OrderSelect majorCategory={majorCategory} subCategories={subCategories} placeholder="请选择订单号" disabled={baseLocked}/>;
    if(f.key==='item_codes')return <OrderSelect mode="multiple" orderNo={orderNo} majorCategory={majorCategory} subCategories={subCategories} placeholder="请至少选择一个品号" disabled={baseLocked||!orderNo}/>;
    if(f.key==='major_category'&&resource===REQUEST)return <ReadableSelect disabled={baseLocked} placeholder="请选择异常大类" options={[...new Set((options.data?.expenseCategories??[]).map(c=>c.major_category).concat(editing?.major_category?[editing.major_category]:[]))].map(v=>({value:v,label:v}))}/>;
    if(f.key==='sub_categories')return <ReadableSelect disabled={baseLocked||!majorCategory} mode="multiple" placeholder="请至少选择一个异常二级分类" options={[...new Set((options.data?.expenseCategories??[]).filter(c=>c.major_category===majorCategory).map(c=>c.sub_category).concat(editing?.major_category===majorCategory?editing?.sub_categories??[]:[]))].map(v=>({value:v,label:v,disabled:!(options.data?.expenseCategories??[]).some(c=>c.major_category===majorCategory&&c.sub_category===v)}))}/>;
    if(f.type==='boolean')return <Switch/>;
    if(f.key==='abnormal_quantity')return <InputNumber min={0} max={Number.MAX_SAFE_INTEGER} style={{width:'100%'}} disabled={baseLocked}/>;
    if(f.type==='member')return <MemberSelect options={options.data}/>;
    if(f.type==='department')return <DepartmentSelect options={options.data}/>;
    if(f.key==='category_id')return <ReadableSelect options={options.data?.categories.map(c=>({value:c.id,label:c.category_name}))}/>;
    if(f.key==='bearing_rule_id')return <ReadableSelect placeholder="请选择费用承担规则" options={[...(options.data?.bearingRules??[]).map(rule=>({value:rule.id,label:rule.id===editing?.bearing_rule_id&&!refreshRule?editing?.bearing_rule_snapshot?.rule_name??rule.rule_name:rule.rule_name})),...(!selectedRule&&editing?.bearing_rule_id?[{value:editing.bearing_rule_id,label:editing.bearing_rule_snapshot?.rule_name??'已保存的规则',disabled:true}]:[])]}/>;
    if(f.key==='powder_period')return <Input type="month"/>;
    if(f.options)return <ReadableSelect options={f.options}/>;
    if(f.type==='number')return <InputNumber<string> stringMode min="0" max={f.key.endsWith('_ratio')?'100':undefined} precision={f.key==='expense_bearing_ratio'?0:f.key.endsWith('_ratio')?1:2} formatter={(value,info)=>info.userTyping?info.input:value==null||value===''?'':new Decimal(String(value)).toFixed(f.key==='expense_bearing_ratio'?0:f.key.endsWith('_ratio')?1:2).replace(/\B(?=(\d{3})+(?!\d))/g,',')} parser={value=>(value??'').replace(/,/g,'')} suffix={f.key.endsWith('_ratio')?'%':f.key==='monthly_powder_kg'?'kg':f.key==='monthly_output_area'?'m²':undefined} style={{width:'100%'}} onChange={f.key==='confirmed_amount'?()=>{confirmedManually.current=true;}:undefined}/>;
    return f.key.includes('description')||f.key.includes('reason')||['remark','policy_reference'].includes(f.key)?<Input.TextArea rows={3} maxLength={4000}/>:<Input maxLength={100}/>;
  };
  const renderRequestField=(key:string,className='')=>{
    const field=fieldDefs.find(f=>f.key===key);
    if(!field||!canDisplay(field.key))return null;
    if(formMode==='view'||baseLocked)return <Form.Item className={className} key={field.key} label={field.label}><Typography.Text>{fieldLabel(field,editing?.[key],options.data)}</Typography.Text></Form.Item>;
    return <Form.Item preserve={['powder_period','monthly_powder_kg','monthly_output_area'].includes(field.key)} className={className} key={field.key} name={field.key} label={field.label} rules={[{required:(field.required||['powder_period','monthly_powder_kg','monthly_output_area'].includes(field.key))&&!baseLocked,message:({order_no:'请选择订单号',item_codes:'请至少选择一个品号',major_category:'请选择异常大类',sub_categories:'请至少选择一个异常二级分类'} as Record<string,string>)[field.key]??`请填写${field.label}`},...(field.key==='abnormal_quantity'?[{validator:async(_:unknown,v:unknown)=>{if(!baseLocked&&(!Number.isSafeInteger(v)||Number(v)<0))throw new Error('异常数量必须为大于等于0的整数');}}]:[]),...(field.type==='number'&&['estimated_amount','confirmed_amount','monthly_powder_kg'].includes(field.key)?[{validator:async(_:unknown,value:unknown)=>{if(value==null||value==='')return;try{if(new Decimal(String(value)).gt(0))return;}catch{ /* invalid decimals use the same validation message */ }throw new Error(field.key==='monthly_powder_kg'?'当月领用粉末必须大于0':'金额必须大于0');}}]:[])]}>{renderInput(field)}</Form.Item>;
  };
  const renderJudgmentField=(key:string)=>{
    const f=fieldDefs.find(field=>field.key===key);if(!f)return null;
    const computed:Record<string,string|null>={judgment_loss_amount:calculated.loss,company_bearing_ratio:companyRatio??null,company_bearing_amount:calculated.company,personnel_bearing_ratio:companyRatio==null?null:new Decimal(100).minus(String(companyRatio)).toFixed(1),personnel_bearing_amount:calculated.personnel};
    if(Object.hasOwn(computed,key))return newModel&&Object.hasOwn(editing??{},key)?<Form.Item key={key} label={f.label}><Input aria-label={f.label} readOnly value={computed[key]==null?(key==='judgment_loss_amount'?'待确定':'待计算'):`${costDisplay(computed[key],key.endsWith('_ratio')?1:2)}${key.endsWith('_ratio')?'%':' 元'}`}/></Form.Item>:null;
    if(!newModel&&['loss_type','bearing_rule_id'].includes(key)||key==='bearing_rule_id'&&lossType!=='异常损耗')return null;
    if(!(formMode==='view'?Object.hasOwn(editing??{},key):f.editable&&canWrite(resource,key,creating)||Object.hasOwn(editing??{},key)))return null;
    const readonly=formMode==='view'||!f.editable||!canWrite(resource,key,creating)||editing?.judgment_status==='COMPLETED'&&['category_id','judgment_department_id','judge_user_id','expense_bearing_ratio','loss_type','bearing_rule_id'].includes(key);
    return <Form.Item className={key==='responsibility_reason'?'abnormal-judgment-reason':''} key={key} name={readonly?undefined:key} label={f.label} rules={readonly?[]:[{required:f.required,message:`请填写${f.label}`}]}>{readonly?['abnormal_request_link','judgment_status'].includes(key)?fieldLabel(f,editing?.[key],options.data):<Input aria-label={f.label} readOnly value={String(key==='bearing_rule_id'?(editing?.bearing_rule_snapshot?.rule_name??fieldLabel(f,editing?.[key],options.data)):fieldLabel(f,editing?.[key],options.data)??'')}/>:renderInput(f)}</Form.Item>;
  };
  const renderRequestSeverity=()=>hasFieldPermission(REQUEST,'severity_level_id','read')&&<Form.Item className="abnormal-request-severity" noStyle shouldUpdate>{()=>{const severity=matchAbnormalSeverity(form.getFieldValue('confirmed_amount'),options.data?.severities??[]);return <Form.Item label="事故级别"><Input readOnly value={severity?.severity_name??''}/>{!severity&&form.getFieldValue('confirmed_amount')&&<Typography.Text type="danger">请管理员完善事故级别配置</Typography.Text>}</Form.Item>;}}</Form.Item>;
  const renderRequestAttachment=(key:'detail_attachment'|'other_attachments')=>{
    const field=fieldDefs.find(f=>f.key===key);
    if(!field||!canDisplay(key))return null;
    return <Form.Item className="abnormal-request-attachment" key={key} label={field.label} required={field.required}>
      <div className="abnormal-request-upload-card">
        <Typography.Text type="secondary">{key==='detail_attachment'?'保留的历史明细附件，可按原权限下载查看。':'可上传多个补充资料文件。'}</Typography.Text>
        {formMode==='view'?<Space direction="vertical">{(editing?.[key]??[]).map((file:FileRef)=><Button key={file.id} type="link" onClick={()=>void download(`/abnormal-cost/resources/${resource}/${editing!.id}/attachments/${file.id}`,file.name).catch(error=>message.error(errorText(error)))}>{file.name}</Button>)}</Space>:<Form.Item name={key} rules={[{required:field.required,message:`请上传${field.label}`}]} noStyle><FileInput purpose={key==='detail_attachment'?'DETAIL':'OTHER'}/></Form.Item>}
      </div>
    </Form.Item>;
  };
  const importFile=async(file:File)=>{setImporting(true);try{const body=new FormData();body.append('file',file);setPreview(await api<Row>(`/abnormal-cost/resources/${resource}/import-preview`,{method:'POST',body}));}catch(error){message.error(errorText(error));}finally{setImporting(false);}return false;};
  const downloadTemplate=async(mode:string)=>{try{await download(`/abnormal-cost/resources/${resource}/template?${new URLSearchParams({mode,...(requestId?{requestId}:{}),...(query.search?{search:query.search}:{}),...(query.filterGroup?{filterGroup:JSON.stringify(query.filterGroup)}:{})})}`,'abnormal_import_template.xlsx');}catch(error){message.error(errorText(error));}};
  const onDouble=(record:Row)=>{void beginView(record);};
  const mayEdit=!readOnly&&canUpdateResource(resource)&&fieldDefs.some(f=>f.editable&&canWrite(resource,f.key,false));
  return <>
    {readOnly&&<Space wrap style={{marginBottom:12}}><Typography.Text>最近成功同步：{orderStatus.data?.lastSuccessAt?new Date(orderStatus.data.lastSuccessAt).toLocaleString('sv-SE',{timeZone:'Asia/Shanghai'}):'尚无'}</Typography.Text><Tag color={orderStatus.data?.lastResult==='SUCCESS'?'green':'orange'}>{{SUCCESS:'成功',FAILED:'失败，保留旧快照',RUNNING:'同步中',NOT_INITIALIZED:'尚未同步'}[orderStatus.data?.lastResult??'NOT_INITIALIZED']}</Tag><Typography.Text type="secondary">每日02:30同步</Typography.Text></Space>}
    {rows.error&&<Alert type="error" showIcon message={errorText(rows.error)}/>}
    <KdosDataTable<Row> resource={resource} rowKey="id" filterFields={tablePermissionFieldsFor(resource)} printContext={context}
      columns={fieldDefs.filter(f=>f.key!=='detail_attachment').map(f=>({key:f.key,dataIndex:f.key,title:f.label,width:f.type==='structured'?160:180,render:v=>fieldLabel(f,v,options.data)}))}
      dataSource={rows.data?.rows??[]} loading={rows.isLoading} scroll={{x:'max-content'}} serverData={{total:rows.data?.total??0,onQueryChange:setQuery}}
      toolbar={<Space>{!readOnly&&hasResourcePermission(resource,'create')&&(basic||resource===REQUEST)&&<Button type="primary" icon={<PlusOutlined/>} onClick={()=>begin(null)}>新增</Button>}
        {!readOnly&&hasResourcePermission(resource,'import')&&<><Dropdown menu={{items:[{key:'CREATE',label:'新增数据模板'},{key:'UPDATE',label:'更新已有数据模板',disabled:!hasResourcePermission(resource,'update')||!hasResourcePermission(resource,'batch_update')}],onClick:({key})=>void downloadTemplate(key)}}><Button>下载导入模板</Button></Dropdown><Upload accept=".xlsx" showUploadList={false} beforeUpload={importFile}><Button loading={importing}>导入</Button></Upload>{!basic&&<Button onClick={()=>setPreparing(true)}>准备导入附件</Button>}</>}
      </Space>}
      deleteAction={!readOnly&&hasResourcePermission(resource,'delete')?{permitted:true,onDelete:async selected=>{const result=await deleteTableRowsSequentially(selected,r=>r.id,r=>api(`/abnormal-cost/resources/${resource}/${r.id}?expectedVersion=${r.version}`,{method:'DELETE'}));await refresh();return result;}}:undefined}
      rowActions={mayEdit?record=><Button size="small" icon={<EditOutlined/>} onClick={event=>{event.stopPropagation();void beginEdit(record);}}>编辑</Button>:undefined}
      onRecordDoubleClick={onDouble}/>
    <Modal className={resource===REQUEST?'abnormal-request-modal':resource===JUDGMENT?'abnormal-judgment-modal':undefined} open={editing!==undefined} title={resource===JUDGMENT?(formMode==='view'?'查看责任判定':'责任判定'):formMode==='view'?'查看':formMode==='edit'?'编辑':'新增'} afterOpenChange={open=>{if(open&&!formReady)setFormReady(true);}} width={resource===REQUEST?1320:resource===JUDGMENT?1250:900} destroyOnHidden maskClosable={false} onCancel={closeEditor} confirmLoading={saving}
      footer={<Space><Button onClick={closeEditor}>{formMode==='view'?'关闭':'取消'}</Button>{formMode==='view'&&mayEdit&&<Button type="primary" onClick={()=>{if(editing)void beginEdit(editing);}}>编辑</Button>}{!readOnly&&formMode!=='view'&&<><Button type="primary" loading={saving} disabled={!formReady} onClick={()=>void save(false)}>{resource===JUDGMENT?'保存判定草稿':resource===REQUEST&&creating?'提交':'保存'}</Button>{resource===JUDGMENT&&canWrite(resource,'responsibility_allocations',false)&&<Button type="primary" loading={saving} disabled={!formReady} onClick={()=>void save(true)}>完成责任判定</Button>}</>}</Space>}>
      <Form form={form} initialValues={resource===REQUEST?{initiator_id:sessionUser().id??sessionUser().sub,abnormal_quantity:0,item_codes:[],sub_categories:[]}:['abnormal-expense-categories','abnormal-cost-bearing-rules'].includes(resource)?{is_enabled:true}:undefined} disabled={!formReady||formMode==='view'} layout="vertical" preserve={false} onValuesChange={(changed)=>{
        if(resource===JUDGMENT&&'loss_type' in changed){const next=changed.loss_type,old=previousLossType.current,rows=form.getFieldValue('responsibility_allocations')??[];if(next==='正常损耗'&&rows.length){modal.confirm({title:'处理已有责任划分？',content:'选择正常损耗将移除当前草稿中的责任划分，保存后生效。',okText:'确认移除',cancelText:'取消',onOk:()=>{form.setFieldValue('responsibility_allocations',[]);allocationsCleared.current=true;previousLossType.current=next;},onCancel:()=>form.setFieldValue('loss_type',old)});}else previousLossType.current=next;}
        if(resource===REQUEST){
          if('order_no' in changed){form.setFieldValue('item_codes',[]);message.info('订单号已切换，请重新选择对应品号');}
          if('major_category' in changed||'sub_categories' in changed){
            const previous=previousCategory.current,nextMajor=form.getFieldValue('major_category'),nextSub='major_category' in changed?[]:form.getFieldValue('sub_categories');
            const leaving=previous.major==='粉末报废'&&Array.isArray(previous.sub)&&previous.sub.includes('回收粉')&&!(nextMajor==='粉末报废'&&Array.isArray(nextSub)&&nextSub.includes('回收粉'));
            const apply=()=>{if('major_category' in changed){form.setFieldValue('sub_categories',[]);message.info('异常大类已切换，请重新选择二级分类');}if(leaving){form.setFieldsValue({powder_period:null,monthly_powder_kg:null,monthly_output_area:null});powderCleared.current=true;}else if(nextMajor==='粉末报废'&&Array.isArray(nextSub)&&nextSub.includes('回收粉'))powderCleared.current=false;previousCategory.current={major:nextMajor,sub:nextSub};if(form.getFieldValue('order_no')==='虚拟订单'&&!abnormalAllowsVirtual(nextMajor,nextSub)){form.setFieldsValue({order_no:undefined,item_codes:[]});message.warning('当前异常分类必须选择真实订单和对应品号，仅‘粉末报废-回收粉’允许使用虚拟订单');}};
            if(leaving&&['powder_period','monthly_powder_kg','monthly_output_area'].some(key=>form.getFieldValue(key)!=null||editing?.[key]!=null)){modal.confirm({title:'清除回收粉专项信息？',content:'切换分类后将清除不再适用的回收粉专项字段。',okText:'确认切换',cancelText:'取消',onOk:apply,onCancel:()=>form.setFieldsValue({major_category:previous.major,sub_categories:previous.sub})});}else apply();
          }
        }
        if(changed.estimated_amount!==undefined&&!confirmedManually.current)form.setFieldValue('confirmed_amount',changed.estimated_amount);
      }}>
        {resource===REQUEST?<div className="abnormal-request-form-layout">
          {editing?.legacy_fields_incomplete&&<Alert type="info" message={baseLocked?'历史单据已开始判定，保留原业务事实与历史附件。':'历史单据尚未关联品号与费用分类，编辑时请补齐。'}/>}
          <section className="abnormal-request-section abnormal-request-basic">
            <Typography.Title level={5}>基本信息</Typography.Title>
            <div className="abnormal-request-info-grid">
              <Form.Item label="异常单号"><Input readOnly value={editing?.abnormal_no??'提交后自动生成'}/></Form.Item>
              {renderRequestField('customer_code')}
              {renderRequestField('major_category')}
              {renderRequestField('sub_categories')}
              {renderRequestField('order_no')}
              {renderRequestField('item_codes')}
              {renderRequestField('abnormal_quantity')}
              {renderRequestField('division_id')}
              {renderRequestField('initiator_id')}
              {renderRequestField('estimated_amount')}
              {renderRequestField('confirmed_amount')}
              {renderRequestSeverity()}
              {renderRequestField('abnormal_description','abnormal-request-description')}
            </div>
          </section>
          {majorCategory==='粉末报废'&&Array.isArray(subCategories)&&subCategories.includes('回收粉')&&<section className="abnormal-request-section abnormal-request-basic"><Typography.Title level={5}>回收粉专项信息</Typography.Title><div className="abnormal-request-info-grid">{renderRequestField('powder_period')}{renderRequestField('monthly_powder_kg')}{renderRequestField('monthly_output_area')}{hasFieldPermission(REQUEST,'powder_coverage_rate','read')&&<Form.Item label="上粉率"><Input aria-label="上粉率" readOnly value={(()=>{try{return monthlyPowder!=null&&monthlyArea!=null&&new Decimal(String(monthlyPowder)).gt(0)?`${new ExactDecimal(String(monthlyArea)).div(String(monthlyPowder)).toFixed(2)} m²/kg`:'';}catch{return '';}})()}/></Form.Item>}</div></section>}
          <section className="abnormal-request-section abnormal-request-attachments-section">
            <Typography.Title level={5}>附件资料</Typography.Title>
            <div className="abnormal-request-attachment-grid">
              {formMode==='view'&&editing?.detail_attachment?.length>0&&renderRequestAttachment('detail_attachment')}
              {renderRequestAttachment('other_attachments')}
            </div>
          </section>
          {(creating||Array.isArray(editing?.responsibility_judgments))&&hasFieldPermission(REQUEST,'responsibility_judgments','read')&&<section className="abnormal-request-section abnormal-request-judgments-section">
            <Typography.Title level={5}>责任划分</Typography.Title>
            <Form.List key={`${editing?.id??'new'}-${formMode}`} name="responsibility_judgments" initialValue={editing?.responsibility_judgments??[{}]} rules={[{validator:async(_,v)=>{if(!v?.length)throw new Error('至少配置一条责任判定记录');}}]}>{(fields,{add,remove},meta)=><>
              <div className="abnormal-request-judgment-scroll"><table className="abnormal-request-judgment-table"><colgroup>{[80,260,360,280,180,80].map((width,index)=><col key={index} style={{width}}/>)}</colgroup><thead><tr>{['序号','异常类别','判定部门','判定人','本项损失占比','操作'].map(label=><th key={label}>{label}</th>)}</tr></thead><tbody>
                {fields.map((field,index)=><tr key={field.key}><td><span>{linkedJudgments[index]?.judgment_no??index+1}</span></td>
                  <td><ReadableSelect value={linkedJudgments[index]?.category_id} onChange={value=>{setLinkedJudgmentsDirty(true);setLinkedJudgments(current=>current.map((child,i)=>i===index?{...child,category_id:value}:child));}} disabled={formMode==='view'||baseLocked||!canWrite(JUDGMENT,'category_id',!editing)} options={options.data?.categories.map(c=>({value:c.id,label:c.category_name}))}/></td>
                  <td><DepartmentSelect value={linkedJudgments[index]?.judgment_department_id} onChange={value=>{setLinkedJudgmentsDirty(true);setLinkedJudgments(current=>current.map((child,i)=>i===index?{...child,judgment_department_id:value}:child));}} disabled={formMode==='view'||baseLocked||!canWrite(JUDGMENT,'judgment_department_id',!editing)} options={options.data}/></td>
                  <td><MemberSelect value={linkedJudgments[index]?.judge_user_id} onChange={value=>{setLinkedJudgmentsDirty(true);setLinkedJudgments(current=>current.map((child,i)=>i===index?{...child,judge_user_id:value}:child));}} disabled={formMode==='view'||baseLocked||!canWrite(JUDGMENT,'judge_user_id',!editing)} options={options.data}/></td>
                  <td><InputNumber value={linkedJudgments[index]?.expense_bearing_ratio} onChange={value=>{setLinkedJudgmentsDirty(true);setLinkedJudgments(current=>current.map((child,i)=>i===index?{...child,expense_bearing_ratio:value}:child));}} disabled={formMode==='view'||baseLocked||!canWrite(JUDGMENT,'expense_bearing_ratio',!editing)} min={0} max={100} precision={0} suffix="%" stringMode style={{width:'100%'}}/></td>
                  <td>{!baseLocked&&formMode!=='view'&&fields.length>1&&canWrite(REQUEST,'responsibility_judgments',!editing)&&hasResourcePermission(JUDGMENT,'delete')&&<Button danger type="text" aria-label={`删除第${index+1}条责任判定`} onClick={()=>{remove(field.name);setLinkedJudgmentsDirty(true);setLinkedJudgments(current=>current.filter((_,i)=>i!==index));}}>删除</Button>}</td>
                </tr>)}
              </tbody></table></div>
              <Form.ErrorList errors={meta.errors}/>
              <div className="abnormal-request-judgment-actions">{!baseLocked&&formMode!=='view'&&canWrite(REQUEST,'responsibility_judgments',!editing)&&hasResourcePermission(JUDGMENT,'create')&&<Button icon={<PlusOutlined/>} onClick={()=>{add({});setLinkedJudgmentsDirty(true);setLinkedJudgments(current=>[...current,{} as Row]);}}>添加责任判定</Button>}<Typography.Text type="secondary">共 {fields.length} 条关联记录</Typography.Text></div>
            </>}</Form.List>
          </section>}
        </div>:resource===JUDGMENT?<div className="abnormal-judgment-form-layout">
          {!newModel&&editing?.judgment_status!=='COMPLETED'&&formMode==='edit'&&canWrite(resource,'loss_type',false)&&canWrite(resource,'responsibility_allocations',false)&&<Alert type="info" message="此记录使用历史责任分配方式。" action={<Button onClick={()=>modal.confirm({title:'启用新的费用分摊模型？',content:'既有责任比例将按新模型解释；包含公司类型的历史责任行须先明确处理。',onOk:()=>setNewModel(true)})}>启用新模型</Button>}/>}
          {editing?.request_context&&<Collapse className="abnormal-parent-context" defaultActiveKey={['request']} items={[{key:'request',label:'异常信息',children:<div className="abnormal-judgment-info-grid">{abnormalCostFields[REQUEST].filter(f=>Object.hasOwn(editing.request_context,f.key)&&!['detail_attachment','other_attachments','powder_period','monthly_powder_kg','monthly_output_area','powder_coverage_rate'].includes(f.key)).map(f=><Form.Item className={f.key==='abnormal_description'?'abnormal-judgment-reason':undefined} key={f.key} label={f.label}><Typography.Text>{fieldLabel(f,editing.request_context[f.key],options.data)}</Typography.Text></Form.Item>)}{(['detail_attachment','other_attachments'] as const).filter(key=>Array.isArray(editing.request_context[key])).map(key=><Form.Item key={key} label={key==='detail_attachment'?'历史明细附件':'其他附件'}><Space direction="vertical">{editing.request_context[key].map((file:FileRef)=><Button key={file.id} type="link" onClick={()=>void download(`/abnormal-cost/resources/${JUDGMENT}/${editing.id}/attachments/${file.id}`,file.name).catch(error=>message.error(errorText(error)))}>{file.name}</Button>)}</Space></Form.Item>)}</div>}]}/>}
          {editing?.request_context?.major_category==='粉末报废'&&editing.request_context.sub_categories?.includes('回收粉')&&<section className="abnormal-judgment-section"><Typography.Title level={5}>回收粉专项信息</Typography.Title><div className="abnormal-judgment-info-grid">{abnormalCostFields[REQUEST].filter(f=>['powder_period','monthly_powder_kg','monthly_output_area','powder_coverage_rate'].includes(f.key)&&Object.hasOwn(editing.request_context,f.key)).map(f=><Form.Item className={f.key==='abnormal_description'?'abnormal-judgment-reason':undefined} key={f.key} label={f.label}><Typography.Text>{fieldLabel(f,editing.request_context[f.key],options.data)}{f.key==='powder_coverage_rate'?' m²/kg':''}</Typography.Text></Form.Item>)}</div></section>}
          <section className="abnormal-judgment-section"><Typography.Title level={5}>判定信息</Typography.Title>{newModel&&editing?.judgment_status==='COMPLETED'&&Object.hasOwn(editing,'judgment_loss_amount')&&editing.judgment_loss_amount==null&&<Alert type="warning" message="责任金额未确定，责任判定完成不代表费用核算完成。"/>}<div className="abnormal-judgment-info-grid">
            {['judgment_no','category_id','judgment_department_id','judge_user_id','loss_type','expense_bearing_ratio','judgment_loss_amount','bearing_rule_id','company_bearing_ratio','company_bearing_amount','personnel_bearing_ratio','personnel_bearing_amount','responsibility_reason','judgment_status','abnormal_request_link','createdBy','createdAt','updatedBy','updatedAt'].map(renderJudgmentField)}
          {newModel&&lossType==='异常损耗'&&selectedRule&&bearingRuleId===editing?.bearing_rule_id&&formMode==='edit'&&editing?.judgment_status!=='COMPLETED'&&canWrite(resource,'bearing_rule_id',false)&&<Button onClick={()=>modal.confirm({title:'重新采用当前规则？',content:'将以该规则当前版本更新本草稿的比例与制度依据。',onOk:()=>setRefreshRule(true)})}>重新采用当前规则</Button>}
          {newModel&&lossType==='异常损耗'&&(refreshRule||bearingRuleId!==editing?.bearing_rule_id?selectedRule?.policy_reference:editing?.bearing_rule_snapshot?.policy_reference??selectedRule?.policy_reference)&&<Typography.Text>制度依据：{refreshRule||bearingRuleId!==editing?.bearing_rule_id?selectedRule?.policy_reference:editing?.bearing_rule_snapshot?.policy_reference??selectedRule?.policy_reference}</Typography.Text>}
          </div></section>
          {canDisplay('judgment_evidence')&&<section className="abnormal-judgment-section abnormal-judgment-evidence"><Typography.Title level={5}>责任判定证据</Typography.Title>{formMode==='view'?<Space direction="vertical">{(editing?.judgment_evidence??[]).map((file:FileRef)=><Button key={file.id} type="link" onClick={()=>void download(`/abnormal-cost/resources/${resource}/${editing!.id}/attachments/${file.id}`,file.name).catch(error=>message.error(errorText(error)))}>{file.name}</Button>)}</Space>:<Form.Item name="judgment_evidence" rules={[{required:false,message:'请上传责任判定证据'}]}><FileInput purpose="EVIDENCE"/></Form.Item>}</section>}
          {canDisplay('responsibility_allocations')&&<section className="abnormal-judgment-section abnormal-judgment-allocations"><Typography.Title level={5}>责任划分</Typography.Title><Form.Item noStyle shouldUpdate>{()=> <Form.ErrorList errors={form.getFieldError('responsibility_allocations')}/>}</Form.Item>{newModel&&lossType==='正常损耗'&&<Alert type="info" message="本项费用已认定为正常损耗，由公司承担，无需进行个人责任费用分摊。"/>}{newModel&&lossType==='异常损耗'&&companyRatio!=null&&new Decimal(String(companyRatio)).eq(100)&&<Alert type="info" message="该规则由公司承担全部费用，无需进行个人责任费用分摊。"/>}{!(newModel&&responsibilityRows.length===0&&(lossType==='正常损耗'||lossType==='异常损耗'&&companyRatio!=null&&new Decimal(String(companyRatio)).eq(100)))&&<ResponsibilityAllocationEditor options={options.data} form={form} canDelete={formMode!=='view'&&(hasResourcePermission(resource,'delete')||hasOwnJudgmentAccess(resource))} disabled={formMode==='view'} newModel={newModel} frozen={newModel&&editing?.judgment_status==='COMPLETED'} showAmounts={amountsVisible} pool={amountsVisible?calculated.personnel:null}/>}</section>}
        </div>:<>{fieldDefs.filter(f=>(formMode==='view'?hasFieldPermission(resource,f.key,'read'):f.editable&&canWrite(resource,f.key,creating)||resource==='abnormal-cost-bearing-rules'&&f.key==='personnel_bearing_ratio'&&hasFieldPermission(resource,f.key,'read'))&&!['detail_attachment','other_attachments','judgment_evidence','responsibility_judgments','responsibility_allocations'].includes(f.key)).map(f=><Form.Item key={f.key} name={f.editable?f.key:undefined} label={f.label} valuePropName={f.type==='boolean'?'checked':'value'} rules={[{required:f.required,message:`请填写${f.label}`}]}>{resource==='abnormal-cost-bearing-rules'&&f.key==='personnel_bearing_ratio'?<Input aria-label={f.label} readOnly value={(()=>{try{return ruleCompany==null?'待计算':`${new ExactDecimal(100).minus(ruleCompany).toFixed(1)}%`;}catch{return '待计算';}})()}/>:readOnly?<Input readOnly value={String(fieldLabel(f,editing?.[f.key],options.data))}/>:renderInput(f)}</Form.Item>)}</>}
      </Form>
    </Modal>
    <Modal title="准备导入附件" open={preparing} onCancel={()=>setPreparing(false)} footer={<Button onClick={()=>setPreparing(false)}>完成附件准备</Button>}>
      <Alert type="info" message="先上传，Excel附件列填写唯一文件名（多个附件使用JSON字符串数组），服务器校验用途和归属；同名文件会被拒绝。主单责任划分配置及判定责任划分请按模板填写说明填写JSON数组。"/>

      {canWrite(resource,resource===REQUEST?'other_attachments':'judgment_evidence',hasResourcePermission(resource,'create'))&&<><Typography.Title level={5}>{resource===REQUEST?'其他附件':'责任判定证据'}</Typography.Title><FileInput value={preparedOther} onChange={setPreparedOther} purpose={resource===REQUEST?'OTHER':'EVIDENCE'}/></>}
    </Modal>
    <Modal title="导入预览" open={Boolean(preview)} width={850} onCancel={()=>setPreview(null)} okText="确认导入" confirmLoading={importing} okButtonProps={{disabled:!preview?.previewId||Boolean(preview?.errors?.length)}} onOk={()=>{if(importing||!preview?.previewId)return;setImporting(true);void api(`/abnormal-cost/resources/${resource}/import-confirm`,{method:'POST',body:JSON.stringify({previewId:preview.previewId})}).then(async()=>{message.success('导入完成');setPreview(null);await refresh();}).catch(e=>message.error(errorText(e))).finally(()=>setImporting(false));}}>
      {preview&&<><p>共{preview.total}行</p>{preview.errors?.map((e:{row:number;reason:string},i:number)=><Alert key={i} type="error" message={`第${e.row}行：${e.reason}`}/>)}<div style={{maxHeight:300,overflow:'auto'}}>{preview.rows?.map((r:Row)=><div key={r.row}>第{r.row}行 · {r.id?'更新':'新增'}：{Object.entries(r.values??{}).map(([key,value])=>`${fieldDefs.find(f=>f.key===key)?.label??key}：${String(value??'清空')}`).join('；')}</div>)}</div></>}
    </Modal>
  </>;
}
