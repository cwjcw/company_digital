import { abnormalExpenseBasicResources } from '@kdos/contracts';
import { hasSessionResourcePermission } from '../../shared/KdosDataTable';
type ExpenseNavigationItem={key:string;label:string;children?:Array<{key:string;label:string}>};
export const abnormalExpensePath='/abnormal-expense/extra-logistics';
/** One business navigation. Tasks, copies, histories and runtime configuration
 * remain scoped actions within the form rather than new primary labels. */
export function abnormalExpenseNavigation(user:Parameters<typeof hasSessionResourcePermission>[0]):ExpenseNavigationItem[]{
  const basics=abnormalExpenseBasicResources.filter(resource=>hasSessionResourcePermission(user,resource.code,'read')||!('readOnly' in resource)&&hasSessionResourcePermission(user,resource.code,'create'))
    .map(resource=>({key:`/abnormal-expense/basics/${resource.kind}`,label:resource.label}));
  return [...(basics.length?[{key:'abnormal-expense-basics',label:'基础表格',children:basics}]:[]),
    {key:abnormalExpensePath,label:'额外运杂费'}];
}
