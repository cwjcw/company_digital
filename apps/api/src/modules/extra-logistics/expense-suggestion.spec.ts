import {historicalDivision,advicePrompt,checkAdvice,phase,routeProblem} from './expense-suggestion';
const source={application:{kind:'交期',receiving:'事业一部'}};
const i={x:1,kind:'交期',fee:'晚进场费',fact:'来不及入仓产生费用'};
const r=[1,'待核','无','来不及入仓','无法判断延误环节','入仓记录和排程记录','待核',[['交期原因','100']],'无',[],[]];
it('YC202601014 still goes to planning for review without presuming liability',()=>{
  const advice=checkAdvice(i,r,[],'700.00')!;
  expect(advice.categories[0]?.amount).toBe('700.00');
  expect(advice.rule).toBeUndefined();
  expect(routeProblem(source,advice)).toBe('');
  expect(advicePrompt([])).toContain('每条11项');
  expect(phase('ACTIVE',['PERSONAL','DEPARTMENT'])).toBe('部门判定');
  expect(phase('ACTIVE',['PERSONAL'])).toBe('个人判定');
  expect(phase('ARCHIVED',[])).toBe('已完成');
  expect(phase('RETURNED',[])).toBe('申请阶段');
  expect(routeProblem(source,{categories:[]})).toBeTruthy();
  expect(routeProblem({application:{kind:'品质',receiving:'未知'}},{categories:[{name:'品质原因'}]})).toMatch(/事业部/);
});
it('verifies multiple departments and rejects unsupported splits',()=>{
  const rules=[{rule_code:'DELIVERY_03',split_mode:'PERCENT',shares:[{role:'PRODUCTION',ratio:'80'},{role:'PMC',ratio:'20'}]}];
  const item={...i,fact:'生产进度延误导致超期'};
  const v=[1,'生产','无','生产进度延误','生产延误导致超期','生产进度记录','明确',r[7],'DELIVERY_03',['80','20'],['DIRECT']];
  expect(checkAdvice(item,v,rules,'700.00')!.rule?.shares.map(s=>s.amount)).toEqual(['560.00','140.00']);
  for(const patch of [{9:['70','30']},{7:[['交期原因','80']]},{7:[['品质原因','100']]},{3:'凭空推断'},{8:'FAKE'},{10:['admin']}]){
    expect(checkAdvice(item,Object.assign([...v],patch),rules,'700.00')).toBeUndefined();
  }
});

it('maps historical aliases exactly without changing the raw receiving name',()=>{
  const v={categories:[{name:'品质原因'}]};
  for(const [name,n] of [['科加智能',4],['科加',4],[' 凯南智能 ',3],['事业三部',3],['事业一部',1],['事业二部',2],['事业四部',4]]){
    const record={application:{receiving:name,kind:'品质'}};
    expect(historicalDivision(name)).toEqual(n);
    expect(routeProblem(record,v)).toBe('');
    expect(record.application.receiving).toEqual(name);
  }
  for(const name of [undefined,'','凯南','科加智能设备','测试事业三部'])expect(historicalDivision(name)).toBeNull();
});
