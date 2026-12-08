import { OrderSyncApplicationService } from './order-sync.application.service';
import { OrderSyncController } from './order-sync.controller';
describe('server-owned verified sales ingress',()=>{
  it('rejects ordinary authenticated clients forging source verification or protected physical sales identities',async()=>{
    const repository={startRun:jest.fn(),commitBatch:jest.fn(),completeRun:jest.fn(),claimProjectionBatch:jest.fn(),completeProjectionBatch:jest.fn(),failProjectionBatch:jest.fn()},formal={apply:jest.fn()};
    const service=new OrderSyncApplicationService(repository as never,formal as never,{} as never),controller=new OrderSyncController(service,repository as never);
    const request={user:{sub:'synthetic-operator',permissions:['*'],isSystemAdmin:true,apiKeyId:'synthetic-key'},requestId:'synthetic-ingress'} as never;
    expect(()=>controller.start({sourceKey:'sales-delivery-tplus-kainan',source:'SYSTEM'} as never,request)).toThrow(expect.objectContaining({status:403}));
    for(const row of [{sourceTable:'SALES_DELIVERY_D',recordType:'ORDER_LINE'},{sourceTable:'SA_SaleDelivery_b',recordType:'OUTBOUND_LINE'},{sourceTable:'anything',recordType:'SALES_DELIVERY_LINE'}]){
      expect(()=>controller.commit({sourceKey:'tplus-kainan',records:[row],source:'SYSTEM'} as never,request)).toThrow(expect.objectContaining({status:403}));
    }
    await expect(controller.complete('forged-run',{sourceKey:'sales-delivery-tplus-kainan',metrics:{verified:true}},request)).rejects.toMatchObject({status:403});
    expect(()=>controller.claimProjection('sales-deliveries-tplus-kainan-v1',request)).toThrow(expect.objectContaining({status:403}));
    await expect(controller.projectFormal('sales-deliveries-tplus-kainan-v1',request)).rejects.toMatchObject({status:403});
    for(const method of Object.values(repository))expect(method).not.toHaveBeenCalled();expect(formal.apply).not.toHaveBeenCalled();
  });
});
