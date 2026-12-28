import type { EntityManager } from "typeorm";
import { MasterPlanApplicationService } from "./master-plan.application.service";
import { fieldsFor, MASTER_PLAN_RESOURCE_MAP } from "./master-plan.config";
import { reconcileReviewedQuantity, syncHeldEdits } from "./master-plan.held-quantity";
import type { MasterPlanActor } from "./master-plan.types";

jest.mock("./master-plan.historical-hold", () => ({
  ...jest.requireActual("./master-plan.historical-hold"),
  heldDemand: (tenant: string, order: string, item: string) => tenant === "SYN" && order === "ORDER" && item === "ITEM"
}));

describe("Allocation is the only order division transfer authority", () => {
  const actor: MasterPlanActor = {tenantId:"SYN",userId:"11111111-1111-4111-8111-111111111111",username:"test",
    permissions:["*"],tableDataScopes:[],requestId:"test",source:"web",isSystemAdmin:true};
  const app = new MasterPlanApplicationService({} as never, {} as never);
  const before = {tenant_id:"SYN",order_number:"ORDER",item_code:"ITEM",division_id:"A",id:"ROW",version:1,allocated_quantity:"80"};
  const after = {...before,version:2,allocated_quantity:"90"};
  const m = {query:jest.fn(),queryRunner:{isTransactionActive:true}} as unknown as EntityManager;

  it.each(["mps-monthly-plans","mps-base-plans","mps-weekly-plans","mps-shipping-plans","mps-process-reports",
    "mps-material-reports","mps-technical-reports","mps-outsourcing-reports","mps-three-day-work-orders"] as const)(
    "%s never offers a division edit", code => {
      const fields = fieldsFor(MASTER_PLAN_RESOURCE_MAP.get(code)!);
      expect(fields.find(f=>f.key==="divisionId")?.editable).toBe(false);
    });
  it("rejects parent reassignment even for administrators",async()=>{
    await expect(app.update("mps-material-reports",actor.userId!,{expectedVersion:1,weeklyPlanId:actor.userId},actor))
      .rejects.toThrow("weeklyPlanId");
  });
  it("leaves ordinary, new and unrelated edits on the existing path",async()=>{
    expect((await syncHeldEdits(m,actor,[{before:null,after},{before,after:{...before,version:2}}])).size).toBe(0);
    expect((await syncHeldEdits(m,{...actor,tenantId:"OTHER"},[{before,after}])).size).toBe(0);
    expect(m.query).not.toHaveBeenCalled();
  });
  it.each([{division_id:"B"},{customer_code:"NEW"},{allocated_quantity:"0"},{archived_at:new Date()},{version:3}])(
    "rejects a simultaneous identity, lifecycle or version conflict %o",async change=>{
      await expect(syncHeldEdits(m,actor,[{before,after:{...after,...change}}])).rejects.toThrow("原归属");
      expect(m.query).not.toHaveBeenCalled();
    });
  it("does not expose maintenance to the web, even to admins",async()=>{
    await expect(reconcileReviewedQuantity(m,actor,{} as never)).rejects.toThrow("已审核的维护事务");
    expect(m.query).not.toHaveBeenCalled();
  });
});
