import { abnormalPersonnelReferences, expenseChildNumber, expenseLevel, mappedUnit, requiresGeneralManager, splitEvenly, splitMoney, sumMoney } from '@kdos/contracts';
import { appealDeadline,canAppeal,departmentAmounts,humanAllocation,positions,proposedDecisions,reconcile } from './classified.domain';
const rules=abnormalPersonnelReferences.map(r=>({role_code:r.code,general_ratio:r.general,serious_ratio:r.serious,major_ratio:r.major,catastrophic_ratio:r.catastrophic}));
const people=['018f0000-0000-7000-8000-000000000001','018f0000-0000-7000-8000-000000000002','018f0000-0000-7000-8000-000000000003','018f0000-0000-7000-8000-000000000004','018f0000-0000-7000-8000-000000000005'];
const posts=positions('12000',rules,{DIRECT:people.slice(0,2),SUPERVISOR:[people[2]!],MANAGER:[people[3]!],DIRECTOR:[people[4]!]},true);
const output={nature:'B',review:false,special:'NONE',basis:'第5条',sop:'合成',skill:'YES',skillReason:'合成技能培训',history:'未知',facts:'核实的合成事实',unknown:'无',evidence:['APPLICATION'],posts:posts.map(p=>({id:p.id,ratio:p.ratio}))};
describe('classified freight',()=>{
  it.each([['4999.99',false],['5000',false],['5000.01',true],['12000',true]] as const)('routes %s by root loss',(loss,expected)=>expect(requiresGeneralManager(loss)).toBe(expected));
  it.each([['0.01','一般事故',4],['10000','一般事故',4],['10000.01','严重事故',5],['50000','严重事故',5],['50000.01','重大事故',6],['100000','重大事故',6],['100000.01','特大事故',6]] as const)('classifies %s',(amount,label,count)=>{
    expect(expenseLevel(amount)).toBe(label);expect(positions(amount,rules,{},true).filter(p=>p.active)).toHaveLength(count);
  });
  it.each(['0','-10','1.234','1e2','NaN','0.000'])('rejects invalid loss %s',value=>expect(()=>expenseLevel(value)).toThrow());
  it('apportions cents with stable ties at each precision',()=>{
    expect(splitEvenly('100',['B','C','A'],4)).toEqual({A:'33.3334',B:'33.3333',C:'33.3333'});
    expect(splitEvenly('0.01',['B','C','A'])).toEqual({A:'0.01',B:'0.00',C:'0.00'});
    for(let count=1;count<=4;count++){
      const percentages=splitEvenly('100',Array.from({length:count},(_,i)=>String(i)));
      const values=splitMoney('9999999999999999.99',Object.entries(percentages).map(([id,ratio])=>({id,ratio})),2,true);
      expect(sumMoney(Object.values(values))).toBe('9999999999999999.99');
    }
    for(const ratios of [['20','70'],['70','31'],['0','100'],['50.001','49.999']])expect(()=>splitMoney('100',ratios.map((ratio,i)=>({id:String(i),ratio})),2,true)).toThrow();
  });
  it('uses 12000 once, preserves a vacant role and splits direct responsibility equally',()=>{
    const categories=splitMoney('12000',[{id:'quality',ratio:'80'},{id:'delay',ratio:'20'}],2,true);
    expect(categories).toEqual({quality:'9600.00',delay:'2400.00'});
    const shares=[{role:'PRODUCTION',ratio:'80'},{role:'PMC',ratio:'20'}];
    const departments=departmentAmounts(categories.delay!,{shares},shares);
    expect(departments.map(d=>d.amount)).toEqual(['1920.00','480.00']);
    const calc=(amount:string,nature:string)=>proposedDecisions('YCWL202612140010101',amount,posts,{...output,nature},['APPLICATION']);
    const b=calc('1920.00','B');
    expect(b.company).toBe('1344.00');expect(b.finals.map(f=>f.amount)).toEqual(['57.60','57.60','144.00','144.00','115.20','57.60']);
    expect(b.finals[2]!.userId).toBeNull();
    const decisions=[calc('9600.00','A'),b,calc('480.00','C')];
    expect(decisions.map(d=>d.company)).toEqual(['4800.00','1344.00','480.00']);
    const finals=decisions.flatMap(d=>d.finals);
    expect(sumMoney(finals.filter(f=>!f.userId).map(f=>f.amount))).toBe('1344.00');
    expect(sumMoney(finals.filter(f=>f.userId).map(f=>f.amount))).toBe('4032.00');
    expect(sumMoney([...decisions.map(d=>d.company),...finals.map(f=>f.amount)])).toBe('12000.00');
    expect(b.finals[0]!.number).toBe('YCWL20261214001010101');
    expect(()=>expenseChildNumber('a',100)).toThrow();
  });
  it('rejects fabricated output, inapplicable positions and unacknowledged gaps',()=>{
    expect(()=>positions('50',rules,{},false)).toThrow();
    expect(()=>positions('50',rules,{DIRECTOR:[people[0]!]},true)).toThrow();
    expect(()=>positions('50',rules,{DIRECT:[people[0]!],MANAGER:[people[0]!]},true)).toThrow();
    for(const patch of [{amount:'50'},{nature:'D'},{skill:'UNKNOWN'},{evidence:['x']},{special:'SUPPLIER'},{review:true},{posts:[]}]){
      expect(()=>proposedDecisions('a','50',posts,{...output,...patch},['APPLICATION'])).toThrow();
    }
  });
  it('uses only exact local department matches and requires reasons for a deviation',()=>{
    const units=[{id:'one',name:'生产部',parent_id:'a'},{id:'two',name:'生产部',parent_id:'b'}];
    expect(mappedUnit('PRODUCTION','a',units,{})).toBe('one');expect(mappedUnit('PRODUCTION','c',units,{})).toBeNull();
    const child=[{id:'a',name:'事业一部',parent_id:null},{id:'b',name:'事业二部',parent_id:null},
      {id:'local',name:'一部生产部',parent_id:'a'},{id:'wrong',name:'二部生产部',parent_id:'a'},{id:'unrelated',name:'二部生管课',parent_id:'b'}];
    expect(mappedUnit('PRODUCTION','a',child,{})).toBe('local');
    expect(mappedUnit('PRODUCTION','a',[...child,...units],{})).toBeNull();
    expect(mappedUnit('PMC','b',child,{})).toBeNull();
    expect(()=>departmentAmounts('1',{shares:[{role:'PMC',ratio:'100'}]},[{role:'PMC',ratio:'0'}])).toThrow('调整原因');
  });
  it('accepts exact human amounts within the pool and preserves equal direct shares',()=>{
    const number='YCWL202612140010101',amount='1920.00';
    const proposal=proposedDecisions(number,amount,posts,output,['APPLICATION']);
    const finals=proposal.finals.map((f,i)=>({id:String(i),number:f.number,assignee_id:f.userId,amount:f.amount,payload:{...f,nature:'B'}}));
    const person={number,amount,payload:{posts,company:proposal.company}};
    const amounts=Object.fromEntries(finals.map(f=>[f.id,f.amount]));
    amounts['0']='60.00';amounts['1']='60.00';amounts['2']='139.20';
    const decision=humanAllocation(person,finals,{mode:'AMOUNT',nature:'B',amounts});
    expect(decision.rows.slice(0,3).map(r=>r.amount)).toEqual(['60.00','60.00','139.20']);
    expect(()=>humanAllocation(person,finals,{mode:'AMOUNT',nature:'B',amounts:{...amounts,'0':'60.01'}})).toThrow('承担总额');
    expect(()=>humanAllocation(person,finals,{mode:'AMOUNT',nature:'B',amounts:{...amounts,'0':'60.01','1':'59.99'}})).toThrow('须均摊');
  });
  it('protects the delivery boundary and pending appeals',()=>{
    const delivered=new Date('2026-12-30T23:59:45+08:00'),deadline=appealDeadline(delivered);
    expect(deadline.toISOString()).toBe('2027-01-04T15:59:45.000Z');
    const final={kind:'FINAL',status:'PROPOSED',assignee_id:'u',deadline,delivered_at:delivered};
    expect(canAppeal(final,'u',deadline)).toBe(true);expect(canAppeal({...final,appeal_used:true},'u',deadline)).toBe(false);expect(canAppeal(final,'x',deadline)).toBe(false);
    expect(canAppeal(final,'u',new Date(+deadline+1))).toBe(false);expect(canAppeal({...final,delivered_at:null},'u',deadline)).toBe(false);
    expect(()=>reconcile('12.00',[final],deadline)).toThrow();
  });
});
