import { useMemo, useRef, useState } from 'react';
import { Alert, Button, DatePicker, Form, Modal, Segmented, Select, Space, Tabs, Tag, Upload, message } from 'antd';
import { DownloadOutlined, EditOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { rdOrderBomDetailColumns, rdOrderBomOrderColumns, rdOrderBomDivisionColumns, tablePermissionFieldsFor } from '@kdos/contracts';
import { api, ApiError } from '../../api';
import { hasFieldPermission, hasResourcePermission, KdosDataTable, useKdosTableEditMode, type KdosDataColumn, type KdosTableSelection } from '../../shared/KdosDataTable';
import { blankPlatformQuery, type PlatformTablePage, type PlatformTableQuery } from '../../shared/platform-table';
import { rdOrderBomReportResource } from '@kdos/contracts';
import { formatRdBomDate } from './rd-bom-report-display';

type ReportRow = Record<string, unknown> & { id: string; version?:number; rdExpectedDateVersion?:number; pmcRequiredDateVersion?:number; divisionId: string | null; orderNumber: string; itemCode?:string; bomStatus?: string | null; rdExpectedDate?:string|null; pmcRequiredDate?:string|null; canEditExpectedDate?: boolean; canEditPmcRequiredDate?:boolean };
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
const dateKeys = new Set(['allocationDate','orderDate','pmcRequiredDate','rdExpectedDate','customerDueDate','bomApprovalDate']);
const numberKeys = new Set(['bomWaitingDays','currentWaitingDays','itemCount','unmatchedBomItemCount','existingBomItemCount','missingBomItemCount','completionRate','initialBomCompletionRate','orderCount','averageBomWaitingDays']);
const percentKeys = new Set(['completionRate','initialBomCompletionRate']);
function InlineDateCell({row,field,onSave,allowed}:{row:ReportRow;field:'pmcRequiredDate'|'rdExpectedDate';onSave:(row:ReportRow,field:'pmcRequiredDate'|'rdExpectedDate',value:string|null)=>Promise<void>;allowed:boolean}) {
  const mode=useKdosTableEditMode();
  const canEdit=allowed&&(field==='pmcRequiredDate'?row.canEditPmcRequiredDate:row.canEditExpectedDate);
  const current=row[field];
  if(!mode.editing||!mode.canEdit||!canEdit)return <>{formatRdBomDate(current)||'—'}</>;
  return <DatePicker aria-label={labels[field]} format="YYYY-MM-DD" allowClear value={current?dayjs(String(current)):null}
    onChange={value=>void onSave(row,field,value?.format('YYYY-MM-DD')??null)} style={{width:140}} />;
}
function columns(view: View, onSave:(row:ReportRow,field:'pmcRequiredDate'|'rdExpectedDate',value:string|null)=>Promise<void>, editable:{pmc:boolean;rd:boolean}): KdosDataColumn<ReportRow>[] {
  const keys = view === 'detail' ? detailKeys : view === 'orders' ? orderKeys : divisionKeys;
  return keys.map(key => ({ key, dataIndex: key, title: labels[key], align: 'center' as const, width: key === 'orderNumber' ? 160 : key === 'itemName' ? 200 : 135,
    ...(key==='pmcRequiredDate'||key==='rdExpectedDate' ? {render:(value:unknown,row:ReportRow)=><InlineDateCell row={row} field={key} onSave={onSave} allowed={key==='pmcRequiredDate'?editable.pmc:editable.rd}/>} : dateKeys.has(key) ? { render: (value: unknown) => formatRdBomDate(value) } : {}),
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
  const [editingField,setEditingField]=useState<'rdExpectedDate'|'pmcRequiredDate'>('rdExpectedDate');
  const [form] = Form.useForm<{ expectedDate: Dayjs | null }>();
  const [saving, setSaving] = useState(false);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [batchSelection,setBatchSelection]=useState<KdosTableSelection<ReportRow>|null>(null);
  const [batchForm]=Form.useForm<{date:Dayjs|null;field:string}>();const [batchClear,setBatchClear]=useState(false);const [batchSaving,setBatchSaving]=useState(false);const [batchDateSelected,setBatchDateSelected]=useState(false);
  const [importing,setImporting]=useState(false);const [importPreview,setImportPreview]=useState<any>(null);const confirmImportLock=useRef(false);const templateLock=useRef(false);const [templateLoading,setTemplateLoading]=useState<'rdExpectedDate'|'pmcRequiredDate'|null>(null);
  const [maintenanceError, setMaintenanceError] = useState<{ title: string; reason: string } | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const context = view === 'detail' ? {view, detailView} : {view};
  const url = viewUrl(query, view, detailView);
  const result = useQuery({ queryKey: [rdOrderBomReportResource, view, url], queryFn: ({ signal }) => api<PlatformTablePage<ReportRow> & { syncWarning?: string | null }>(url,{signal}), staleTime:30_000, refetchOnMount:'always', retry:1 });
  const fields = useMemo(() => tablePermissionFieldsFor(rdOrderBomReportResource), []);
  const error = result.error instanceof ApiError ? result.error.message : result.error instanceof Error ? result.error.message : '请检查服务连接后重试';
  const canEditExpectedDate = view === 'detail' && hasResourcePermission(rdOrderBomReportResource,'update') && hasFieldPermission(rdOrderBomReportResource,'rdExpectedDate','update');
  const canEditPmcRequiredDate = view === 'detail' && hasResourcePermission(rdOrderBomReportResource,'update') && hasFieldPermission(rdOrderBomReportResource,'pmcRequiredDate','update');
  const saveInlineDate=async(row:ReportRow,field:'pmcRequiredDate'|'rdExpectedDate',value:string|null)=>{
    const version=field==='pmcRequiredDate'?row.pmcRequiredDateVersion:row.rdExpectedDateVersion??row.version;
    try{await api(`/rd/reports/order-bom/${encodeURIComponent(row.id)}/${field==='pmcRequiredDate'?'pmc-required-date':'rd-expected-date'}`,{method:'PATCH',body:JSON.stringify({expectedVersion:version,[field]:value})});await queryClient.invalidateQueries({queryKey:[rdOrderBomReportResource]});message.success(`${labels[field]}已保存`);}
    catch(error){message.error(error instanceof Error?error.message:`${labels[field]}保存失败`);await queryClient.invalidateQueries({queryKey:[rdOrderBomReportResource]});}
  };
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
      const field=editingField, fieldVersion=field==='rdExpectedDate'?(editing.rdExpectedDateVersion??editing.version):(editing.pmcRequiredDateVersion);
      await api(`/rd/reports/order-bom/${encodeURIComponent(editing.id)}/${field==='rdExpectedDate'?'rd-expected-date':'pmc-required-date'}`, { method:'PATCH', body:JSON.stringify({expectedVersion:fieldVersion,[field]:values.expectedDate?.format('YYYY-MM-DD')??null}) });
      await queryClient.invalidateQueries({queryKey:[rdOrderBomReportResource]});
      message.success(`${field==='rdExpectedDate'?'研发预计日期':'生管要求日期'}已保存`);setEditing(null);
    } catch (cause) { message.error(cause instanceof Error ? cause.message : '保存研发预计日期失败'); }
    finally { setSaving(false); }
  };
  const downloadTemplate = async (selection: KdosTableSelection<ReportRow>, fieldKey: 'rdExpectedDate' | 'pmcRequiredDate') => {
    if (templateLock.current || confirmImportLock.current) return;
    templateLock.current = true;
    setTemplateLoading(fieldKey);
    setMaintenanceError(null);
    try {
      const selectedIds = selection.selectedRowKeys.map(String);
      const blob = await api<Blob>('/rd/reports/order-bom/maintenance/template', {
        method: 'POST', body: JSON.stringify({ ...selection.query, fieldKey, selectedIds: selectedIds.length ? selectedIds : undefined }),
      });
      if (!blob) throw new Error('服务未返回模板文件');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fieldKey === 'pmcRequiredDate' ? 'pmc-order-bom-date-update-template.xlsx' : 'rd-order-bom-date-update-template.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      message.success(`${fieldKey === 'pmcRequiredDate' ? '生管' : '研发'}日期模板已下载`);
    } catch (error) {
      setMaintenanceError({ title: '日期模板下载失败', reason: error instanceof Error ? error.message : '请稍后重试' });
    } finally {
      templateLock.current = false;
      setTemplateLoading(null);
    }
  };

  const previewImport = async (file: File, selection: KdosTableSelection<ReportRow>) => {
    if (confirmImportLock.current || templateLock.current) return Upload.LIST_IGNORE;
    confirmImportLock.current = true;
    setImporting(true);
    setMaintenanceError(null);
    setConfirmError(null);
    setImportPreview(null);
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('context', JSON.stringify(selection.query.context ?? context));
      body.append('search', selection.query.search);
      if (selection.query.filterGroup) body.append('filterGroup', JSON.stringify(selection.query.filterGroup));
      setImportPreview(await api('/rd/reports/order-bom/maintenance/import-preview', { method: 'POST', body }));
    } catch (error) {
      setMaintenanceError({ title: 'Excel导入预览失败', reason: error instanceof Error ? error.message : '请稍后重试' });
    } finally {
      confirmImportLock.current = false;
      setImporting(false);
    }
    return Upload.LIST_IGNORE;
  };

  const confirmImport = async () => {
    if (confirmImportLock.current || !importPreview?.previewId || importPreview.errors?.length) return;
    confirmImportLock.current = true;
    setImporting(true);
    setConfirmError(null);
    try {
      const result = await api<{ updated: number; unchanged: number }>('/rd/reports/order-bom/maintenance/import-confirm', {
        method: 'POST', body: JSON.stringify({ previewId: importPreview.previewId }),
      });
      message.success(`更新完成：修改${result.updated}条，无变化${result.unchanged}条`);
      setImportPreview(null);
      await queryClient.invalidateQueries({ queryKey: [rdOrderBomReportResource] });
    } catch (error) {
      setConfirmError(error instanceof Error ? error.message : '确认写入失败，请稍后重试');
    } finally {
      confirmImportLock.current = false;
      setImporting(false);
    }
  };
  const saveBatch=async()=>{if(!batchSelection)return;const selected=batchSelection.selectedRows;if(!selected.length||selected.length>50000)return;
    let value:string|null|undefined,field='rdExpectedDate';try{if(!batchClear){const values=await batchForm.validateFields();field=values.field;if(!['rdExpectedDate','pmcRequiredDate'].includes(field))return;value=values.date?.format('YYYY-MM-DD');}else{field=String(batchForm.getFieldValue('field')??'rdExpectedDate');value=null;}if(!batchClear&&!value){message.error('请选择日期，清空日期请使用“显式清空”');return;}}catch{return;}
    if(selected.some(row=>field==='rdExpectedDate'?!(row.rdExpectedDateVersion??row.version):!row.pmcRequiredDateVersion)){message.error('所选记录缺少当前字段版本，请刷新后重试');return;}
    setBatchSaving(true);try{const records=selected.map(row=>({id:row.id,expectedVersion:field==='rdExpectedDate'?(row.rdExpectedDateVersion??row.version):row.pmcRequiredDateVersion}));const endpoint=field==='rdExpectedDate'?'/rd/reports/order-bom/maintenance/batch':'/rd/reports/order-bom/maintenance/batch-pmc-required-date';const body={records,[field]:value,idempotencyKey:crypto.randomUUID()};const result=await api<{succeeded:number;unchanged:number;failed:number;items:Array<{id:string;success:boolean;reason?:string}>}>(endpoint,{method:'PATCH',body:JSON.stringify(body)});
      await queryClient.invalidateQueries({queryKey:[rdOrderBomReportResource]});
      if(result.failed){Modal.warning({title:`批量修改完成：成功 ${result.succeeded} 条，无变化 ${result.unchanged} 条，失败 ${result.failed} 条`,content:<div>{result.items.filter(item=>!item.success).slice(0,50).map(item=>{const row=selected.find(entry=>entry.id===item.id);return <div key={item.id}>{row?`${row.orderNumber} / ${row.itemCode??''}`:'选中记录'}：{item.reason}</div>;})}</div>});
      }else message.success(`批量修改完成：成功${result.succeeded}条，无变化${result.unchanged}条`);
      if(!result.failed){batchSelection.clearSelection();setBatchSelection(null);batchForm.resetFields();setBatchClear(false);}
    }catch(error){message.error(error instanceof Error?error.message:'批量修改失败');}finally{setBatchSaving(false);}
  };
  return <>
    {maintenanceError && <Alert type="error" showIcon closable role="alert" message={maintenanceError.title} description={maintenanceError.reason} onClose={() => setMaintenanceError(null)} />}
    {result.error && <Alert type="error" showIcon message="订单BOM报表加载失败" description={error} closable />}
    {result.data?.syncWarning && <Alert type="warning" showIcon message="BOM来源同步状态异常或过期" description={result.data.syncWarning} closable />}
    <KdosDataTable<ReportRow> resource={rdOrderBomReportResource} viewKey={tabs.find(tab=>tab.key===view)!.preference} systemFields={false} editable={canEditExpectedDate||canEditPmcRequiredDate}
      columns={columns(view,saveInlineDate,{pmc:canEditPmcRequiredDate,rd:canEditExpectedDate})} dataSource={result.data?.rows ?? []} loading={result.isPending} printContext={context} quickSearch className="rd-bom-report-table"
      toolbarActions={view==='detail'&&(hasResourcePermission(rdOrderBomReportResource,'import')||hasResourcePermission(rdOrderBomReportResource,'batch_update'))?selection=><Space>
        {hasResourcePermission(rdOrderBomReportResource,'import')&&hasResourcePermission(rdOrderBomReportResource,'batch_update')&&canEditPmcRequiredDate&&<Button disabled={importing||templateLoading!==null} loading={templateLoading==='pmcRequiredDate'} icon={<DownloadOutlined/>} onClick={()=>void downloadTemplate(selection,'pmcRequiredDate')}>下载生管日期模板</Button>}
        {hasResourcePermission(rdOrderBomReportResource,'import')&&hasResourcePermission(rdOrderBomReportResource,'batch_update')&&canEditExpectedDate&&<Button disabled={importing||templateLoading!==null} loading={templateLoading==='rdExpectedDate'} icon={<DownloadOutlined/>} onClick={()=>void downloadTemplate(selection,'rdExpectedDate')}>下载研发日期模板</Button>}
        {hasResourcePermission(rdOrderBomReportResource,'import')&&hasResourcePermission(rdOrderBomReportResource,'batch_update')&&(canEditExpectedDate||canEditPmcRequiredDate)&&<Upload disabled={importing||templateLoading!==null} accept=".xlsx" maxCount={1} showUploadList={false} beforeUpload={file=>previewImport(file,selection)}><Button disabled={templateLoading!==null} icon={<UploadOutlined/>} loading={importing}>导入</Button></Upload>}
      </Space>:undefined}
    selectionActions={view==='detail'?selection=><Button type="primary" disabled={!selection.editing||!hasResourcePermission(rdOrderBomReportResource,'batch_update')||selection.selectedRows.length!==selection.selectedRowKeys.length||!selection.selectedRows.some(row=>row.canEditExpectedDate||row.canEditPmcRequiredDate)||selection.selectedRowKeys.length>50000}
        onClick={()=>{const eligible=selection.selectedRows.filter(row=>row.canEditExpectedDate||row.canEditPmcRequiredDate);const excluded=selection.selectedRows.length-eligible.length;if(excluded)message.info(`已排除 ${excluded} 条超出可修改数据范围的记录`);batchForm.resetFields();batchForm.setFieldValue('field',canEditPmcRequiredDate&&eligible.some(row=>row.canEditPmcRequiredDate)?'pmcRequiredDate':'rdExpectedDate');setBatchDateSelected(false);setBatchClear(false);setBatchSelection({...selection,selectedRows:eligible,selectedRowKeys:eligible.map(row=>row.id)});}}>批量修改</Button>:undefined}
      rowActions={canEditExpectedDate||canEditPmcRequiredDate ? row => {const r=row as ReportRow;return <Space>{r.canEditPmcRequiredDate&&<Button size="small" aria-label="编辑生管要求日期" loading={loadingEdit} onClick={()=>{setEditingField('pmcRequiredDate');setEditing({...r,version:r.pmcRequiredDateVersion});form.setFieldValue('expectedDate',r.pmcRequiredDate?dayjs(r.pmcRequiredDate):null);}}>生管日期</Button>}{r.canEditExpectedDate&&<Button size="small" aria-label="编辑研发预计日期" icon={<EditOutlined />} loading={loadingEdit} onClick={()=>{setEditingField('rdExpectedDate');void openExpectedDateEditor(r);}}>研发日期</Button>}</Space>} : undefined}
      searchPlaceholder={view === 'detail' ? '搜索订单号、品号或品名' : view === 'orders' ? '搜索订单号' : '搜索事业部'} filterFields={fields.filter(field=>view === 'detail' ? detailKeys.includes(field.key) : view === 'orders' ? orderKeys.includes(field.key) : divisionKeys.includes(field.key))}
      serverData={{ total:result.data?.total ?? 0, resetKey:JSON.stringify(context), onQueryChange:setQuery }} scroll={{ x:'max-content' }} />
    <Modal title={`编辑${editingField==='rdExpectedDate'?'研发预计日期':'生管要求日期'}`} open={editing!==null} onCancel={()=>setEditing(null)} onOk={()=>void saveExpectedDate()} confirmLoading={saving} okText="保存" cancelText="取消" destroyOnHidden>
      <Form form={form} layout="vertical" preserve={false} initialValues={{expectedDate:editing?(editingField==='rdExpectedDate'?editing.rdExpectedDate:editing.pmcRequiredDate)?dayjs(editingField==='rdExpectedDate'?editing.rdExpectedDate!:editing.pmcRequiredDate!):null:null}}>
        <Form.Item name="expectedDate" label={editingField==='rdExpectedDate'?'研发预计日期':'生管要求日期'}>
          <DatePicker aria-label={editingField==='rdExpectedDate'?'研发预计日期':'生管要求日期'} format="YYYY-MM-DD" allowClear style={{width:'100%'}} />
        </Form.Item>
        <Button type="link" onClick={()=>form.setFieldValue('expectedDate',null)}>清空日期</Button>
      </Form>
    </Modal>
    <Modal title={<Space><span>批量修改</span><Tag>本次操作将修改 {batchSelection?.selectedRowKeys.length??0} 条数据</Tag></Space>} open={Boolean(batchSelection)} onCancel={()=>{if(!batchSaving)setBatchSelection(null);}} onOk={()=>void saveBatch()} okText="确定" cancelText="取消" confirmLoading={batchSaving} okButtonProps={{disabled:!batchSelection?.selectedRows.length||batchSelection.selectedRows.length>50000||(!batchClear&&!batchDateSelected)}} width={560} destroyOnHidden
      footer={(_,buttons)=><div style={{display:'flex',justifyContent:'space-between',width:'100%'}}><Button type="link" href={`/audit?resource=${encodeURIComponent(rdOrderBomReportResource)}&action=rd.order-bom.expected-date.batch-updated`}>查看修改记录</Button><Space><buttons.CancelBtn/><buttons.OkBtn/></Space></div>}>
      <Alert type="info" showIcon message="单次最多修改50000条数据。图片、附件、定位、手写签名、选择数据、查询、分割线、文字识别、按钮字段不支持批量修改。" style={{marginBottom:16}}/>
      <Form form={batchForm} layout="vertical" onValuesChange={(_,values)=>setBatchDateSelected(Boolean(values.date))}><Form.Item label="请选择需要修改的字段" name="field" rules={[{required:true}]}><Select options={[...(canEditPmcRequiredDate&&batchSelection?.selectedRows.some(row=>row.canEditPmcRequiredDate)?[{value:'pmcRequiredDate',label:'生管要求日期'}]:[]),...(canEditExpectedDate&&batchSelection?.selectedRows.some(row=>row.canEditExpectedDate)?[{value:'rdExpectedDate',label:'研发预计日期'}]:[])]}/></Form.Item><Form.Item label="修改为" name="date" rules={[{required:!batchClear,message:'请选择日期或显式清空'}]}><DatePicker disabled={batchClear} format="YYYY-MM-DD" style={{width:'100%'}}/></Form.Item></Form>
      <Button type="link" onClick={()=>{setBatchClear(value=>!value);batchForm.setFieldValue('date',null);setBatchDateSelected(false);}}>{batchClear?'改为统一设置日期':'显式清空日期'}</Button>
    </Modal>
    <Modal title="导入预览" open={Boolean(importPreview)} onCancel={()=>{if(!importing)setImportPreview(null);}} onOk={()=>void confirmImport()} okText="确认写入" cancelText="取消" confirmLoading={importing} okButtonProps={{disabled:importing||!importPreview?.previewId||Boolean(importPreview?.errors?.length)}} width={760} destroyOnHidden>
      {confirmError && <Alert type="error" showIcon role="alert" message="确认写入失败" description={confirmError} />}
      {importPreview&&<><p>上传记录数 {importPreview.total}，成功匹配 {importPreview.matchedCount}，可更新 {importPreview.counts.updated}，无变化 {importPreview.counts.unchanged}，校验失败 {importPreview.counts.errors - importPreview.counts.conflicts}，版本冲突 {importPreview.counts.conflicts}。</p>
        {importPreview.errors?.length>0&&<Alert type="error" showIcon message="存在失败记录，修正文件后重新上传" description={<div style={{maxHeight:140,overflow:'auto'}}>{importPreview.errors.slice(0,50).map((error:any)=><div key={`${error.row}-${error.reason}`}>第{error.row}行：{error.reason}</div>)}</div>}/>}
        <div style={{maxHeight:300,overflow:'auto'}}>{importPreview.rows?.map((row:any)=><div key={row.row}>第{row.row}行：{row.classification === 'ERROR' ? row.error : <>{labels[row.fieldKey]} {row.before ?? '空'} → {row.after ?? '空'}（{row.classification === 'UNCHANGED' ? '无变化' : '待更新'}）</>}</div>)}</div>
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
