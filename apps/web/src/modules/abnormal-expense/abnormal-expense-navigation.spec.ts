import { describe,expect,it } from 'vitest';
import { abnormalExpenseNavigation,abnormalExpensePath } from './abnormal-expense-navigation';
describe('independent abnormal expense navigation',()=>{
  it('provides exactly two primary entries and eight basic leaves for an administrator',()=>{
    const navigation=abnormalExpenseNavigation({isSystemAdmin:true});expect(navigation.map(item=>item.label)).toEqual(['基础表格','额外运杂费']);
    expect(navigation[0]!.children).toHaveLength(8);expect(new Set(navigation[0]!.children!.map(item=>item.key)).size).toBe(8);expect(navigation[1]!.key).toBe(abnormalExpensePath);
    expect(JSON.stringify(navigation)).not.toMatch(/工作日历|AI运行|审批任务|统计|抄送|权限管理/);
  });
  it('keeps actual basic permissions and intrinsic assigned-task entry without inventing table grants',()=>{
    const user={permissions:['abnormal-occurrence-stages:*:read']},navigation=abnormalExpenseNavigation(user);
    expect(navigation[0]!.children?.map(item=>item.label)).toEqual(['异常发生环节']);expect(navigation.at(-1)!.key).toBe(abnormalExpensePath);expect(user.permissions).toEqual(['abnormal-occurrence-stages:*:read']);
    expect(abnormalExpenseNavigation({permissions:[]})).toEqual([{key:abnormalExpensePath,label:'额外运杂费'}]);
  });
});
