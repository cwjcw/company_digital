import { describe,expect,it } from 'vitest';
import { isAbnormalExpenseLoginTarget } from './abnormal-expense-links';
const id='019b0000-0000-7000-8000-000000000001',other='019b0000-0000-7000-8000-000000000002';
describe('validated expense notification/login targets',()=>{
  it('preserves new main, assigned task and frozen archive-copy links without granting access',()=>{
    expect(isAbnormalExpenseLoginTarget('/abnormal-expense/extra-logistics')).toBe(true);
    expect(isAbnormalExpenseLoginTarget('/abnormal-expense/extra-logistics/'+id)).toBe(true);
    for(const key of ['task','copy'])expect(isAbnormalExpenseLoginTarget('/abnormal-expense/extra-logistics/'+id,`?${key}=${other}`)).toBe(true);
  });
  it('preserves retained old list/detail links and migrated basics',()=>{
    for(const kind of ['requests','judgments','categories','severities','expense-categories','bearing-rules','orders']){
      expect(isAbnormalExpenseLoginTarget('/workflow/abnormal-cost/'+kind)).toBe(true);expect(isAbnormalExpenseLoginTarget(`/workflow/abnormal-cost/${kind}/${id}`)).toBe(true);
    }
    expect(isAbnormalExpenseLoginTarget(`/abnormal-expense/basics/severities/${id}`)).toBe(true);
  });
  it.each([
    ['https://example.com/abnormal-expense/extra-logistics',''],['//example.com/abnormal-expense/extra-logistics',''],
    ['/abnormal-expense/extra-logistics/not-a-uuid',''],['/abnormal-expense/basics/unknown',''],['/abnormal-expense/basics/%2e%2e',''],
    ['/abnormal-expense/extra-logistics','?task='+id],['/abnormal-expense/extra-logistics/'+id,'?task=unknown'],
    ['/abnormal-expense/extra-logistics/'+id,`?task=${other}&copy=${id}`],['/abnormal-expense/extra-logistics/'+id,`?task=${other}&task=${other}`],
    ['/abnormal-expense/extra-logistics/'+id,'?redirect=https://example.com'],['/workflow/abnormal-cost/judgments/'+id,'?task='+other]
  ])('rejects an invalid, ambiguous or external target %s %s',(path,search)=>expect(isAbnormalExpenseLoginTarget(path,search)).toBe(false));
});
