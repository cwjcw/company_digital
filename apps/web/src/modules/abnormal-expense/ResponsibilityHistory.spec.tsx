import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import type { ResponsibilityHistoryResponse, ResponsibilitySubject } from '@kdos/contracts';
import { api, ApiError } from '../../api';
import { ResponsibilityHistoryNumber, ResponsibilityHistoryProvider } from './ResponsibilityHistory';
vi.mock('../../api',async()=>{const actual=await vi.importActual<typeof import('../../api')>('../../api');return {...actual,api:vi.fn()};});
const access=vi.hoisted(()=>({allowed:true}));
vi.mock('../../shared/KdosDataTable',()=>({hasResourcePermission:()=>access.allowed,hasFieldPermission:()=>access.allowed,KdosDataTable:()=> <div>历史明细表</div>}));
const first:ResponsibilitySubject={type:'PERSONNEL',id:'0199e000-0000-7000-8000-000000000001'},second:ResponsibilitySubject={type:'PRIMARY_DEPARTMENT',id:'0199e000-0000-7000-8000-000000000002'};
const response=(subjects:ResponsibilitySubject[],total=3,category=2,complete=true):ResponsibilityHistoryResponse=>({queriedAt:'2026-12-07T08:00:00Z',categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:null,readableMetrics:{total:true,category:true},coverage:{status:complete?'COMPLETE':'PARTIAL',sources:['synthetic'],verifiedFrom:'2020-01-01',verifiedThrough:null,unresolvedRecords:complete?0:4,note:'历史范围尚未完整核验'},subjects:subjects.map(s=>({...s,totalResponsibilityCount:complete?total:null,categoryResponsibilityCount:complete?category:null,verifiedTotalCount:total,verifiedCategoryCount:category,canDrillTotal:true,canDrillCategory:true}))});
const context=(subjects:ResponsibilitySubject[],selected:ResponsibilitySubject|null=subjects[0]??null)=><ResponsibilityHistoryProvider identityKey="synthetic-user-tenant" input={{categoryCode:'EXTRA_LOGISTICS',subjects}}><ResponsibilityHistoryNumber subject={selected} metric="total"/><ResponsibilityHistoryNumber subject={selected} metric="category"/></ResponsibilityHistoryProvider>;
function setup(initial:ReturnType<typeof context>){const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});const wrapper=({children}:{children:React.ReactNode})=><App><QueryClientProvider client={client}>{children}</QueryClientProvider></App>;return render(initial,{wrapper});}
beforeEach(()=>{access.allowed=true;vi.mocked(api).mockReset();});
afterEach(()=>{cleanup();});
describe('historical dual metrics batch cells',()=>{
  it('uses one batched request for multiple subjects and drills total/category with distinct contexts',async()=>{
    vi.mocked(api).mockImplementation(async(url)=>url.includes('/batch')?response([first,second]):{rows:[],total:0,page:1,pageSize:100} as never);
    setup(context([first,second]));
    await screen.findByRole('button',{name:'查看历史责任总次数明细'});
    expect(api).toHaveBeenCalledTimes(1);const body=JSON.parse(String(vi.mocked(api).mock.calls[0]?.[1]?.body));expect(body.subjects).toHaveLength(2);
    fireEvent.click(screen.getByRole('button',{name:'查看历史责任总次数明细'}));await screen.findByText('全部责任历史明细');
    await waitFor(()=>expect(vi.mocked(api).mock.calls.some(([url])=>url.includes('table-filters/rows')&&!decodeURIComponent(url).includes('"categoryCode"'))).toBe(true));
    fireEvent.click(screen.getByRole('button',{name:/关\s*闭/}));
    fireEvent.click(screen.getByRole('button',{name:'查看该类责任次数明细'}));await screen.findByText('该类责任历史明细');
    await waitFor(()=>expect(vi.mocked(api).mock.calls.some(([url])=>decodeURIComponent(url).includes('"categoryCode":"EXTRA_LOGISTICS"'))).toBe(true));
  });
  it('ignores an old subject response arriving after the new subject',async()=>{
    let resolveOld!:(v:ResponsibilityHistoryResponse)=>void,resolveNew!:(v:ResponsibilityHistoryResponse)=>void;
    vi.mocked(api).mockImplementationOnce(()=>new Promise(r=>{resolveOld=r;})).mockImplementationOnce(()=>new Promise(r=>{resolveNew=r;}));
    const view=setup(context([first]));await waitFor(()=>expect(api).toHaveBeenCalledTimes(1));view.rerender(context([second]));await waitFor(()=>expect(api).toHaveBeenCalledTimes(2));
    await act(async()=>resolveNew(response([second],7,4)));await screen.findByText('7');
    await act(async()=>resolveOld(response([first],99,33)));expect(screen.queryByText('99')).not.toBeInTheDocument();expect(screen.getByText('7')).toBeInTheDocument();
    view.rerender(context([],null));expect(screen.getAllByText('—')).toHaveLength(2);
  });
  it('shows incomplete verified scope, and distinguishes failure and lack of permission from zero',async()=>{
    vi.mocked(api).mockResolvedValue(response([first],0,0,false));const view=setup(context([first]));expect(await screen.findAllByText('已核实 0')).toHaveLength(2);
    view.unmount();vi.mocked(api).mockRejectedValue(new ApiError('合成查询故障',500));setup(context([second]));expect(await screen.findAllByText('查询失败，重试')).toHaveLength(2);expect(screen.queryByText('0')).not.toBeInTheDocument();
  });
  it('does not query or show a zero when no subject or no permission is available',()=>{
    const view=setup(context([],null));expect(screen.getAllByText('—')).toHaveLength(2);expect(api).not.toHaveBeenCalled();
    access.allowed=false;view.rerender(context([first]));expect(screen.getAllByText('无权限')).toHaveLength(2);expect(api).not.toHaveBeenCalled();
  });
});
