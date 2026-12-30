import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {Form,Input} from 'antd';
import {afterEach,it,expect,vi} from 'vitest';
import {api} from '../../api';
import {DepartmentAdvice} from './ExpensePreview';
vi.mock('../../api',()=>({api:vi.fn()}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it('does not infer on open or editing, uses current facts only on request, never auto-adopts',async()=>{
  const apply=vi.fn(),root={id:'id',revision:2,canPreview:true,application:{aiPreview:{}}};
  const task={id:'task',version:3};
  vi.mocked(api).mockResolvedValue({rule:{condition:'后工序质量检出',shares:[]},direction:'待核',evidence:'本次核查',reason:'需要核查',categories:[],secondary:'无',strength:'待核',materials:['检验批次']} as never);
  render(<Form><Form.Item name={['materials','values','qstep']}><Input aria-label="工序"/></Form.Item>
    <DepartmentAdvice root={root} task={task} onApply={apply}/></Form>);
  const input=screen.getByLabelText('工序');
  fireEvent.change(input,{target:{value:'后工序检验'}});
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('AI 判定（部门责任）'));
  await screen.findByText('采用本次建议并核对部门');
  expect(api).toHaveBeenCalledTimes(1);
  const [path,options]=vi.mocked(api).mock.calls[0]!;
  expect(path).toBe('/abnormal-expense/classified/id/department-advice');
  expect(JSON.parse(String(options?.body))).toMatchObject({revision:2,taskId:'task',version:3,facts:{qstep:'后工序检验'}});
  expect(apply).not.toHaveBeenCalled();
  fireEvent.change(input,{target:{value:'修改记录'}});
  await waitFor(()=>expect(screen.queryByText('采用本次建议并核对部门')).toBeNull());
  expect(api).toHaveBeenCalledTimes(1);
});
it('hides the trigger from readers',()=>{
  render(<Form><DepartmentAdvice root={{canPreview:false}} task={{}} onApply={vi.fn()}/></Form>);
  expect(screen.queryByRole('button')).toBeNull();
});
