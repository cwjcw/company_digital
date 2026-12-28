import {receiptFor,validateFlow} from './history-ai';

const doc={no:'demo',input:{x:1,fact:'客户要求加做，额外运费'}};
const round=(n:number)=>({x:1,model:'deepseek-flash',at:new Date(1000*n).toISOString(),
  finding:'无个人责任',quote:'客户要求加做',expense:'额外运费',basis:'追加服务',need:'核价'});
const data={...doc.input,no:doc.no,department:round(1),review:round(2),personal:round(3),verify:round(4),
  decision:{...round(5),finding:'无个人责任测试结案'}};
it('requires independent personal checks and a final decision before a test can close',()=>{
  expect(validateFlow(data,doc).closed).toBe(true);
  expect(validateFlow({...data,decision:undefined},doc).closed).toBe(false);
  expect(validateFlow({...data,verify:{...data.verify,finding:'待补证'}},doc).closed).toBe(false);
  expect(()=>validateFlow({...data,verify:data.personal},doc)).toThrow();
  expect(()=>validateFlow({...data,fact:'其他事实'},doc)).toThrow();
  expect(()=>receiptFor({receipt:JSON.stringify(data),hashes:[]},doc)).toThrow();
});
