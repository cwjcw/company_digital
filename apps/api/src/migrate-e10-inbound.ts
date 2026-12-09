import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import dataSource from './data-source';
import path from 'node:path';
import { e10InboundMigrationFiles } from './migration-files';

export async function migrateE10Inbound() {
  const base=dataSource.options as PostgresConnectionOptions;
  const db=new DataSource({...base,migrations:e10InboundMigrationFiles(path.join(__dirname,'migrations')),migrationsRun:false,
    extra:{...base.extra,connectionTimeoutMillis:10000,options:'-c lock_timeout=5s -c statement_timeout=60s -c transaction_timeout=90s'}});
  await db.initialize();
  try {
    const [column]=await db.query(`SELECT numeric_precision,numeric_scale FROM information_schema.columns
      WHERE table_schema='public' AND table_name='finished_goods_inbound' AND column_name='received_quantity'`);
    const [lineage]=await db.query(`SELECT count(*)::integer count FROM information_schema.columns WHERE table_schema='public'
      AND table_name='finished_goods_inbound' AND column_name IN ('tenant_id','staging_record_id')`);
    const [guard]=await db.query(`SELECT count(*)::integer count FROM pg_trigger WHERE tgrelid=to_regclass('finished_goods_inbound') AND tgname='protect_e10_inbound_fact' AND NOT tgisinternal`);
    const [ledger]=await db.query('SELECT COUNT(*)::integer count FROM migrations WHERE timestamp=1796760300000');
    if(!column)throw new Error('Inbound table missing');
    if(ledger.count){if(column.numeric_precision!==28||column.numeric_scale!==6||lineage.count!==2||guard.count!==1)throw new Error('Inbound ledger/schema mismatch');return [];}
    if(column.numeric_precision!==18||column.numeric_scale!==4||lineage.count!==0||guard.count!==0)throw new Error('Unexpected inbound precision before migration');
    const rows=await db.runMigrations({transaction:'all'});
    if(rows.length!==1||rows[0]?.name!=='E10InboundPrecision1796760300000')throw new Error('Unexpected migration set');
    return rows;
  } finally {await db.destroy();}
}
if(require.main===module)migrateE10Inbound().then(rows=>console.log(JSON.stringify({applied:rows.map(row=>row.name)})))
  .catch(()=>{console.error('E10 inbound precision migration refused or failed; inspect schema/ledger');process.exitCode=1;});
