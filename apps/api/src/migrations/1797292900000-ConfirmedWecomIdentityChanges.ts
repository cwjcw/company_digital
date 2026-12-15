import type { MigrationInterface, QueryRunner } from "typeorm";

export class ConfirmedWecomIdentityChanges1797292900000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE wecom_identity_change_history (
      id uuid PRIMARY KEY DEFAULT uuidv7(), tenant_id varchar(64) NOT NULL, change_key varchar(120) NOT NULL,
      old_user_id uuid NOT NULL, retained_user_id uuid NOT NULL, old_wechat_user_id varchar NOT NULL,
      new_wechat_user_id varchar NOT NULL, employee_no varchar NOT NULL, operation varchar(40) NOT NULL,
      before_json jsonb NOT NULL, after_json jsonb NOT NULL, actor_id uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      UNIQUE(tenant_id, change_key), CHECK(operation IN ('RETIRE_REISSUED_IDENTITY','RETAIN_USER_CHANGE_WECOM_ID'))
    );
    CREATE INDEX ON wecom_identity_change_history(tenant_id, created_at DESC);`);
  }
  async down() { throw new Error("Forward-only: retain identity transition history"); }
}
