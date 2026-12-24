import type { MigrationInterface, QueryRunner } from 'typeorm';

export const e10CloseIndex = 'idx_finance_e10_close_order_item';
export const e10CloseIndexSql = (online = false) => `CREATE INDEX ${online ? 'CONCURRENTLY ' : ''}IF NOT EXISTS ${e10CloseIndex}
  ON finance_e10_lines (tenant_id,(payload->>'orderNo'),(payload->>'itemCode')) WHERE NOT source_missing`;

export async function verifyCloseIndex(db: {query(sql:string,params:unknown[]): Promise<Array<{ready:boolean;definition:string}>>}, allowAbsent=false) {
  const [index]=await db.query(`SELECT i.indisvalid AND i.indisready AS ready,
    pg_get_indexdef(i.indexrelid) AS definition
    FROM pg_index i WHERE i.indrelid='finance_e10_lines'::regclass
    AND i.indexrelid=to_regclass($1)`,[e10CloseIndex]);
  if (!index && allowAbsent) return false;
  const definition = String(index?.definition).replaceAll('::text','').replace(/[()\s"]/g,'');
  if (!index?.ready || !definition.endsWith("USINGbtreetenant_id,payload->>'orderNo',payload->>'itemCode'WHERENOTsource_missing")) {
    throw new Error('E10结束状态索引缺失、无效或定义不符，请停止发布');
  }
  return true;
}

/** Production prebuilds the index concurrently via migrate-e10-close-lookup. */
export class E10CloseLookup1798079900000 implements MigrationInterface {
  name = 'E10CloseLookup1798079900000';
  async up(r:QueryRunner) {
    await r.query(e10CloseIndexSql());
    await verifyCloseIndex(r);
  }
  async down() { throw new Error('Forward-only lookup index. Retain during application rollback.'); }
}
