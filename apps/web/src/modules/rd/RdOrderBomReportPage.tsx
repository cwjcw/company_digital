import { useMemo, useRef, useState } from 'react';
import { Alert, Button, DatePicker, Form, Modal, Segmented, Select, Space, Tabs, Tag, Upload, message } from 'antd';
import { DownloadOutlined, EditOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { rdOrderBomDetailColumns, rdOrderBomOrderColumns, rdOrderBomDivisionColumns, tablePermissionFieldsFor } from '@kdos/contracts';
import { api, ApiError } from '../../api';
import { hasFieldPermission, hasResourcePermission, KdosDataTable, type KdosDataColumn, type KdosTableSelection } from '../../shared/KdosDataTable';
import { blankPlatformQuery, type PlatformTablePage, type PlatformTableQuery } from '../../shared/platform-table';
import { rdOrderBomReportResource } from '@kdos/contracts';
import { formatRdBomDate } from './rd-bom-report-display';

type ReportRow = Record<string, unknown> & { id: string; version?:number; divisionId: string | null; orderNumber: string; itemCode?:string; bomStatus?: string | null; rdExpectedDate?:string|null; canEditExpectedDate?: boolean };
const tabs = [
  { key: 'detail', label: '订单BOM明细', preference: 'rd-bom-detail' },
  { key: 'orders', label: '订单BOM汇总', preference: 'rd-bom-orders' },
  { key: 'divisions', label: '事业部BOM统计', preference: 'rd-bom-divisions' }
] as const;
type View = typeof tabs[number]['key'];
type DetailView = 'all' | 'completed' | 'in-hand';
const detailKeys: string[] = rdOrderBomDetailColumns.map(([key])=>key);
const orderKeys: string[] = rdOrderBomOrderColumns.map(([key])=>key);
const divisionKeys: string[] = rdOrderBomDivisionColumns.map(([key])=>key);
const labels: Record<string,string> = { ...Object.fromEntries([...rdOrderBomDetailColumns,...rdOrderBomOrderColumns,...rdOrderBomDivisionColumns]), divisionId:'承接事业部',orderNumber:'订单号',itemCode:'品号',itemName:'品名',orderDate:'下单日期',customerDueDate:'客户交期',bomStatus:'BOM状态',bomApprovalDate:'BOM审核日期',bomWaitingDays:'BOM等待天数',currentWaitingDays:'当前等待天数',itemCount:'品号总数',existingBomItemCount:'有BOM品号数',missingBomItemCount:'无BOM品号数',unmatchedBomItemCount:'未核验品号数',completionRate:'BOM完成率',orderBomStatus:'订单BOM完成情况',orderCount:'订单数量',averageBomWaitingDays:'平均BOM等待天数' };
const dateKeys = new Set(['allocationDate','orderDate','rdExpectedDate','customerDueDate','bomApprovalDate']);
const numberKeys = new Set(['bomWaitingDays','currentWaitingDays','itemCount','unmatchedBomItemCount','existingBomItemCount','missingBomItemCount','completionRate','initialBomCompletionRate','orderCount','averageBomWaitingDays']);
const percentKeys = new Set(['completionRate','initialBomCompletionRate']);
function columns(view: View): KdosDataColumn<ReportRow>[] {
  const keys = view === 'detail' ? detailKeys : view === 'orders' ? orderKeys : divisionKeys;
  return keys.map(key => ({ key, dataIndex: key, title: labels[key], align: 'center' as const, width: key === 'orderNumber' ? 160 : key === 'itemName' ? 200 : 135,
    ...(dateKeys.has(key) ? { render: (value: unknown) => formatRdBomDate(value) } : {}),
    ...(numberKeys.has(key) ? { render: (value: unknown) => value == null || value === '' ? '—' : percentKeys.has(key) ? `${value}%` : value } : {}),
    ...(key === 'bomStatus' || key === 'initialBomStatus' ? { render: (_value: unknown, row: ReportRow) => {
      const value = row[key];
      if (key==='initialBomStatus' && value==null) return '';
      const yes = value === 'Y' || value === 'HAS_BOM';
      return <Tag color={yes ? 'green' : 'red'}>{yes ? 'Y' : 'N'}</Tag>;
    } } : {})
  }));
}
function viewUrl(query: PlatformTableQuery, view: View, detailView: DetailView) {
  const params = new URLSearchParams({ resource: rdOrderBomReportResource, page: String(query.page), pageSize: String(query.pageSize), context: JSON.stringify(view === 'detail' ? {view, detailView} : {view}) });
  if (query.search.trim()) params.set('search', query.search.trim());
  if (query.filterGroup && (query.filterGroup.rules.length || query.filterGroup.groups?.length)) params.set('filterGroup', JSON.stringify(query.filterGroup));
  if (query.sortField) params.set('sortField', query.sortField);
  if (query.sortOrder) params.set('sortOrder', query.sortOrder);
  return `/table-filters/rows?${params}`;
}
function ReportTable({ view, detailView }: { view: View; detailView: DetailView }) {
  const [query, setQuery] = useState(blankPlatformQuery());
  const [editing, setEditing] = useState<ReportRow | null>(null);
  const [form] = Form.useForm<{ expectedDate: Dayjs | null }>();
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [batchSelection,setBatchSelection]=useState<KdosTableSelection<ReportRow>|null>(null);
  const [batchForm]=Form.useForm<{date:Dayjs|null;field:string}>();const [batchClear,setBatchClear]=useState(false);const [batchSaving,setBatchSaving]=useState(false);const [batchDateSelected,setBatchDateSelected]=useState(false);
  const [importing,setImporting]=useState(false);const [importPreview,setImportPreview]=useState<any>(null);const confirmImportLock=useRef(false);
  const queryClient = useQueryClient();
  const context = view === 'detail' ? {view, detailView} : {view};
  const url = viewUrl(query, view, detailView);
  const result = useQuery({ queryKey: [rdOrderBomReportResource, view, url], queryFn: ({ signal }) => api<PlatformTablePage<ReportRow> & { syncWarning?: string | null }>(url,{signal}), staleTime:30_000, refetchOnMount:'always', retry:1 });
  const fields = useMemo(() => tablePermissionFieldsFor(rdOrderBomReportResource), []);
  const error = result.error instanceof ApiError ? result.error.message : result.error instanceof Error ? result.error.message : '请检查服务连接后重试';
  const canEditExpectedDate = view === 'detail' && hasResourcePermission(rdOrderBomReportResource,'update') && hasFieldPermission(rdOrderBomReportResource,'rdExpectedDate','update');
  const openExpectedDateEditor = async (row:ReportRow) => {
    setLoadingEdit(true);
    try {
      const detail=await api<{rdExpectedDate:string|null;version:number}>(`/rd/reports/order-bom/${encodeURIComponent(row.id)}/rd-expected-date`);
      setEditing({...row,rdExpectedDate:detail.rdExpectedDate??null,version:detail.version});
    } catch (cause) { message.error(cause instanceof Error?cause.message:'读取研发预计日期失败'); }
    finally { setLoadingEdit(false); }
  };
  const saveExpectedDate = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const values=await form.validateFields();
      await api(`/rd/reports/order-bom/${encodeURIComponent(editing.id)}/rd-expected-date`, { method:'PATCH', body:JSON.stringify({expectedVersion:editing.version,rdExpectedDate:values.expectedDate?.format('YYYY-MM-DD')??null}) });
      await queryClient.invalidateQueries({queryKey:[rdOrderBomReportResource]});
      message.success('研发预计日期已保存');setEditing(null);
    } catch (cause) { message.error(cause instanceof Error ? cause.message : '保存研发预计日期失败'); }
    finally { setSaving(false); }
  };
  const downloadTemplate=async(selection:KdosTableSelection<ReportRow>)=>{
    try{const selectedIds=selection.selectedRowKeys.map(String);const blob=await api<Blob>('/rd/reports/order-bom/maintenance/template',{method:'POST',body:JSON.stringify({...selection.query,selectedIds:selectedIds.length?selectedIds:undefined})});
      if(!blob)throw new Error('模板下载失败');const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='rd-order-bom-update-template.xlsx';link.click();URL.revokeObjectURL(url);message.success('更新模板已下载');
    }catch(error){message.error(error instanceof Error?error.message:'更新模板下载失败');}
  };
  const previewImport=async(file:File,selection:KdosTableSelection<ReportRow>)=>{
    setImporting(true);try{const body=new FormData();body.append('file',file);body.append('context',JSON.stringify(selection.query.context??context));body.append('search',selection.query.search);body.append('filterGroup',JSON.stringify(selection.query.filterGroup));
      setImportPreview(await api('/rd/reports/order-bom/maintenance/import-preview',{method:'POST',body}));
    }catch(error){message.error(error instanceof Error?error.message:'Excel预览失败');}finally{setImporting(false);}return false;
  };
  const confirmImport=async()=>{if(importing||confirmImportLock.current||!importPreview?.previewId)return;confirmImportLock.current=true;setImporting(true);try{
    const result=await api<{created:number;updated:number;unchanged:number;total:number}>('/rd/reports/order-bom/maintenance/import-confirm',{method:'POST',body:JSON.stringify({previewId:importPreview.previewId})});
    message.success(`更新完成：修改${result.updated}条，无变化${result.unchanged}条`);setImportPreview(null);await queryClient.invalidateQueries({queryKey:[rdOrderBomReportResource]});
  }catch(error){message.error(error instanceof Error?error.message:'确认写入失败');}finally{confirmImportLock.current=false;setImporting(false);}};
  const saveBatch=async()=>{if(!batchSelection)return;const selected=batchSelection.selectedRows;if(!selected.length||selected.length>50000||selected.some(row=>!row.version))return;
    let value:string|null|undefined;try{if(!batchClear){const values=await batchForm.validateFields();if(values.field!=='rdExpectedDate')return;value=values.date?.format('YYYY-MM-DD');}else value=null;}catch{return;}if(!batchClear&&!value){message.error('请选择日期，清空日期请使用“显式清空”');return;}
    setBatchSaving(true);try{const result=await api<{succeeded:number;unchanged:number;failed:number;items:Array<{id:string;success:boolean;reason?:string}>}>('/rd/reports/order-bom/maintenance/batch',{method:'PATCH',body:JSON.stringify({records:selected.map(row=>({id:row.id,expectedVersion:row.version})),rdExpectedDate:value,idempotencyKey:crypto.randomUUID()})});
      await queryClient.invalidateQueries({queryKey:[rdOrderBomReportResource]});
      if(result.failed){Modal.warning({title:`批量修改完成：成功 ${result.succeeded} 条，无变化 ${result.unchanged} 条，失败 ${result.failed} 条`,content:<div>{result.items.filter(item=>!item.success).slice(0,50).map(item=>{const row=selected.find(entry=>entry.id===item.id);return <div key={item.id}>{row?`${row.orderNumber} / ${row.itemCode??''}`:'选中记录'}：{item.reason}</div>;})}</div>});
      }else message.success(`批量修改完成：成功${result.succeeded}条，无变化${result.unchanged}条`);
      if(!result.failed){batchSelection.clearSelection();setBatchSelection(null);batchForm.resetFields();setBatchClear(false);}
    }catch(error){message.error(error instanceof Error?error.message:'批量修改失败');}finally{setBatchSaving(false);}
  };
  return <>
    {result.error && <Alert type="error" showIcon message="订单BOM报表加载失败" description={error} closable />}
    {result.data?.syncWarning && <Alert type="warning" showIcon message="BOM来源同步状态异常或过期" description={result.data.syncWarning} closable />}
    <KdosDataTable<ReportRow> resource={rdOrderBomReportResource} viewKey={tabs.find(tab=>tab.key===view)!.preference} systemFields={false} editable={canEditExpectedDate}
      columns={columns(view)} dataSource={result.data?.rows ?? []} loading={result.isPending} printContext={context} quickSearch className="rd-bom-report-table"
      toolbarActions={view==='detail'&&(hasResourcePermission(rdOrderBomReportResource,'import')||hasResourcePermission(rdOrderBomReportResource,'batch_update'))?selection=><Space>
        {hasResourcePermission(rdOrderBomReportResource,'import')&&hasResourcePermission(rdOrderBomReportResource,'batch_update')&&canEditExpectedDate&&<Button icon={<DownloadOutlined/>} onClick={()=>void downloadTemplate(selection)}>下载导入模板</Button>}
        {hasResourcePermission(rdOrderBomReportResource,'import')&&hasResourcePermission(rdOrderBomReportResource,'batch_update')&&canEditExpectedDate&&<Upload accept=".xlsx" maxCount={1} showUploadList={false} beforeUpload={file=>previewImport(file,selection)}><Button icon={<UploadOutlined/>} loading={importing}>导入</Button></Upload>}
      </Space>:undefined}
      selectionActions={view==='detail'?selection=><Button type="primary" disabled={!selection.editing||!hasResourcePermission(rdOrderBomReportResource,'batch_update')||selection.selectedRows.length!==selection.selectedRowKeys.length||!selection.selectedRows.some(row=>row.canEditExpectedDate)||selection.selectedRows.some(row=>row.canEditExpectedDate&&!row.version)||selection.selectedRowKeys.length>50000}
        onClick={()=>{const eligible=selection.selectedRows.filter(row=>row.canEditExpectedDate);const excluded=selection.selectedRows.length-eligible.length;if(excluded)message.info(`已排除 ${excluded} 条超出可修改数据范围的记录`);batchForm.resetFields();batchForm.setFieldValue('field','rdExpectedDate');setBatchDateSelected(false);setBatchClear(false);setBatchSelection({...selection,selectedRows:eligible,selectedRowKeys:eligible.map(row=>row.id)});}}>批量修改</Button>:undefined}
      rowActions={canEditExpectedDate ? row => (row as ReportRow).canEditExpectedDate && <Button size="small" aria-label="编辑" icon={<EditOutlined />} loading={loadingEdit} onClick={()=>void openExpectedDateEditor(row as ReportRow)}>编辑</Button> : undefined}
      searchPlaceholder={view === 'detail' ? '搜索订单号、品号或品名' : view === 'orders' ? '搜索订单号' : '搜索事业部'} filterFields={fields.filter(field=>view === 'detail' ? detailKeys.includes(field.key) : view === 'orders' ? orderKeys.includes(field.key) : divisionKeys.includes(field.key))}
      serverData={{ total:result.data?.total ?? 0, resetKey:JSON.stringify(context), onQueryChange:setQuery }} scroll={{ x:'max-content' }} />
    <Modal title="编辑研发预计日期" open={editing!==null} onCancel={()=>setEditing(null)} onOk={()=>void saveExpectedDate()} confirmLoading={saving} okText="保存" cancelText="取消" destroyOnHidden>
      <Form form={form} layout="vertical" preserve={false} initialValues={{expectedDate:editing?.rdExpectedDate?dayjs(editing.rdExpectedDate):null}}>
        <Form.Item name="expectedDate" label="研发预计日期">
          <DatePicker aria-label="研发预计日期" format="YYYY-MM-DD" allowClear style={{width:'100%'}} />
        </Form.Item>
        <Button type="link" onClick={()=>form.setFieldValue('expectedDate',null)}>清空日期</Button>
      </Form>
    </Modal>
    <Modal title={<Space><span>批量修改</span><Tag>本次操作将修改 {batchSelection?.selectedRowKeys.length??0} 条数据</Tag></Space>} open={Boolean(batchSelection)} onCancel={()=>{if(!batchSaving)setBatchSelection(null);}} onOk={()=>void saveBatch()} okText="确定" cancelText="取消" confirmLoading={batchSaving} okButtonProps={{disabled:!batchSelection?.selectedRows.length||batchSelection.selectedRows.length>50000||(!batchClear&&!batchDateSelected)}} width={560} destroyOnHidden
      footer={(_,buttons)=><div style={{display:'flex',justifyContent:'space-between',width:'100%'}}><Button type="link" href={`/audit?resource=${encodeURIComponent(rdOrderBomReportResource)}&action=rd.order-bom.expected-date.batch-updated`}>查看修改记录</Button><Space><buttons.CancelBtn/><buttons.OkBtn/></Space></div>}>
      <Alert type="info" showIcon message="单次最多修改50000条数据。图片、附件、定位、手写签名、选择数据、查询、分割线、文字识别、按钮字段不支持批量修改。" style={{marginBottom:16}}/>
      <Form form={batchForm} layout="vertical" onValuesChange={(_,values)=>setBatchDateSelected(Boolean(values.date))}><Form.Item label="请选择需要修改的字段" name="field" rules={[{required:true}]}><Select options={[{value:'rdExpectedDate',label:'研发预计日期'}]}/></Form.Item><Form.Item label="修改为" name="date" rules={[{required:!batchClear,message:'请选择日期或显式清空'}]}><DatePicker disabled={batchClear} format="YYYY-MM-DD" style={{width:'100%'}}/></Form.Item></Form>
      <Button type="link" onClick={()=>{setBatchClear(value=>!value);batchForm.setFieldValue('date',null);setBatchDateSelected(false);}}>{batchClear?'改为统一设置日期':'显式清空日期'}</Button>
    </Modal>
    <Modal title="导入预览" open={Boolean(importPreview)} onCancel={()=>{if(!importing)setImportPreview(null);}} onOk={()=>void confirmImport()} okText="确认写入" cancelText="取消" confirmLoading={importing} okButtonProps={{disabled:!importPreview?.previewId||Boolean(importPreview?.errors?.length)}} width={760} destroyOnHidden>
      {importPreview&&<><p>上传记录数 {importPreview.total}，成功匹配 {importPreview.matchedCount}，有变化 {importPreview.counts.updated}，无变化 {importPreview.counts.unchanged}，失败 {importPreview.counts.errors}，版本冲突 {importPreview.counts.conflicts}。</p>
        {importPreview.errors?.length>0&&<Alert type="error" showIcon message="存在失败记录，修正文件后重新上传" description={<div style={{maxHeight:140,overflow:'auto'}}>{importPreview.errors.slice(0,50).map((error:any)=><div key={`${error.row}-${error.reason}`}>第{error.row}行：{error.reason}</div>)}</div>}/>}
        <div style={{maxHeight:300,overflow:'auto'}}>{importPreview.rows?.map((row:any)=><div key={`${row.row}-${row.id}`}>第{row.row}行：研发预计日期 {row.before??'空'} → {row.after??'空'}（{row.classification==='ERROR'?row.error:row.classification==='UNCHANGED'?'无变化':'待更新'}）</div>)}</div>
        <p>预览阶段不写入数据；确认后重新校验权限、范围及记录版本。</p></>}
    </Modal>
  </>;
}
export function RdOrderBomReportPage() {
  const [view,setView] = useState<View>('detail');
  const [detailView,setDetailView] = useState<DetailView>('all');
  if (!hasResourcePermission(rdOrderBomReportResource,'read')) return <Alert type="error" message="当前权限组没有订单BOM报表查看权限" />;
  return <div className="rd-order-bom-report">
    <Tabs activeKey={view} onChange={key=>setView(key as View)} items={tabs.map(tab=>({key:tab.key,label:tab.label}))} />
    {view === 'detail' && <Segmented aria-label="订单BOM明细视图" style={{marginBottom:12}} value={detailView} options={[{label:'全部',value:'all'},{label:'已完成',value:'completed'},{label:'在手',value:'in-hand'}]} onChange={value=>setDetailView(value as DetailView)} />}
    <ReportTable key={view === 'detail' ? `${view}:${detailView}` : view} view={view} detailView={detailView} />
  </div>;
}
