import path from 'node:path';
import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import dataSource from './data-source';
import { rdBomInboundLookupIndexMigrationFiles } from './migration-files';
import { rdBomOrderLineIdentityIndexSql, rdBomInboundLineIdentityIndexSql } from './migrations-support/rd-bom-inbound-lookup-indexes.sql';

const indexNames=['idx_erp_staging_raw_order_line_identity','idx_erp_staging_raw_inbound_line_identity'];
function validExpectedIndex(name:string,definition:string,valid:boolean,ready:boolean) {
  const normalized=definition.toLowerCase().replaceAll('"','').replace(/\s+/g,'');
  const expected=name===indexNames[0]
    ? 'usingbtree(tenant_id,order_number,item_code,source_system,source_database,source_order_id)include(status_code)'
    : 'usingbtree(tenant_id,source_system,source_database,source_order_id,item_code)include(quantity,status_code)';
  return valid&&ready&&normalized.includes(expected)&&normalized.includes('record_type')&&normalized.includes('source_active')&&normalized.includes('coalesce(is_cancelled,false)=false');
}

/** Strict operator-only runner for the large ERP table's concurrent lookup indexes. */
export async function migrateRdBomInboundLookupIndexes() {
  const base=dataSource.options as PostgresConnectionOptions;
  const db=new DataSource({...base,migrations:rdBomInboundLookupIndexMigrationFiles(path.join(__dirname,'migrations')),migrationsRun:false,
    extra:{...base.extra,connectionTimeoutMillis:10000,options:'-c lock_timeout=5s -c statement_timeout=1800000'}});
  await db.initialize();
  try {
    const [table]=await db.query(`SELECT to_regclass('erp_staging_raw_records') IS NOT NULL AS exists`);
    if(!table?.exists)throw new Error('ERP staging table is absent');
    const ledger:Array<{timestamp:string}>=await db.query('SELECT timestamp FROM migrations');
    const applied=ledger.some(row=>Number(row.timestamp)===1796760100000);
    const existing:Array<{name:string;definition:string;valid:boolean;ready:boolean}>=await db.query(`
      SELECT c.relname name,pg_get_indexdef(i.indexrelid) definition,i.indisvalid valid,i.indisready ready
      FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
      WHERE c.relname=ANY($1::text[])`,[indexNames]);
    for(const index of existing)if(!validExpectedIndex(index.name,index.definition,index.valid,index.ready))throw new Error(`Unexpected or invalid index state: ${index.name}`);
    if(applied){if(existing.length!==indexNames.length)throw new Error('Migration ledger/index mismatch');return[];}
    if(!existing.some(index=>index.name===indexNames[0]))await db.query(rdBomOrderLineIdentityIndexSql(true));
    if(!existing.some(index=>index.name===indexNames[1]))await db.query(rdBomInboundLineIdentityIndexSql(true));
    const rows=await db.runMigrations({transaction:'all'});
    if(rows.length!==1||rows[0]?.name!=='RdBomInboundLookupIndexes1796760100000')throw new Error('Unexpected migration set was executed');
    return rows;
  }finally{await db.destroy();}
}

if(require.main===module)migrateRdBomInboundLookupIndexes().then(rows=>console.log(JSON.stringify({applied:rows.map(row=>row.name)})))
  .catch(()=>{console.error('R&D BOM inbound lookup index migration refused or failed; inspect index validity and migration 1796760100000 ledger.');process.exitCode=1;});
