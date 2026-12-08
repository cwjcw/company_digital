import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { AbnormalExpenseBasicsPage } from './AbnormalExpenseBasicsPage';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/KdosDataTable',async()=>{
  const actual=await vi.importActual<typeof import('../../shared/KdosDataTable')>('../../shared/KdosDataTable');
  return {...actual,KdosDataTable:({toolbar,rowActions,dataSource}:any)=><div>{toolbar}{dataSource?.map((row:any)=><div key={row.id}>{rowActions?.(row)}</div>)}</div>};
});
function page(path='/abnormal-expense/basics/occurrence-stages'){return render(<App><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={[path]}><Routes><Route path="/abnormal-expense/basics/:kind" element={<AbnormalExpenseBasicsPage/>}/><Route path="/abnormal-expense/basics/:kind/:id" element={<AbnormalExpenseBasicsPage/>}/></Routes></MemoryRouter></QueryClientProvider></App>);}
beforeEach(()=>{
  localStorage.setItem('sessionUser',JSON.stringify({permissions:['*'],isSystemAdmin:true}));
  vi.mocked(api).mockReset();vi.mocked(api).mockImplementation(async path=>path.startsWith('/table-filters/rows')?{rows:[],total:0} as never:{} as never);
});
afterEach(()=>{cleanup();localStorage.clear();});
describe('abnormal expense formal basics',()=>{
  it('creates through the formal command and omits calculated and audit fields',async()=>{
    page();fireEvent.click(screen.getByRole('button',{name:/新增/}));
    fireEvent.change(await screen.findByLabelText('环节编码'),{target:{value:'SYNTHETIC_UI'}});fireEvent.change(screen.getByLabelText('异常发生环节'),{target:{value:'合成新增环节'}});
    fireEvent.click(screen.getByRole('button',{name:/保\s*存/}));
    await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith('/abnormal-expense/basics/abnormal-occurrence-stages',expect.objectContaining({method:'POST'})));
    const call=vi.mocked(api).mock.calls.find(([,init])=>init?.method==='POST')!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({stage_code:'SYNTHETIC_UI',stage_name:'合成新增环节',is_enabled:true,sort_order:0});
  });
  it('opens fresh detail and patches only changed fields with its current version',async()=>{
    vi.mocked(api).mockImplementation(async(path,init)=>{
      if(path.startsWith('/table-filters/rows'))return {rows:[{id:'synthetic',version:1,canUpdate:true}],total:1} as never;
      if(path.endsWith('/synthetic')&&!init)return {id:'synthetic',version:7,stage_code:'SYNTHETIC_KEEP',stage_name:'详情最新值',is_enabled:true,sort_order:2} as never;
      return {} as never;
    });
    page();fireEvent.click(await screen.findByRole('button',{name:/编\s*辑/}));
    const name=await screen.findByDisplayValue('详情最新值');fireEvent.change(name,{target:{value:'合成修改'}});fireEvent.change(screen.getByLabelText('排序'),{target:{value:'3'}});fireEvent.click(screen.getByRole('button',{name:/保\s*存/}));
    await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith('/abnormal-expense/basics/abnormal-occurrence-stages/synthetic',expect.objectContaining({method:'PATCH'})));
    const call=vi.mocked(api).mock.calls.find(([,init])=>init?.method==='PATCH')!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({stage_name:'合成修改',sort_order:3,expectedVersion:7});
  });
  it('shows template download to a reader without granting create or import',()=>{
    localStorage.setItem('sessionUser',JSON.stringify({permissions:['abnormal-occurrence-stages:*:read']}));page();
    expect(screen.getByRole('button',{name:'下载导入模板'})).toBeInTheDocument();expect(screen.queryByRole('button',{name:/新增/})).not.toBeInTheDocument();expect(screen.queryByRole('button',{name:'导入'})).not.toBeInTheDocument();
  });
  it('creates a migrated category through its canonical stable-code form and current command endpoint',async()=>{
    page('/abnormal-expense/basics/expense-categories');fireEvent.click(screen.getByRole('button',{name:/新增/}));
    fireEvent.mouseDown(await screen.findByLabelText('异常大类'));const choices=await screen.findAllByText('额外运杂费');fireEvent.click(choices.at(-1)!);
    fireEvent.change(screen.getByLabelText('异常二级分类'),{target:{value:'合成迁移分类'}});fireEvent.click(screen.getByRole('button',{name:/保\s*存/}));
    await waitFor(()=>expect(api).toHaveBeenCalledWith('/abnormal-expense/basics/abnormal-expense-categories',expect.objectContaining({method:'POST'})));
    const call=vi.mocked(api).mock.calls.find(([,init])=>init?.method==='POST')!;expect(JSON.parse(String(call[1]!.body))).toMatchObject({major_category_code:'EXTRA_LOGISTICS',sub_category:'合成迁移分类'});
    expect(vi.mocked(api).mock.calls.some(([path])=>path.startsWith('/abnormal-cost/'))).toBe(false);
  });
  it('opens a retained linked record from fresh canonical detail without turning the view into an edit',async()=>{
    const id='019b0000-0000-7000-8000-000000000001';vi.mocked(api).mockImplementation(async path=>path.endsWith('/'+id)?{id,version:7,major_category_code:'EXTRA_LOGISTICS',sub_category:'原ID只读详情',is_enabled:true} as never:{rows:[],total:0} as never);
    page('/abnormal-expense/basics/expense-categories/'+id);expect(await screen.findByText('原ID只读详情')).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith('/abnormal-expense/basics/abnormal-expense-categories/'+id);expect(screen.queryByRole('button',{name:/保\s*存/})).not.toBeInTheDocument();
  });

});
