import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Modal, Select, Space, Table, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import Decimal from 'decimal.js';
import { abnormalCostResources, retiredAbnormalCostResources, tablePermissionFieldsFor, type AbnormalCostResource, type TablePermissionFieldDefinition } from '@kdos/contracts';
import { api } from '../../api';
import { KdosDataTable, hasFieldPermission, hasResourcePermission } from '../../shared/KdosDataTable';
import { blankPlatformQuery, platformRowsKey, platformRowsUrl, type PlatformTablePage } from '../../shared/platform-table';
import './abnormal-cost.css';
type Row=Record<string,any>&{id:string;version:number};
type Options={users:Array<{id:string;name:string}>;departments:Array<{id:string;pathLabel:string}>;categories:Array<{id:string;category_name:string}>;severities:Array<{id:string;severity_name:string}>;bearingRules?:Array<{id:string;rule_name:string}>};
const REQUEST='abnormal-responsibility-requests',JUDGMENT='abnormal-responsibility-judgments';
const legacyResources=retiredAbnormalCostResources;
const session=()=>{try{return JSON.parse(localStorage.getItem('sessionUser')??'{}');}catch{return {};}};
const assigned=(resource:string)=>resource===JUDGMENT&&Boolean(session().sub??session().userId);
const mayRead=(resource:string)=>hasResourcePermission(resource,'read')||assigned(resource);
const mayField=(resource:string,key:string)=>hasFieldPermission(resource,key,'read')||assigned(resource)&&!hasResourcePermission(resource,'read');
const errorText=(error:unknown)=>error instanceof Error?error.message:'历史查询失败';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function valueLabel(field:TablePermissionFieldDefinition,value:any,options?:Options):string{
  if(value==null||value==='')return '—';
  if(field.type==='member'||['createdBy','updatedBy'].includes(field.key))return options?.users.find(user=>user.id===value)?.name??(uuid.test(String(value))?'未能核实历史成员':String(value));
  if(field.type==='department')return options?.departments.find(unit=>unit.id===value)?.pathLabel??'未能核实历史部门';
  if(field.key==='category_id')return options?.categories.find(row=>row.id===value)?.category_name??'已保存的历史类别';
  if(field.key==='severity_level_id')return options?.severities.find(row=>row.id===value)?.severity_name??'已保存的事故级别';
  if(field.key==='bearing_rule_id')return '已保存的历史规则（查看详情）';
  if(field.key==='judgment_status')return value==='COMPLETED'?'原状态：已判定':'原状态：待判定（历史事项尚未核实）';
  if(field.type==='structured'||field.type==='attachment')return Array.isArray(value)?`${value.length}条`:'已保存的历史内容';
  if(Array.isArray(value))return value.join('、');
  if(field.type==='boolean')return value?'开启':'关闭';
  if(field.type==='date')return String(value).slice(0,10);
  if(field.type==='datetime')return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(value));
  if(field.type==='number')try{const scale=field.key==='expense_bearing_ratio'?0:field.key.endsWith('_ratio')?1:field.key.includes('amount')||['monthly_powder_kg','monthly_output_area','powder_coverage_rate'].includes(field.key)?2:undefined;return new Decimal(String(value)).toFixed(scale).replace(/\B(?=(\d{3})+(?!\d))/g,',')+(field.key.endsWith('_ratio')?'%':'');}catch{return '—';}
  return String(value);
}
async function download(resource:string,recordId:string,file:Row){
  const blob=await api<Blob>(`/abnormal-cost/resources/${resource}/${recordId}/attachments/${file.id}`);if(!(blob instanceof Blob))throw Error('历史附件下载失败');
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=file.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),0);
}
export function AbnormalCostPage(){
  const {kind='requests',id}=useParams(),definition=abnormalCostResources.find(resource=>resource.kind===kind);
  if(!definition)return <Alert type="error" message="页面不存在"/>;
  if(!mayRead(definition.code))return <Alert type="error" message="没有此历史页面的访问权限"/>;
  return <AbnormalCostTable key={definition.code} resource={definition.code} initialId={id}/>;
}
/** Retained URL/table identity; all old entry/edit/upload/formula code is retired.
 * Details display saved values rather than recalculating from today's policy. */
