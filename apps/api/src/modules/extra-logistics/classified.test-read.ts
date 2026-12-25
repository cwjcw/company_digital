import type {ExpenseActor} from './abnormal-expense.policy';

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isId=(value:unknown):value is string=>typeof value==='string'&&uuid.test(value);

// Additional SELECT scope only. Never derive test operator status from this grant.
// Use stable account and case UUIDs. Do not grant future cases in the same batch.
export function classifiedReadFilter(actor:ExpenseActor,params:unknown[],exporting=false):string{
  if(actor.abnormalExpenseTestMode===true)return 'true';
  const normal='record.test_batch_id IS NULL';
  if(exporting||!actor.moduleAdminCodes?.includes('abnormal-expense')||!actor.userId||!actor.tenantId)return normal;
  const raw=process.env.KDOS_ABNORMAL_TEST_READ_GRANT;
  if(!raw||raw.length>8192)return normal;
  try{
    const grant=JSON.parse(raw);
    if(!grant||typeof grant!=='object'||Array.isArray(grant)||
       Object.keys(grant).sort().join(',')!=='batchId,rootIds,tenantId,userId'||
       grant.tenantId!==actor.tenantId||!isId(grant.userId)||grant.userId!==actor.userId||
       !isId(grant.batchId)||!Array.isArray(grant.rootIds)||!grant.rootIds.length||
       grant.rootIds.length>100||!grant.rootIds.every(isId))return normal;
    const n=params.push(grant.batchId,grant.rootIds);
    return '('+normal+' OR (record.test_batch_id=$'+(n-1)+'::uuid AND record.id=ANY($'+n+'::uuid[])))';
  }catch{return normal;}
}
