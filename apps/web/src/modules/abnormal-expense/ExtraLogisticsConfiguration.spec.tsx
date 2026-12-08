import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { ExtraLogisticsConfiguration } from './ExtraLogisticsConfiguration';
vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/KdosDataTable',async()=>{const actual=await vi.importActual<typeof import('../../shared/KdosDataTable')>('../../shared/KdosDataTable');return {...actual,KdosDataTable:({toolbar}:any)=><div>{toolbar}</div>};});
const user='019b0000-0000-7000-8000-000000000003';
function page(){return render(<App><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ExtraLogisticsConfiguration/></QueryClientProvider></App>);}
beforeEach(()=>{localStorage.setItem('sessionUser',JSON.stringify({sub:user,permissions:['*'],isSystemAdmin:true}));vi.mocked(api).mockReset();vi.mocked(api).mockImplementation(async path=>path.endsWith('/runtime-status')?{enabled:false,tenantEnabled:true,lastTick:null,lastSuccess:null,lastError:null,queue:[]} as never:path.endsWith('/configuration-options')?{users:[{id:user,name:'合成AI读取主体',username:'synthetic_reader',enabled:true}],departments:[]} as never:path.startsWith('/table-filters/rows')?{rows:[],total:0} as never:{} as never);});
afterEach(()=>{cleanup();localStorage.clear();});
describe('explicit expense workflow configuration',()=>{
  it('does not expose administrative configuration to an ordinary assigned approver',()=>{
    localStorage.setItem('sessionUser',JSON.stringify({sub:user,permissions:[]}));page();expect(screen.queryByRole('button',{name:'流程配置'})).not.toBeInTheDocument();expect(vi.mocked(api)).not.toHaveBeenCalled();
  });
  it('reports the actual worker switch and binds an AI read profile to a freshly loaded real member ID',async()=>{
    page();fireEvent.click(screen.getByRole('button',{name:'流程配置'}));await screen.findByText('AI后台消费者尚未启用');fireEvent.click(await screen.findByRole('button',{name:/新\s*增/}));await screen.findByText('新增异常费用审批配置');
    fireEvent.mouseDown(screen.getByRole('combobox',{name:'审批角色'}));fireEvent.change(screen.getByRole('combobox',{name:'审批角色'}),{target:{value:'AI服务'}});fireEvent.click(await screen.findByText('AI服务读取主体',{selector:'.ant-select-item-option-content'}));
    fireEvent.mouseDown(screen.getByRole('combobox',{name:'对应人员'}));fireEvent.click(await screen.findByText('合成AI读取主体（synthetic_reader）',{selector:'.ant-select-item-option-content'}));fireEvent.click(screen.getByRole('button',{name:/保\s*存/}));
    await waitFor(()=>expect(vi.mocked(api)).toHaveBeenCalledWith('/abnormal-expense/basics/abnormal-workflow-roles',expect.objectContaining({method:'POST'})));
    const call=vi.mocked(api).mock.calls.find(([,init])=>init?.method==='POST')!,body=JSON.parse(String(call[1]!.body));expect(body).toMatchObject({role_code:'AI_ANALYST',user_ids:[user],is_enabled:true});expect(body).not.toHaveProperty('permissions');expect(vi.mocked(api)).toHaveBeenCalledWith('/abnormal-expense/extra-logistics/configuration-options');
  });
});
