import { AbnormalExpenseTestMode1797400800000 } from '../../migrations/1797400800000-AbnormalExpenseTestMode';

describe('异常费用测试批次 migration',()=>{
  it('adds tenant-scoped batch markers to applications and formal responsibility history',async()=>{
    const query=jest.fn().mockResolvedValue(undefined);
    await new AbnormalExpenseTestMode1797400800000().up({query} as never);
    const sql=String(query.mock.calls[0]?.[0]);
    expect(sql).toContain('CREATE TABLE abnormal_expense_test_batches');
    expect(sql).toContain("status IN ('OPEN','CLOSED')");
    expect(sql).toContain('CREATE UNIQUE INDEX uq_abnormal_expense_test_batch_open');
    expect(sql).toContain('ALTER TABLE classified_expenses ADD COLUMN test_batch_id uuid');
    expect(sql).toContain('ADD COLUMN test_delivered_at timestamptz, ADD COLUMN test_deadline timestamptz');
    expect(sql).toContain('ALTER TABLE abnormal_responsibility_documents ADD COLUMN test_batch_id uuid');
    expect(sql).toContain('ADD COLUMN actual_recipient_user_id uuid REFERENCES users(id)');
    expect(sql).toContain('ADD COLUMN actual_wechat_user_id varchar(255)');
    expect(sql).toContain('ADD COLUMN test_mode boolean NOT NULL DEFAULT false');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
  });

  it('refuses rollback while any test batch or linked test responsibility remains',async()=>{
    const query=jest.fn().mockResolvedValueOnce([{batches:'1',expenses:'0',history:'0',test_deliveries:'0'}]);
    await expect(new AbnormalExpenseTestMode1797400800000().down({query} as never)).rejects.toThrow('ABNORMAL_EXPENSE_TEST_DATA_RETAINED');
    expect(String(query.mock.calls[0]?.[0])).toContain('WHERE test_mode');
    expect(query).toHaveBeenCalledTimes(1);
  });
});
