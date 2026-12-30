import {Table} from 'antd';
import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Dropdown, Form, Input, InputNumber, Modal, Select, Space, Switch, Typography, Upload } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { abnormalDepartmentRoleOptions, abnormalExpenseBasicResources, abnormalExpenseConfigurationResources, abnormalExpenseNewBasicFields, tablePermissionFieldsFor, type TablePermissionFieldDefinition } from '@kdos/contracts';
import { api } from '../../api';
import { KdosDataTable, deleteTableRowsSequentially, hasFieldPermission, hasResourcePermission } from '../../shared/KdosDataTable';
import { blankPlatformQuery, platformRowsKey, platformRowsUrl, type PlatformTablePage } from '../../shared/platform-table';
import { AbnormalCostTable } from '../abnormal-cost/AbnormalCostPage';
import './abnormal-expense.css';

type Row=Record<string,any>&{id:string;version:number;canUpdate?:boolean;canDelete?:boolean};
const legacy=new Set(['abnormal-cost-orders']);
const errorText=(error:unknown)=>error instanceof Error?error.message:'操作失败，请稍后重试';
function display(field:TablePermissionFieldDefinition,value:any){
  if(value==null||value==='')return '—';
  if(field.key==='shares')return (value as Array<{role:string;ratio:string|null}>).map(s=>`${abnormalDepartmentRoleOptions.find(r=>r.value===s.role)?.label??'未解析角色'}：${s.ratio==null?'均摊':s.ratio+'%'}`).join('；');
  if(field.type==='boolean')return value?'是':'否';
  return field.options?.find(option=>option.value===value)?.label??String(value);
}
async function download(path:string){
  const blob=await api<Blob>(path);if(!(blob instanceof Blob))throw new Error('模板下载失败');
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='abnormal_basic_import_template.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),0);
}
export function AbnormalExpenseBasicsPage(){
  const {kind,id}=useParams();const definition=[...abnormalExpenseBasicResources,...abnormalExpenseConfigurationResources.filter(r=>r.code==='abnormal-occurrence-stages')].find(row=>row.kind===kind);
  if(!definition)return <Alert type="error" message="基础表格不存在"/>;
  if(legacy.has(definition.code))return <AbnormalCostTable resource={definition.code as 'abnormal-cost-orders'} initialId={id}/>;
  return <AbnormalExpenseBasicTable key={definition.code} resource={definition.code as keyof typeof abnormalExpenseNewBasicFields} initialId={id}/>;
}
export function AbnormalExpenseBasicTable({resource,initialId}:{resource:keyof typeof abnormalExpenseNewBasicFields;initialId?:string}){
  const {message,modal}=App.useApp(),[query,setQuery]=useState(blankPlatformQuery),[form]=Form.useForm();
  const [editing,setEditing]=useState<Row|null|undefined>(),[mode,setMode]=useState<'create'|'view'|'edit'>('view'),[saving,setSaving]=useState(false),[opening,setOpening]=useState(false);
  const [preview,setPreview]=useState<Row|null>(null),[importing,setImporting]=useState(false),dirty=useRef(new Set<string>()),key=useRef(crypto.randomUUID());
  const fields=abnormalExpenseNewBasicFields[resource],read=hasResourcePermission(resource,'read'),create=hasResourcePermission(resource,'create');
  const references=useQuery({queryKey:['abnormal-workflow-roles','reference-options'],queryFn:()=>api<{users:Row[];departments:Row[]}>('/abnormal-expense/extra-logistics/configuration-options'),enabled:resource==='abnormal-workflow-roles'});
  const rows=useQuery({queryKey:platformRowsKey(resource,query),queryFn:()=>api<PlatformTablePage<Row>>(platformRowsUrl(resource,query)),enabled:read});
  const initial=useQuery({queryKey:[resource,'linked-record',initialId],queryFn:()=>api<Row>(`/abnormal-expense/basics/${resource}/${initialId}`),enabled:read&&Boolean(initialId),refetchOnMount:'always'});
  useEffect(()=>{if(initial.data){form.resetFields();form.setFieldsValue(initial.data);dirty.current.clear();setMode('view');setEditing(initial.data);}},[initial.data,form]);
  const canWrite=(field:TablePermissionFieldDefinition,creating=mode==='create')=>Boolean(field.editable&&(hasFieldPermission(resource,field.key,'update')&&(creating||hasFieldPermission(resource,field.key,'read'))||creating&&(hasFieldPermission(resource,field.key,'read')||!read)));
  const begin=async(record:Row|null,next:'create'|'view'|'edit')=>{
    if(opening)return;setOpening(true);
    try{if(resource==='abnormal-workflow-roles'){const lookup=await references.refetch();if(lookup.error)throw lookup.error;}const fresh=record?await api<Row>(`/abnormal-expense/basics/${resource}/${record.id}`):null;
      form.resetFields();form.setFieldsValue(fresh??{is_enabled:true,sort_order:0,split_mode:'PERCENT',shares:[]});dirty.current.clear();key.current=crypto.randomUUID();setMode(next);setEditing(fresh);
    }catch(error){message.error(errorText(error));}finally{setOpening(false);}
  };
  const close=()=>{
    const finish=()=>{setEditing(undefined);dirty.current.clear();form.resetFields();};
    if(mode!=='view'&&dirty.current.size)modal.confirm({title:'放弃尚未保存的修改？',okText:'放弃修改',cancelText:'继续填写',onOk:finish});else finish();
  };
  const save=async()=>{
    try{const values=await form.validateFields(),body:Record<string,unknown>={};
      for(const field of fields)if(canWrite(field)&&(mode==='create'&&values[field.key]!==undefined||dirty.current.has(field.key)))body[field.key]=values[field.key]??null;
      if(editing)body.expectedVersion=editing.version;setSaving(true);
      await api(`/abnormal-expense/basics/${resource}${editing?'/'+editing.id:''}`,{method:editing?'PATCH':'POST',headers:{'Idempotency-Key':key.current},body:JSON.stringify(body)});
      dirty.current.clear();setEditing(undefined);form.resetFields();await rows.refetch();message.success('已保存');
    }catch(error){if(!(error&&typeof error==='object'&&'errorFields' in error))message.error(errorText(error));}finally{setSaving(false);}
  };
  const template=async(templateMode:string)=>{
    const params=new URLSearchParams({mode:templateMode,search:query.search,...(query.filterGroup?{filterGroup:JSON.stringify(query.filterGroup)}:{}),...(query.sortField?{sortField:query.sortField,sortOrder:query.sortOrder??'asc'}:{})});
    try{await download(`/abnormal-expense/basics/${resource}/template?${params}`);}catch(error){message.error(errorText(error));}
  };
  const upload=async(file:File)=>{
    setImporting(true);try{const body=new FormData();body.append('file',file);setPreview(await api<Row>(`/abnormal-expense/basics/${resource}/import-preview`,{method:'POST',body}));}catch(error){message.error(errorText(error));}finally{setImporting(false);}return false;
  };
  const input=(field:TablePermissionFieldDefinition)=>field.type==='member'?<Select mode={field.multiple?'multiple':undefined} aria-label={field.label} showSearch optionFilterProp="label" loading={references.isLoading} options={references.data?.users.map(user=>({value:user.id,label:`${user.name}（${user.username}）`,disabled:!user.enabled}))}/>:field.type==='department'?<Select aria-label={field.label} allowClear showSearch optionFilterProp="label" loading={references.isLoading} options={references.data?.departments.map(unit=>({value:unit.id,label:unit.pathLabel,disabled:!unit.enabled}))}/>:field.type==='date'?<Input type="date" aria-label={field.label}/>:field.key==='shares'?<Form.List name="shares">{(items,{add,remove})=><div className="expense-basic-shares">{items.map(item=><Space key={item.key} align="start" wrap>
    <Form.Item name={[item.name,'role']} rules={[{required:true,message:'请选择部门角色'}]}><Select aria-label="部门角色" options={abnormalDepartmentRoleOptions} style={{width:220}}/></Form.Item>
    <Form.Item name={[item.name,'ratio']}><InputNumber<string> aria-label="参考比例" stringMode precision={1} min="0" max="100" suffix="%" placeholder="均摊时留空"/></Form.Item>
    <Button danger aria-label={`移除部门角色第${item.name+1}行`} icon={<DeleteOutlined/>} onClick={()=>modal.confirm({title:'移除此部门角色？',onOk:()=>{remove(item.name);dirty.current.add('shares');}})}/>
  </Space>)}<Button icon={<PlusOutlined/>} onClick={()=>{add({ratio:null});dirty.current.add('shares');}}>添加部门角色</Button></div>}</Form.List>:field.type==='boolean'?<Switch/>:field.options?<Select allowClear options={field.options} showSearch optionFilterProp="label"/>:field.type==='number'?<InputNumber<string> style={{width:'100%'}} stringMode={field.format!=='integer'} min="0" precision={field.format==='integer'?0:field.format==='percentage'?1:2} max={field.format==='percentage'?'100':undefined} suffix={field.format==='percentage'?'%':undefined}/>:['conditions','policy_description','adjustment_rule','limit_rule','required_evidence','principle','remark'].includes(field.key)?<Input.TextArea autoSize={{minRows:3,maxRows:8}} maxLength={['conditions','policy_description'].includes(field.key)?10000:4000}/>:<Input maxLength={4000}/>;
  if(!read&&!create)return <Alert type="error" message="没有此表的访问权限"/>;
  return <>
    {(rows.error||initial.error)&&<Alert type="error" message={errorText(rows.error??initial.error)}/>}{references.error&&<Alert type="error" message={errorText(references.error)}/>}
    <KdosDataTable<Row> resource={resource} rowKey="id" filterFields={tablePermissionFieldsFor(resource)} columns={fields.map(field=>({key:field.key,dataIndex:field.key,title:field.label,width:field.key==='shares'?360:200,align:'center',render:value=>display(field,value)}))} dataSource={rows.data?.rows??[]} loading={rows.isLoading||opening} scroll={{x:'max-content'}} serverData={{total:rows.data?.total??0,onQueryChange:setQuery}}
      toolbar={<Space wrap>{read&&resource==='abnormal-department-responsibility-rules'&&canViewDutyFiles()&&<DutyFiles/>}{create&&<Button type="primary" icon={<PlusOutlined/>} onClick={()=>void begin(null,'create')}>新增</Button>}{['read','create','import'].some(action=>hasResourcePermission(resource,action))&&<Dropdown menu={{items:[{key:'CREATE',label:'新增数据模板'},{key:'UPDATE',label:'更新已有数据模板',disabled:!['read','export','update'].every(action=>hasResourcePermission(resource,action))}],onClick:({key:templateMode})=>void template(templateMode)}}><Button>下载导入模板</Button></Dropdown>}{hasResourcePermission(resource,'import')&&<Upload accept=".xlsx" showUploadList={false} beforeUpload={upload}><Button loading={importing}>导入</Button></Upload>}</Space>}
      rowActions={row=>row.canUpdate&&<Button size="small" onClick={()=>void begin(row,'edit')}>编辑</Button>} onRecordDoubleClick={row=>void begin(row,'view')}
      deleteAction={hasResourcePermission(resource,'delete')?{permitted:true,canDelete:row=>row.canDelete===true,onDelete:async selected=>{const result=await deleteTableRowsSequentially(selected,row=>row.id,row=>api(`/abnormal-expense/basics/${resource}/${row.id}?expectedVersion=${row.version}`,{method:'DELETE',headers:{'Idempotency-Key':crypto.randomUUID()}}));await rows.refetch();return result;}}:undefined}/>
    <Modal centered className="expense-basic-modal" width={1200} forceRender open={editing!==undefined} maskClosable={false} title={`${mode==='create'?'新增':mode==='edit'?'编辑':'查看'}${[...abnormalExpenseBasicResources,...abnormalExpenseConfigurationResources].find(d=>d.code===resource)?.label??''}`} onCancel={close} footer={<Space><Button onClick={close}>{mode==='view'?'关闭':'取消'}</Button>{mode!=='view'&&<Button type="primary" loading={saving} onClick={()=>void save()}>保存</Button>}</Space>}>
      <Form form={form} layout="vertical" onValuesChange={changed=>Object.keys(changed).forEach(field=>dirty.current.add(field))}><div className="expense-basic-grid">{fields.filter(field=>mode==='create'?canWrite(field):Object.hasOwn(editing??{},field.key)).map(field=>{
        const editable=mode!=='view'&&canWrite(field),wide=['shares','conditions','policy_description','adjustment_rule','limit_rule','required_evidence','principle'].includes(field.key);
        return <div key={field.key} className={wide?'expense-basic-wide':undefined}>{field.key==='shares'&&editable?<Form.Item label={field.label} required>{input(field)}</Form.Item>:<Form.Item name={editable?field.key:undefined} label={field.label} valuePropName={field.type==='boolean'?'checked':'value'} rules={editable?[{required:field.required,message:`请填写${field.label}`}]:[]}>
          {editable?input(field):<Typography.Text>{display(field,editing?.[field.key])}</Typography.Text>}
        </Form.Item>}</div>;
      })}</div></Form>
    </Modal>
    <Modal open={preview!==null} title="导入预览" onCancel={()=>setPreview(null)} confirmLoading={importing} okText="确认导入" okButtonProps={{disabled:!preview?.previewId||Boolean(preview?.errors?.length)}} onOk={()=>{
      setImporting(true);void api(`/abnormal-expense/basics/${resource}/import-confirm`,{method:'POST',body:JSON.stringify({previewId:preview?.previewId})}).then(async()=>{setPreview(null);await rows.refetch();message.success('导入完成');}).catch(error=>message.error(errorText(error))).finally(()=>setImporting(false));
    }}><Typography.Paragraph>共 {preview?.total??0} 行；确认时将重新核验权限、版本及业务规则。</Typography.Paragraph>{preview?.errors?.map((error:{row:number;reason:string},index:number)=><Alert key={index} type="error" message={`第${error.row}行：${error.reason}`}/>)}</Modal>
  </>;
}

