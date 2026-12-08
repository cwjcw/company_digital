import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { api } from '../../api';
import { AbnormalCostPage,LegacyAbnormalHistory } from './AbnormalCostPage';
vi.mock('../../api',()=>({api:vi.fn()}));
let tableProps:Record<string,any>;
vi.mock('../../shared/KdosDataTable',async()=>{
  const actual=await vi.importActual<typeof import('../../shared/KdosDataTable')>('../../shared/KdosDataTable');
  return {...actual,KdosDataTable:(props:any)=>{tableProps=props;return <div>{props.toolbar}{props.dataSource?.map((row:any)=><div key={row.id}><button onDoubleClick={()=>props.onRecordDoubleClick(row,{})}>记录{row.category_name??row.judgment_no??row.abnormal_no}</button>{props.rowActions?.(row)}</div>)}</div>;}};
});
const request='abnormal-responsibility-requests',judgment='abnormal-responsibility-judgments';
const options={users:[{id:'original-person',name:'合成历史人员'}],departments:[],categories:[],severities:[],expenseCategories:[],bearingRules:[{id:'rule',rule_name:'当前新规则'}]};
const stale={id:'legacy-one',version:1,category_name:'列表旧值',abnormal_no:'OLD-001',judgment_no:'OLD-001-A'};
let detail:Record<string,any>;
beforeEach(()=>{
  localStorage.clear();localStorage.setItem('sessionUser',JSON.stringify({sub:'original-person',permissions:['*'],isSystemAdmin:true}));
  detail={id:stale.id,version:4,category_name:'详情原值',remark:'原备注',confirmed_amount:'123.45',judgment_status:'PENDING'};
  vi.mocked(api).mockImplementation(async(path)=>{
    if(path==='/abnormal-cost/options')return options as never;
    if(path.startsWith('/table-filters/rows'))return {rows:[stale],total:1,page:1,pageSize:100} as never;
    if(path.includes('/attachments/'))return new Blob(['legacy']) as never;
    if(path.startsWith('/abnormal-cost/resources/'))return detail as never;
    return {} as never;
  });
});
afterEach(()=>{cleanup();vi.restoreAllMocks();});
function wrap(content:React.ReactNode){return render(<StrictMode><App><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>{content}</QueryClientProvider></App></StrictMode>);}
function page(kind='requests',id?:string){return wrap(<MemoryRouter initialEntries={[`/workflow/abnormal-cost/${kind}${id?'/'+id:''}`]}><Routes><Route path="/workflow/abnormal-cost/:kind/:id?" element={<AbnormalCostPage/>}/></Routes></MemoryRouter>);}
describe('V5.1 retained legacy archives (old writes formally retired)',()=>{
  it.each(['requests','judgments','categories'])('keeps %s readable with no entry, edit, import, upload, delete or complete actions even for admin',async kind=>{
    page(kind);await screen.findByRole('button',{name:'查看'});
    for(const name of ['新增','编辑','导入','准备导入附件','下载导入模板','删除','完成判定'])expect(screen.queryByRole('button',{name})).not.toBeInTheDocument();
    expect(tableProps.deleteAction).toBeUndefined();fireEvent.click(screen.getByRole('button',{name:'查看'}));await screen.findByRole('dialog');
    expect(screen.queryByRole('button',{name:/保存|完成|编辑|上传/})).not.toBeInTheDocument();expect(document.querySelector('input,textarea')).not.toBeInTheDocument();
    expect(vi.mocked(api).mock.calls.every(([,init])=>!init?.method||init.method==='GET')).toBe(true);
  });
  it('opens only freshly fetched details and preserves original money without preview formulas or current policy recalculation',async()=>{
    page();fireEvent.click(await screen.findByRole('button',{name:'查看'}));await screen.findByRole('dialog');
    expect(vi.mocked(api)).toHaveBeenCalledWith(`/abnormal-cost/resources/${request}/${stale.id}`);expect(screen.getByText('核定金额').nextElementSibling).toHaveTextContent('123.45');expect(screen.queryByText('待计算')).not.toBeInTheDocument();
  });
  it('reads a frozen rule snapshot instead of replacing it with the current rule catalog',async()=>{
    detail={id:stale.id,version:4,bearing_rule_id:'rule',bearing_rule_snapshot:{rule_name:'合成原审核规则',policy_reference:'合成原制度依据',version:2},personnel_bearing_amount:'17.23'};
    page('judgments');fireEvent.click(await screen.findByRole('button',{name:'查看'}));expect(await screen.findByText('合成原审核规则')).toBeInTheDocument();expect(screen.getByText('合成原制度依据')).toBeInTheDocument();expect(screen.queryByText('当前新规则')).not.toBeInTheDocument();expect(screen.getByText('17.23')).toBeInTheDocument();
  });
  it('keeps the detail closed if fresh loading fails instead of displaying the list snapshot',async()=>{
    const previous=vi.mocked(api).getMockImplementation()!;vi.mocked(api).mockImplementation(async(path,init)=>{if(path.startsWith('/abnormal-cost/resources/'))throw Error('合成范围已收紧');return previous(path,init);});
    page('categories');fireEvent.click(await screen.findByRole('button',{name:'查看'}));expect(await screen.findByText(/读取最新历史记录失败/)).toBeInTheDocument();expect(screen.queryByRole('dialog')).not.toBeInTheDocument();expect(screen.queryByText('详情原值')).not.toBeInTheDocument();
  });
  it('ignores a late successful request after the latest detail query was denied',async()=>{
    const previous=vi.mocked(api).getMockImplementation()!;let release!:(value:unknown)=>void,calls=0;
    vi.mocked(api).mockImplementation(async(path,init)=>{
      if(path.startsWith('/abnormal-cost/resources/')){calls++;if(calls===1)return await new Promise<unknown>(resolve=>{release=resolve;}) as never;if(calls===2)throw Error('合成最新读取被拒绝');return {id:stale.id,version:9,category_name:'当前获权详情'} as never;}
      return previous(path,init);
    });
    page('categories');const row=await screen.findByRole('button',{name:'记录列表旧值'});fireEvent.doubleClick(row);fireEvent.doubleClick(row);
    await screen.findByText(/合成最新读取被拒绝/);release({id:stale.id,version:2,category_name:'过期请求详情'});await waitFor(()=>expect(screen.queryByText('过期请求详情')).not.toBeInTheDocument());expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.doubleClick(row);expect(await screen.findByText('当前获权详情')).toBeInTheDocument();expect(screen.queryByText('过期请求详情')).not.toBeInTheDocument();
  });
  it('preserves original deep links and double-click viewing of current readonly values',async()=>{
    page('categories',stale.id);expect(await screen.findByText('详情原值')).toBeInTheDocument();expect(screen.getByText('原备注')).toBeInTheDocument();expect(document.querySelector('.legacy-abnormal-modal')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:/关\s*闭/}));fireEvent.doubleClick(screen.getByRole('button',{name:'记录列表旧值'}));expect(await screen.findByText('详情原值')).toBeInTheDocument();
  });
  it('keeps assigned own-judgment access and honestly labels unresolved historical states',async()=>{
    localStorage.setItem('sessionUser',JSON.stringify({sub:'original-person'}));page('judgments');fireEvent.click(await screen.findByRole('button',{name:'查看'}));expect(await screen.findByText('原状态：待判定（历史事项尚未核实）')).toBeInTheDocument();
    expect(vi.mocked(api)).toHaveBeenCalledWith(expect.stringContaining(`resource=${judgment}`));expect(screen.queryByText('没有此历史页面的访问权限')).not.toBeInTheDocument();
  });
  it('shows saved allocation values and removes nested monetary columns when the actual amount field is denied',async()=>{
    localStorage.setItem('sessionUser',JSON.stringify({sub:'original-person',permissions:[`${judgment}:*:read`,`${judgment}:responsibility_allocations:read`,`${judgment}:judgment_status:read`]}));
    detail={id:stale.id,version:4,judgment_status:'COMPLETED',responsibility_allocations:[{id:'a',responsible_user_id:'original-person',responsibility_ratio:'15.0',adjusted_ratio:'10.0',responsibility_amount:'450.00',adjusted_amount:'300.00'}]};
    page('judgments');fireEvent.click(await screen.findByRole('button',{name:'查看'}));expect(await screen.findByText('合成历史人员')).toBeInTheDocument();expect(screen.queryByRole('columnheader',{name:'责任金额'})).not.toBeInTheDocument();expect(screen.queryByText('450.00')).not.toBeInTheDocument();expect(screen.queryByText('300.00')).not.toBeInTheDocument();expect(screen.getByText('原状态：已判定')).toBeInTheDocument();
  });
  it('keeps real zero amounts distinct from unknown values and renders the stored financial result',async()=>{
    detail={id:stale.id,version:4,personnel_bearing_amount:'0.00',company_bearing_amount:null,responsibility_allocations:[{id:'a',responsibility_amount:'0.00',adjusted_amount:'17.23'}]};
    page('judgments');fireEvent.click(await screen.findByRole('button',{name:'查看'}));await screen.findByRole('dialog');expect(screen.getByRole('columnheader',{name:'责任金额'})).toBeInTheDocument();expect(screen.getByText('17.23')).toBeInTheDocument();expect(screen.getAllByText('0.00').length).toBeGreaterThanOrEqual(2);expect(screen.queryByText('待计算')).not.toBeInTheDocument();
  });
  it('keeps original private-file references and downloads through the scoped record endpoint',async()=>{
    Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn(()=>'blob:legacy')});Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>undefined);
    detail={id:stale.id,version:4,detail_attachment:[{id:'file-one',name:'合成旧明细.txt'}]};page();fireEvent.click(await screen.findByRole('button',{name:'查看'}));fireEvent.click(await screen.findByRole('button',{name:'合成旧明细.txt'}));await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith(`/abnormal-cost/resources/${request}/${stale.id}/attachments/file-one`));expect(screen.queryByRole('button',{name:'上传'})).not.toBeInTheDocument();
  });
  it('offers history within the expense toolbar without granting the main request list to an assigned-only reader',async()=>{
    localStorage.setItem('sessionUser',JSON.stringify({sub:'original-person'}));wrap(<LegacyAbnormalHistory/>);fireEvent.click(screen.getByRole('button',{name:'旧版历史'}));await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith(expect.stringContaining(`resource=${judgment}`)));expect(screen.queryByText('发起异常责任判定')).not.toBeInTheDocument();
  });
});
