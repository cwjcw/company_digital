import { MigrationInterface, QueryRunner } from 'typeorm';

/** Isolates explicitly marked V6.2 test batches from formal responsibility history. */
export class AbnormalExpenseTestMode1797400800000 implements MigrationInterface {
  name = 'AbnormalExpenseTestMode1797400800000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE abnormal_expense_test_batches (
        id uuid PRIMARY KEY DEFAULT uuidv7(),
        tenant_id varchar(64) NOT NULL,
        batch_code varchar(80) NOT NULL,
        created_by uuid NOT NULL REFERENCES users(id),
        status varchar(12) NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','CLOSED')),
        test_clock_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        closed_at timestamptz,
        version integer NOT NULL DEFAULT 1 CHECK(version>0),
        UNIQUE(tenant_id,id),
        UNIQUE(tenant_id,batch_code),
        CHECK((status='OPEN' AND closed_at IS NULL) OR (status='CLOSED' AND closed_at IS NOT NULL))
      );
      CREATE UNIQUE INDEX uq_abnormal_expense_test_batch_open
        ON abnormal_expense_test_batches(tenant_id) WHERE status='OPEN';
      ALTER TABLE classified_expenses ADD COLUMN test_batch_id uuid;
      ALTER TABLE classified_expenses ADD CONSTRAINT fk_classified_expense_test_batch
        FOREIGN KEY(tenant_id,test_batch_id) REFERENCES abnormal_expense_test_batches(tenant_id,id) ON DELETE RESTRICT;
      CREATE INDEX idx_classified_expense_test_batch ON classified_expenses(tenant_id,test_batch_id,created_at DESC);
      ALTER TABLE classified_tasks ADD COLUMN test_delivered_at timestamptz, ADD COLUMN test_deadline timestamptz;
      ALTER TABLE classified_tasks ADD CONSTRAINT ck_classified_test_delivery_window
        CHECK((test_delivered_at IS NULL AND test_deadline IS NULL) OR (test_delivered_at IS NOT NULL AND test_deadline>=test_delivered_at));
      ALTER TABLE abnormal_responsibility_documents ADD COLUMN test_batch_id uuid;
      ALTER TABLE abnormal_responsibility_documents ADD CONSTRAINT fk_abnormal_history_test_batch
        FOREIGN KEY(tenant_id,test_batch_id) REFERENCES abnormal_expense_test_batches(tenant_id,id) ON DELETE RESTRICT;
      CREATE INDEX idx_abnormal_history_test_batch ON abnormal_responsibility_documents(tenant_id,test_batch_id,status,current_revision);
      ALTER TABLE notification_delivery_logs
        ADD COLUMN actual_recipient_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        ADD COLUMN actual_wechat_user_id varchar(255),
        ADD COLUMN test_mode boolean NOT NULL DEFAULT false;
      CREATE INDEX idx_notification_delivery_actual_recipient
        ON notification_delivery_logs(tenant_id,notification_outbox_id,actual_recipient_user_id,created_at DESC);
      ALTER TABLE abnormal_expense_test_batches ENABLE ROW LEVEL SECURITY;
      CREATE POLICY abnormal_expense_test_batches_tenant_policy ON abnormal_expense_test_batches
        USING(tenant_id=current_setting('app.tenant_id',true))
        WITH CHECK(tenant_id=current_setting('app.tenant_id',true));
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [row] = await queryRunner.query(`SELECT
      (SELECT count(*) FROM abnormal_expense_test_batches)::bigint batches,
      (SELECT count(*) FROM classified_expenses WHERE test_batch_id IS NOT NULL)::bigint expenses,
      (SELECT count(*) FROM abnormal_responsibility_documents WHERE test_batch_id IS NOT NULL)::bigint history,
      (SELECT count(*) FROM notification_delivery_logs WHERE test_mode)::bigint test_deliveries`);
    if (Number(row?.batches ?? 0) || Number(row?.expenses ?? 0) || Number(row?.history ?? 0) || Number(row?.test_deliveries ?? 0)) {
      throw new Error('ABNORMAL_EXPENSE_TEST_DATA_RETAINED');
    }
    await queryRunner.query(`
      DROP POLICY IF EXISTS abnormal_expense_test_batches_tenant_policy ON abnormal_expense_test_batches;
      ALTER TABLE abnormal_responsibility_documents DROP CONSTRAINT IF EXISTS fk_abnormal_history_test_batch, DROP COLUMN IF EXISTS test_batch_id;
      ALTER TABLE classified_tasks DROP CONSTRAINT IF EXISTS ck_classified_test_delivery_window, DROP COLUMN IF EXISTS test_deadline, DROP COLUMN IF EXISTS test_delivered_at;
      ALTER TABLE classified_expenses DROP CONSTRAINT IF EXISTS fk_classified_expense_test_batch, DROP COLUMN IF EXISTS test_batch_id;
      DROP INDEX IF EXISTS idx_notification_delivery_actual_recipient;
      ALTER TABLE notification_delivery_logs DROP COLUMN IF EXISTS actual_recipient_user_id, DROP COLUMN IF EXISTS actual_wechat_user_id, DROP COLUMN IF EXISTS test_mode;
      DROP TABLE abnormal_expense_test_batches;
    `);
  }
}
