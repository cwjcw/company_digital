import { DataSource } from 'typeorm';
import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import { MpsFirstLinkBom1798096200000 as Patch } from './migrations/1798096200000-MpsFirstLinkBom';
import { verifyFirstLinkBom } from './migration-support/mps-first-link-bom';

const previous = 'E10CloseLookup1798079900000';
/** Explicit one-migration entry. Never load the default pending migration set. */
export async function migrateFirstLinkBom(base: PostgresConnectionOptions, direction: 'up' | 'down') {
  if (!['up','down'].includes(direction)) throw new Error('缺少明确迁移方向');
  const db = new DataSource({...base, migrations:[Patch], installExtensions:false, migrationsRun:false, synchronize:false, dropSchema:false,
    extra:{...base.extra, connectionTimeoutMillis:5000, options:'-c lock_timeout=1500ms -c statement_timeout=8000ms'}});
  await db.initialize();
  try {
    const [top] = await db.query('SELECT name FROM public.migrations ORDER BY timestamp DESC LIMIT 1');
    if (top?.name !== (direction === 'up' ? previous : Patch.name)) throw new Error('迁移台账版本不匹配');
    if (direction === 'up') {
      const records = await db.runMigrations({transaction:'all'});
      if (records.length!==1 || records[0].name!==Patch.name) throw new Error('迁移未按预期完成');
    } else {
      await db.undoLastMigration({transaction:'all'});
    }
    const [current] = await db.query('SELECT name FROM public.migrations ORDER BY timestamp DESC LIMIT 1');
    if (current?.name!==(direction==='up'?Patch.name:previous)) throw new Error('迁移台账复核失败');
    const runner=db.createQueryRunner();
    try { await verifyFirstLinkBom(runner,direction==='up'); } finally { await runner.release(); }
    return current.name;
  } finally { await db.destroy(); }
}
if (require.main===module) {
  const direction=process.argv[2];
  if (process.argv.length!==3 || (direction!=='up' && direction!=='down')) throw new Error('需要指定 up 或 down');
  import('./data-source').then(({default:source})=>migrateFirstLinkBom(source.options as PostgresConnectionOptions,direction))
    .then(name=>console.log(JSON.stringify({direction,name})))
    .catch(()=>{ console.error('首次关联迁移或复核失败，请只读核对台账与函数版本，禁止自动重试'); process.exitCode=1; });
}
