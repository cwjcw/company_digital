import { describe, expect, it } from 'vitest';
import { abnormalDepartmentRoles, abnormalDepartmentRuleSeeds, abnormalJudgmentFactors, abnormalNatureRules, abnormalOccurrenceStages, abnormalPersonnelReferences, abnormalSeverityBands } from './abnormal-expense-policy';
describe('reviewed V5.1 formal policy seed catalog',()=>{
  it('keeps all 25 source department rules with explicit structured allocation and an exact equal-share mode',()=>{
    expect(abnormalDepartmentRuleSeeds).toHaveLength(25);expect(new Set(abnormalDepartmentRuleSeeds.map(r=>r.code)).size).toBe(25);
    expect(abnormalDepartmentRuleSeeds.filter(r=>r.clause.startsWith('7.1'))).toHaveLength(12);expect(abnormalDepartmentRuleSeeds.filter(r=>r.clause.startsWith('7.2'))).toHaveLength(7);expect(abnormalDepartmentRuleSeeds.filter(r=>r.clause.startsWith('7.3'))).toHaveLength(6);
    for(const rule of abnormalDepartmentRuleSeeds){
      for(const share of rule.shares)expect(abnormalDepartmentRoles.some(([code])=>code===share.role)).toBe(true);
      if(rule.splitMode==='PERCENT')expect(rule.shares.reduce((sum,s)=>sum+Number(s.ratio),0)).toBe(100);
      else expect(rule.shares.map(s=>s.ratio)).toEqual([null,null,null]);
    }
  });
  it('keeps undefined supplier/dispute splits unknown and role references separate from automatic punishment',()=>{
    expect(abnormalNatureRules).toHaveLength(5);expect(abnormalNatureRules[3].companyRatio).toBeNull();expect(abnormalNatureRules[4].responsibleUnitRatio).toBeNull();
    for(const level of ['general','serious','major','catastrophic'] as const)expect(abnormalPersonnelReferences.reduce((sum,row)=>sum+Number(row[level]??0),0)).toBe(100);
    expect(abnormalPersonnelReferences[4].general).toBeNull();
  });
  it('includes the confirmed low-amount band, seven factors and twelve stages without conflating process registries',()=>{
    expect(abnormalSeverityBands[0]).toMatchObject({lower:'0.00',upper:'10000.00',includeLower:true});
    expect(abnormalJudgmentFactors).toHaveLength(7);expect(abnormalOccurrenceStages).toHaveLength(12);expect(abnormalOccurrenceStages.every(s=>s.enabled)).toBe(true);
  });
});
