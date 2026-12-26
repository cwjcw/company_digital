import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {App} from 'antd';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {api} from '../../api';
import {ApprovalAssignment} from './ApprovalAssignment';

vi.mock('../../api',()=>({api:vi.fn()}));
const task={id:'task',action:'ASSIGN',version:3,kind:'DEPARTMENT',number:'YCWL-DEMO-02',amount:'600.00',payload:{category:'交期原因',role:'PLANNING_CENTER'}};
const preview={unitId:'planning',department:'计划中心',departmental:true,recipientId:'a',recipient:'测试人员甲',roleVersion:5,departmentVersion:3};
const show=(assignment:Record<string,unknown>,version=3,test=false)=>{
  const confirm=vi.fn(),cancel=vi.fn();
  vi.mocked(api).mockImplementation(async path=>path.endsWith('/approver')?
    {version:3,approvalUserId:'a',options:[{value:'a',label:'测试人员甲'},{value:'b',label:'测试人员乙'}]} as never:
    {test_batch_id:test?'batch':null,tasks:[{...task,version,assignment}]} as never);
  render(<QueryClientProvider client={new QueryClient()}><App><ApprovalAssignment rootId="demo" task={task}
    busy={false} error="" onCancel={cancel} onConfirm={confirm} clearError={()=>{}}/></App></QueryClientProvider>);
  return {confirm,cancel};
};
beforeEach(()=>{localStorage.setItem('sessionUser',JSON.stringify({permissions:[]}));vi.mocked(api).mockReset();});
afterEach(()=>{cleanup();localStorage.clear();});
describe('pending approval assignment',()=>{
  it('shows the authoritative recipient and submits only the expected reference without organization edit access',async()=>{
    const {confirm}=show(preview);
    await screen.findByText('测试人员甲');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(vi.mocked(api)).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('确认分派'));
    expect(confirm).toHaveBeenCalledWith({unitId:'planning',recipientId:'a',roleVersion:5,departmentVersion:3});
  });
  it('explains that a merged assignment reuses the original signature',async()=>{
    const {confirm}=show({...preview,merged:true,functional:true});
    await screen.findByText(/已完成首审/);
    expect(screen.queryByText(/确认后将向该人员发送待办/)).toBeNull();
    fireEvent.click(screen.getByText('确认合并'));
    expect(confirm).toHaveBeenCalledWith({unitId:'planning',recipientId:'a',roleVersion:5,departmentVersion:3});
  });
  it('blocks submission until the missing approval role has been configured',async()=>{
    const {confirm}=show({...preview,unitId:null,recipientId:null});
    await screen.findByText(/绑定启用的部门/);
    expect(screen.getByText('确认分派').closest('button')).toBeDisabled();
    expect(confirm).not.toHaveBeenCalled();
  });
  it('does not submit a task that has changed since the detail was opened',async()=>{
    show(preview,4);
    await screen.findByText(/待办已变化/);
    expect(screen.getByText('确认分派').closest('button')).toBeDisabled();
  });
  it('requires a separate save after changing a department approver and supports discarding edits',async()=>{
    localStorage.setItem('sessionUser',JSON.stringify({permissions:['organization:*:update']}));
    const {confirm}=show(preview);
    fireEvent.mouseDown(await screen.findByRole('combobox',{name:'部门首位审批人'}));
    fireEvent.click((await screen.findAllByText('测试人员乙')).at(-1)!);
    await screen.findByText(/影响该部门后续的审批任务/);
    expect(screen.getByText('确认分派').closest('button')).toBeDisabled();
    fireEvent.click(screen.getByText('放弃修改'));
    await waitFor(()=>expect(screen.getByText('确认分派').closest('button')).not.toBeDisabled());
    expect(confirm).not.toHaveBeenCalled();
    expect(vi.mocked(api).mock.calls.some(([,init])=>init?.method==='PATCH')).toBe(false);
  });
  it('never edits official approvers during a test assignment',async()=>{
    localStorage.setItem('sessionUser',JSON.stringify({permissions:['*']}));
    const {confirm}=show(preview,3,true);
    await screen.findByText(/当前测试操作员/);
    expect(screen.queryByRole('combobox')).toBeNull();
    fireEvent.click(screen.getByText('确认分派'));
    expect(confirm).toHaveBeenCalledWith({});
  });
});
