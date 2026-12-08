import { AbnormalCostController } from './abnormal-cost.controller';
describe('retained basic resource route cutover',()=>{
  const app={saveBasic:jest.fn(),remove:jest.fn(),detail:jest.fn(async()=>({id:'retained-id'}))},sheets={template:jest.fn(),preview:jest.fn(),confirm:jest.fn()};
  const request={user:{sub:'synthetic-actor',permissions:['*']},requestId:'synthetic-cutover'} as never;
  const controller=new AbnormalCostController(app as never,{} as never);
  beforeEach(()=>jest.clearAllMocks());
  it.each(['incident-severity-levels','abnormal-expense-categories','abnormal-cost-bearing-rules'])('prevents obsolete %s writes/imports from bypassing the canonical application',async resource=>{
    for(const action of [()=>controller.createBasic(),()=>controller.updateBasic(),()=>controller.remove(),()=>controller.preview(),()=>controller.confirm()])expect(action).toThrow(expect.objectContaining({status:410}));
    expect(()=>controller.template()).toThrow(expect.objectContaining({status:410}));
    expect(app.saveBasic).not.toHaveBeenCalled();expect(app.remove).not.toHaveBeenCalled();expect(sheets.template).not.toHaveBeenCalled();expect(sheets.preview).not.toHaveBeenCalled();expect(sheets.confirm).not.toHaveBeenCalled();
    await expect(controller.detail(resource,'retained-id',request)).resolves.toEqual({id:'retained-id'});
  });
  it('closes every old business mutation and upload even for an administrator while retaining authenticated historical reads',()=>{
    for(const action of [()=>controller.orderOptions(),()=>controller.createRequest(),()=>controller.addJudgment(),()=>controller.updateRequest(),()=>controller.updateJudgment(),()=>controller.upload(),()=>controller.createBasic(),()=>controller.updateBasic(),()=>controller.remove(),()=>controller.preview(),()=>controller.confirm(),()=>controller.template()])expect(action).toThrow(expect.objectContaining({status:410}));
    expect(app.saveBasic).not.toHaveBeenCalled();expect(app.remove).not.toHaveBeenCalled();
  });
});
