import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { RdOrderBomReportPage } from './RdOrderBomReportPage';
import { formatRdBomDate } from './rd-bom-report-display';

vi.mock('../../api', () => ({ api: vi.fn(), ApiError: class ApiError extends Error {} }));
vi.mock('../../shared/KdosDataTable', () => ({
  hasResourcePermission: () => true,
  hasFieldPermission: () => true,
  useKdosTableEditMode: () => ({editing:false,canEdit:false}),
  KdosDataTable: (props: any) => <div data-testid="report-table">
    <span>{props.viewKey}</span>
    <span data-testid="column-titles">{props.columns.map((column: any) => column.title).join('|')}</span>
    <span data-testid="column-alignments">{props.columns.map((column: any) => column.align).join('|')}</span>
    <span data-testid="date-render">{props.columns.find((column: any) => column.key === 'orderDate')?.render?.('2026-11-10 14:52:36')}</span>
    <span data-testid="empty-date-render">{JSON.stringify(props.columns.find((column: any) => column.key === 'customerDueDate')?.render?.(null))}</span>
    {props.toolbarActions?.({selectedRowKeys:['allocation-1'],selectedRows:[{id:'allocation-1',version:1,orderNumber:'ORDER',itemCode:'ITEM',canEditExpectedDate:true}],total:1,editing:true,canEdit:true,clearSelection:vi.fn(),replaceSelection:vi.fn(),query:{search:'',filterGroup:{logic:'AND',rules:[],groups:[]},context:{view:'detail',detailView:'all'}}})}
    {props.selectionActions?.({selectedRowKeys:['allocation-1'],selectedRows:[{id:'allocation-1',version:1,orderNumber:'ORDER',itemCode:'ITEM',canEditExpectedDate:true}],total:1,editing:true,canEdit:true,clearSelection:vi.fn(),replaceSelection:vi.fn(),query:{search:'',filterGroup:{logic:'AND',rules:[],groups:[]},context:{view:'detail',detailView:'all'}}})}
    {props.rowActions?.({id:'allocation-1',rdExpectedDate:null,canEditExpectedDate:true})}
  </div>
}));

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><AntApp><RdOrderBomReportPage /></AntApp></QueryClientProvider>);
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api).mockImplementation(async (path:string) => path.endsWith('/rd-expected-date')
    ? {allocationId:'allocation-1',rdExpectedDate:null,version:1} as never
    : { rows: [], total: 0, page: 1, pageSize: 100 } as never);
});
afterEach(cleanup);

