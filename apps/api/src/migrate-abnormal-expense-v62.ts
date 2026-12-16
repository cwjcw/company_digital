import {DataSource} from 'typeorm';
import type {PostgresConnectionOptions} from 'typeorm/driver/postgres/PostgresConnectionOptions';
import source from './data-source';
import {DepartmentApprover1797206400000} from './migrations/1797206400000-DepartmentApprover';
import {ClassifiedExpense1797206460000} from './migrations/1797206460000-ClassifiedExpense';
import {AbnormalExpenseTestMode1797400800000} from './migrations/1797400800000-AbnormalExpenseTestMode';
import {AbnormalRuntimeRecoveryNotification1797426000000} from './migrations/1797426000000-AbnormalRuntimeRecoveryNotification';

export async function migrateAbnormalExpenseV62(){
  const migrations=[DepartmentApprover1797206400000,ClassifiedExpense1797206460000,AbnormalExpenseTestMode1797400800000,AbnormalRuntimeRecoveryNotification1797426000000];
  const base=source.options as PostgresConnectionOptions;
  const db=new DataSource({...base,migrations,migrationsRun:false,synchronize:false,
    extra:{...base.extra,connectionTimeoutMillis:10000,options:'-c lock_timeout=5s -c statement_timeout=120s -c transaction_timeout=300s'}});
  await db.initialize();
  const lock=db.createQueryRunner();
  try{
    const [gate]=await lock.query("SELECT pg_try_advisory_lock(hashtextextended('abnormal-expense-v62-migration',0)) acquired");
    if(!gate.acquired)throw Error('Migration already running');
    const [state]=await lock.query(`SELECT EXISTS(SELECT FROM migrations WHERE timestamp=1796622300000) AS ready,
      EXISTS(SELECT FROM pg_attribute WHERE attrelid='organization_units'::regclass AND attname='approval_user_id' AND NOT attisdropped) AS approver,
      (SELECT count(*)::int FROM unnest(ARRAY['classified_tasks','classified_expenses','classified_shares','classified_ai_runs','abnormal_ai_amount_rules']) AS r WHERE to_regclass(r) IS NOT NULL) AS relations,
      to_regclass('abnormal_expense_test_batches') IS NOT NULL AS test_batches,
      EXISTS(SELECT FROM pg_attribute WHERE attrelid=to_regclass('classified_expenses') AND attname='test_batch_id' AND NOT attisdropped) AS test_expenses`);
    const ledger=await lock.query('SELECT name,timestamp FROM migrations WHERE timestamp IN (1797206400000,1797206460000,1797400800000,1797426000000) ORDER BY timestamp');
    if(!state.ready||ledger.some((r:{name:string;timestamp:string},i:number)=>r.name!==migrations[i]?.name||!r.name.endsWith(String(r.timestamp)))||
      state.approver!==(ledger.length>=1)||state.relations!==(ledger.length>=2?5:0)||
      state.test_batches!==(ledger.length>=3)||state.test_expenses!==(ledger.length>=3))throw Error('Schema and migration ledger disagree');
    return await db.runMigrations({transaction:'all'});
  }finally{
    try{await lock.query("SELECT pg_advisory_unlock(hashtextextended('abnormal-expense-v62-migration',0))");}
    finally{await lock.release();await db.destroy();}
  }
}
if(require.main===module)migrateAbnormalExpenseV62().then(rows=>console.log(JSON.stringify({applied:rows.map(r=>r.name)})))
  .catch((error:unknown)=>{const message=error instanceof Error?error.message:'unknown failure';console.error(`ABNORMAL_EXPENSE_V62_MIGRATION_FAILED: ${message}`);process.exitCode=1;});
