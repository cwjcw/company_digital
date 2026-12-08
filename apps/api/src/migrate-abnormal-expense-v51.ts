import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import source from './data-source';
import { AbnormalResponsibilityHistory1796622000000 } from './migrations/1796622000000-AbnormalResponsibilityHistory';
import { AbnormalExpenseFoundation1796622060000 } from './migrations/1796622060000-AbnormalExpenseFoundation';
import { ExtraLogisticsExpenses1796622120000 } from './migrations/1796622120000-ExtraLogisticsExpenses';
import { SalesDeliveryProjection1796622180000 } from './migrations/1796622180000-SalesDeliveryProjection';
import { AbnormalRuntimeFailureNotification1796622240000 } from './migrations/1796622240000-AbnormalRuntimeFailureNotification';
import { LegacyAbnormalCostReadonly1796622300000 } from './migrations/1796622300000-LegacyAbnormalCostReadonly';

/** Explicit release whitelist. Never runs unrelated pending migrations. */
export async function migrateAbnormalExpenseV51() {
  const migrations = [AbnormalResponsibilityHistory1796622000000, AbnormalExpenseFoundation1796622060000,
    ExtraLogisticsExpenses1796622120000, SalesDeliveryProjection1796622180000,
    AbnormalRuntimeFailureNotification1796622240000, LegacyAbnormalCostReadonly1796622300000];
  const base = source.options as PostgresConnectionOptions;
  const db = new DataSource({...base, migrations, migrationsRun:false,
    extra:{...base.extra,connectionTimeoutMillis:10000,options:'-c lock_timeout=5s -c statement_timeout=120s -c transaction_timeout=300s'}});
  await db.initialize();
  const lock = db.createQueryRunner();
  try {
    const [gate] = await lock.query("SELECT pg_try_advisory_lock(hashtextextended('abnormal-expense-v51-migration',0)) acquired");
    if(!gate.acquired)throw Error('Migration already running');
    const [state] = await db.query(`SELECT to_regclass('migrations') IS NOT NULL ledger,
      to_regclass('abnormal_responsibility_requests') IS NOT NULL AND to_regclass('abnormal_responsibility_judgments') IS NOT NULL
      AND to_regclass('abnormal_cost_bearing_rules') IS NOT NULL AND to_regclass('erp_projection_consumers') IS NOT NULL
      AND to_regclass('notification_rules') IS NOT NULL AND to_regclass('audit_logs') IS NOT NULL prerequisites`);
    if(!state.ledger||!state.prerequisites)throw Error('Missing prerequisites');
    const ledger:Array<{timestamp:string;name:string}> = await db.query('SELECT timestamp,name FROM migrations');
    const applied=migrations.map(m=>ledger.some(row=>row.name===m.name&&Number(row.timestamp)===Number(m.name.slice(-13))));
    if(applied.some((value,index)=>value&&applied.slice(0,index).some(previous=>!previous)))throw Error('Migration ledger is not a prefix');
    const [schema] = await db.query(`SELECT
      to_regclass('abnormal_responsibility_documents') IS NOT NULL history,
      to_regclass('abnormal_department_responsibility_rules') IS NOT NULL foundation,
      to_regclass('extra_logistics_expenses') IS NOT NULL expenses,
      to_regclass('sales_delivery_read_model') IS NOT NULL sales,
      to_regclass('ix_extra_logistics_runtime_ledger') IS NOT NULL runtime,
      (SELECT count(*)=4 FROM pg_trigger WHERE tgname='tr_legacy_abnormal_readonly' AND NOT tgisinternal
        AND tgrelid IN('abnormal_responsibility_requests'::regclass,'abnormal_responsibility_judgments'::regclass,'abnormal_categories'::regclass,'abnormal_cost_attachments'::regclass)) retired`);
    if(Object.values(schema).some((value,index)=>value!==applied[index]))throw Error('Migration ledger/schema mismatch');
    const rows=await db.runMigrations({transaction:'all'});
    if(rows.length!==applied.filter(value=>!value).length||rows.some(row=>!migrations.some(m=>m.name===row.name)))throw Error('Unexpected migration set');
    return rows;
  } finally {
    await lock.query("SELECT pg_advisory_unlock(hashtextextended('abnormal-expense-v51-migration',0))").catch(()=>undefined);
    await lock.release();await db.destroy();
  }
}
if(require.main===module)migrateAbnormalExpenseV51().then(rows=>console.log(JSON.stringify({applied:rows.map(row=>row.name)})))
  .catch(()=>{console.error('V5.1 migration refused or failed; inspect prerequisites, ledger/schema, and in-flight legacy notifications.');process.exitCode=1;});
