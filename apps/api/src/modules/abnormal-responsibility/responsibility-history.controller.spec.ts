import { ResponsibilityHistoryController } from './responsibility-history.controller';

describe('ResponsibilityHistoryController', () => {
  it('uses the configured default tenant and preserves authenticated test-mode authorization', () => {
    const query = { batch: jest.fn() };
    const controller = new ResponsibilityHistoryController(query as never);
    const previousTenant = process.env.KDOS_DEFAULT_TENANT_CODE;
    delete process.env.KDOS_DEFAULT_TENANT_CODE;

    try {
      controller.batch({ subjects: [] }, { user: {
        sub: 'authenticated-user',
        permissions: [],
        abnormalExpenseTestMode: true,
      } } as never);

      expect(query.batch).toHaveBeenCalledWith({ subjects: [] }, expect.objectContaining({
        tenantId: 'KAINAN',
        userId: 'authenticated-user',
        abnormalExpenseTestMode: true,
      }));
    } finally {
      if (previousTenant === undefined) delete process.env.KDOS_DEFAULT_TENANT_CODE;
      else process.env.KDOS_DEFAULT_TENANT_CODE = previousTenant;
    }
  });
});
