import { cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { SalesDeliveriesPage } from './SalesDeliveriesPage';
import { api } from '../../api';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/KdosDataTable',()=>({kdosDefaultPageSize:100,KdosDataTable:({columns,dataSource,resource,serverData,editable}:any)=><div data-testid="sales-table" data-resource={resource} data-editable={String(editable===true)}>
  {dataSource.map((row:any)=><div key={row.id}>{columns.map((column:any)=><span key={column.dataIndex}>{column.title}：{column.render(row[column.dataIndex])}</span>)}</div>)}
  <button onClick={()=>serverData.onQueryChange({page:2,pageSize:50,search:'合成单号',filters:{},filterGroup:{logic:'AND',rules:[{field:'businessKind',operator:'eq',value:'RETURN'}]},sortField:'quantity',sortOrder:'desc'})}>查询下一页</button>
</div>}));
function mount(){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><SalesDeliveriesPage/></QueryClientProvider>);}
beforeEach(()=>{vi.mocked(api).mockReset();});afterEach(cleanup);
describe('read-only canonical sales delivery page',()=>{
  it('shows actual signed quantities, unknown shipping and failed source availability with no authoring controls',async()=>{
    vi.mocked(api).mockImplementation(async path=>path==='/sales-deliveries/availability'?{sources:[{source:'tplus-kejia',label:'T+科加智能',state:'FAILED',since:'2026-01-01'}],scopeNote:'仅展示获权记录'} as never:{rows:[{id:'synthetic',version:1,sourceAccount:'tplus-kejia',documentNo:'合成退货',businessKind:'RETURN',quantity:'-1.12345678',shippingOn:null,sourceStatus:'VALID'}],total:1} as never);
    mount();expect(await screen.findByText('T+科加智能：来源同步失败')).toBeInTheDocument();expect(screen.getByText('净销货数量：-1.12345678')).toBeInTheDocument();expect(screen.getByText('实际发货日期：—')).toBeInTheDocument();
    expect(screen.getByTestId('sales-table')).toHaveAttribute('data-editable','false');expect(screen.queryByRole('button',{name:/新增|导入|删除|修改/})).not.toBeInTheDocument();
  });
  it('passes filters, search, sorting and paging to the standard server table API',async()=>{
    vi.mocked(api).mockImplementation(async path=>path==='/sales-deliveries/availability'?{sources:[],scopeNote:'仅展示获权记录'} as never:{rows:[],total:0} as never);
    mount();fireEvent.click(screen.getByRole('button',{name:'查询下一页'}));
    await waitFor(()=>expect(vi.mocked(api).mock.calls.some(([path])=>{if(!path.startsWith('/table-filters/rows?'))return false;const params=new URLSearchParams(path.split('?')[1]);return params.get('page')==='2'&&params.get('pageSize')==='50'&&params.get('search')==='合成单号'&&params.get('sortField')==='quantity'&&params.get('sortOrder')==='desc'&&JSON.parse(params.get('filterGroup')!).rules[0].value==='RETURN';})).toBe(true));
  });
  it('shows query and availability errors explicitly rather than implying a verified empty source',async()=>{
    vi.mocked(api).mockRejectedValue(Error('synthetic unavailable'));mount();expect(await screen.findByText('来源核验状态读取失败，请稍后重试。')).toBeInTheDocument();expect(await screen.findByText('销货记录查询失败，请检查权限或稍后重试。')).toBeInTheDocument();
  });
});
