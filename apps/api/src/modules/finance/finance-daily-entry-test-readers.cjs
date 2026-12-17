const path=require('node:path');
const repo=process.env.FINANCE_DAILY_TEST_REPO_ROOT;
const fields=require(path.join(repo,'packages/contracts/src/finance-order-fields.json')).fields;
const orderId='0199d000-0000-7000-8000-000000000201';
const lineId='0199d000-0000-7000-8000-000000000202';
const observedAt='2026-12-17T08:30:00.000';
function row(){
 const value={};
 for(const field of fields)value[field.key]=field.type==='text'?'合成':field.type==='date'?'2026-12-11':field.type==='boolean'?false:'1';
 Object.assign(value,{docType:'销售订单',customerCode:'E2E-CUSTOMER',yearMonth:'2026-12',orderDate:'2026-12-11',orderNo:'E2E-ORDER-20261211',sequence:1,
  currency:'RMB',taxIncluded:false,closeCode:'0',approved:'Y',localNet:'100.00',localTax:'0.00',localGross:'100.00',originalNet:'100.00',originalTax:'0.00',
  sourceOrderId:orderId,sourceLineId:lineId,headerCloseCode:null,hasSpecifiedCloseSchedule:false,scheduleCount:1,
  headerModifiedAt:observedAt,lineModifiedAt:observedAt,scheduleModifiedAt:null});
 return value;
}
const coverage=[{year:2026,orders:1,lines:1,localGross:'100.00',firstDate:'2026-12-11',lastDate:'2026-12-11'}];
const presenceCoverage=[{year:2026,orders:1,lines:1}];
const presence=[{sourceOrderId:orderId,sourceLineId:lineId,orderYear:2026,headerModifiedAt:observedAt,lineModifiedAt:observedAt,scheduleModifiedAt:null}];
class FinanceOrderReaderFixture{
 async read(consume){
  await consume({kind:'source',observedAt,database:'SYNTHETIC-FINANCE',localCurrency:'RMB',mode:'INCREMENTAL',since:'2026-12-16T08:00:00',coverage,presenceCoverage});
  await consume({kind:'presence',scan:'START',rows:presence.map(row=>({...row,scan:'START'}))});
  await consume({kind:'page',rows:[row()],cursor:{date:'2026-12-11',lineId}});
  await consume({kind:'presence',scan:'END',rows:presence.map(row=>({...row,scan:'END'}))});
  await consume({kind:'verification',coverage,presenceCoverage});
  await consume({kind:'complete'});
 }
}
class FinanceMovementReaderFixture{
 async read(consume){
  await consume({kind:'source',database:'SYNTHETIC-FINANCE',observedAt,localCurrency:'RMB',mode:'INCREMENTAL'});
  await consume({kind:'complete',observedAt});
 }
}
module.exports={createOrderReader:()=>new FinanceOrderReaderFixture(),createMovementReader:()=>new FinanceMovementReaderFixture()};
