import { abnormalExpenseBasicResources } from '@kdos/contracts';
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const idPattern=new RegExp(`^${uuid}$`,'i');
const current=new RegExp(`^/abnormal-expense/extra-logistics(?:/(${uuid}))?/?$`,'i');
const old=new RegExp(`^/workflow/abnormal-cost/(?:requests|judgments|categories|severities|expense-categories|bearing-rules|orders)(?:/${uuid})?/?$`,'i');
const basicKinds=new Set<string>(abnormalExpenseBasicResources.map(resource=>resource.kind));
/** Preserve only known same-origin expense targets through login. This grants
 * no record/task/copy access; each destination still fetches authorized details. */
export function isAbnormalExpenseLoginTarget(pathname:string,search=''){
  if(typeof pathname!=='string'||typeof search!=='string'||pathname.length>500||search.length>200)return false;
  const match=current.exec(pathname),params=new URLSearchParams(search);
  if(match){const entries=[...params.entries()];return entries.length===0||!match[1]&&entries.length===1&&entries[0]![0]==='case'&&idPattern.test(entries[0]![1])||Boolean(match[1])&&entries.length===1&&['task','copy'].includes(entries[0]![0])&&idPattern.test(entries[0]![1]);}
  if(params.size)return false;
  if(pathname==='/abnormal-expense/sample-review')return true;
  if(old.test(pathname))return true;
  const basic=new RegExp(`^/abnormal-expense/basics/([a-z-]+)(?:/${uuid})?/?$`,'i').exec(pathname);
  return Boolean(basic&&basicKinds.has(basic[1]!));
}
