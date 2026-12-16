import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'apps/api/package.json'));
const { DataSource } = require('typeorm');
const { Client } = require('pg');
const database = process.env.DATABASE_NAME;
if (database !== 'kdos_mps_integration' || process.env.DATABASE_HOST !== '127.0.0.1' || !process.env.DATABASE_PASSWORD) {
  throw new Error('拒绝初始化非专用数据库；要求 loopback、kdos_mps_integration 和显式隔离测试密码');
}

const source = require(path.join(root, 'apps/api/dist/data-source.js')).default;
const migrations = source.options.migrations;
const timestamp = (migration) => Number(String(typeof migration === 'string' ? path.basename(migration) : migration.name ?? '').match(/(\d{13})/)?.[1] ?? 0);
const options = { ...source.options, host: process.env.DATABASE_HOST, port: Number(process.env.DATABASE_PORT),
  username: process.env.DATABASE_USER, password: process.env.DATABASE_PASSWORD, database };
const stage = new DataSource({ ...options, migrations: migrations.filter((migration) => timestamp(migration) <= 1722920132000) });
await stage.initialize();
try {
  await stage.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
  await stage.runMigrations({ transaction: 'each' });
  await stage.query(`INSERT INTO users(id,tenant_id,username,display_name,password_hash,enabled,wechat_user_id)
    VALUES('0199c000-0000-7000-8000-000000000099','KAINAN','08134','崔玮杰','invalid-synthetic',true,'isolated-test-recipient')
    ON CONFLICT(username) DO UPDATE SET tenant_id=excluded.tenant_id,display_name=excluded.display_name,enabled=true,wechat_user_id=excluded.wechat_user_id`);
  await stage.query(`INSERT INTO users(id,tenant_id,username,display_name,password_hash,enabled)
    VALUES('0199c000-0000-7000-8000-000000000098','KAINAN','admin','Synthetic integration admin','invalid-synthetic',true)
    ON CONFLICT(username) DO NOTHING`);
} finally { await stage.destroy(); }

// Exercise the same six-migration release whitelist against the real baseline.
// Earlier migrations remain on the standard chain; unrelated pending migrations
// must never be selected by the V5.1 operator command.
const current = new DataSource({ ...options, migrations: migrations.filter(migration => timestamp(migration) < 1796622000000) });
await current.initialize();
try {
  const applied = await current.runMigrations({ transaction: 'each' });
  console.log(`KDOS PostgreSQL integration schema ready: ${applied.length} remaining migrations applied`);
} finally { await current.destroy(); }

for (let attempt = 0; attempt < 2; attempt++) {
  const stdout = execFileSync(process.execPath, [path.join(root, 'apps/api/dist/migrate-abnormal-expense-v51.js')], {
    cwd: path.join(root, 'apps/api'), encoding: 'utf8', timeout: 300000, env: { ...process.env, DATABASE_URL: '' },
  });
  const result = JSON.parse(stdout.trim().split('\n').at(-1));
  if (result.applied.length !== (attempt === 0 ? 6 : 0) || result.applied.some(name => !/1796622(?:000000|060000|120000|180000|240000|300000)$/.test(name)))
    throw new Error('V5.1 migration whitelist or idempotence check failed');
  console.log(`V5.1 compiled whitelist migration attempt ${attempt + 1}: ${result.applied.length} applied`);
}

// Keep the independent V5.1 whitelist above. New entities require their own migrations.
for (let attempt = 0; attempt < 2; attempt++) {
  const stdout = execFileSync(process.execPath, [path.join(root, 'apps/api/dist/migrate-abnormal-expense-v62.js')], {
    cwd: path.join(root, 'apps/api'), encoding: 'utf8', timeout: 300000, env: { ...process.env, DATABASE_URL: '' },
  });
  const result = JSON.parse(stdout.trim().split('\n').at(-1));
  const expected = attempt === 0 ? ['DepartmentApprover1797206400000','ClassifiedExpense1797206460000','AbnormalExpenseTestMode1797400800000','AbnormalRuntimeRecoveryNotification1797426000000'] : [];
  if (JSON.stringify(result.applied) !== JSON.stringify(expected)) throw new Error('V6.2 migration whitelist or idempotence check failed');
  console.log(`V6.2 compiled whitelist migration attempt ${attempt + 1}: ${result.applied.length} applied`);
}

const admin = new Client({ host: options.host, port: options.port, user: options.username, password: options.password, database: 'postgres' });
await admin.connect();
try {
  await admin.query('DROP DATABASE IF EXISTS kdos_logistics_test WITH (FORCE)');
  await admin.query('CREATE DATABASE kdos_logistics_test');
  await admin.query("DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='logistics_fixture') THEN CREATE ROLE logistics_fixture LOGIN; END IF; END $$");
  await admin.query("ALTER ROLE logistics_fixture WITH LOGIN PASSWORD 'isolated-test-only'");
} finally { await admin.end(); }

const logistics = new Client({ host: options.host, port: options.port, user: options.username, password: options.password, database: 'kdos_logistics_test' });
await logistics.connect();
try {
  const migrationsDir = path.join(root, 'database/migrations');
  for (const filename of fs.readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort())
    await logistics.query(fs.readFileSync(path.join(migrationsDir, filename), 'utf8'));
  await logistics.query(`INSERT INTO iam.tenants(id,code,name) VALUES
    ('0199c000-0000-7000-8000-000000000001','KAINAN','Synthetic test tenant'),
    ('0199c000-0000-7000-8000-000000000002','OTHER','Synthetic other tenant') ON CONFLICT(code) DO NOTHING`);
} finally { await logistics.end(); }
