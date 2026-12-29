import {expenseDay,materialInput,materialIssues,materialPlan,validateMaterials,localDutySummary,suggestedScenes} from '@kdos/contracts';
import {aiReadActor} from './extra-logistics-ai.authorization';
import {supportIn} from './expense-support.query';
import {materialEvidence} from './classified.ai';
it('excludes date placeholders, calendar overflow, late facts and wrong type',()=>{
  for(const d of ['1900-01-01','0001-01-01','2026-02-29','2026-05-02','9999-12-31',null,0])expect(expenseDay(d,'2026-05-01')).toBeNull();
  expect(expenseDay('2024-02-29')).toBe('2024-02-29');
});
it('distinguishes routed scenes from suggestions and fills unique unit and single fee',()=>{
  const c={stage:'department' as const,category:'交期原因',guided:true,itemUnit:'A / 个',fee:'空运费',singleCharge:true,loss:'19.01'};
  expect(suggestedScenes('图纸设计遗漏，导致漏发并加急')).toEqual(expect.arrayContaining(['D','P','L']));
  const d={extra:['P'],values:{lnormal:'10.99',ltype:'加急差价'}};
  expect(materialInput(c,d).values).toMatchObject({pitem:'A / 个',lprice:'30.00'});
  expect(materialInput({...c,singleCharge:false},d).values?.lprice).toBeUndefined();
  expect(materialInput(c,{...d,extra:[]}).values?.pitem).toBeUndefined();
});
it('uses structured job evidence instead of duplicated free text and guards dates, conflicts and hidden fields',()=>{
  const c={stage:'personal' as const,guided:true,named:true,asOf:'2026-12-01'};
  const values={jobRef:'工单 123',duty:'发货前检验',performance:'存在偏差',dutyKind:'有效制度',sopVersion:'S-03/V5',validFrom:'2025-01-01',
    trainingRef:'签收记录01',ability:'是',causality:'可以',statement:'已核无异议',defence:'询问笔录01'};
  const s=validateMaterials(c,{values,extra:[]});
  expect(localDutySummary(s)).toContain('工单 123');
  expect(materialEvidence(s,String)?.unresolved).toBe(false);
  expect(materialIssues(c,{values:{...values,validFrom:'2026-12-05'}})).toHaveProperty('validFrom');
  expect(materialIssues(c,{values:{...values,performance:'客观受限'}})).toHaveProperty('ability');
  expect(materialPlan(c,{values:{...values,statement:'尚未取得'}}).gap).toBe(true);
  expect(()=>validateMaterials(c,{extra:[],values:{...values,delegationRef:'绕过'}})).toThrow();
  expect(materialIssues({...c,guided:false},{values})).toHaveProperty('departmentFact');
  expect(materialInput({...c,named:false},{values}).values).toEqual({});
});
it('checks the evidence projection and drops conflicting dates without an unrestricted grant',async()=>{
  const actor=aiReadActor({tenantId:'T',userId:'U',permissions:['*']},true);
  expect(actor.permissions).toContain('sales-orders:plannedDeliveryDate:read');
  expect(actor.permissions).not.toContain('sales-orders:price:read');
  const m={query:jest.fn(async(sql:string)=>sql.includes('FROM sales_orders')?[{item:'I',planned:'2026-02-01'},{item:'I',planned:'2026-01-31'}]:[])};
  const a={customer_code:'C',order_number:'O',item_codes:['I'],initiatedOn:'2026-02-01'};
  const denied=await supportIn(m as never,{...actor,tableDataScopes:[]},a);
  expect(m.query).not.toHaveBeenCalled();expect(denied.lines).toEqual([]);
  const full=await supportIn(m as never,actor,a);
  expect(full.lines).toEqual([]);expect(full.notes.join()).toContain('不唯一');
});
