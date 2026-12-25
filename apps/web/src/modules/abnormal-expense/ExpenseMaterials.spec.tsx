import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Form } from 'antd';
import { afterEach, describe, expect, it } from 'vitest';
import { MaterialItem } from './ExpenseMaterials';
import { materialContext } from './expense-material-context';

afterEach(cleanup);
describe('异常费用补充材料',()=>{
  it('申请沿用凭证，冲突只标出需要补填的字段',async()=>{
    const form=(file:boolean)=><Form initialValues={{materials:{values:{fee:'国内运费',basis:'实际',multi:'否',feeProof:'是',conflict:'是'},extra:[]}}}>
      <MaterialItem ctx={{stage:'application',hasFile:file}}/><button type="submit">检查</button>
    </Form>;
    const {rerender,container}=render(form(false));
    expect(screen.getByLabelText('费用凭证或测算依据')).toBeTruthy();
    rerender(form(true));
    expect(screen.getByRole('combobox',{name:'附件含本次费用凭证'})).toBeTruthy();
    expect(screen.queryByLabelText('费用凭证或测算依据')).toBeNull();
    expect(screen.getByRole('combobox',{name:'有材料冲突或缺失'})).toBeTruthy();
    expect(screen.getByLabelText('预计补齐日期')).toBeTruthy();
    fireEvent.click(screen.getByText('检查'));
    await waitFor(()=>expect(container.querySelectorAll('.mat-field.has-error')).toHaveLength(2));
    expect(container.querySelector('.mat-field:not(.has-error) .ant-input-status-error')).toBeNull();
  });
  it('分类、供应商及人员按原表单取值，未具名不要求岗位依据',()=>{
    const root={application:{categories:[{sub_category:'交期原因'},{sub_category:'品质原因'}],materials:{values:{fee:'国内运费'}}}};
    const dept=(category:string,supplier?:string)=><Form><MaterialItem ctx={materialContext('department',{supplier},root,{payload:{category}})}/></Form>;
    const {rerender}=render(dept('交期原因'));
    expect(screen.getByLabelText('承诺完成时间')).toBeTruthy();
    expect(screen.getByLabelText('正常运输成本（元）')).toBeTruthy();
    rerender(dept('品质原因','供应商'));
    expect(screen.getByLabelText('本次核查数量')).toBeTruthy();
    expect(screen.queryByLabelText('正常运输成本（元）')).toBeNull();
    expect(screen.getByRole('combobox',{name:'追偿进度'})).toBeTruthy();
    rerender(dept('品质原因'));
    expect(screen.queryByRole('combobox',{name:'追偿进度'})).toBeNull();
    const personal=(ids:string[])=><Form><MaterialItem ctx={materialContext('personal',{people:{DIRECT:ids}},root)}/></Form>;
    rerender(personal([]));
    expect(screen.queryByLabelText('岗位义务及依据')).toBeNull();
    rerender(personal(['1']));
    expect(screen.getByLabelText('岗位义务及依据')).toBeTruthy();
  });
});
