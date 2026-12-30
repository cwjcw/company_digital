import {afterEach,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {Form} from 'antd';
import {DutyLookup,IncidentFields,JobFacts,LossFields} from './ExpenseIntake';
import {PreviewCard} from './ExpensePreview';
import {EvidencePanel} from './ExpenseMaterials';
afterEach(cleanup);
it('copies the estimate until actual is edited',()=>{
  render(<Form><LossFields/></Form>);
  const [estimated,actual]=screen.getAllByRole('spinbutton') as HTMLInputElement[];
  const change=(item:HTMLInputElement,value:string)=>fireEvent.change(item,{target:{value}});
  change(estimated!,'125');
  expect(Number(actual!.value)).toBe(125);
  change(estimated!,'200');
  expect(Number(actual!.value)).toBe(200);
  change(actual!,'180');
  change(estimated!,'205');
  expect(Number(actual!.value)).toBe(180);
});
it('reuses the existing fields without asking for invoices',()=>{
  render(<Form><IncidentFields values={{order_number:'ORDER123',item_codes:['F1'],quantity:33}} units={[]}/></Form>);
  expect(screen.getByText(/ORDER123.*F1.*33/)).toBeTruthy();
  expect(screen.queryByText('费用与凭证')).toBeNull();
});
it('reveals department advice only at the department step',()=>{
  const value={direction:'生产',secondary:'无',evidence:'现场异常',materials:[],reason:'待核',strength:'待核',categories:[]};
  const {rerender}=render(<PreviewCard value={value}/>);
  expect(screen.queryByText(/部门建议/)).toBeNull();
  rerender(<PreviewCard value={value} department/>);
  expect(screen.getByText(/部门建议/)).toBeTruthy();
});
it('unassigned branch only needs a reason, named branch links the role',()=>{
  const {rerender}=render(<Form><JobFacts values={{}}/></Form>);
  expect(screen.getByText('没有具名人员的原因')).toBeTruthy();
  expect(screen.queryByText(/凭据|本部门岗位依据/)).toBeNull();
  rerender(<Form><JobFacts values={{people:{DIRECT:['x']},duties:{jobs:{DIRECT:{result:'未执行',impact:'可以',ability:'是'}}}}}/></Form>);
  expect(screen.queryByText('没有具名人员的原因')).toBeNull();
  expect(screen.getByText('建议核查责任')).toBeTruthy();
});
it('identifies the product without guessing ambiguous names',()=>{
  render(<Form><EvidencePanel root={{application:{evidenceVersion:2,item_codes:['A','B']},shares:[],tasks:[]}}
    task={{kind:'DEPARTMENT',payload:{}}} support={{notes:[],itemNames:{1:'展示架'},lines:[1,2].map(item=>({source:'订单',item,key:'交期',value:'2026-12-01'}))}}/></Form>);
  expect(screen.getByText(/A · 展示架/)).toBeTruthy();
  expect(screen.getByText(/B · 品名待核/)).toBeTruthy();
});

it('shows the owner as a lead before a named employee is chosen',()=>{
  render(<Form><DutyLookup choices={[{name:'部门说明.docx',kind:'部门',title:'图纸审核',owners:'设计审核员',id:'d'}]} value="d"/></Form>);
  expect(screen.getByText(/建议核查岗位 · 设计审核员/)).toBeTruthy();
});
