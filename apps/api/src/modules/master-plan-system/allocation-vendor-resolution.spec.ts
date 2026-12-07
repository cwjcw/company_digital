import { resolveAllocationDivisionVendor } from "./allocation-vendor-resolution";
import { allocationSupplierCorrectionEvidence } from "./allocation-supplier-correction";

describe("formal allocation reverse mapping", () => {
  const divisionId="0199bb00-0000-7000-8000-000000000102";
  const mapping={id:"mapping",division_id:divisionId,supplier_name:"正式供应商",enabled:true,version:3};
  function manager(mappings:unknown[]=[mapping],organization:unknown={id:divisionId,name:"仅作显示",enabled:true}) {
    return {query:jest.fn(async(sql:string)=>sql.includes("FROM organization_units")?(organization?[organization]:[]):sql.includes("FROM mps_allocation_vendor_mappings")?mappings:[])};
  }
  it("uses tenant and stable organization ID, locking against new ambiguous mappings on commit",async()=>{
    const m=manager();
    expect(await resolveAllocationDivisionVendor(m as never,"TENANT",divisionId,true)).toMatchObject({supplierName:"正式供应商",mapping});
    expect(m.query.mock.calls[0][0]).toBe("LOCK TABLE mps_allocation_vendor_mappings IN SHARE MODE");
    expect(m.query.mock.calls[1][0]).toContain("FOR SHARE");
    expect(m.query.mock.calls[2][0]).toContain("tenant_id=$1 AND division_id=$2::uuid AND enabled=true");
  });
  it.each([{mappings:[]},{mappings:[mapping,{...mapping,id:"other",supplier_name:"另一供应商"}]}])("rejects missing or ambiguous mappings without choosing a fallback",async ({mappings})=>{
    await expect(resolveAllocationDivisionVendor(manager(mappings) as never,"TENANT",divisionId)).rejects.toThrow(/映射/);
  });
  it("rejects a disabled/missing organization and blank supplier",async()=>{
    await expect(resolveAllocationDivisionVendor(manager([],null) as never,"TENANT",divisionId)).rejects.toThrow("目标事业部不存在或已停用");
    await expect(resolveAllocationDivisionVendor(manager([{...mapping,supplier_name:" "}]) as never,"TENANT",divisionId)).rejects.toThrow("名称无效");
  });
});

describe("historical supplier correction evidence",()=>{
  const row={id:"allocation",division_id:"new",supplier_name:"旧供应商",supplier_code:null,archived_at:null,order_status:"已审核",allocated_quantity:"5.9"};
  const transfer={id:"audit",resource:"mps-order-allocations",action:"mps-order-allocations.division_transferred",created_at:"2026-12-04T00:00:00Z",
    before_json:{divisionId:"old",supplierName:"旧供应商"},after_json:{divisionId:"new",supplierName:"旧供应商"}};
  it("accepts a proven unchanged supplier after a department transfer",()=>{
    expect(allocationSupplierCorrectionEvidence(row,[transfer],"新供应商")).toMatchObject({eligible:true,evidenceId:"audit"});
  });
  it.each([
    [{...row,supplier_code:"CODE"},[transfer]],
    [{...row,archived_at:"2026-12-05"},[transfer]],
    [row,[]],
    [{...row,supplier_name:"人工改名"},[transfer]],
    [row,[transfer,{...transfer,id:"manual",action:"mps-order-allocations.updated",before_json:{supplierName:"人工改名"},after_json:{supplierName:"旧供应商"}}]],
  ])("keeps uncertain, coded, archived or manually edited rows for review",(current,audits)=>{
    expect(allocationSupplierCorrectionEvidence(current as Record<string,any>,audits as Record<string,any>[],"新供应商").eligible).toBe(false);
  });
});
