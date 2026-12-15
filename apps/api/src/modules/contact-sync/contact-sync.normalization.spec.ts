import { normalizeOrganizationDisplayName, normalizeOrganizationPath } from "./contact-sync.normalization";
import { ContactSyncApplicationService } from "./contact-sync.application.service";
import { AuditLog, Contact, OrganizationUnit, User } from "../../entities";

describe("enterprise WeChat organization display normalization", () => {
  it.each(["厦门凯南展示制品有限公司", "凯南展示制品有限公司"])("shortens the company root %s", (source) => {
    expect(normalizeOrganizationDisplayName(source)).toBe("凯南");
    expect(normalizeOrganizationPath([source, "事业四部", "生产部"])).toEqual(["凯南", "事业四部", "生产部"]);
  });

  it("does not change stable child department names", () => {
    expect(normalizeOrganizationPath(["凯南", "事业一部"])).toEqual(["凯南", "事业一部"]);
  });

  it("updates existing organization and member paths through one audited application command", async () => {
    const organization = { id: "organization-1", name: "厦门凯南展示制品有限公司" };
    const contact = { id: "contact-1", departmentPaths: [["厦门凯南展示制品有限公司", "事业四部"]] };
    const user = { id: "user-1", departmentPaths: [["厦门凯南展示制品有限公司", "事业四部"]] };
    const manager = {
      find: jest.fn((entity) => Promise.resolve(entity === OrganizationUnit ? [organization] : entity === Contact ? [contact] : [user])),
      save: jest.fn((_entity, value) => Promise.resolve(value))
    };
    const dataSource = { transaction: jest.fn((work) => work(manager)) } as any;
    const service = new ContactSyncApplicationService(dataSource, null as any, null as any, null as any, null as any, null as any, null as any);

    const result = await service.normalizeExistingOrganizationDisplayNames({ userId: null, name: "测试", requestId: "request-1", source: "api" });

    expect(result).toEqual({ organizationUpdates: 1, contactUpdates: 1, userUpdates: 1, displayName: "凯南" });
    expect(organization.name).toBe("凯南");
    expect(contact.departmentPaths).toEqual([["凯南", "事业四部"]]);
    expect(user.departmentPaths).toEqual([["凯南", "事业四部"]]);
    expect(manager.save).toHaveBeenCalledWith(OrganizationUnit, organization);
    expect(manager.save).toHaveBeenCalledWith(Contact, contact);
    expect(manager.save).toHaveBeenCalledWith(User, user);
    expect(manager.save).toHaveBeenCalledWith(AuditLog, expect.objectContaining({ action: "wecom.organization_display_names_normalized" }));
  });

  it("rejects an empty or structurally incomplete organization snapshot before sync", async () => {
    const organizations = { count: jest.fn().mockResolvedValue(1), find: jest.fn().mockResolvedValue([]) };
    const service = new ContactSyncApplicationService({} as any, null as any, null as any, organizations as any, null as any, null as any, null as any);
    await expect((service as any).normalize({ departments: [], contacts: [] })).rejects.toThrow("未包含组织架构");
    await expect((service as any).normalize({
      departments: [{ externalId: "child", name: "生产部", parentExternalId: "missing", path: ["凯南", "生产部"] }], contacts: []
    })).rejects.toThrow("缺少上级部门");
  });

  it("excludes a configured department subtree by external ID while retaining members with an in-scope department", async () => {
    const service = new ContactSyncApplicationService({} as any, null as any, null as any, null as any, null as any, null as any, null as any);
    const previous = process.env.KDOS_WECOM_EXCLUDED_DEPARTMENT_ROOT_IDS;
    process.env.KDOS_WECOM_EXCLUDED_DEPARTMENT_ROOT_IDS = "65";
    try {
      const result = await (service as any).normalize({
        verifiedCoverage: true,
        departments: [
          {externalId:"1",name:"凯南",parentExternalId:null,path:["凯南"],sortOrder:0},
          {externalId:"2",name:"事业一部",parentExternalId:"1",path:["凯南","事业一部"],sortOrder:1},
          {externalId:"65",name:"部门改名后仍排除",parentExternalId:"1",path:["凯南","部门改名后仍排除"],sortOrder:2},
          {externalId:"94",name:"新增的后代",parentExternalId:"65",path:["凯南","部门改名后仍排除","新增的后代"],sortOrder:3}
        ],
        contacts: [
          {wechatUserId:"in-scope",name:"甲",employeeNo:"00008",enabled:true,employed:true,departmentExternalIds:["2"],departmentPaths:[["凯南","事业一部"]]},
          {wechatUserId:"excluded-only",name:"乙",employeeNo:"00008",enabled:true,employed:true,departmentExternalIds:["94"],departmentPaths:[["凯南","部门改名后仍排除","新增的后代"]]},
          {wechatUserId:"shared",name:"丙",employeeNo:"00028",enabled:true,employed:true,departmentExternalIds:["2","94"],departmentPaths:[["凯南","事业一部"],["凯南","部门改名后仍排除","新增的后代"]]}
        ]
      });
      expect(result.departments.map((item: any) => item.externalId)).toEqual(["1","2"]);
      expect(result.contacts.map((item: any) => item.wechatUserId)).toEqual(["in-scope","shared"]);
      expect(result.contacts.find((item: any) => item.wechatUserId === "shared").departmentExternalIds).toEqual(["2"]);
      expect(result.excludedDepartmentExternalIds).toEqual(["65","94"]);
      expect(result.rawDepartmentCount).toBe(4);
      expect(result.rawContactCount).toBe(3);
      expect(result.excludedContactCount).toBe(1);
    } finally {
      if (previous === undefined) delete process.env.KDOS_WECOM_EXCLUDED_DEPARTMENT_ROOT_IDS;
      else process.env.KDOS_WECOM_EXCLUDED_DEPARTMENT_ROOT_IDS = previous;
    }
  });

  it("flags source employee numbers with whitespace instead of silently accepting the normalized value", async () => {
    const service = new ContactSyncApplicationService({} as any, null as any, null as any, null as any, null as any, null as any, null as any);
    const result = await (service as any).normalize({
      departments:[{externalId:"1",name:"凯南",parentExternalId:null,path:["凯南"],sortOrder:0}],
      contacts:[{wechatUserId:"format-case",name:"合成测试",employeeNo:" 00008 ",enabled:true,departmentExternalIds:["1"],departmentPaths:[["凯南"]]}]
    });
    expect(result.contacts[0]).toMatchObject({employeeNo:"00008",employeeNoSource:" 00008 ",employeeNoFormatIssue:true});
  });

  it("does not silently rebind a managed organization when its external ID changes at the same path", async () => {
    const organization = { id: "organization-1", name: "事业一部", wechatDepartmentId: "old-id", parentId: null, level: 1, sortOrder: 0 };
    const organizations = { count: jest.fn().mockResolvedValue(1), find: jest.fn().mockResolvedValue([organization]) };
    const users = { find: jest.fn().mockResolvedValue([]) };
    const contacts = { find: jest.fn().mockResolvedValue([]) };
    const manager = { save: jest.fn().mockResolvedValue({}) };
    const dataSource = { transaction: jest.fn((work: (manager: unknown) => unknown) => work(manager)) };
    const service = new ContactSyncApplicationService(dataSource as any, users as any, contacts as any, organizations as any, null as any, null as any, null as any);
    await expect(service.sync({
      capturedAt: new Date().toISOString(), sourceHash: "fixture", departments: [{ externalId: "new-id", name: "事业一部", parentExternalId: null, path: ["事业一部"], sortOrder: 0 }], contacts: []
    }, { userId: null, name: "测试", requestId: "request-2", source: "api" }, true)).rejects.toMatchObject({
      response: expect.objectContaining({ message: expect.stringContaining("部门ID变化") })
    });
  });
});