describe('研发中心订单BOM报表页面', () => {
  it('provides three independent views, each using the shared server-side table and view context', async () => {
    mount();
    expect(screen.getByRole('tab', { name: '订单BOM明细' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '订单BOM汇总' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '事业部BOM统计' })).toBeInTheDocument();
    expect(await screen.findByText('rd-bom-detail')).toBeInTheDocument();
    expect(screen.getByTestId('column-titles')).toHaveTextContent('承接事业部|订单号|品号|品名|E10结束状态|下单日期|生管要求日期|研发预计日期|分配日期|客户交期|下单时BOM状态|BOM状态|BOM来源系统|BOM审核日期|BOM等待天数');
    expect(screen.getByTestId('column-alignments')).toHaveTextContent(/^center(\|center)*$/);
    expect(screen.getByTestId('date-render')).toHaveTextContent('2026-11-10');
    expect(screen.getByTestId('empty-date-render')).toHaveTextContent('""');
    expect(screen.queryByText('订单BOM报表')).not.toBeInTheDocument();
    await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining('context=%7B%22view%22%3A%22detail%22%2C%22detailView%22%3A%22all%22%7D'), expect.anything()));
    fireEvent.click(screen.getByRole('tab', { name: '订单BOM汇总' }));
    expect(await screen.findByText('rd-bom-orders')).toBeInTheDocument();
    expect(screen.getByTestId('column-alignments').textContent?.split('|').every(value => value === 'center')).toBe(true);
    await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining('context=%7B%22view%22%3A%22orders%22%7D'), expect.anything()));
    fireEvent.click(screen.getByRole('tab', { name: '事业部BOM统计' }));
    expect(await screen.findByText('rd-bom-divisions')).toBeInTheDocument();
    expect(screen.getByTestId('column-alignments').textContent?.split('|').every(value => value === 'center')).toBe(true);
    await waitFor(() => expect(api).toHaveBeenCalledWith(expect.stringContaining('context=%7B%22view%22%3A%22divisions%22%7D'), expect.anything()));
  });

  it('keeps all detail presets on one permission resource, field layout and editor',async()=>{
    mount();await screen.findByText('rd-bom-detail');
    for(const [label,key] of [['已完成','completed'],['在手','in-hand'],['全部','all']] as const){
      fireEvent.click(screen.getByText(label,{exact:true}));
      await waitFor(()=>expect(api).toHaveBeenCalledWith(expect.stringContaining(encodeURIComponent(JSON.stringify({view:'detail',detailView:key}))),expect.anything()));
      expect(screen.getByText('rd-bom-detail')).toBeInTheDocument();expect(screen.getByRole('button',{name:'编辑研发预计日期'})).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('tab',{name:'订单BOM汇总'}));expect(screen.queryByLabelText('订单BOM明细视图')).not.toBeInTheDocument();
  });
  it('uses the standard row-level edit action and allows a permitted user to clear and save the allocation-specific expected date', async () => {
    mount();
    await screen.findByText('rd-bom-detail');
    fireEvent.click(screen.getByRole('button',{name:'编辑研发预计日期'}));
    await waitFor(()=>expect(api).toHaveBeenCalledWith('/rd/reports/order-bom/allocation-1/rd-expected-date'));
    fireEvent.click(await screen.findByRole('button',{name:'清空日期'}));
    fireEvent.click(screen.getByRole('button',{name:/保\s*存/}));
    await waitFor(()=>expect(api).toHaveBeenCalledWith('/rd/reports/order-bom/allocation-1/rd-expected-date',expect.objectContaining({method:'PATCH',body:JSON.stringify({expectedVersion:1,rdExpectedDate:null})})));
  });

  it('converts timezone-bearing instants to the Shanghai calendar day without shifting local calendar values', async () => {
    mount();
    expect(await screen.findByText('rd-bom-detail')).toBeInTheDocument();
    expect(screen.getByTestId('date-render')).toHaveTextContent('2026-11-10');
    // The component's date formatter is also used by date columns carrying explicit offsets.
    expect(formatRdBomDate('2026-11-09T16:30:00.000Z')).toBe('2026-11-10');
    expect(formatRdBomDate('2026-11-10 00:00:00')).toBe('2026-11-10');
  });

  it('supports first entry from a blank stored date using the server detail as the optimistic edit baseline', async () => {
    vi.mocked(api).mockImplementation(async (path: string) => path.endsWith('/rd-expected-date')
      ? { allocationId:'allocation-1',rdExpectedDate:null,version:1 } as never
      : { rows:[],total:0,page:1,pageSize:100 } as never);
    mount();
    await screen.findByText('rd-bom-detail');
    fireEvent.click(screen.getByRole('button',{name:'编辑研发预计日期'}));
    await screen.findByRole('button',{name:'清空日期'});
    const dateInput=screen.getByLabelText('研发预计日期');
    fireEvent.click(dateInput);
    fireEvent.click(await screen.findByTitle('2026-12-25'));
    fireEvent.click(screen.getByRole('button',{name:/保\s*存/}));
    await waitFor(()=>expect(api).toHaveBeenCalledWith('/rd/reports/order-bom/allocation-1/rd-expected-date',expect.objectContaining({method:'PATCH',body:JSON.stringify({expectedVersion:1,rdExpectedDate:'2026-12-25'})})));
  });

  it('offers shared selection, date batch update and update-template/import actions on the detail report',async()=>{
    mount();await screen.findByText('rd-bom-detail');
    expect(screen.getByRole('button',{name:/下载研发日期模板/})).toBeInTheDocument();expect(screen.getByRole('button',{name:/upload 导入/})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'批量修改'}));
    expect(await screen.findByRole('dialog',{name:/批量修改/})).toBeInTheDocument();expect(screen.getByText('研发预计日期')).toBeInTheDocument();expect(screen.getByText('显式清空日期')).toBeInTheDocument();
  });
});
