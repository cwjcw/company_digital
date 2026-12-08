import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { ExtraLogisticsApprovals } from './ExtraLogisticsApprovals';
vi.mock('../../api',()=>({api:vi.fn(),ApiError:class ApiError extends Error {status=500;}}));
vi.mock('../../shared/KdosDataTable',async()=>{const actual=await vi.importActual<typeof import('../../shared/KdosDataTable')>('../../shared/KdosDataTable');return {...actual,KdosDataTable:({rowActions,dataSource}:any)=><div>{dataSource?.map((row:any)=><div key={row.id}>{rowActions?.(row)}</div>)}</div>};});
const task='019b0000-0000-7000-8000-000000000001',expense='019b0000-0000-7000-8000-000000000002',user='019b0000-0000-7000-8000-000000000003';
const fresh={id:task,version:4,expenseId:expense,expenseVersion:12,contentVersion:3,canUpdate:true,document_no:'YCWL20981231001',description:'合成原始异常事实',actual_amount:'100.00',opinion:null,financial_confirmation:false,editableFields:['actual_amount','opinion','financial_confirmation'],evidence_files:[{id:'file',name:'原始证据.pdf'}],approval_history:[]};
function page(){return render(<App><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ExtraLogisticsApprovals standalone/></QueryClientProvider></App>);}
beforeEach(()=>{window.history.replaceState(null,'','/');localStorage.setItem('sessionUser',JSON.stringify({sub:user,permissions:[]}));vi.mocked(api).mockReset();vi.mocked(api).mockImplementation(async(path,init)=>path.startsWith('/table-filters/rows')?{rows:[{id:task,version:1,canUpdate:true}],total:1} as never:path.endsWith('/'+task)?fresh as never:init?.method==='POST'?{id:expense,version:13} as never:{} as never);});
afterEach(()=>{cleanup();localStorage.clear();window.history.replaceState(null,'','/');});
describe('actual assigned expense approval',()=>{
  it('loads fresh task data and sends current parent/task versions with only authorized review fields',async()=>{
    page();fireEvent.click(await screen.findByRole('button',{name:/审\s*批/}));await screen.findByText('合成原始异常事实');
    expect(screen.queryByLabelText('异常说明')).not.toBeInTheDocument();expect(screen.getByRole('button',{name:'原始证据.pdf'})).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('实际金额'),{target:{value:'101.00'}});fireEvent.change(screen.getByLabelText('修改/复核原因'),{target:{value:'实际合成运费核实增加1元'}});fireEvent.change(screen.getByLabelText('审批意见'),{target:{value:'合成本人意见'}});
    fireEvent.click(screen.getByLabelText('已人工核实当前版本四方金额、正式责任事实和主体分摊'));fireEvent.click(screen.getByRole('button',{name:'确认当前版本并通过'}));
    await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith(`/abnormal-expense/approval-tasks/${task}/actions`,expect.objectContaining({method:'POST'})));
    const call=vi.mocked(api).mock.calls.find(([path])=>path.endsWith('/actions'))!,body=JSON.parse(String(call[1]!.body));expect(body).toMatchObject({expectedVersion:12,taskVersion:4,action:'APPROVE',changes:{actual_amount:'101'},changeReason:'实际合成运费核实增加1元',opinion:'合成本人意见',confirmFinancial:true});expect(body.changes).not.toHaveProperty('description');
  });
  it('retains user input after a version conflict and obtains a new idempotency key when the payload is edited',async()=>{
    vi.mocked(api).mockImplementation(async(path,init)=>{if(path.endsWith('/actions'))throw new Error('单据或任务已变更，请刷新后重新确认');return path.startsWith('/table-filters/rows')?{rows:[{id:task,canUpdate:true}],total:1} as never:path.endsWith('/'+task)?fresh as never:init?.method==='POST'?{} as never:{} as never;});
    page();fireEvent.click(await screen.findByRole('button',{name:/审\s*批/}));await screen.findByText('合成原始异常事实');fireEvent.change(screen.getByLabelText('审批意见'),{target:{value:'冲突前保留'}});fireEvent.click(screen.getByRole('button',{name:'保存审批草稿'}));await screen.findByText('单据或任务已变更，请刷新后重新确认');expect(screen.getByLabelText('审批意见')).toHaveValue('冲突前保留');
    await waitFor(()=>expect(screen.getByRole('button',{name:'保存审批草稿'})).toBeEnabled());fireEvent.change(screen.getByLabelText('审批意见'),{target:{value:'修改后仍保留'}});fireEvent.click(screen.getByRole('button',{name:'保存审批草稿'}));await waitFor(()=>expect(vi.mocked(api).mock.calls.filter(([path])=>path.endsWith('/actions'))).toHaveLength(2));const calls=vi.mocked(api).mock.calls.filter(([path])=>path.endsWith('/actions'));expect(calls[0]![1]!.headers).not.toEqual(calls[1]![1]!.headers);
  });
  it('does not expose signing actions for historical tasks and clearly distinguishes a timeout from human approval',async()=>{
    vi.mocked(api).mockImplementation(async path=>path.startsWith('/table-filters/rows')?{rows:[{id:task,canUpdate:false}],total:1} as never:{...fresh,canUpdate:false,approval_history:[{id:'event',event_type:'TIMED_OUT',content_version:2,created_at:'2026-12-07T10:00:00Z',actor_name:null,after_json:{financialConfirmed:false}}]} as never);
    page();fireEvent.click(await screen.findByRole('button',{name:/查\s*看/}));await screen.findByText(/超时自动流转 · 版本2 · 系统/);expect(screen.queryByRole('button',{name:'确认当前版本并通过'})).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'退回发起人'})).not.toBeInTheDocument();expect(screen.queryByLabelText('实际金额')).not.toBeInTheDocument();
  });
  it('opens an authorized notification deep link directly without requiring a main-record read request',async()=>{
    window.history.replaceState(null,'',`/abnormal-expense/extra-logistics/${expense}?task=${task}`);page();await screen.findByText('合成原始异常事实');expect(vi.mocked(api)).toHaveBeenCalledWith(`/abnormal-expense/approval-tasks/${task}`);expect(vi.mocked(api).mock.calls.some(([path])=>path===`/abnormal-expense/extra-logistics/${expense}`)).toBe(false);
  });
});
