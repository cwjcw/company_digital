import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {App} from 'antd';
import {afterEach,expect,it,vi} from 'vitest';
import {api} from '../../api';
import {ClassifiedPage} from './ClassifiedPage';

vi.mock('../../api',()=>({api:vi.fn()}));
vi.mock('../../shared/KdosDataTable',()=>({KdosDataTable:()=>null,hasResourcePermission:()=>true,TablePermissionButton:()=>null}));
vi.mock('./ExtraLogisticsConfiguration',()=>({ExtraLogisticsConfiguration:()=>null}));
vi.mock('../abnormal-cost/AbnormalCostPage',()=>({LegacyAbnormalHistory:()=>null}));
vi.mock('./LogisticsOrderSelect',()=>({LogisticsOrderSelect:({kind,onChange,...props}:any)=><button type="button"
  onClick={()=>onChange(kind==='items'?['ITEM']:kind)} disabled={props.disabled}>{kind}</button>}));
vi.mock('./LogisticsSalesSelect',()=>({LogisticsSalesSelect:()=>null}));
vi.mock('../../shared/ReadableSelect',()=>({ReadableSelect:({id,value,onChange,options}:any)=>
  <select id={id} value={value??''} onChange={e=>onChange(e.target.value)}><option value=""/>
    {options.map((r:any)=><option key={r.value} value={r.value}>{r.label}</option>)}</select>}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
it.each([true,false])('submits once without a second dialog, explicit category %s',async(manual)=>{
  const unit={id:'unit',pathLabel:'其他部门',name:'其他部门'};
  const calls:any[]=[];let aiCalls=0;
  vi.mocked(api).mockImplementation(async(path,options)=>{
    if(path.endsWith('/options'))return {units:[unit],own:[{...unit}],bindings:{},structuredMaterials:true,categories:[{id:'C',sub_category:'交期原因'}]} as never;
    if(path.endsWith('/suggest')){
      aiCalls++;return {manualReview:'opaque',direction:'待核',secondary:'无',materials:['交接记录'],categories:[],strength:'待核'} as never;
    }
    if(options?.method==='POST'){calls.push([path,JSON.parse(options.body as string)]);return {id:'saved',number:'TEST'} as never;}
    return [] as never;
  });
  render(<QueryClientProvider client={new QueryClient()}><App><ClassifiedPage/></App></QueryClientProvider>);
  fireEvent.click(screen.getByText('新增申请'));
  const why=await screen.findByLabelText(/异常经过/);
  expect(screen.queryByText('费用与凭证')).toBeNull();
  fireEvent.change(why,{target:{value:'漏检造成交付延误'}});
  fireEvent.click(screen.getByText('确认提交'));
  await screen.findByText('暂时无法提交',{selector:'.ant-modal-confirm-title'},{timeout:4500});
  expect(calls).toHaveLength(0);
  fireEvent.click(screen.getByText('返回修改'));
  expect((why as HTMLTextAreaElement).value).toBe('漏检造成交付延误');
  for(const [id,value] of Object.entries({receivingId:'unit',occurrenceId:'unit',discoveredOn:'2025-01-01',estimatedLoss:'300',intake_stage:'检验放行',intake_event:'延误'})){
    fireEvent.change(document.getElementById(id)!,{target:{value}});
  }
  for(const key of ['customers','orders','items',...(manual?['交期原因']:[])])fireEvent.click(screen.getByText(key));
  expect(screen.queryByText('已核实实际损失')).toBeNull();
  expect(aiCalls).toBe(0);
  fireEvent.click(screen.getByText('AI 判定（申请分类）'));
  await screen.findByText(/建议补充/);
  expect(aiCalls).toBe(1);
  fireEvent.click(screen.getByText('确认提交'));
  await waitFor(()=>expect(calls).toHaveLength(1));
  expect(calls[0][0]).toBe('/abnormal-expense/classified');
  expect(calls[0][1]).toMatchObject({intake:{stage:'检验放行',event:'延误'},estimatedLoss:'300',loss:'300',receivingId:'unit'});
  expect(calls[0][1]).not.toHaveProperty('materials');
  expect(calls[0][1].manualReview).toBe('opaque');
  expect(calls[0][1]).not.toHaveProperty('amountVerified');
  expect(aiCalls).toBe(1);
  expect(calls[0][1].categories).toHaveLength(manual?1:0);
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.queryByText('异常费用详情')).toBeNull();
  expect(calls).toHaveLength(1);
},20000);