export function AbnormalCostTable({resource,requestId,initialId}:{resource:AbnormalCostResource;requestId?:string;initialId?:string}){
  const {message}=App.useApp(),[query,setQuery]=useState(blankPlatformQuery),[detail,setDetail]=useState<Row|null>(null),[opening,setOpening]=useState(false),requestSequence=useRef(0);
  const context=requestId?{requestId}:undefined,isOrders=resource==='abnormal-cost-orders';
  const rows=useQuery({queryKey:[...platformRowsKey(resource,query),requestId],queryFn:()=>api<PlatformTablePage<Row>>(platformRowsUrl(resource,query)+(context?`&context=${encodeURIComponent(JSON.stringify(context))}`:'')),enabled:mayRead(resource)});
  const options=useQuery({queryKey:['abnormal-cost-options'],queryFn:()=>api<Options>('/abnormal-cost/options'),enabled:mayRead(resource)});
  const status=useQuery({queryKey:['abnormal-order-status'],queryFn:()=>api<{lastResult:string;lastSuccessAt:string|null}>('/abnormal-cost/order-status'),enabled:isOrders,refetchInterval:60000});
  const fields=tablePermissionFieldsFor(resource).filter(field=>mayField(resource,field.key));
  const open=useCallback(async(record:Row)=>{
    const sequence=++requestSequence.current;setDetail(null);setOpening(true);
    try{const fresh=await api<Row>(`/abnormal-cost/resources/${resource}/${record.id}`);if(sequence===requestSequence.current)setDetail(fresh);}
    catch(error){if(sequence===requestSequence.current){setDetail(null);message.error(`读取最新历史记录失败：${errorText(error)}`);}}
    finally{if(sequence===requestSequence.current)setOpening(false);}
  },[resource,message]);
  useEffect(()=>{if(initialId)void open({id:initialId,version:0});return()=>{requestSequence.current++;};},[initialId,open]);
  const close=()=>{requestSequence.current++;setOpening(false);setDetail(null);};
  const show=(record:Row,code:AbnormalCostResource,keys?:string[])=>tablePermissionFieldsFor(code).filter(field=>Object.hasOwn(record,field.key)&&mayField(code,field.key)&&(!keys||keys.includes(field.key))).map(field=>{
    const value=record[field.key];let content;
    if(field.type==='attachment')content=Array.isArray(value)?<Space wrap>{value.map((file:Row)=><Button key={file.id} type="link" onClick={()=>void download(resource,detail!.id,file).catch(error=>message.error(errorText(error)))}>{file.name}</Button>)}</Space>:'—';
    else if(field.key==='bearing_rule_id'&&record.bearing_rule_snapshot)content=<Space direction="vertical"><span>{record.bearing_rule_snapshot.rule_name??'已保存的历史规则'}</span>{record.bearing_rule_snapshot.policy_reference&&<Typography.Text type="secondary">{record.bearing_rule_snapshot.policy_reference}</Typography.Text>}</Space>;
    else if(field.key==='abnormal_request_link')content=<a href={String(value)} target="_blank" rel="noreferrer">查看旧版异常信息</a>;
    else if(field.key==='responsibility_judgments'&&Array.isArray(value))content=<Table<Row> rowKey="id" size="small" pagination={false} scroll={{x:'max-content'}} dataSource={value} columns={tablePermissionFieldsFor(JUDGMENT).filter(column=>mayField(JUDGMENT,column.key)&&['judgment_no','category_id','judgment_department_id','judge_user_id','judgment_status'].includes(column.key)).map(column=>({key:column.key,dataIndex:column.key,title:column.label,render:cell=>valueLabel(column,cell,options.data)}))}/>;
    else if(field.key==='responsibility_allocations'&&Array.isArray(value)){
      const columns=[['personnel_type','人员类型'],['frontline_name','一线员工姓名'],['company_description','公司说明'],['responsible_user_id','责任人员'],['personnel_level','人员职务'],['responsibility_ratio','责任比例'],['adjusted_ratio','申诉后责任比例'],...(mayField(code,'personnel_bearing_amount')?[['responsibility_amount','责任金额'],['adjusted_amount','申诉后责任金额']]:[])].filter(([key])=>value.some((row:Row)=>Object.hasOwn(row,key!)));
      content=<Table<Row> rowKey={(row,index)=>row.id??String(index)} size="small" pagination={false} scroll={{x:'max-content'}} dataSource={value} columns={columns.map(([key,title])=>({key,dataIndex:key,title,render:cell=>valueLabel({key:key!,label:title!,type:key==='responsible_user_id'?'member':key!.endsWith('_amount')||key!.endsWith('_ratio')?'number':'text',editable:false},cell,options.data)}))}/>;
    }else content=valueLabel(field,value,options.data);
    return <div key={field.key} className={field.type==='structured'||field.type==='attachment'||field.key.includes('description')||field.key.includes('reason')?'legacy-abnormal-field legacy-abnormal-wide':'legacy-abnormal-field'}><Typography.Text type="secondary">{field.label}</Typography.Text><div>{content}</div></div>;
  });
  return <>
    {!isOrders&&<Alert showIcon type="info" message="旧版异常费用历史（只读）" description="原始状态和金额保留。旧待判事项尚未核实；旧已判定不等于新流程正式责任确认。后续事项请使用额外运杂费新流程。"/>}
    {isOrders&&<Typography.Paragraph>最近成功同步：{status.error?'查询失败':status.data?.lastSuccessAt??'尚无已核实记录'}；原每日独立订单同步继续运行。</Typography.Paragraph>}
    {rows.error&&<Alert type="error" message={errorText(rows.error)}/>}{options.error&&<Alert type="warning" message="历史关联名称查询失败，请重试；不以内部编号替代显示。"/>}
    <KdosDataTable<Row> resource={resource} rowKey="id" filterFields={tablePermissionFieldsFor(resource)} printContext={context} columns={fields.map(field=>({key:field.key,dataIndex:field.key,title:field.label,width:180,render:value=>valueLabel(field,value,options.data)}))} dataSource={rows.data?.rows??[]} loading={rows.isLoading} scroll={{x:'max-content'}} serverData={{total:rows.data?.total??0,onQueryChange:setQuery}} onRecordDoubleClick={record=>void open(record)} rowActions={record=><Button type="link" loading={opening} onClick={()=>void open(record)}>查看</Button>}/>
    <Modal centered className="abnormal-request-modal legacy-abnormal-modal" width={1320} open={detail!==null} title={isOrders?'查看独立订单':'查看旧版历史记录'} onCancel={close} footer={<Button onClick={close}>关闭</Button>}>
      {detail&&<>{detail.request_context&&Object.keys(detail.request_context).length>0&&<><Typography.Title level={5}>关联异常原始信息</Typography.Title><div className="abnormal-request-info-grid">{show(detail.request_context,REQUEST)}</div></>}
      <div className="abnormal-request-info-grid">{show(detail,resource)}</div></>}
    </Modal>
  </>;
}
export function LegacyAbnormalHistory(){
  const [open,setOpen]=useState(false),[resource,setResource]=useState<AbnormalCostResource>(JUDGMENT),choices=legacyResources.filter(mayRead);
  if(!choices.length)return null;
  const selected=choices.includes(resource as typeof choices[number])?resource:choices[0]!;
  return <><Button onClick={()=>setOpen(true)}>旧版历史</Button><Modal centered className="expense-main-modal" width={1320} open={open} title="旧版异常费用历史查询" onCancel={()=>setOpen(false)} footer={<Button onClick={()=>setOpen(false)}>关闭</Button>} destroyOnHidden>
    <Select aria-label="历史表格" value={selected} options={choices.map(code=>({value:code,label:abnormalCostResources.find(item=>item.code===code)?.label}))} onChange={setResource} style={{minWidth:230,marginBottom:12}}/>
    {open&&<AbnormalCostTable key={selected} resource={selected}/>}
  </Modal></>;
}
