import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { SalesDeliveryReader } from './sales-delivery.reader';
jest.mock('node:child_process',()=>({spawn:jest.fn()}));
const raw={source_table:'SA_SaleDelivery_b',source_document_id:'100',source_line_id:'1',line_number:'0001',document_no:'合成销货',document_on:'2026-12-01',native_quantity:'1.12345678',business_code:'65',header_state:'189',line_state:null,order_link_verified:0};
const begin={type:'begin',source:'tplus-kejia',database:'UFTData418971_000003',since:'2026-01-01'};
const end={...begin,type:'end',scanned:1,tableCounts:{SA_SaleDelivery_b:1},digest:'a'.repeat(64),verified:true};
function childPlan(entries:unknown[],code=0,stderr=''){
  const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),kill:jest.fn()});
  child.kill.mockImplementation(()=>{child.stdout.end();child.stderr.end();child.emit('close',code);return true;});
  setImmediate(()=>{if(stderr)child.stderr.write(stderr);for(const entry of entries)child.stdout.write(JSON.stringify(entry)+'\n');child.stdout.end();child.stderr.end();setImmediate(()=>child.emit('close',code));});
  return child;
}
beforeEach(()=>jest.mocked(spawn).mockReset());
describe('private verified source protocol',()=>{
  it('returns exact canonical facts only after verified completion and a successful source exit',async()=>{
    jest.mocked(spawn).mockImplementation(()=>childPlan([begin,{type:'page',records:[raw]},end]) as never);
    const result=await new SalesDeliveryReader().read('tplus-kejia');expect(result.records[0]).toMatchObject({sourceKey:'tplus-kejia',lineNumber:'0001',quantity:'1.12345678',shippingOn:null});expect(result.sourceDigest).toBe('a'.repeat(64));
  });
  it('discards both partial captures and preserves only the safe source-change reason',async()=>{
    jest.mocked(spawn).mockImplementation(()=>childPlan([begin,{type:'page',records:[raw]}],1,'SALES_DELIVERY_SOURCE_CHANGED\n') as never);
    await expect(new SalesDeliveryReader().read('tplus-kejia')).rejects.toThrow('SALES_DELIVERY_SOURCE_CHANGED');expect(spawn).toHaveBeenCalledTimes(2);
  });
  it('rejects a forged completion count and duplicate physical identities before returning any records',async()=>{
    jest.mocked(spawn).mockImplementationOnce(()=>childPlan([begin,{type:'page',records:[raw]},{...end,scanned:2}]) as never)
      .mockImplementationOnce(()=>childPlan([begin,{type:'page',records:[raw,raw]},end]) as never);
    await expect(new SalesDeliveryReader().read('tplus-kejia')).rejects.toThrow('SALES_DELIVERY_DUPLICATE_SOURCE_ID');
  });
  it('does not expose untrusted source stderr, accept a wrong account or use a successful exit as completeness',async()=>{
    jest.mocked(spawn).mockImplementation(()=>childPlan([{...begin,database:'OTHER_ACCOUNT'}],0,'untrusted SQL business payload') as never);
    await expect(new SalesDeliveryReader().read('tplus-kejia')).rejects.toThrow('SALES_DELIVERY_PROTOCOL_INVALID');
    jest.mocked(spawn).mockImplementation(()=>childPlan([begin,{type:'page',records:[raw]}],0,'untrusted SQL business payload') as never);
    await expect(new SalesDeliveryReader().read('tplus-kejia')).rejects.toThrow('SALES_DELIVERY_SOURCE_INCOMPLETE');
  });
});
