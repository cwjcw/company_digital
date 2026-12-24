import type { MigrationInterface, QueryRunner } from 'typeorm';
import { e10CloseIndexSql, verifyCloseIndex } from '../migrations-support/e10-close-lookup.sql';

/** Production prebuilds the index concurrently via migrate-e10-close-lookup. */
export class E10CloseLookup1798079900000 implements MigrationInterface {
  name = 'E10CloseLookup1798079900000';
  async up(r:QueryRunner) {
    await r.query(e10CloseIndexSql());
    await verifyCloseIndex(r);
  }
  async down() { throw new Error('Forward-only lookup index. Retain during application rollback.'); }
}