function canViewDutyFiles(){
  try{
    const session=JSON.parse(localStorage.getItem('sessionUser')??'{}');
    return session.isSystemAdmin===true||session.permissions?.includes('*')||session.moduleAdminCodes?.includes('abnormal-expense');
  }catch{return false;}
}
function DutyFiles(){
  const [open,setOpen]=useState(false),[filter,setFilter]=useState('');
  const files=useQuery({queryKey:['expense-duty-files'],queryFn:()=>api<{id:string;name:string}[]>('/abnormal-expense/classified/duty-files'),enabled:open,retry:false,gcTime:0});
  return <><Button onClick={()=>setOpen(true)}>部门与岗位职能</Button>
    <Modal title="部门与岗位职能" open={open} footer={null} onCancel={()=>{setFilter('');setOpen(false);}} width={760}>
      <Input allowClear value={filter} onChange={e=>setFilter(e.target.value)} placeholder="按文件名筛选"/>
      {files.error?<Alert type="error" message={files.error.message}/>:<Table rowKey="id" size="small" loading={files.isLoading}
        dataSource={files.data?.filter(f=>f.name.includes(filter.trim()))} columns={[{title:'文件名',dataIndex:'name'}]}
        pagination={{pageSize:10,showSizeChanger:false,showTotal:n=>'共 '+n+' 份'}}/>}
    </Modal></>;
}
