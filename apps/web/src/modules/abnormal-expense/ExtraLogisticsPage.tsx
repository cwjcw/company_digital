import { LegacyAbnormalHistory } from '../abnormal-cost/AbnormalCostPage';
import { ExtraLogisticsArchiveCopies } from './ExtraLogisticsArchiveCopies';
import { ExtraLogisticsSpreadsheetToolbar } from './ExtraLogisticsSpreadsheetToolbar';
import { ExtraLogisticsAiFeedback } from './ExtraLogisticsAiFeedback';
import { ExtraLogisticsConfiguration } from './ExtraLogisticsConfiguration';
import { ExtraLogisticsApprovals } from './ExtraLogisticsApprovals';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Button, Divider, Dropdown, Form, Input, InputNumber, Modal, Space, Typography, Upload } from 'antd';
import { DeleteOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import Decimal from 'decimal.js';
import { extraLogisticsComputedFields, extraLogisticsFields, extraLogisticsResource as RESOURCE, tablePermissionFieldsFor, type ResponsibilitySubject, type TablePermissionFieldDefinition } from '@kdos/contracts';
import { api } from '../../api';
import { KdosDataTable, deleteTableRowsSequentially, hasFieldPermission, hasResourcePermission } from '../../shared/KdosDataTable';
import { blankPlatformQuery, platformRowsKey, platformRowsUrl, type PlatformTablePage } from '../../shared/platform-table';
import { ReadableSelect } from '../../shared/ReadableSelect';
import { ResponsibilityHistoryNumber, ResponsibilityHistoryProvider } from './ResponsibilityHistory';
import { LogisticsOrderSelect } from './LogisticsOrderSelect';
import { LogisticsSalesSelect } from './LogisticsSalesSelect';
import './abnormal-expense.css';

type Row=Record<string,any>&{id:string;version:number};
type Choices={users:Row[];departments:Row[];receivingDepartmentIds:string[];initiator:{id:string;name:string;departmentIds:string[];defaultDepartmentId:string|null}|null;subcategories:Row[];stages:Row[];severities:Row[]};
const base='/abnormal-expense/extra-logistics';
const emptyRows:Row[]=[];
const errorText=(error:unknown)=>error instanceof Error?error.message:'操作失败，请稍后重试';
const sessionIdentity=()=>{try{const value=JSON.parse(localStorage.getItem('sessionUser')??'{}');return JSON.stringify([value.sub,value.tenantId,value.permissions,value.moduleAdminCodes]);}catch{return '';}};
async function download(id:string,name:string){const blob=await api<Blob>(`${base}/files/${id}`);if(!(blob instanceof Blob))throw new Error('下载失败');const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),0);}
function AttachmentInput({value=[],onChange,purpose,disabled}:{value?:Row[];onChange?:(value:Row[])=>void;purpose:'PRODUCT'|'EVIDENCE'|'SOP';disabled?:boolean}){
  const {message,modal}=App.useApp(),[busy,setBusy]=useState(false);
  return <Space direction="vertical" style={{width:'100%'}}>{!disabled&&<Upload disabled={disabled||busy} showUploadList={false} accept=".png,.jpg,.jpeg,.webp,.pdf,.docx,.xlsx,.txt,.csv" beforeUpload={file=>{
    if(file.size>20*1024*1024){message.error('上传原件不能超过20MB');return false;}setBusy(true);const body=new FormData();body.append('file',file);
    void api<Row>(`${base}/files?purpose=${purpose}`,{method:'POST',body}).then(result=>{onChange?.([...value,result]);message.success(result.compressed?'产品图片已压缩并上传':'已上传原件');}).catch(error=>message.error(errorText(error))).finally(()=>setBusy(false));return false;
  }}><Button loading={busy} icon={<UploadOutlined/>}>上传附件</Button></Upload>}{value.map(file=><Space key={file.id} wrap><Button type="link" onClick={()=>void download(file.id,file.name).catch(error=>message.error(errorText(error)))}>{file.name}</Button>{!disabled&&<Button type="link" danger onClick={()=>modal.confirm({title:'从本单移除此附件？',onOk:()=>onChange?.(value.filter(item=>item.id!==file.id))})}>移除</Button>}</Space>)}</Space>;
}
function valueText(field:TablePermissionFieldDefinition,value:any,options?:Choices){
  if(value==null||value==='')return '—';
  if(field.type==='number'){try{return new Decimal(String(value)).toFixed(field.format==='integer'?0:field.format==='percentage'?1:2).replace(/\B(?=(\d{3})+(?!\d))/g,',')+(field.format==='percentage'?'%':'');}catch{return '—';}}
  if(field.type==='datetime')return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));
  if(field.type==='member')return options?.users.find(user=>user.id===value)?.name??(value===options?.initiator?.id?options?.initiator?.name:'已保存人员');
  if(field.type==='department')return options?.departments.find(unit=>unit.id===value)?.pathLabel??'已保存部门';
  if(field.key==='subcategory_id')return options?.subcategories.find(row=>row.id===value)?.name??(/^[0-9a-f-]{36}$/i.test(String(value))?'已保存分类':String(value));
  if(field.key==='severity_level_id')return options?.severities.find(row=>row.id===value)?.name??(/^[0-9a-f-]{36}$/i.test(String(value))?'已保存级别':String(value));
  if(field.key==='category_code')return '额外运杂费';
  if(field.key==='sales_delivery_id'&&/^[0-9a-f-]{36}$/i.test(String(value)))return '已保存销货关联';
  if(field.key==='stage_ids')return Array.isArray(value)?value.map(id=>options?.stages.find(stage=>stage.id===id)?.name??'已保存环节').join('、'):String(value);
  if(Array.isArray(value))return value.every(item=>typeof item==='string')?value.join('、'):value.map(item=>Object.entries(item).map(([key,v])=>`${key}：${v??'—'}`).join('；')).join(' / ');
  return field.options?.find(option=>option.value===value)?.label??String(value);
}
export function ExtraLogisticsPage({initialId}:{initialId?:string}={}){
  const {message,modal}=App.useApp(),[query,setQuery]=useState(blankPlatformQuery),[form]=Form.useForm();
  const [editing,setEditing]=useState<Row|null|undefined>(),[mode,setMode]=useState<'create'|'view'|'edit'>('view'),[saving,setSaving]=useState(false),[opening,setOpening]=useState(false);
  const requestSequence=useRef(0),autoOpenedId=useRef<string|null>(null);
  const dirty=useRef(new Set<string>()),key=useRef(crypto.randomUUID()),manualAmount=useRef(false),read=hasResourcePermission(RESOURCE,'read'),create=hasResourcePermission(RESOURCE,'create');
  const rows=useQuery({queryKey:platformRowsKey(RESOURCE,query),queryFn:()=>api<PlatformTablePage<Row>>(platformRowsUrl(RESOURCE,query)),enabled:read});
  const options=useQuery({queryKey:[RESOURCE,'options',sessionIdentity()],queryFn:()=>api<Choices>(`${base}/options`),enabled:read||create||hasResourcePermission(RESOURCE,'update')});
  const departments:Row[]=Form.useWatch('departments',form)??emptyRows,personnel:Row[]=Form.useWatch('personnel',form)??emptyRows;
  const customer=Form.useWatch('customer_code',form),order=Form.useWatch('order_number',form),items:string[]=Form.useWatch('item_codes',form)??[],actualAmount=Form.useWatch('actual_amount',form);
  const canWrite=(field:string)=>mode!=='view'&&extraLogisticsFields.some(f=>f.key===field&&f.editable)&&(hasFieldPermission(RESOURCE,field,'update')&&(mode==='create'||hasFieldPermission(RESOURCE,field,'read'))||mode==='create'&&(hasFieldPermission(RESOURCE,field,'read')||!read));
  const visible=(field:string)=>mode==='create'?canWrite(field)||hasFieldPermission(RESOURCE,field,'read'):Object.hasOwn(editing??{},field);
  const subjects=useMemo(()=>{
    const values:ResponsibilitySubject[]=[];for(const department of departments){if(department.primary_department_id)values.push({type:'PRIMARY_DEPARTMENT',id:department.primary_department_id});if(department.secondary_department_id)values.push({type:'SECONDARY_DEPARTMENT',id:department.secondary_department_id});}for(const person of personnel)if(person.user_id)values.push({type:'PERSONNEL',id:person.user_id});return values;
  },[departments,personnel]);
  const historyInput=useMemo(()=>({categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:editing?.id??null,subjects}),[editing?.id,subjects]);
  const begin=useCallback(async(record:Row|null,next:'create'|'view'|'edit')=>{
    const sequence=++requestSequence.current;setOpening(true);setEditing(undefined);
    try{const fresh=record?await api<Row>(`${base}/${record.id}`):null;if(sequence!==requestSequence.current)return;
      if(record&&fresh?.id!==record.id)throw new Error('记录与打开目标不一致，请重试');
      form.resetFields();form.setFieldsValue(fresh??{initiator_department_id:options.data?.initiator?.defaultDepartmentId??null,quantity:0,departments:[],personnel:[],stage_ids:[],item_codes:[],product_files:[],evidence_files:[],sop_files:[]});manualAmount.current=fresh?.actualAmountManuallyChanged===true;dirty.current.clear();key.current=crypto.randomUUID();setMode(next);setEditing(fresh);
    }catch(error){if(sequence===requestSequence.current)message.error(errorText(error));}finally{if(sequence===requestSequence.current)setOpening(false);}
  },[form,message,options.data]);
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search);
    if(!initialId||!read||options.isLoading||options.error||params.has('task')||params.has('copy')||autoOpenedId.current===initialId)return;
    autoOpenedId.current=initialId;void begin({id:initialId,version:0},'view');
  },[initialId,read,options.isLoading,options.error,begin]);
  const close=()=>{const finish=()=>{requestSequence.current++;setOpening(false);setEditing(undefined);dirty.current.clear();form.resetFields();};if(mode!=='view'&&dirty.current.size)modal.confirm({title:'放弃尚未保存的修改？',okText:'放弃修改',cancelText:'继续填写',onOk:finish});else finish();};
  const save=async(submit:boolean,acknowledged=false)=>{
    try{const values=submit?await form.validateFields():form.getFieldsValue(true),body:Record<string,unknown>={};
      for(const field of extraLogisticsFields)if(canWrite(field.key)&&(mode==='create'&&values[field.key]!==undefined||dirty.current.has(field.key))){if(field.key==='actual_amount'&&!manualAmount.current)continue;body[field.key]=values[field.key]??null;}
      if(submit&&!(values.personnel??[]).length&&!acknowledged){modal.confirm({title:'尚未填写责任人员',content:'没有已知责任人员时可以继续提交；后续个人经济承担仍需明确人员和人工确认。',okText:'继续提交',cancelText:'返回填写',onOk:()=>save(true,true)});return;}
      if(editing)body.expectedVersion=editing.version;setSaving(true);
      await api(`${base}${editing?'/'+editing.id:''}${submit?'/submit':''}`,{method:submit?'POST':editing?'PATCH':'POST',headers:{'Idempotency-Key':key.current},body:JSON.stringify(submit?{values:body,noPersonnelAcknowledged:acknowledged}:body)});
      dirty.current.clear();setEditing(undefined);form.resetFields();await rows.refetch();message.success(submit?'已提交AI判责任务':'草稿已保存');
    }catch(error){if(!(error&&typeof error==='object'&&'errorFields' in error))message.error(errorText(error));}finally{setSaving(false);}
  };
  const lifecycle=(action:string)=>{
    if(!editing)return;const lifecycleKey=crypto.randomUUID();let reason='';const label=action==='REJUDGE'?'申请重新判责':action==='WITHDRAW'?'撤销本单':action==='CONFIG'?'恢复审批配置':'作废本单';
    modal.confirm({title:label,content:<Space direction="vertical" style={{width:'100%'}}><Typography.Text>{action==='REJUDGE'?'原正式认定停止计入历史，发起人补充后重新进行AI和完整人工审批。':action==='CONFIG'?'核查已配置的真实人员后继续原流程，已完成任务和截止时间保留。':'停止本单有效责任统计，保留原始信息、责任事实和审批记录。'}</Typography.Text><Input.TextArea aria-label={`${label}原因`} placeholder="请填写核实依据及操作原因" maxLength={4000} onChange={event=>{reason=event.target.value;}}/></Space>,okText:'确认'+label,onOk:async()=>{
      if(!reason.trim()){message.error('请填写操作原因');throw new Error('请填写操作原因');}
      try{await api(`${base}/${editing.id}/${action==='CONFIG'?'resume-configuration':'lifecycle'}`,{method:'POST',headers:{'Idempotency-Key':lifecycleKey},body:JSON.stringify({expectedVersion:editing.version,reason,...(action==='CONFIG'?{}:{action})})});dirty.current.clear();setEditing(undefined);await rows.refetch();message.success('已完成'+label);}catch(error){message.error(errorText(error));throw error;}
    }});
  };
  const departmentOptions=(selected?:string,primary?:string)=>(options.data?.departments??[]).filter(unit=>unit.id===selected||(primary?unit.parent_id===primary:unit.level===2)).map(unit=>({value:unit.id,label:unit.pathLabel,disabled:unit.enabled===false}));
  const userOptions=(selected?:string,departmentId?:string)=>(options.data?.users??[]).filter(user=>user.enabled!==false||user.id===selected).sort((a,b)=>Number(b.department_ids.includes(departmentId))-Number(a.department_ids.includes(departmentId))).map(user=>({value:user.id,label:`${user.name}（${user.username}）`,disabled:user.enabled===false}));
  const field=(keyName:string,wide=false)=>{
    const definition=extraLogisticsFields.find(f=>f.key===keyName);if(!definition||!visible(keyName))return null;
    const editable=canWrite(keyName);let control;
    if(['product_files','evidence_files','sop_files'].includes(keyName))control=<AttachmentInput purpose={keyName==='product_files'?'PRODUCT':keyName==='evidence_files'?'EVIDENCE':'SOP'} disabled={!editable}/>;
    else if(keyName==='customer_code')control=<LogisticsOrderSelect kind="customers" allowClear/>;
    else if(keyName==='order_number')control=<LogisticsOrderSelect kind="orders" customerCode={customer} allowClear disabled={!customer}/>;
    else if(keyName==='item_codes')control=<LogisticsOrderSelect kind="items" mode="multiple" customerCode={customer} orderNumber={order} disabled={!order}/>;
    else if(keyName==='sales_delivery_id')control=<LogisticsSalesSelect customerCode={customer} orderNumber={order} itemCodes={items} currentLabel={editing?.salesDeliveryLabel} disabled={!items.length} onSelected={(value,shippingOn)=>{if(canWrite('shipping_on')&&(!value||shippingOn!==undefined)){form.setFieldValue('shipping_on',value?shippingOn??null:null);dirty.current.add('shipping_on');}}}/>;
    else if(keyName==='initiator_department_id')control=<ReadableSelect options={(options.data?.departments??[]).filter(unit=>options.data?.initiator?.departmentIds.includes(unit.id)||unit.id===form.getFieldValue(keyName)).map(unit=>({value:unit.id,label:unit.pathLabel,disabled:unit.enabled===false}))} allowClear/>;
    else if(keyName==='receiving_department_id')control=<ReadableSelect options={(options.data?.departments??[]).filter(unit=>options.data?.receivingDepartmentIds.includes(unit.id)||unit.id===form.getFieldValue(keyName)).map(unit=>({value:unit.id,label:unit.pathLabel,disabled:unit.enabled===false}))} allowClear/>;
    else if(keyName==='subcategory_id')control=<ReadableSelect options={options.data?.subcategories.map(row=>({value:row.id,label:row.name,disabled:!row.is_enabled}))} allowClear/>;
    else if(keyName==='stage_ids')control=<ReadableSelect mode="multiple" options={options.data?.stages.map(row=>({value:row.id,label:row.name,disabled:!row.is_enabled}))}/>;
    else if(definition.type==='number')control=<InputNumber<string> style={{width:'100%'}} stringMode={keyName!=='quantity'} min="0" precision={keyName==='quantity'?0:2}/>;
    else if(definition.type==='date')control=<Input type="date"/>;
    else if(definition.options)control=<ReadableSelect options={definition.options} allowClear/>;
    else if(keyName==='description')control=<Input.TextArea rows={4} maxLength={4000} placeholder="请说明异常具体经过、费用原因，以及已知职责、规则执行偏差；未知情况请如实说明"/>;
    else control=<Input maxLength={200}/>;
    let shown=editing?.[keyName];if(keyName==='initiator_id'&&!editing)shown=options.data?.initiator?.id;if(keyName==='category_code')shown='EXTRA_LOGISTICS';
    if(keyName==='sales_delivery_id')shown=editing?.salesDeliveryLabel??shown;
    if(keyName==='severity_level_id'&&mode!=='view'){
      const matches=options.data?.severities.filter(level=>{try{const amount=new Decimal(String(actualAmount));return level.is_enabled&&(amount.gt(level.amount_min)||level.include_min&&amount.eq(level.amount_min))&&(level.amount_max===null||amount.lt(level.amount_max)||level.include_max&&amount.eq(level.amount_max));}catch{return false;}})??[];shown=matches.length===1?matches[0]!.id:null;
    }
    const attachment=definition.type==='attachment';
    return <div key={keyName} className={wide?'expense-basic-wide':undefined}><Form.Item label={definition.label} name={editable||attachment?keyName:undefined} rules={editable?[{required:definition.required||['initiator_department_id','receiving_department_id','subcategory_id','stage_ids','estimated_amount','actual_amount'].includes(keyName),message:`请填写${definition.label}`}]:[]}>
      {editable||attachment?control:<Typography.Text>{valueText(definition,shown,options.data)}</Typography.Text>}
    </Form.Item>{keyName==='evidence_files'&&<Typography.Text type="secondary">请上传沟通截图、聊天记录及异常证据等。</Typography.Text>}{keyName==='sop_files'&&<Typography.Text type="secondary">选填适用制度、SOP或操作要求；没有附件时仍需核实岗位基本常识及技能。</Typography.Text>}</div>;
  };
  const statHeader=(keyName:string)=>(hasFieldPermission(RESOURCE,keyName,'read')?<th key={keyName}>{keyName.includes('_category_')?'该类责任次数':'历史责任总次数'}</th>:null);
  const statCell=(keyName:string,type:ResponsibilitySubject['type'],id?:string)=>(hasFieldPermission(RESOURCE,keyName,'read')?<td key={keyName}><ResponsibilityHistoryNumber subject={id?{type,id}:null} metric={keyName.includes('_category_')?'category':'total'}/></td>:null);
  const permitRemove=mode!=='view'&&hasResourcePermission(RESOURCE,'delete');
  const changed=(values:Record<string,unknown>)=>{
    Object.keys(values).forEach(name=>dirty.current.add(name));
    if('actual_amount' in values)manualAmount.current=true;
    if('estimated_amount' in values&&!manualAmount.current)form.setFieldValue('actual_amount',values.estimated_amount);
    if('customer_code' in values){form.setFieldsValue({order_number:null,item_codes:[],sales_delivery_id:null,shipping_on:null});for(const name of ['order_number','item_codes','sales_delivery_id','shipping_on'])if(canWrite(name))dirty.current.add(name);message.info('客户已变更，请重新选择对应订单及产品图号');}
    if('order_number' in values){form.setFieldsValue({item_codes:[],sales_delivery_id:null,shipping_on:null});for(const name of ['item_codes','sales_delivery_id','shipping_on'])if(canWrite(name))dirty.current.add(name);message.info('订单已变更，请重新选择对应图号及销货记录');}
    if('item_codes' in values){form.setFieldsValue({sales_delivery_id:null,shipping_on:null});for(const name of ['sales_delivery_id','shipping_on'])if(canWrite(name))dirty.current.add(name);}
  };
  if(!read&&!create)return new URLSearchParams(window.location.search).has('copy')?<ExtraLogisticsArchiveCopies standalone/>:<><Space wrap><ExtraLogisticsArchiveCopies/><LegacyAbnormalHistory/></Space><ExtraLogisticsApprovals standalone/></>;
  return <>
    {rows.error&&<Alert type="error" message={errorText(rows.error)}/>}{options.error&&<Alert type="error" message={errorText(options.error)}/>}
    <KdosDataTable<Row> resource={RESOURCE} rowKey="id" filterFields={tablePermissionFieldsFor(RESOURCE)} columns={extraLogisticsFields.filter(f=>!extraLogisticsComputedFields.has(f.key)&&f.type!=='attachment'&&!['incident_nature','reasoning','corrective_action','corrective_due_on'].includes(f.key)).map(f=>({key:f.key,dataIndex:f.key,title:f.label,width:180,align:'center',render:value=>valueText(f,value,options.data)}))} dataSource={rows.data?.rows??[]} loading={rows.isLoading||opening} scroll={{x:'max-content'}} serverData={{total:rows.data?.total??0,onQueryChange:setQuery}}
      toolbar={<Space wrap><ExtraLogisticsSpreadsheetToolbar query={query} onImported={()=>rows.refetch()}/><ExtraLogisticsApprovals/><ExtraLogisticsArchiveCopies/><ExtraLogisticsConfiguration/><LegacyAbnormalHistory/>{create&&<Button type="primary" icon={<PlusOutlined/>} disabled={options.isLoading||Boolean(options.error)} onClick={()=>void begin(null,'create')}>新增</Button>}</Space>}
      rowActions={record=>record.canUpdate&&<Button size="small" onClick={()=>void begin(record,'edit')}>编辑</Button>} onRecordDoubleClick={record=>void begin(record,'view')}
      deleteAction={hasResourcePermission(RESOURCE,'delete')?{permitted:true,canDelete:record=>record.canDelete===true,onDelete:async selected=>{const result=await deleteTableRowsSequentially(selected,record=>record.id,record=>api(`${base}/${record.id}?expectedVersion=${record.version}`,{method:'DELETE',headers:{'Idempotency-Key':crypto.randomUUID()}}));await rows.refetch();return result;}}:undefined}/>
    <Modal centered className="expense-main-modal" width={1320} forceRender maskClosable={false} open={editing!==undefined} title={`${mode==='create'?'新增':mode==='edit'?'编辑':'查看'}额外运杂费`} onCancel={close} footer={<Space><Button onClick={close}>{mode==='view'?'关闭':'取消'}</Button>{mode==='view'&&Boolean(editing?.lifecycleActions?.length)&&<Dropdown trigger={['click']} menu={{items:editing!.lifecycleActions.map((key:string)=>({key,label:key==='REJUDGE'?'申请重新判责':key==='WITHDRAW'?'撤销本单':'作废本单',danger:key!=='REJUDGE'})),onClick:({key})=>lifecycle(key)}}><Button>异常处理</Button></Dropdown>}{mode==='view'&&editing?.canResumeConfiguration&&<Button onClick={()=>lifecycle('CONFIG')}>恢复审批配置</Button>}{mode!=='view'&&<><Button loading={saving} onClick={()=>void save(false)}>保存草稿</Button><Button type="primary" loading={saving} onClick={()=>void save(true)}>提交AI判责</Button></>}</Space>}>
      <ResponsibilityHistoryProvider input={historyInput} identityKey={`${sessionIdentity()}:${editing?.id??'new'}`}><Form form={form} layout="vertical" onValuesChange={changed}>
        <Typography.Title level={5}>01 基本信息</Typography.Title><div className="expense-basic-grid">{['initiator_id','initiator_department_id','receiving_department_id','initiated_on','category_code','document_no','customer_code','order_number','sales_delivery_id','shop_name','shipping_on'].map(name=>field(name))}{field('item_codes',true)}{field('product_files',true)}</div>
        <Divider/><Typography.Title level={5}>02 异常及费用</Typography.Title><div className="expense-basic-grid">{field('description',true)}{field('evidence_files',true)}{['quantity','estimated_amount','actual_amount','severity_level_id'].map(name=>field(name))}</div>
        <Divider/><Typography.Title level={5}>03 涉及责任</Typography.Title><div className="expense-basic-grid">{['subcategory_id','stage_ids','supplier_name','sop_situation'].map(name=>field(name))}{field('sop_files',true)}</div>
        {visible('departments')&&<><Typography.Title level={5}>涉及责任部门</Typography.Title><Form.List name="departments">{(items,{add,remove})=><div className="expense-children-scroll"><table className="expense-children"><thead><tr><th>序号</th><th>一级责任部门</th>{statHeader('primary_department_total_responsibility_count')}{statHeader('primary_department_category_responsibility_count')}<th>二级责任部门</th>{statHeader('secondary_department_total_responsibility_count')}{statHeader('secondary_department_category_responsibility_count')}<th>责任部门负责人</th></tr></thead><tbody>{items.map(item=>{
          const row:Record<string,any>=departments[item.name]??{};return <tr key={item.key}><td><Form.Item hidden name={[item.name,'id']}><Input/></Form.Item><Form.Item hidden name={[item.name,'client_key']}><Input/></Form.Item>{item.name+1}{permitRemove&&canWrite('departments')&&<Button className="expense-row-remove" danger type="text" icon={<DeleteOutlined/>} aria-label={`删除责任部门第${item.name+1}行`} onClick={()=>{
            if(personnel.some(person=>person.department_row_id===(row.id??row.client_key))){message.error('该部门仍有关联人员，请先调整人员所属责任部门');return;}modal.confirm({title:'删除此责任部门行？',onOk:()=>{remove(item.name);dirty.current.add('departments');}});
          }}/>}</td><td><Form.Item name={[item.name,'primary_department_id']} rules={[{required:true,message:'请选择一级责任部门'}]}><ReadableSelect disabled={!canWrite('departments')} allowClear options={departmentOptions(row.primary_department_id)} onChange={id=>{
            const selected=options.data?.departments.find(unit=>unit.id===id),leaders=selected?.leader_user_ids.filter((userId:string)=>options.data?.users.some(user=>user.id===userId&&user.enabled))??[];
            form.setFieldValue(['departments',item.name,'secondary_department_id'],null);form.setFieldValue(['departments',item.name,'leader_id'],leaders.length===1?leaders[0]:null);if(personnel.some(person=>person.department_row_id===(row.id??row.client_key)))message.warning('责任部门已变更，请核实关联人员的本次部门身份');
          }}/></Form.Item></td>{statCell('primary_department_total_responsibility_count','PRIMARY_DEPARTMENT',row.primary_department_id)}{statCell('primary_department_category_responsibility_count','PRIMARY_DEPARTMENT',row.primary_department_id)}<td><Form.Item name={[item.name,'secondary_department_id']}><ReadableSelect disabled={!canWrite('departments')||!row.primary_department_id} allowClear options={departmentOptions(row.secondary_department_id,row.primary_department_id)}/></Form.Item></td>{statCell('secondary_department_total_responsibility_count','SECONDARY_DEPARTMENT',row.secondary_department_id)}{statCell('secondary_department_category_responsibility_count','SECONDARY_DEPARTMENT',row.secondary_department_id)}<td><Form.Item name={[item.name,'leader_id']} rules={[{required:true,message:'请选择本单部门负责人'}]}><ReadableSelect disabled={!canWrite('departments')} options={userOptions(row.leader_id,row.primary_department_id)} allowClear/></Form.Item></td></tr>;
        })}</tbody></table>{canWrite('departments')&&<Button icon={<PlusOutlined/>} onClick={()=>{add({client_key:crypto.randomUUID()});dirty.current.add('departments');}}>添加责任部门</Button>}</div>}</Form.List></>}
        {visible('personnel')&&<><Typography.Title level={5}>涉及责任人员</Typography.Title><Form.List name="personnel">{(items,{add,remove})=><div className="expense-children-scroll"><table className="expense-children"><thead><tr><th>序号</th><th>所属责任部门</th><th>责任人员</th>{statHeader('personnel_total_responsibility_count')}{statHeader('personnel_category_responsibility_count')}<th>责任人员岗位</th><th>职责</th></tr></thead><tbody>{items.map(item=>{
          const row:Record<string,any>=personnel[item.name]??{},department=departments.find(value=>(value.id??value.client_key)===row.department_row_id);return <tr key={item.key}><td><Form.Item hidden name={[item.name,'id']}><Input/></Form.Item>{item.name+1}{permitRemove&&canWrite('personnel')&&<Button className="expense-row-remove" danger type="text" icon={<DeleteOutlined/>} aria-label={`删除责任人员第${item.name+1}行`} onClick={()=>modal.confirm({title:'删除此责任人员行？',onOk:()=>{remove(item.name);dirty.current.add('personnel');}})}/>}</td><td><Form.Item name={[item.name,'department_row_id']} rules={[{required:true,message:'请选择本单责任部门'}]}><ReadableSelect disabled={!canWrite('personnel')} options={departments.map((value,index)=>({value:value.id??value.client_key,label:`${index+1}. ${options.data?.departments.find(unit=>unit.id===(value.secondary_department_id??value.primary_department_id))?.pathLabel??'请先选择责任部门'}`}))}/></Form.Item></td><td><Form.Item name={[item.name,'user_id']} rules={[{required:true,message:'请选择责任人员'}]}><ReadableSelect disabled={!canWrite('personnel')} allowClear options={userOptions(row.user_id,department?.secondary_department_id??department?.primary_department_id)} onChange={id=>form.setFieldValue(['personnel',item.name,'position'],options.data?.users.find(user=>user.id===id)?.position??null)}/></Form.Item></td>{statCell('personnel_total_responsibility_count','PERSONNEL',row.user_id)}{statCell('personnel_category_responsibility_count','PERSONNEL',row.user_id)}<td><Form.Item name={[item.name,'position']} rules={[{required:true,message:'请填写本次岗位'}]}><Input maxLength={200} disabled={!canWrite('personnel')}/></Form.Item></td><td><Form.Item name={[item.name,'duties']}><Input.TextArea maxLength={4000} autoSize={{minRows:1,maxRows:4}} disabled={!canWrite('personnel')}/></Form.Item></td></tr>;
        })}</tbody></table>{canWrite('personnel')&&<Button icon={<PlusOutlined/>} onClick={()=>{add({});dirty.current.add('personnel');}}>添加责任人员</Button>}</div>}</Form.List></>}
        {editing?.status&&editing.status!=='DRAFT'&&<><Divider/><Typography.Title level={5}>04 AI责任判定</Typography.Title><ExtraLogisticsAiFeedback expenseId={editing.id} version={editing.version}/><Alert type={editing.status==='AI_FAILED'?'error':'info'} message={extraLogisticsFields.find(field=>field.key==='status')?.options?.find(option=>option.value===editing.status)?.label??editing.status}/><div className="expense-basic-grid">{['incident_nature','reasoning','corrective_action','corrective_due_on','company_ratio','company_amount','department_ratio','department_amount','personnel_ratio','personnel_amount','third_party_ratio','third_party_amount'].map(name=>field(name))}</div><Divider/><Typography.Title level={5}>05 审批流程</Typography.Title><div className="expense-basic-grid">{field('current_stage')}</div></>}
      </Form></ResponsibilityHistoryProvider>
    </Modal>
  </>;
}
