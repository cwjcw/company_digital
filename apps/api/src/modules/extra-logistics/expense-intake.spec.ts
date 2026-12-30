import {expenseAmounts,prioritizedUnits,materialPlan,intakeValue} from '@kdos/contracts';
import {dutyReport,applicableDuties,dutyCatalog} from './expense-duties';
it('prioritizes six departments without removing others',()=>{
  const names=['事业一部','事业二部','事业三部','事业四部','采购部','研发中心','其他','物控'];
  const rows=names.map((name,id)=>({name,id:String(id)})).reverse();
  expect(prioritizedUnits(rows,{}).map(r=>r.name)).toEqual([...names.slice(0,6),'物控','其他']);
});
it('checks estimates and incident fields on the server',()=>{
  expect(expenseAmounts('20')).toEqual({estimatedLoss:'20.00',loss:'20.00'});
  expect(expenseAmounts('20','18.34').loss).toBe('18.34');
  expect(()=>expenseAmounts('0.001')).toThrow();
  expect(()=>intakeValue({stage:'伪造',event:'错漏'})).toThrow();
  expect(()=>intakeValue({stage:'设计出图',event:'错漏',assignee:'x'})).toThrow();
});
it('keeps permitted legacy input but hides removed fields on compact forms',()=>{
  const plan=(compact:boolean)=>materialPlan({category:'交期原因',stage:'department',guided:true,compact},{values:{talert:'否'}}).fields.map(f=>f.id);
  for(const name of ['firstStep','tno']){expect(plan(true)).not.toContain(name);expect(plan(false)).toContain(name);}
});
it('accepts a reason for vacant posts and rejects invented duty documents',()=>{
  expect(dutyReport({vacancy:'经核实岗位空缺'},{},[]).materials.values).toEqual({vacancy:'经核实岗位空缺'});
  const data={statement:'已核无异议',record:'现场未按图检验',functionId:'fake',jobs:{DIRECT:{action:'检查放行',result:'未执行',impact:'可以',ability:'是'}}};
  expect(()=>dutyReport(data,{DIRECT:['1']},[])).toThrow(/职能/);
  expect(()=>dutyReport(data,{MANAGER:['1']},[])).toThrow();
});
it('limits the catalog to the matching department and tenant',async()=>{
  const file={key:'file',kind:'岗位',name:'岗位.docx',org:'PMC中心',unit:'计划管理部',job:'计划员',items:[{title:'排程',owners:'计划员',detail:'内部正文'}]};
  const get=jest.fn(async()=>({body:Buffer.from(JSON.stringify([file]))}));
  const data=await dutyCatalog({get} as never,'tenant-1');
  expect(get).toHaveBeenCalledWith('.private/expense-duties/tenant-1/catalog.json');
  expect(applicableDuties(data,['公司','事业三部'])).toHaveLength(0);
  const jobs=applicableDuties(data,['公司','计划中心','计划管理部']);
  expect(jobs[0]?.title).toBe('排程');expect(JSON.stringify(jobs)).not.toContain('内部正文');
});
