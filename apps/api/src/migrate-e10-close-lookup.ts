import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import dataSource from './data-source';
import { e10CloseIndexSql, verifyCloseIndex } from './migrations-support/e10-close-lookup.sql';
import { E10CloseLookup1798079900000 } from './migrations/1798079900000-E10CloseLookup';

export async function migrateE10CloseLookup() {
  const base = dataSource.options as PostgresConnectionOptions;
  const db = new DataSource({...base,migrations:[E10CloseLookup1798079900000],migrationsRun:false,
    extra:{...base.extra,connectionTimeoutMillis:8000,options:'-c lock_timeout=3s -c statement_timeout=180000 -c max_parallel_maintenance_workers=0'}});
  await db.initialize();
  try {
    const [applied] = await db.query('SELECT name FROM migrations WHERE timestamp=$1',[1798079900000]);
    if (applied && applied.name !== E10CloseLookup1798079900000.name) throw new Error('Migration timestamp conflict');
    if (!(await verifyCloseIndex(db,!applied))) await db.query(e10CloseIndexSql(true));
    await verifyCloseIndex(db);
    if (applied) return [];
    const result=await db.runMigrations({transaction:'all'});
    if (result.length!==1 || result[0]?.name!==E10CloseLookup1798079900000.name) throw new Error('Unexpected migration set');
    return result.map(m=>m.name);
  } finally { await db.destroy(); }
}

if (require.main===module) migrateE10CloseLookup().then(result=>console.log(JSON.stringify(result)))
  .catch(()=>{console.error('E10结束状态索引未通过验证，停止发布。');process.exitCode=1;});
