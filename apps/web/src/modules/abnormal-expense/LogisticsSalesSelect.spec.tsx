import { cleanup,fireEvent,render,screen,waitFor } from '@testing-library/react';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import { LogisticsSalesSelect } from './LogisticsSalesSelect';
import { api } from '../../api';
vi.mock('../../api',()=>({api:vi.fn()}));
beforeEach(()=>{vi.mocked(api).mockReset();});afterEach(cleanup);
const id='019b0000-0000-7000-8000-000000000001',label='合成销货｜T+科加智能｜ITEM｜行0001｜2026-12-01';
it('matches the exact original document only on a complete unambiguous result',async()=>{
  const selected=vi.fn();
  vi.mocked(api).mockResolvedValue({options:[{label,value:id,shippingOn:'2026-12-02'}],hasMore:false,incompleteSources:[]});
  render(<LogisticsSalesSelect customerCode="C" orderNumber="O" itemCodes={['ITEM']} originalDocument="合成销货" onSelected={selected}/>);
  await waitFor(()=>expect(selected).toHaveBeenCalledWith(id,'2026-12-02'));
});
describe('verified sales reference selector',()=>{
  it('uses the actual customer/order/items and passes the selected actual date without displaying its UUID',async()=>{
    vi.mocked(api).mockResolvedValue({options:[{value:id,label,shippingOn:'2026-12-02'}],hasMore:false,incompleteSources:[]});const selected=vi.fn();
    render(<LogisticsSalesSelect customerCode="CUSTOMER" orderNumber="ORDER" itemCodes={['ITEM']} onSelected={selected}/>);
    await waitFor(()=>expect(api).toHaveBeenCalled());const params=new URLSearchParams(vi.mocked(api).mock.calls[0]![0].split('?')[1]);expect(params.get('customerCode')).toBe('CUSTOMER');expect(params.get('orderNumber')).toBe('ORDER');expect(JSON.parse(params.get('itemCodes')!)).toEqual(['ITEM']);
    fireEvent.mouseDown(screen.getByRole('combobox'));fireEvent.click(await screen.findByText(label));expect(selected).toHaveBeenCalledWith(id,'2026-12-02');expect(screen.queryByText(id)).not.toBeInTheDocument();
  });
  it('retains a saved business label during refresh and shows incomplete or failed source queries explicitly',async()=>{
    vi.mocked(api).mockResolvedValueOnce({options:[],hasMore:false,incompleteSources:['鼎捷E10']});
    render(<LogisticsSalesSelect customerCode="CUSTOMER" orderNumber="ORDER" itemCodes={['ITEM']} value={id} currentLabel={label} onSelected={vi.fn()}/>);
    expect(screen.getByText(label)).toBeInTheDocument();expect(screen.queryByText(id)).not.toBeInTheDocument();await waitFor(()=>expect(api).toHaveBeenCalled());fireEvent.mouseDown(screen.getByRole('combobox'));
    expect(await screen.findByText('鼎捷E10暂未完成当前核验，候选可能不完整。')).toBeInTheDocument();
    vi.mocked(api).mockRejectedValue(Error('synthetic failed'));fireEvent.change(screen.getByRole('combobox'),{target:{value:'重新搜索'}});
    expect(await screen.findByText('销货候选读取失败，请重新搜索。')).toBeInTheDocument();
  });
});
