import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { ExtraLogisticsArchiveCopies } from './ExtraLogisticsArchiveCopies';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/KdosDataTable',async()=>{const actual=await vi.importActual<typeof import('../../shared/KdosDataTable')>('../../shared/KdosDataTable');return {...actual,KdosDataTable:({rowActions,dataSource}:any)=><div>{dataSource?.map((row:any)=><div key={row.id}>{rowActions?.(row)}</div>)}</div>};});
const copy='019b0000-0000-7000-8000-000000000001',expense='019b0000-0000-7000-8000-000000000002';
const detail={id:copy,version:1,expenseId:expense,document_no:'YCWL261208001',description:'合成归档事实原件',archive_valid:true,status:'ARCHIVED',current_expense_status:'ARCHIVED',actual_amount:'100.00',evidence_files:[{id:'file',name:'归档原始证据.pdf'}],responsibility_decisions:[{subject_name:'合成责任主体',confirmation_status:'CONFIRMED',facts:'实际核验事实',amount:'0.00',ratio:'0.0'}],approval_history:[{id:'event',event_type:'APPROVED',actor_name:'实际审批人',content_version:2,opinion:'合成人工意见'}]};
function page(){return render(<App><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ExtraLogisticsArchiveCopies standalone/></QueryClientProvider></App>);}
beforeEach(()=>{localStorage.setItem('sessionUser',JSON.stringify({sub:'actual_copy_recipient',permissions:[]}));vi.mocked(api).mockReset();vi.mocked(api).mockImplementation(async path=>path.startsWith('/table-filters/rows')?{rows:[{id:copy}],total:1} as never:path.endsWith('/archive-copies/'+copy)?detail as never:{} as never);});
afterEach(()=>{cleanup();localStorage.clear();window.history.replaceState(null,'','/');});
describe('actual archived CC copy',()=>{
  it('reads a fresh immutable copy and presents final facts without authoring or signing controls',async()=>{
    page();fireEvent.click(await screen.findByRole('button',{name:/查\s*看/}));await screen.findByText('合成归档事实原件');expect(screen.getByRole('button',{name:'归档原始证据.pdf'})).toBeInTheDocument();expect(screen.getByText('实际核验事实')).toBeInTheDocument();expect(screen.queryByRole('button',{name:'保存草稿'})).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'确认当前版本并通过'})).not.toBeInTheDocument();expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('当时归档审批记录'));await screen.findByText('合成人工意见');expect(vi.mocked(api).mock.calls.some(([,init])=>init?.method==='POST')).toBe(false);
  });
  it('opens the CC deep link directly and marks a compensated copy as historical rather than valid',async()=>{
    vi.mocked(api).mockImplementation(async path=>path.startsWith('/table-filters/rows')?{rows:[],total:0} as never:{...detail,archive_valid:false,current_expense_status:'WITHDRAWN'} as never);window.history.replaceState(null,'',`/abnormal-expense/extra-logistics/${expense}?copy=${copy}`);page();await screen.findByText(/本单已撤销、作废或进入重新判责/);expect(vi.mocked(api)).toHaveBeenCalledWith('/abnormal-expense/extra-logistics/archive-copies/'+copy);expect(vi.mocked(api).mock.calls.some(([path])=>path===`/abnormal-expense/extra-logistics/${expense}`)).toBe(false);
  });
});
