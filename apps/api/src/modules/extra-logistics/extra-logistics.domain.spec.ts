import { approvalAssignees, approvalChangeReason, approvalDeadline, assertApprovalTask, expenseSeverity, fourPartyAmounts, nextApproval, validateEconomicSubjects, type ApprovalTaskState } from './extra-logistics.domain';
describe('extra logistics V5.1 deterministic domain',()=>{
  it.each([['0','一般事故'],['999.99','一般事故'],['1000','一般事故'],['10000','一般事故'],['10000.01','严重事故'],['50000','严重事故'],['50000.01','重大事故'],['100000','重大事故'],['100000.01','特大事故']])('classifies %s as %s without using severity as a personal ratio', (amount,level)=>expect(expenseSeverity(amount)).toBe(level));
  it('keeps exact cent totals for four parties and distinguishes unknown from zero',()=>{
    const ratios={company:'25.0',department:'25.0',personnel:'25.0',third_party:'25.0'};
    expect(Object.values(fourPartyAmounts('0.03',ratios,true)).sort()).toEqual(['0.00','0.01','0.01','0.01']);
    expect(fourPartyAmounts('0',{...ratios,company:null})).toEqual({company:null,department:null,personnel:null,third_party:null});
    expect(()=>fourPartyAmounts('100',{company:'50',department:'30',personnel:'10',third_party:'0'},true)).toThrow('100%');
    expect(()=>fourPartyAmounts('-1',ratios)).toThrow();
  });
  it('does not substitute a manager for an unspecified responsible person or archive without human confirmation',()=>{
    const ratios={company:'0',department:'0',personnel:'100',third_party:'0'};
    expect(()=>validateEconomicSubjects('100',ratios,[],new Set())).toThrow('个人');
    const subject={id:'stable',party:'personnel' as const,subjectId:'real-user',ratio:'100',facts:'实际职责偏差及因果',humanConfirmed:false};
    expect(()=>validateEconomicSubjects('100',ratios,[subject],new Set(['real-user']))).toThrow('人工确认');
    expect(validateEconomicSubjects('100',ratios,[{...subject,humanConfirmed:true}],new Set(['real-user'])).amounts).toEqual({stable:'100.00'});
  });
  it.each([
    ['2026-12-04T15:30:12.123+08:00','2026-12-09T07:30:12.123Z'],
    ['2026-12-07T23:59:59.999+08:00','2026-12-12T15:59:59.999Z'],
    ['2026-12-30T00:00:00+08:00','2027-01-03T16:00:00.000Z'],
    ['2028-02-25T09:00:00+08:00','2028-03-01T01:00:00.000Z']
  ])('uses five calendar days from %s without excluding weekends or holidays',(start,end)=>{
    expect(approvalDeadline(new Date(start)).toISOString()).toBe(end);
  });
  const task=(status:ApprovalTaskState['status']='APPROVED',stage:ApprovalTaskState['stage']='LIU_LIQIU'):ApprovalTaskState=>({id:'task',assigneeId:'user',representedRoles:['role'],stage,contentVersion:2,status,dueAt:'2026-12-09T09:00:00+08:00'});
  it('deduplicates multiple department roles by stable assignee ID',()=>{
    expect(approvalAssignees([{userId:'u',role:'D1'},{userId:'u',role:'D2'},{userId:'u',role:'D1'}])).toEqual([{userId:'u',roles:['D1','D2']}]);
  });
  it('keeps parallel stages open until all tasks finish, and requires reapproval of changed content',()=>{
    const a=task('APPROVED','DEPARTMENT'),b={...task('PENDING','DEPARTMENT'),id:'b',assigneeId:'another-user'};
    expect(nextApproval('DEPARTMENT',[a,b],2,'100',true)).toBeNull();
    expect(nextApproval('DEPARTMENT',[a,{...b,status:'TIMED_OUT'}],2,'100',false)).toBe('MARKETING_FINANCE');
    expect(nextApproval('DEPARTMENT',[a],3,'100',true)).toBeNull();
  });
  it('uses the final Liu Liqiu amount, retains an entered Liu Yixiang node and distinguishes timeout from approval',()=>{
    expect(nextApproval('LIU_LIQIU',[task()],2,'5000',true)).toBe('ARCHIVED');
    expect(nextApproval('LIU_LIQIU',[task()],2,'5000.01',true)).toBe('LIU_YIXIANG');
    expect(nextApproval('LIU_YIXIANG',[task('APPROVED','LIU_YIXIANG')],2,'4999',true)).toBe('ARCHIVED');
    expect(nextApproval('LIU_LIQIU',[task('TIMED_OUT')],2,'100',false)).toBe('PENDING_REVIEW');
  });
  it('requires modification reasons and rejects expired or stale human actions',()=>{
    expect(()=>approvalChangeReason({actual_amount:'1.00'},{actual_amount:'2.00'},'')).toThrow('修改原因');
    expect(approvalChangeReason({actual_amount:'1.00'},{actual_amount:'1.00'},'')).toEqual([]);
    expect(()=>assertApprovalTask(task('PENDING'),'user',2,new Date('2026-12-09T09:00:00+08:00'))).toThrow('超时');
    expect(()=>assertApprovalTask(task('PENDING'),'user',1,new Date('2026-12-08T09:00:00+08:00'))).toThrow();
  });
});
