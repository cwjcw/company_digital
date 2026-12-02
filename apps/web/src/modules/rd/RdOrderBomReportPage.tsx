import { useMemo, useState } from 'react';
import { Alert, Button, DatePicker, Form, Modal, Segmented, Tabs, Tag, message } from 'antd';
import { EditOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import { rdOrderBomDetailColumns, rdOrderBomOrderColumns, rdOrderBomDivisionColumns, tablePermissionFieldsFor } from '@kdos/contracts';
import { api, ApiError } from '../../api';
import { hasFieldPermission, hasResourcePermission, KdosDataTable, type KdosDataColumn } from '../../shared/KdosDataTable';
import { blankPlatformQuery, type PlatformTablePage, type PlatformTableQuery } from '../../shared/platform-table';
import { rdOrderBomReportResource } from '@kdos/contracts';
import { formatRdBomDate } from './rd-bom-report-display';

type ReportRow = Record<string, unknown> & { id: string; divisionId: string | null; orderNumber: string; bomStatus?: string | null; rdExpectedDate?:string|null; canEditExpectedDate?: boolean };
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
      const detail=await api<{rdExpectedDate:string|null}>(`/rd/reports/order-bom/${encodeURIComponent(row.id)}/rd-expected-date`);
      setEditing({...row,rdExpectedDate:detail.rdExpectedDate??null});
    } catch (cause) { message.error(cause instanceof Error?cause.message:'读取研发预计日期失败'); }
    finally { setLoadingEdit(false); }
  };
  const saveExpectedDate = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const values=await form.validateFields();
      await api(`/rd/reports/order-bom/${encodeURIComponent(editing.id)}/rd-expected-date`, { method:'PATCH', body:JSON.stringify({expectedDate:editing.rdExpectedDate??null,rdExpectedDate:values.expectedDate?.format('YYYY-MM-DD')??null}) });
      await queryClient.invalidateQueries({queryKey:[rdOrderBomReportResource]});
      message.success('研发预计日期已保存');setEditing(null);
    } catch (cause) { message.error(cause instanceof Error ? cause.message : '保存研发预计日期失败'); }
    finally { setSaving(false); }
  };
  return <>
    {result.error && <Alert type="error" showIcon message="订单BOM报表加载失败" description={error} closable />}
    {result.data?.syncWarning && <Alert type="warning" showIcon message="BOM来源同步状态异常或过期" description={result.data.syncWarning} closable />}
    <KdosDataTable<ReportRow> resource={rdOrderBomReportResource} viewKey={tabs.find(tab=>tab.key===view)!.preference} systemFields={false} selectable={false}
      columns={columns(view)} dataSource={result.data?.rows ?? []} loading={result.isPending} printContext={context} quickSearch className="rd-bom-report-table"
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
