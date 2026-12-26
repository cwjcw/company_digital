import type {MigrationInterface,QueryRunner} from 'typeorm';

export class ExpenseHistoryRun1798300000000 implements MigrationInterface {
  async up(q:QueryRunner){
    await q.query(`CREATE TABLE expense_preview_requests (
      id uuid PRIMARY KEY, tenant_id varchar(64) NOT NULL, inputs jsonb NOT NULL, repair boolean NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), claimed_at timestamptz, result jsonb
    );
    ALTER TABLE expense_preview_requests ENABLE ROW LEVEL SECURITY;
    ALTER TABLE expense_preview_requests FORCE ROW LEVEL SECURITY;
    CREATE POLICY preview_tenant ON expense_preview_requests USING (tenant_id=current_setting('app.tenant_id',true));
    CREATE INDEX expense_preview_ready ON expense_preview_requests(tenant_id,created_at) WHERE claimed_at IS NULL;
    CREATE TABLE expense_history_run (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      tenant_id varchar(64) NOT NULL,
      owner_id uuid NOT NULL REFERENCES users(id),
      batch varchar(40) NOT NULL, source_no varchar(64) NOT NULL, seq integer NOT NULL,
      source jsonb NOT NULL, preview jsonb, stage text NOT NULL DEFAULT '待预判',
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      version integer NOT NULL DEFAULT 1, attempts integer NOT NULL DEFAULT 0,
      root_id uuid UNIQUE REFERENCES classified_expenses(id), runs jsonb NOT NULL DEFAULT '[]',
      UNIQUE(tenant_id,batch,source_no), UNIQUE(tenant_id,batch,seq),
      CHECK (seq BETWEEN 1 AND 1150 AND source_no=source->>'no' AND seq=(source#>>'{input,x}')::int)
    );
    ALTER TABLE expense_history_run ENABLE ROW LEVEL SECURITY;
    ALTER TABLE expense_history_run FORCE ROW LEVEL SECURITY;
    CREATE POLICY history_operator ON expense_history_run
      USING(tenant_id=current_setting('app.tenant_id',true) AND owner_id::text=current_setting('app.history_operator',true))
      WITH CHECK(tenant_id=current_setting('app.tenant_id',true) AND owner_id::text=current_setting('app.history_operator',true))`);
  }
  async down(){
    throw new Error('历史核查须保留记录，仅回退应用镜像');
  }
}
