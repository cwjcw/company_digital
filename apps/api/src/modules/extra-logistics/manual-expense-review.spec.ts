import {ManualReviewBook} from './manual-expense-review';
import type {ExpenseActor} from './abnormal-expense.policy';
it('scopes the receipt to actor, tenant, mode, source and expiry',()=>{
  const book=new ManualReviewBook();
  const owner={tenantId:'t',userId:'user'} as ExpenseActor;
  const input={fact:'墙板发生划痕',x:1,fee:'',kind:''};
  const body={reason:input.fact,order_number:'order-a'};
  const id=book.save(owner,body,input,[1],'time');
  const payload={...body,manualReview:id};
  expect(book.get(owner,payload,input)).toEqual({row:[1],at:'time'});
  for(const changed of [{userId:'other'},{tenantId:'other'},{abnormalExpenseTestMode:true}]){
    expect(book.get({...owner,...changed},payload,input)).toBeUndefined();
  }
  expect(book.get(owner,{...payload,order_number:'order-b'},input)).toBeUndefined();
  expect(book.get(owner,payload,{...input,fact:'墙板破损'})).toBeUndefined();
  const clock=jest.spyOn(Date,'now').mockReturnValue(Date.now()+31*60*1000);
  try{expect(book.get(owner,payload,input)).toBeUndefined();}finally{clock.mockRestore();}
});
