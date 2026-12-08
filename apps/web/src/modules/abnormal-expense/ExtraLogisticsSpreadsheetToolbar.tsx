import { useState } from 'react';
import { App, Button, Dropdown, Modal, Space, Table, Typography, Upload } from 'antd';
import { api } from '../../api';
import { hasResourcePermission } from '../../shared/KdosDataTable';
import type { PlatformTableQuery } from '../../shared/platform-table';
const base='/abnormal-expense/extra-logistics',resource='extra-logistics-expenses';
type Preview={previewId?:string;total:number;errors:Array<{row:number;reason:string}>};
const errorText=(error:unknown)=>error instanceof Error?error.message:'操作失败，请稍后重试';
export function ExtraLogisticsSpreadsheetToolbar({query,onImported}:{query:PlatformTableQuery;onImported:()=>Promise<unknown>}){
  const {message}=App.useApp(),[preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false);
  const download=async(mode:string)=>{
    const params=new URLSearchParams({mode,search:query.search,...(query.filterGroup?{filterGroup:JSON.stringify(query.filterGroup)}:{}),...(query.sortField?{sortField:query.sortField,sortOrder:query.sortOrder??'asc'}:{})});
    try{const blob=await api<Blob>(`${base}/template?${params}`);if(!(blob instanceof Blob))throw new Error('模板下载失败');const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='extra_logistics_import_template.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),0);}catch(error){message.error(errorText(error));}
  };
  const upload=async(file:File)=>{setBusy(true);try{const body=new FormData();body.append('file',file);setPreview(await api<Preview>(`${base}/import-preview`,{method:'POST',body}));}catch(error){message.error(errorText(error));}finally{setBusy(false);}return false;};
  const confirm=async()=>{setBusy(true);try{await api(`${base}/import-confirm`,{method:'POST',body:JSON.stringify({previewId:preview?.previewId})});setPreview(null);await onImported();message.success('导入完成');}catch(error){message.error(errorText(error));}finally{setBusy(false);}};
  return <><Space wrap>{['read','create','import'].some(action=>hasResourcePermission(resource,action))&&<Dropdown trigger={['click']} menu={{items:[{key:'CREATE',label:'新增数据模板'},{key:'UPDATE',label:'更新已有数据模板',disabled:!['read','export','update'].every(action=>hasResourcePermission(resource,action))}],onClick:({key})=>void download(key)}}><Button>下载导入模板</Button></Dropdown>}{hasResourcePermission(resource,'import')&&<Upload accept=".xlsx" showUploadList={false} beforeUpload={upload}><Button loading={busy}>导入</Button></Upload>}</Space>
    <Modal centered open={preview!==null} title="导入预览" onCancel={()=>setPreview(null)} confirmLoading={busy} okText="确认导入" okButtonProps={{disabled:!preview?.previewId||Boolean(preview.errors.length)}} onOk={()=>void confirm()}>
      <Typography.Paragraph>共{preview?.total??0}行。确认后保存原始信息草稿，按正式流程提交后才进行AI判责及人工审批。</Typography.Paragraph>
      <Table rowKey="key" dataSource={(preview?.errors??[]).map((error,index)=>({...error,key:`${error.row}:${index}`}))} columns={[{title:'行号',dataIndex:'row'},{title:'校验问题',dataIndex:'reason'}]} size="small" pagination={false}/>
    </Modal>
  </>;
}
