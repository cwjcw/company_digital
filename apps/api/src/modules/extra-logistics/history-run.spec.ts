import {authorizeHistory,compareDirections,stageOf,verifiedChunk} from './history-run.application';
import {ClassifiedApplication} from './classified.application';
import {validate} from './classified.preview';

const input={x:1,kind:'交期',fee:'国内运费',fact:'订单延期发生加急费用'};
const result=validate(input,[1,'待核','无','订单延期','未见具体行为','排程和签收时间','待核'])!;
it('separates missing evidence and transport errors, never auto archiving leads',()=>{
  expect(stageOf(result)).toBe('预判待补证');
  expect(stageOf()).toBe('技术失败');
  expect(stageOf({...result,direction:'生产',strength:'线索'})).toBe('申请待补充');
  expect(compareDirections({analysis:{directions:['生产']},departments:[{direction:'生产'}]},result)).toBe('AI 待核');
});
it('denies tampered input, unsigned or non-test requests',()=>{
  expect(()=>verifiedChunk({hashes:['bad'],part:0,chunk:'[]'})).toThrow();
  expect(()=>authorizeHistory({isSystemAdmin:true,userId:'x'} as never)).toThrow();
  expect(()=>authorizeHistory({abnormalExpenseTestMode:true,userId:'x'} as never)).toThrow();
});
it('prevents every silent test notice including summaries, errors and completion',async()=>{
  const enqueueEvent=jest.fn();
  const app=new ClassifiedApplication(null as never,null as never,null as never,{enqueueEvent} as never);
  const root={test_batch_id:'test',application:{acceptanceAt:'2026-12-18',silentRun:true}};
  for(const kind of ['ASSIGNED','CONFIG_ERROR','RECONFIRM','COMPLETED']){
    await app.notify(null as never,{} as never,root,{assignee_id:'someone'},kind,'someone',1,'summary');
  }
  expect(enqueueEvent).not.toHaveBeenCalled();
});
