import {materialPlan,materialInput,materialIssues,validateMaterials,type MaterialContext} from '@kdos/contracts';
import {materialEvidence} from './classified.ai';

const app:MaterialContext={stage:'application',amount:'100.00',hasFile:true};
const basic={fee:'空运费',basis:'实际',multi:'否',conflict:'否'};
const from=(category:string,condition=''):MaterialContext=>({stage:'department',category,condition,fee:'空运费',categories:['品质原因','交期原因']});
describe('分阶段补充材料',()=>{
  it('只复用实际费用凭证，预估保留测算依据，不接受原单金额回传',()=>{
    const d={values:{...basic,feeProof:'是'},extra:[]};
    expect(validateMaterials(app,d).values).toEqual(d.values);
    expect(()=>validateMaterials(app,{...d,values:basic})).toThrow('附件含本次费用凭证');
    expect(()=>validateMaterials(app,{...d,values:{...basic,feeProof:'否'}})).toThrow('测算依据');
    expect(validateMaterials(app,{...d,values:{...basic,feeProof:'否',costRef:'账单 3 号'}}).values.costRef).toBe('账单 3 号');
    expect(()=>validateMaterials(app,{...d,values:{...basic,amount:'2'}})).toThrow('隐藏');
    expect(()=>validateMaterials(app,{...d,values:{...basic,basis:'预估'}})).toThrow('依据');
    expect(()=>validateMaterials({...app,hasFile:false},{...d,values:basic})).toThrow('凭证');
    expect(()=>validateMaterials({...app,hasFile:false},d)).toThrow('隐藏');
    expect(()=>validateMaterials(app,{...d,version:1})).toThrow();
    expect(()=>validateMaterials(app,{...d,extra:['D']})).toThrow();
  });
  it('按分类、适用情形及供应商选择场景，计费只交到一个来源',()=>{
    expect(materialPlan(from('品质原因')).groups).toEqual(['Q']);
    expect(materialPlan(from('交期原因')).groups).toEqual(['T','L']);
    expect(materialPlan(from('品质原因','图纸漏装')).groups).toEqual(['Q','P','D']);
    expect(materialPlan(from('客户原因')).groups).toEqual(['C']);
    expect(materialPlan(from('客情维护')).groups).toEqual(['C']);
    expect(materialPlan({...from('交期原因'),supplier:'供应商'}).groups).toContain('V');
    expect(materialPlan(from('交期原因','运输损坏需报关')).groups).toEqual(expect.arrayContaining(['H','X']));
  });
  it('一次确认材料完整性，一笔费用按多因分摊只补依据，校验整单差价',()=>{
    const c={...app,categories:['品质原因','交期原因']};
    const d={values:{...basic,feeProof:'是',mreason:'同一账单按实际工时占比分配'},extra:[]};
    expect(validateMaterials(c,d).groups).toContain('M');
    expect(()=>validateMaterials(c,{...d,values:{...d.values,conflict:''}})).toThrow('冲突');
    expect(()=>validateMaterials(c,{...d,values:{...d.values,mreason:''}})).toThrow('分摊依据');
    const freight={...from('交期原因'),singleCharge:true,amount:'60',loss:'100'};
    expect(materialIssues(freight,{values:{lprice:'150',lnormal:'50'}}).lprice).toBeUndefined();
    expect(materialIssues(freight,{values:{lprice:'110',lnormal:'50'}}).lprice).toBeTruthy();
  });
  it('按分对账并阻止同一行重复使用',()=>{
    const d={extra:[],values:{...basic,multi:'是',mdup:'未发现',mrefs:'订单与凭证核对',mreason:'核对运输明细',mlines:[['配件','FX1','0.11'],['运输','FX2','99.89']]}};
    expect(validateMaterials(app,d)).toBeTruthy();
    expect(validateMaterials({...app,hasFile:false},d).values.mlines).toHaveLength(2);
    d.values.mlines[0]![2]='0.12';expect(()=>validateMaterials(app,d)).toThrow('合计');
    d.values.mlines[1]![1]='fx1';expect(()=>validateMaterials(app,d)).toThrow('重复');
    expect(materialIssues({...from('交期原因'),singleCharge:true,amount:'100'},{values:{lprice:'151',lnormal:'50'}}).lprice).toBeTruthy();
  });
  it('不接受跨阶段和已隐藏字段，具名时才追加岗位要求',()=>{
    const c:MaterialContext={stage:'personal',named:false};
    const d={extra:[],values:{duty:'首检要求',defence:'提交反证'}};
    expect(materialInput(c,d).values).toEqual({});
    expect(()=>validateMaterials(c,d)).toThrow('隐藏');
    expect(()=>validateMaterials({...c,named:true},d)).toThrow('职责');
    expect(validateMaterials({...c,named:true,fact:'执行首检有记录'},d)).toBeTruthy();
    expect(materialIssues(from('品质原因'),{values:{qtotal:'2',qbad:'3'}}).qbad).toBeTruthy();
    expect(materialIssues(from('交期原因'),{values:{tplan:'2026-02-31T00:00'}}).tplan).toBeTruthy();
  });
  it('未决信息需取证人和日期，模型不接收路径或管理日期',()=>{
    const c:MaterialContext={stage:'more'};
    const d={extra:[],values:{verified:'仍需核实',missing:'向品管索取 https://private.local/picture',due:'2027-03-04'}};
    const frozen=materialEvidence(validateMaterials(c,d),String);
    expect(frozen?.unresolved).toBe(true);
    expect(JSON.stringify(frozen)).not.toMatch(/private\.local|2027-03/);
    expect(()=>validateMaterials(c,{...d,values:{verified:'已补齐'}})).toThrow('凭证');
    expect(validateMaterials({...c,hasFile:true},{...d,values:{verified:'已补齐'}})).toBeTruthy();
  });
});
