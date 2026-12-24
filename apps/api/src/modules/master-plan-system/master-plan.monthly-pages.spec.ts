import { MasterPlanSyncRunner, type SyncOutcome } from "./master-plan.sync-runner";
import type { DataSource, EntityManager } from "typeorm";
import { monthlySyncPage } from "./master-plan.monthly-pages";
import { reconcileMonthlyBasePlans } from "./master-plan.monthly-base";
import { frozen } from "./master-plan.historical-register";

jest.mock("./master-plan.monthly-base", () => ({ reconcileMonthlyBasePlans: jest.fn() }));
const reconcile = jest.mocked(reconcileMonthlyBasePlans);
const page = (db: EntityManager) => monthlySyncPage(db, "TEST", "actor", "operator", undefined);
function fixture(progress: unknown, keys: number, legacy=false, beforeCheckpoint=true) {
  const keysOnPage = Array.from({length: keys}, (_,i)=>({
    order_number:"ORDER",item_code:String(i).padStart(4,"0"),ids:[String(i)]
  }));
  if (keysOnPage.length) keysOnPage[0]!.ids.push("same-key");
  const query = jest.fn(async (sql:string, params:unknown[]) => {
    if (sql.includes("AS progress")) return [{progress,legacy}];
    if (sql.includes("AS before_checkpoint")) return [{before_checkpoint:beforeCheckpoint}];
    if (sql.includes("pg_advisory_xact_lock")) return [];
    if (sql.includes("ORDER BY m.order_number DESC")) return [{order_number:"ORDER",item_code:"0999"}];
    if (sql.includes("array_agg")) {
      expect(sql).toContain("LIMIT 251");
      expect(sql).toContain("GROUP BY m.order_number,m.item_code");
      expect(params[0]).toBe("TEST");
      return keysOnPage;
    }
    if (sql.includes("UPDATE mps_sync_configs")) return [[{id:"config"}],1];
    throw new Error("unexpected SQL");
  });
  return {manager: {query} as unknown as EntityManager, query};
}

describe("monthly reconciliation pages",()=>{
  beforeEach(()=>{
    reconcile.mockReset().mockResolvedValue({count: 1, metrics:{base_created:1}} as Awaited<ReturnType<typeof reconcileMonthlyBasePlans>>);
  });
  it("allows a complete single transaction on 121 without a cursor, preserving all keys", async()=>{
    const {manager,query}=fixture(null,250,true);
    expect((await page(manager)).more).toBe(false);
    expect(reconcile.mock.calls[0]![4]).toHaveLength(251);
    expect(query.mock.calls.some(([sql])=>sql.includes("UPDATE mps_sync_configs"))).toBe(false);
  });
  it("fails before writes if a legacy pass would require a cursor", async()=>{
    await expect(page(fixture(null,251,true).manager)).rejects.toThrow("多页同步");
    expect(reconcile).not.toHaveBeenCalled();
  });
  it("rejects missing checkpoint storage on a migrated schema", async()=>{
    await expect(page(fixture(null,1,true,false).manager)).rejects.toThrow("迁移台账");
    expect(reconcile).not.toHaveBeenCalled();
  });
  it("does not split the same order/item key across pages and bounds the window",async()=>{
    const {manager,query}=fixture(null,251);
    const result=await page(manager);
    expect(result.more).toBe(true);
    const ids=reconcile.mock.calls[0]![4]!;
    expect(ids).toHaveLength(251);
    expect(ids).toEqual(expect.arrayContaining(["0","same-key","249"]));
    expect(ids).not.toContain("250");
    const checkpoint=JSON.parse(String(query.mock.calls.at(-1)![1]![1]));
    expect(checkpoint.after.item_code).toBe("0249");
    expect(checkpoint.through.item_code).toBe("0999");
    const rest=fixture(checkpoint,0);
    expect(await page(rest.manager)).toEqual({more:false,outcome:{count:1,metrics:{committed_pages:2,base_created:1}}});
    expect(rest.query.mock.calls.at(-1)![1][1]).toBeNull();
  });
  it("stops on invalid progress and does not advance the cursor after an error",async()=>{
    await expect(page(fixture({after:null},2).manager)).rejects.toThrow("进度无效");
    const test=fixture(null,2);
    reconcile.mockRejectedValueOnce(new Error("batch rolled back"));
    await expect(page(test.manager)).rejects.toThrow("batch rolled back");
    expect(test.query.mock.calls.some(([sql])=>sql.includes("UPDATE mps_sync_configs"))).toBe(false);
  });
  it("pins the reviewed exception register",()=>expect(frozen.size).toBe(388));
});

describe("monthly system scan completion", () => {
  const verified = {
    committed_pages: 9, monthly_eligible: 2190, base_conflicts: 1680,
    base_source_unconfirmed: 1675, base_identity_conflicts: 5, base_conflicts_verified: 1680,
    base_created: 510, base_updated: 0, base_linked: 0,
  };
  const runner = new MasterPlanSyncRunner({} as DataSource, jest.fn(), "system");
  const check = (outcome: SyncOutcome, final = true) =>
    runner["verifyOutcome"]("shipping-to-base", outcome, final);

  it("accepts persisted business warnings only on the final page", () => {
    const result = {count: 510, metrics: verified};
    expect(check(result)).toEqual({...result, status: "SUCCESS"});
    expect(check(result, false).status).toBe("BLOCKED");
    expect(check({...result, status:"BLOCKED"}).status).toBe("BLOCKED");
    expect(check({...result, skipped:true}).status).toBe("SKIPPED");
    expect(check({...result, status:"DISABLED"}).status).toBe("DISABLED");
  });
  it.each([
    {committed_pages: 0}, {monthly_eligible: 1679}, {base_conflicts_verified: 1679},
    {base_created: 509}, {base_source_unconfirmed: -1}, {base_identity_conflicts: 6},
    {base_conflicts: NaN}, {committed_pages: 1.5},
  ])("rejects incomplete or invalid progress %j", bad => {
    expect(() => check({count:510, metrics:{...verified,...bad}})).toThrow();
  });
  it("accepts a truly empty scan", () => {
    expect(check({count:0, metrics:{committed_pages:1}}).status).toBe("SUCCESS");
  });
});
