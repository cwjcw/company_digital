import { MasterPlanSyncService } from "./master-plan.sync.service";
import { writableDemand, writableErpSource } from "./master-plan.historical-hold";

describe("ERP replay boundaries", () => {
  it.each([null, new Date("2026-12-08T10:00:00Z")])("protects inbound keys and existing MPS identities, watermark %s", async watermark_at => {
    const query = jest.fn(async (sql: string) => sql.includes("AS scanned")
      ? [{ scanned: 55, eligible: 7, blocked_by_historical_hold: 48 }] : []);
    const project = new MasterPlanSyncService({
      query: jest.fn().mockResolvedValue([{ watermark_at }]),
      transaction: async (run: (m: unknown) => unknown) => run({query})
    } as never);
    const actor="33333333-3333-4333-8333-333333333333";
    const result = await (project as any).projectOrders("KAINAN",actor,actor);
    const statement = (text: string) => query.mock.calls.find(([s]) => s.includes(text))?.[0];
    for (const route of ["INSERT INTO mps_order_line_source_aliases", "UPDATE mps_erp_order_lines t SET", "INSERT INTO mps_erp_order_lines"]) {
      expect(statement(route)).toContain(writableErpSource("o"));
    }
    expect(statement("UPDATE mps_erp_order_lines t SET")).toContain(writableDemand("t"));
    expect(statement("INSERT INTO mps_erp_order_lines")).toContain(writableDemand("mps_erp_order_lines"));
    expect(statement("AS scanned")).toContain(writableErpSource("s"));
    expect(result.metrics).toMatchObject({blocked_by_historical_hold:48, eligible:7, unchanged:7});
  });
});
