import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import dataSource from './data-source';
import { RdExpectedBomBulkMaintenance1796180752904 } from './migrations/1796180752904-RdExpectedBomBulkMaintenance';

/** Runs only this additive BOM maintenance migration; never executes unrelated pending migrations. */
export async function migrateRdExpectedBomBulkMaintenance() {
  const base = dataSource.options as PostgresConnectionOptions;
  const db = new DataSource({ ...base, migrations: [RdExpectedBomBulkMaintenance1796180752904], migrationsRun: false,
    extra: { ...base.extra, connectionTimeoutMillis: 10000, options: '-c lock_timeout=5s -c statement_timeout=30s -c transaction_timeout=60s' } });
  await db.initialize();
  try {
    const [state] = await db.query(`SELECT
      to_regclass('rd_allocation_bom_state') IS NOT NULL AS state_exists,
      EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('rd_allocation_bom_state') AND attname='rd_expected_date' AND NOT attisdropped) AS date_exists,
      EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('rd_allocation_bom_state') AND attname='rd_expected_date_version' AND NOT attisdropped) AS version_exists,
      to_regclass('rd_bom_expected_date_import_previews') IS NOT NULL AS previews_exist`);
    if (!state.state_exists || !state.date_exists) throw new Error('Required R&D BOM date schema is absent');
    const ledger: Array<{timestamp:string}> = await db.query('SELECT timestamp FROM migrations');
    const applied = ledger.some(row => Number(row.timestamp) === 1796180752904);
    if (applied) {
      if (!state.version_exists || !state.previews_exist) throw new Error('Migration 1796180752904 ledger/schema mismatch');
      return [];
    }
    if (state.version_exists || state.previews_exist) throw new Error('Migration 1796180752904 schema exists without ledger entry; inspect without changing the ledger');
    const rows = await db.runMigrations({transaction:'all'});
    if (rows.length !== 1 || rows[0]?.name !== 'RdExpectedBomBulkMaintenance1796180752904') throw new Error('Unexpected migration set was executed');
    return rows;
  } finally { await db.destroy(); }
}

if (require.main === module) migrateRdExpectedBomBulkMaintenance()
  .then(rows => console.log(JSON.stringify({applied:rows.map(row=>row.name)})))
  .catch(() => { console.error('R&D expected BOM bulk maintenance migration refused or failed; inspect migration 1796180752904 schema and ledger.'); process.exitCode=1; });
