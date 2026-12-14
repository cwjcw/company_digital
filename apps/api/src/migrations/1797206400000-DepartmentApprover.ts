import type { MigrationInterface, QueryRunner } from 'typeorm';

export class DepartmentApprover1797206400000 implements MigrationInterface {
  async up(r: QueryRunner) {
    // A single transaction and the column itself guard the one-time backfill.
    // A later manual clear must survive even an explicit second invocation.
    await r.query(`DO $migration$ BEGIN
      IF NOT EXISTS(SELECT FROM pg_attribute WHERE attrelid='organization_units'::regclass
        AND attname='approval_user_id' AND NOT attisdropped) THEN
        ALTER TABLE organization_units ADD COLUMN approval_user_id uuid REFERENCES users(id);
        UPDATE organization_units d SET approval_user_id=u.id FROM users u
          WHERE jsonb_array_length(d.leader_user_ids)=1 AND u.id::text=d.leader_user_ids->>0 AND u.enabled;
      END IF;
    END $migration$`);
  }
  async down(){throw Error('保留已配置的权限审批人与历史审批快照');}
}
