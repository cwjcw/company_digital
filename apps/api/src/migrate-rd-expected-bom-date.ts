import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import dataSource from './data-source';
import { RdExpectedBomDate1722920140000 } from './migrations/1722920140000-RdExpectedBomDate';

/** Operator-only runner for this additive migration; never executes unrelated pending migrations. */
export async function migrateRdExpectedBomDate() {
  const base = dataSource.options as PostgresConnectionOptions;
  const db = new DataSource({ ...base, migrations: [RdExpectedBomDate1722920140000], migrationsRun: false,
    extra: { ...base.extra, connectionTimeoutMillis: 10000, options: '-c lock_timeout=5s -c statement_timeout=30s -c transaction_timeout=60s' } });
  await db.initialize();
  try {
    const [state] = await db.query(`SELECT to_regclass('rd_allocation_bom_state') IS NOT NULL AS table_exists,
      EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('rd_allocation_bom_state') AND attname='rd_expected_date' AND NOT attisdropped) AS column_exists`);
    if (!state.table_exists) throw new Error('Required R&D BOM tracking table is absent');
    const ledger = await db.query('SELECT timestamp FROM migrations');
    const applied = ledger.some((row: { timestamp: string }) => Number(row.timestamp) === 1722920140000);
    if (applied) {
      if (!state.column_exists) throw new Error('Migration 1722920140000 ledger/schema mismatch');
      return [];
    }
    if (state.column_exists) throw new Error('Migration 1722920140000 schema exists without ledger entry; inspect without changing the ledger');
    const rows = await db.runMigrations({ transaction: 'all' });
    if (rows.length !== 1 || rows[0]?.name !== 'RdExpectedBomDate1722920140000') throw new Error('Unexpected migration set was executed');
    return rows;
  } finally { await db.destroy(); }
}

if (require.main === module) migrateRdExpectedBomDate()
  .then(rows => console.log(JSON.stringify({ applied: rows.map(row => row.name) })))
  .catch(() => { console.error('R&D expected BOM date migration refused or failed; verify migration 1722920140000 ledger/schema.'); process.exitCode = 1; });
