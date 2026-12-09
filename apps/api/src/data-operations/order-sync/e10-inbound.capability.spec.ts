import { OrderSyncController } from './order-sync.controller';
import type { CommitSyncBatch } from './order-sync.types';

describe('E10 inbound integration access boundary',()=>{
  const checkpoints=jest.fn(()=>({})),page=jest.fn(()=>[]),commit=jest.fn(()=>({}));
  const controller=new OrderSyncController({e10InboundCheckpoints:checkpoints,e10InboundReconciliationPage:page,commit} as never,{} as never);
  const req=(permissions:string[],extra:Record<string,unknown>={})=>({user:{permissions,sub:'synthetic',...extra},requestId:'test'} as never);
  beforeEach(()=>jest.clearAllMocks());
  it('rejects an ordinary legacy T+ importer, including an unrelated API key, before returning E10 evidence',()=>{
    for(const request of [req(['tplus-sales-orders:*:import']),req(['tplus-sales-orders:*:import'],{apiKeyId:'unrelated'})]){
      expect(()=>controller.e10InboundCheckpoints(request)).toThrow('仅供已授权ERP集成');
      expect(()=>controller.e10InboundReconciliationPage({after:''},request)).toThrow('仅供已授权ERP集成');
    }
    expect(checkpoints).not.toHaveBeenCalled();expect(page).not.toHaveBeenCalled();
  });
  it('accepts the existing staging integration key and the live system administrator',()=>{
    for(const request of [req(['erp-order-staging:*:import'],{apiKeyId:'integration'}),req(['*'],{isSystemAdmin:true})]){
      controller.e10InboundCheckpoints(request);controller.e10InboundReconciliationPage({after:''},request);
    }
    expect(checkpoints).toHaveBeenCalledTimes(2);expect(page).toHaveBeenCalledTimes(2);
  });
  it('does not let an ordinary importer forge E10 inbound validity through the generic batch route',()=>{
    const body={records:[{sourceSystem:'E10',recordType:'INBOUND_LINE'}]} as CommitSyncBatch;
    expect(()=>controller.commit(body,req(['tplus-sales-orders:*:import']))).toThrow('仅供已授权ERP集成');
    expect(commit).not.toHaveBeenCalled();controller.commit(body,req(['*'],{apiKeyId:'integration'}));expect(commit).toHaveBeenCalledTimes(1);
  });
});
