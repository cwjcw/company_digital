import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import dataSource from './data-source';
import path from 'node:path';
import { rdPmcRequiredBomDateMigrationFiles } from './migration-files';

/** Runs only the additive PMC BOM date migration and refuses partial/manual schema states. */
export async function migrateRdPmcRequiredBomDate() {
  const base=dataSource.options as PostgresConnectionOptions;
  const db=new DataSource({...base,migrations:rdPmcRequiredBomDateMigrationFiles(path.join(__dirname,'migrations')),migrationsRun:false,
    extra:{...base.extra,connectionTimeoutMillis:10000,options:'-c lock_timeout=5s -c statement_timeout=30s -c transaction_timeout=60s'}});
  await db.initialize();
  try {
    const [state]=await db.query(`SELECT to_regclass('rd_allocation_bom_state') IS NOT NULL state_exists,
      EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('rd_allocation_bom_state') AND attname='pmc_required_date' AND NOT attisdropped) date_exists,
      EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('rd_allocation_bom_state') AND attname='pmc_required_date_version' AND NOT attisdropped) version_exists`);
    if(!state.state_exists)throw new Error('R&D BOM state table is absent');
    const ledger:Array<{timestamp:string}>=await db.query('SELECT timestamp FROM migrations');
    const applied=ledger.some(row=>Number(row.timestamp)===1796760000000);
    if(applied){if(!state.date_exists||!state.version_exists)throw new Error('Migration ledger/schema mismatch');return[];}
    if(state.date_exists||state.version_exists)throw new Error('Migration schema exists without ledger entry; inspect without changing ledger');
    const rows=await db.runMigrations({transaction:'all'});
    if(rows.length!==1||rows[0]?.name!=='RdPmcRequiredBomDate1796760000000')throw new Error('Unexpected migration set was executed');
    return rows;
  }finally{await db.destroy();}
}
if(require.main===module)migrateRdPmcRequiredBomDate().then(rows=>console.log(JSON.stringify({applied:rows.map(row=>row.name)})))
  .catch(()=>{console.error('R&D PMC required BOM date migration refused or failed; inspect migration 1796760000000 schema and ledger.');process.exitCode=1;});
