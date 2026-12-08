import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { ExtraLogisticsPage } from './ExtraLogisticsPage';
vi.mock('../../api',()=>({api:vi.fn(),ApiError:class ApiError extends Error {status=500;}}));
vi.mock('../../shared/KdosDataTable',async()=>{
  const actual=await vi.importActual<typeof import('../../shared/KdosDataTable')>('../../shared/KdosDataTable');
  return {...actual,KdosDataTable:({toolbar,rowActions,dataSource,onRecordDoubleClick}:any)=><div>{toolbar}{dataSource?.map((row:any)=><div key={row.id}>{rowActions?.(row)}<button onClick={()=>onRecordDoubleClick?.(row)}>查看本单</button></div>)}</div>};
});
const primary='019b0000-0000-7000-8000-000000000001',secondary='019b0000-0000-7000-8000-000000000002',user='019b0000-0000-7000-8000-000000000003',expense='019b0000-0000-7000-8000-000000000004';
const options={users:[{id:user,name:'合成人员',username:'synthetic',position:'合成岗位',enabled:true,department_ids:[secondary]}],departments:[{id:primary,pathLabel:'合成一级部门',level:2,enabled:true,leader_user_ids:[user]},{id:secondary,pathLabel:'合成一级部门 / 合成二级部门',parent_id:primary,level:3,enabled:true,leader_user_ids:[]}],receivingDepartmentIds:[primary],initiator:{id:user,name:'合成人员',departmentIds:[secondary],defaultDepartmentId:secondary},subcategories:[],stages:[],severities:[]};
function page(initialId?:string){return render(<App><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ExtraLogisticsPage initialId={initialId}/></QueryClientProvider></App>);}
beforeEach(()=>{
  localStorage.setItem('sessionUser',JSON.stringify({sub:user,permissions:['*'],isSystemAdmin:true}));vi.mocked(api).mockReset();
  vi.mocked(api).mockImplementation(async path=>path===`${'/abnormal-expense/extra-logistics'}/options`?options as never:path.startsWith('/table-filters/rows')?{rows:[],total:0} as never:{} as never);
});
afterEach(()=>{cleanup();localStorage.clear();});
describe('formal extra logistics form',()=>{
  it('opens ordered sections and saves incomplete original input as a draft without generating workflow fields',async()=>{
    page();await waitFor(()=>expect(screen.getByRole('button',{name:/新\s*增/})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:/新\s*增/}));
    expect(await screen.findByText('01 基本信息')).toBeInTheDocument();expect(screen.getByText('02 异常及费用')).toBeInTheDocument();expect(screen.getByText('03 涉及责任')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('店铺名称'),{target:{value:'合成草稿店铺'}});fireEvent.click(screen.getByRole('button',{name:'保存草稿'}));
    await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith('/abnormal-expense/extra-logistics',expect.objectContaining({method:'POST'})));
    const call=vi.mocked(api).mock.calls.find(([,init])=>init?.method==='POST')!,body=JSON.parse(String(call[1]!.body));
    expect(body).toMatchObject({shop_name:'合成草稿店铺',quantity:0,departments:[],personnel:[]});expect(body).not.toHaveProperty('status');expect(body).not.toHaveProperty('document_no');expect(body).not.toHaveProperty('actual_amount');
  });
  it('queries all six responsibility metrics together and displays each number independently',async()=>{
    vi.mocked(api).mockImplementation(async(path,init)=>{
      if(path.endsWith('/options'))return options as never;
      if(path.startsWith('/table-filters/rows'))return {rows:[{id:expense,version:1,canUpdate:true}],total:1} as never;
      if(path.endsWith('/'+expense))return {id:expense,version:3,description:'合成原始描述',actual_amount:'100.00',departments:[{id:'d',primary_department_id:primary,secondary_department_id:secondary,leader_id:user}],personnel:[{id:'p',department_row_id:'d',user_id:user,position:'合成岗位',duties:'合成职责'}]} as never;
      if(path==='/abnormal-responsibility-history/batch'){
        const body=JSON.parse(String(init?.body));return {categoryCode:'EXTRA_LOGISTICS',queriedAt:'2026-12-07T12:00:00Z',excludedDocumentId:expense,readableMetrics:{total:true,category:true},coverage:{status:'COMPLETE',note:''},subjects:body.subjects.map((subject:any,index:number)=>({...subject,totalResponsibilityCount:11+index,categoryResponsibilityCount:3+index,verifiedTotalCount:11+index,verifiedCategoryCount:3+index,canDrillTotal:false,canDrillCategory:false}))} as never;
      }
      return {} as never;
    });
    page();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}));await screen.findByDisplayValue('合成原始描述');
    await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith('/abnormal-responsibility-history/batch',expect.anything()));
    const calls=vi.mocked(api).mock.calls.filter(([path])=>path==='/abnormal-responsibility-history/batch');expect(calls).toHaveLength(1);
    const body=JSON.parse(String(calls[0]![1]!.body));expect(body.excludedDocumentId).toBe(expense);expect(body.subjects).toHaveLength(3);expect(body).not.toHaveProperty('subcategory_id');
    await waitFor(()=>expect(screen.getByText('11')).toBeInTheDocument());for(const value of ['12','13','3','4','5'])expect(screen.getByText(value)).toBeInTheDocument();
    expect(screen.getAllByText('历史责任总次数')).toHaveLength(3);expect(screen.getAllByText('该类责任次数')).toHaveLength(3);
  });
  it('does not expose create actions to a reader',()=>{
    localStorage.setItem('sessionUser',JSON.stringify({permissions:['extra-logistics-expenses:*:read']}));page();expect(screen.queryByRole('button',{name:/新\s*增/})).not.toBeInTheDocument();
  });
  it('shows only backend-authorized lifecycle actions and submits rejudgment with a reason and current record version',async()=>{
    vi.mocked(api).mockImplementation(async path=>path.endsWith('/options')?options as never:path.startsWith('/table-filters/rows')?{rows:[{id:expense,version:1,canUpdate:false}],total:1} as never:path.endsWith('/'+expense)?{id:expense,version:30,status:'ARCHIVED',description:'归档原始描述',lifecycleActions:['REJUDGE'],departments:[],personnel:[]} as never:{} as never);
    page();fireEvent.click(await screen.findByRole('button',{name:'查看本单'}));await screen.findByText('归档原始描述');fireEvent.click(screen.getByRole('button',{name:'异常处理'}));fireEvent.click(await screen.findByText('申请重新判责'));fireEvent.change(await screen.findByLabelText('申请重新判责原因'),{target:{value:'合成取得新证据，申请重新核实'}});fireEvent.click(screen.getByRole('button',{name:'确认申请重新判责'}));
    await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith(`/abnormal-expense/extra-logistics/${expense}/lifecycle`,expect.objectContaining({method:'POST',body:JSON.stringify({expectedVersion:30,reason:'合成取得新证据，申请重新核实',action:'REJUDGE'})})));
  });

  it('opens the new original-record notification target through a fresh authorized lookup',async()=>{
    const previous=vi.mocked(api).getMockImplementation()!;vi.mocked(api).mockImplementation(async(path,init)=>path===`/abnormal-expense/extra-logistics/${expense}`?{id:expense,version:7,description:'合成通知原始单据',departments:[],personnel:[]} as never:previous(path,init));
    page(expense);expect(await screen.findByText('合成通知原始单据')).toBeInTheDocument();expect(vi.mocked(api)).toHaveBeenCalledWith(`/abnormal-expense/extra-logistics/${expense}`);expect(screen.queryByRole('button',{name:'保存草稿'})).not.toBeInTheDocument();
  });
  it('does not open original fields when a notification detail lookup is denied',async()=>{
    const previous=vi.mocked(api).getMockImplementation()!;vi.mocked(api).mockImplementation(async(path,init)=>{if(path===`/abnormal-expense/extra-logistics/${expense}`)throw new Error('合成原单当前无权');return previous(path,init);});
    page(expense);expect(await screen.findByText('合成原单当前无权')).toBeInTheDocument();expect(screen.queryByRole('dialog',{name:'查看额外运杂费'})).not.toBeInTheDocument();
  });

});
