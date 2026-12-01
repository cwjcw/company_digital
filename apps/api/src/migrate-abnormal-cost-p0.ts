import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import dataSource from './data-source';
import { AbnormalCostP01722920141000 } from './migrations/1722920141000-AbnormalCostP0';

/** Runs only P0; unrelated pending migrations are never selected. */
export async function migrateAbnormalCostP0() {
  const base = dataSource.options as PostgresConnectionOptions;
  const db = new DataSource({ ...base, migrations: [AbnormalCostP01722920141000], migrationsRun: false,
    extra: { ...base.extra, connectionTimeoutMillis: 10000, options: '-c lock_timeout=5s -c statement_timeout=30s -c transaction_timeout=60s' } });
  await db.initialize();
  try {
    const [state] = await db.query(`SELECT
      to_regclass('abnormal_responsibility_requests') IS NOT NULL AND to_regclass('abnormal_responsibility_judgments') IS NOT NULL AS prerequisites,
      to_regclass('abnormal_cost_bearing_rules') IS NOT NULL AS rules,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='abnormal_responsibility_requests' AND column_name IN('powder_period','monthly_powder_kg','monthly_output_area','powder_coverage_rate')) AS request_columns,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='abnormal_responsibility_judgments' AND column_name IN('calculation_model','loss_type','bearing_rule_id','bearing_rule_snapshot','company_bearing_ratio','personnel_bearing_ratio','judgment_loss_amount','company_bearing_amount','personnel_bearing_amount','calculation_snapshot')) AS judgment_columns`);
    if (!state.prerequisites) throw new Error('Required abnormal-cost tables are absent');
    const ledger: Array<{timestamp: string}> = await db.query('SELECT timestamp FROM migrations');
    const applied = ledger.some(row => Number(row.timestamp) === 1722920141000);
    if (applied) {
      if (!state.rules || state.request_columns !== 4 || state.judgment_columns !== 10) throw new Error('P0 ledger/schema mismatch');
      return [];
    }
    if (state.rules || state.request_columns || state.judgment_columns) throw new Error('P0 structure exists without migration ledger; inspect before proceeding');
    const rows = await db.runMigrations({transaction: 'all'});
    if (rows.length !== 1 || rows[0]?.name !== 'AbnormalCostP01722920141000') throw new Error('Unexpected migration set');
    return rows;
  } finally { await db.destroy(); }
}

if (require.main === module) migrateAbnormalCostP0()
  .then(rows => console.log(JSON.stringify({applied: rows.map(row => row.name)})))
  .catch(() => { console.error('Abnormal-cost P0 migration refused or failed; verify migration 1722920141000 ledger/schema.'); process.exitCode = 1; });
