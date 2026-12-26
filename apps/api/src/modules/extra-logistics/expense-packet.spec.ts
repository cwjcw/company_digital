import {combinedLegacyReview,sameApprover} from './approval-merge';
import {expensePacket} from './expense-packet';
import {ExpensePacketController} from './expense-packet.controller';
import {TablePrintService} from '../../common/printing/table-print.service';

const header={printedAt:'2026-12-23T01:00:00Z',printedBy:'打印人'};
const signature={actor:'internal-only',at:header.printedAt,opinion:'已核验',limitsChecked:true,vacantChecked:true,company:'700.00',assigned:'180.00',unassigned:'120.00'};
const form=():Record<string,any>=>({
  revision:1,document_no:'YCWL20261218001',readable:true,status:'ARCHIVED',loss:'1000.00',shares:[],
  application:{materials:{values:{basis:'实际'}},reason:'费用核查'},
  tasks:[
    {kind:'DEPARTMENT',status:'DONE',amount:'1000.00',payload:{category:'品质原因'}},
    {id:'p',kind:'PERSONAL',status:'DONE',amount:'1000.00',payload:{company:'700.00',finalCount:2}},
    {kind:'FINAL',status:'EFFECTIVE',parent_id:'p',amount:'180.00',assignee_id:'x',recipient:'某岗位',payload:{},delivered_at:'2020-01-01',deadline:'2020-01-06'},
    {kind:'FINAL',status:'EFFECTIVE',parent_id:'p',amount:'120.00',payload:{}},
    {kind:'REVIEW',status:'DONE',payload:{...signature,LIU_LIQIU:signature}}
  ]});
it('only shows financial reconciliation on a fully signed, reconciled, current, non-test case',()=>{
  const root=form(),packet=expensePacket(root,header);
  expect(packet.settlement).toBe(true);
  expect(packet.sections).toHaveLength(7);
  expect(JSON.stringify(packet)).not.toContain('internal-only');
  expect(packet.sections.at(-1)?.fields.flat()).toContain('120.00 元');
});
it.each(['test','estimate','incomplete','active','unbalanced','deadline','appeal','missing-person'])('denies a settlement sheet for %s',(key)=>{
  const r=form();
  if(key==='test')r.test_batch_id='batch';
  if(key==='estimate')r.application.materials.values.basis='预估';
  if(key==='incomplete')r.tasks.pop();
  if(key==='active')r.status='ACTIVE';
  if(key==='unbalanced')r.tasks[3].amount='119.99';
  if(key==='deadline')r.tasks[2].deadline='2999-02-01';
  if(key==='appeal')r.tasks.push({kind:'APPEAL',payload:{},status:'PENDING'});
  if(key==='missing-person')delete r.tasks[2].recipient;
  const packet=expensePacket(r,header);
  expect(packet.settlement).toBe(false);expect(packet.flag).toContain('不得扣款');
  expect(packet.sections.some(s=>s.title==='财务及人力核对单')).toBe(false);
});
it('requires the original signer, both roles and matching time for a single high value signature',()=>{
  const r=form(),v=r.tasks[4].payload;
  r.loss=r.tasks[0].amount=r.tasks[1].amount='6000.00';
  r.tasks[1].payload.company=v.company='5700.00';
  v.LIU_LIQIU={...signature,company:v.company};
  expect(expensePacket(r,header).settlement).toBe(false);
  v.mergedApproval={actor:signature.actor,recipient:signature.actor,at:signature.at,first:'LIU_LIQIU',additional:'GENERAL_MANAGER'};
  expect(expensePacket(r,header).settlement).toBe(true);
  expect(JSON.stringify(expensePacket(r,header))).toContain('同人合并审批一次');
  v.mergedApproval.recipient='different';
  expect(expensePacket(r,header).settlement).toBe(false);
  v.mergedApproval.recipient=signature.actor;
  v.mergedApproval.at='2024-12-01';
  expect(expensePacket(r,header).settlement).toBe(false);
});
it('never merges missing identities, proxy submissions, stale versions or timeouts',()=>{
  expect(sameApprover(null,null,null)).toBe(false);
  expect(sameApprover('','','')).toBe(false);
  expect(sameApprover('first','proxy','first')).toBe(false);
  const row={current_stage:'LIU_LIQIU',content_version:3,workflow_definition_snapshot:{assignments:{LIU_LIQIU:[{userId:'x'}],LIU_YIXIANG:[{userId:'x'}]}}};
  const task={assignee_id:'x',stage_key:'LIU_LIQIU',content_version:3,status:'APPROVED'};
  expect(combinedLegacyReview(row,[task])).toBe(true);
  expect(combinedLegacyReview(row,[{...task,status:'TIMED_OUT'}])).toBe(false);
  expect(combinedLegacyReview(row,[{...task,content_version:2}])).toBe(false);
  row.workflow_definition_snapshot.assignments.LIU_YIXIANG[0]!.userId='y';
  expect(combinedLegacyReview(row,[task])).toBe(false);
});
it('checks the platform grant, scope and test operator separately on each fetch',async()=>{
  const detail=jest.fn(async()=>({...form(),test_batch_id:'t'}));
  const ctrl=new ExpensePacketController({detail} as never,new TablePrintService({} as never,{} as never,{} as never));
  const who:any={user:{tenantId:'ISOLATED',sub:'x',permissions:[],moduleAdminCodes:['abnormal-expense']}};
  await expect(ctrl.document('doc',who)).rejects.toMatchObject({status:403});expect(detail).not.toHaveBeenCalled();
  who.user.permissions=['extra-logistics-expenses:*:batch_print'];
  await expect(ctrl.document('doc',who)).rejects.toMatchObject({status:403});
  who.user.abnormalExpenseTestMode=true;
  expect((await ctrl.document('doc',who)).settlement).toBe(false);
  expect(detail).toHaveBeenCalledTimes(2);
});
