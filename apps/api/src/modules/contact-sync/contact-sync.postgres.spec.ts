import path from "node:path";
import { randomUUID } from "node:crypto";
import { DataSource } from "typeorm";
import { Test } from "@nestjs/testing";
import type { ExecutionContext } from "@nestjs/common";
import { getRepositoryToken } from "@nestjs/typeorm";
import requestHttp from "supertest";
import { AuthGuard } from "../../auth";
import { AdminController } from "../../controllers";
import { ImportService } from "../../import.service";
import { AdminQueryService } from "../admin/admin-query.service";
import { AdministratorGrantApplicationService } from "../admin/administrator-grant.application.service";
import { TablePermissionGroupApplicationService } from "../admin/table-permission-group.application.service";
import { AdministratorGrant, ApiKey, AuditLog, Contact, OrganizationUnit, Permission, RefreshToken, Role, RoleOrganizationScope, User, UserRole } from "../../entities";
import { NotificationInfrastructure1722920067000 } from "../../migrations/1722920067000-NotificationInfrastructure";
import { NotificationRoutingAndRecipientDeliveries1722920068000 } from "../../migrations/1722920068000-NotificationRoutingAndRecipientDeliveries";
import { NotificationCenterAdministration1722920069000 } from "../../migrations/1722920069000-NotificationCenterAdministration";
import { NotificationService } from "../notifications/notification.service";
import { OrganizationGovernance1797292800000 } from "../../migrations/1797292800000-OrganizationGovernance";
import { ConfirmedWecomIdentityChanges1797292900000 } from "../../migrations/1797292900000-ConfirmedWecomIdentityChanges";
import { AdminApplicationService } from "../admin/admin-application.service";
import { resolveDepartmentApprover } from "../organization-directory/department-approval-resolver";
import { ContactSyncApplicationService, type SyncActor } from "./contact-sync.application.service";
import { ContactSyncRunService } from "./contact-sync-run.service";
import { ContactSyncController } from "./contact-sync.controller";
import type { WecomSyncPayload } from "./contact-sync.types";
import { TableFilterRegistry } from "../../common/filtering/table-filter.registry";
import { SystemFilterSourceProvider } from "../../common/filtering/system-filter-sources";
import { TableFilterController } from "../../common/filtering/table-filter.controller";
import { FieldCandidateService } from "../../common/filtering/field-candidate.service";
import { TablePrintService } from "../../common/printing/table-print.service";
import ExcelJS from "exceljs";

const socket = process.env.ABNORMAL_V51_TEST_PG_SOCKET;
const tenant = process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN";
const schema = `wecom_organization_${randomUUID().replaceAll("-","")}`;
const administrator = randomUUID();
const actor: SyncActor = {tenantId: tenant,userId: administrator,name:"测试管理员",requestId:"wecom-fixture",source:"web"};
const groups = [
  {externalId:"1",name:"合成集团",parentExternalId:null,path:["合成集团"],sortOrder:0},
  {externalId:"316",name:"信息化管理部",parentExternalId:"1",path:["合成集团","信息化管理部"],sortOrder:10},
  {externalId:"17",name:"生产部",parentExternalId:"1",path:["合成集团","生产部"],sortOrder:20},
  {externalId:"18",name:"工段",parentExternalId:"17",path:["合成集团","生产部","工段"],sortOrder:22},
  {externalId:"19",name:"空部门",parentExternalId:"1",path:["合成集团","空部门"],sortOrder:30},
  {externalId:"20",name:"空部门下属小组",parentExternalId:"19",path:["合成集团","空部门","空部门下属小组"],sortOrder:31}
];
function source(departments = groups): WecomSyncPayload {
  const person = (wechatUserId: string, employeeNo: string | null, ids: string[], employed: boolean) => ({
    wechatUserId, employeeNo, name: `合成人员 ${wechatUserId}`, position:null,telephone:null,mobile:null,email:null,alias:null,gender:null,
    directLeaders:[],departmentLeaderExternalIds:wechatUserId === "current" ? ["316"] : [],
    departmentExternalIds: ids, departmentPaths: ids.map(id => departments.find(dep => dep.externalId === id)!.path),
    employed, enabled:employed
  });
  return {capturedAt:new Date().toISOString(),sourceHash:"synthetic",verifiedCoverage:true,departments,contacts:[
    person("current","REUSED-100",["316","17","18"],true),
    person("retired-member",null,["316"],false),
    person("another","200",["18"],true)
  ]};
}

(socket ? describe : describe.skip)("organization governance on isolated PostgreSQL", () => {
  let db: DataSource;
  let service: ContactSyncApplicationService;
  let editor: AdminApplicationService;
  let registry: TableFilterRegistry;
  let rows: TableFilterController;
  const request = {user:{...actor,sub:administrator,isSystemAdmin:true,permissions:["*"]}} as never;
  const current = randomUUID(), owner = randomUUID();
  const rawQuery = (sql: string, args?: unknown[]) => db.query(sql,args);
  const wholeDirectory = async () => db.query<Array<{id:string;wechat_department_id:string}>>(`SELECT id,wechat_department_id,business_level,path_label,direct_active_count,subtree_active_count,enabled,approval_user_id
    FROM organization_governance ORDER BY wechat_department_id`);
  const unitByExternalId = async (externalId: string) => {
    const row = (await wholeDirectory()).find(unit => unit.wechat_department_id === externalId);
    if (!row) throw Error(`Missing synthetic department ${externalId}`);
    return row;
  };

  beforeAll(async () => {
    if (!socket?.startsWith(path.resolve(__dirname,"../../../../../test/abnormal-v51") + path.sep)
      || !socket.endsWith("/pg_socket")) throw Error("Requires the dedicated isolated PostgreSQL socket");
    const base = {type:"postgres" as const,host:socket,username:"postgres",database:"postgres"};
    const setup = await new DataSource(base).initialize();
    try { await setup.query(`CREATE SCHEMA ${schema}`); }
    finally { await setup.destroy(); }
    db = await new DataSource({...base,schema,extra:{options:`-c search_path=${schema},public`},synchronize:true,
      entities:[AdministratorGrant,ApiKey,AuditLog,Contact,OrganizationUnit,RefreshToken,Role,User,UserRole]}).initialize();
    await db.transaction(async manager => {
      const runner = manager.queryRunner!;
      for (const migration of [new NotificationInfrastructure1722920067000(),
        new NotificationRoutingAndRecipientDeliveries1722920068000(),new NotificationCenterAdministration1722920069000()]) {
        await migration.up(runner);
      }
      await manager.query(`INSERT INTO notification_rules(tenant_id,rule_key,name,event_type,channel,recipient_rule,config)
        VALUES($1,'abnormal.expense.runtime_failed.operations','合成运维规则','abnormal.expense.runtime_failed','WECHAT_WORK',
        'FIXED_USERS',$2::jsonb)`,[tenant,JSON.stringify({recipientTargets:[{type:"USER",value:administrator}]})]);
      await new OrganizationGovernance1797292800000().up(runner);
      await new ConfirmedWecomIdentityChanges1797292900000().up(runner);
    });
    await db.getRepository(User).insert([
      {id:administrator,tenantId:tenant,username:"fixture-administrator",displayName:"测试管理员",passwordHash:"fixture"},
      {id:current,tenantId:tenant,username:"current-person",employeeNo:"ORIGINAL-099",wechatUserId:"current",displayName:"现任员工",passwordHash:"fixture"},
      {id:owner,tenantId:tenant,username:"retired-person",employeeNo:"REUSED-100",wechatUserId:"historic-owner",displayName:"历史员工",passwordHash:"fixture",enabled:false}
    ]);
    registry = new TableFilterRegistry();
    new SystemFilterSourceProvider(registry,db,null!).onModuleInit();
    rows = new TableFilterController(new FieldCandidateService(db),registry,{listEnabled:async()=>[]} as never,db);
    editor = new AdminApplicationService(db,null!,null!,null!,null!);
    service = new ContactSyncApplicationService(db,db.getRepository(User),db.getRepository(Contact),db.getRepository(OrganizationUnit),
      null!,db.getRepository(Role),db.getRepository(UserRole));
    await db.query(`ALTER TABLE user_roles ADD CONSTRAINT test_user_roles_user_reference FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE`);
    await db.getRepository(User).insert([
      {id:"f79ac1f8-d926-4767-be19-3a4c14a8745b",tenantId:tenant,username:"historic-10005",displayName:"周江柳",employeeNo:"10005",wechatUserId:"zhoujiangliu",enabled:false,passwordHash:"fixture"},
      {id:"61bbbcaf-aa78-47a9-beb3-45e7ea13086b",tenantId:tenant,username:"current-10005",displayName:"周江柳",employeeNo:null,wechatUserId:"zhoujiangliu1",enabled:true,passwordHash:"fixture"},
      {id:"f026a269-e47b-4c04-89ff-cfe7f9ac4558",tenantId:tenant,username:"chen-10022",displayName:"陈思思",employeeNo:"10022",wechatUserId:"chensisi",enabled:true,passwordHash:"fixture"}
    ]);
    const whiteboard = "9c22f749-fca9-46f5-85c5-a5c26f61d001";
    await db.getRepository(Role).insert({id:whiteboard,name:"白板"});
    await db.getRepository(UserRole).insert([
      {userId:"f79ac1f8-d926-4767-be19-3a4c14a8745b",roleId:whiteboard},
      {userId:"61bbbcaf-aa78-47a9-beb3-45e7ea13086b",roleId:whiteboard},
      {userId:"f026a269-e47b-4c04-89ff-cfe7f9ac4558",roleId:whiteboard}
    ]);
    await db.getRepository(Contact).insert([
      {wechatUserId:"zhoujiangliu",employeeNo:"10005",name:"周江柳",enabled:false},
      {wechatUserId:"zhoujiangliu1",employeeNo:"10005",name:"周江柳",enabled:true},
      {wechatUserId:"chensisi",employeeNo:"10022",name:"陈思思",enabled:false},
      {wechatUserId:"chensisi1",employeeNo:"10022",name:"陈思思",enabled:true}
    ]);
  });
  afterAll(async () => {
    if (!db?.isInitialized) return;
    await db.query(`DROP SCHEMA ${schema} CASCADE`);
    await db.destroy();
  });

  it("commits new departments, preserves occupied employee accounts, and deduplicates recursive memberships", async () => {
    const run = await service.sync(source(), actor);
    expect(run).toMatchObject({incomingDepartments:6,incomingContacts:3,organizationAdds:6,memberships:5,employeeNumberConflicts:1,organizationDisabled:0});
    expect(await unitByExternalId("1")).toMatchObject({business_level:0,direct_active_count:0,subtree_active_count:2});
    expect(await unitByExternalId("316")).toMatchObject({business_level:1,direct_active_count:1,subtree_active_count:1,approval_user_id:current});
    expect(await unitByExternalId("17")).toMatchObject({business_level:1,direct_active_count:1,subtree_active_count:2});
    expect(await unitByExternalId("18")).toMatchObject({business_level:2,direct_active_count:2,subtree_active_count:2});
    expect(await unitByExternalId("19")).toMatchObject({direct_active_count:0,subtree_active_count:0});
    expect(await db.getRepository(User).findOneBy({id:current})).toMatchObject({employeeNo:"ORIGINAL-099",enabled:true,wechatUserId:"current",lastLoginAt:null});
    expect(await db.getRepository(User).findOneBy({id:owner})).toMatchObject({employeeNo:"REUSED-100",enabled:false,wechatUserId:"historic-owner"});
    expect(await db.getRepository(Contact).findOneBy({wechatUserId:"current"})).toMatchObject({employeeNo:"REUSED-100"});
    expect(await service.sync(source(),actor)).toMatchObject({organizationAdds:0,organizationUpdates:0,contactAdds:0,userAdds:0});
    expect(await rawQuery("SELECT count(*)::int AS value FROM wecom_department_memberships")).toEqual([{value:5}]);
  });

  it("aborts identity maintenance before writes when the tenant precondition changed", async () => {
    await expect(service.applyConfirmedIdentityResolutions("OTHER_TENANT",actor)).rejects.toThrow("身份维护前置条件已变化");
    expect(await db.getRepository(User).findOneByOrFail({id:"f79ac1f8-d926-4767-be19-3a4c14a8745b"})).toMatchObject({enabled:false,employeeNo:"10005",wechatUserId:"zhoujiangliu"});
    expect(await rawQuery("SELECT count(*)::int AS value FROM wecom_identity_change_history")).toEqual([{value:0}]);
  });

  it("applies confirmed identity changes without merging permissions or rewriting history and is idempotent", async () => {
    const plan = await service.confirmedIdentityResolutionPlan(tenant);
    expect(plan.cases).toHaveLength(2);
    expect(plan.cases[0]).toMatchObject({employeeNo:"10005",oldUser:{wechat_user_id:"zhoujiangliu"},retainedUser:{wechat_user_id:"zhoujiangliu1"}});
    const result = await service.applyConfirmedIdentityResolutions(tenant,actor);
    expect(result).toMatchObject({applied:["identity-10005","identity-10022"],historyRetained:true,permissionsUnion:false});
    const retired = await db.getRepository(User).findOneBy({id:"f79ac1f8-d926-4767-be19-3a4c14a8745b"});
    const current = await db.getRepository(User).findOneByOrFail({id:"61bbbcaf-aa78-47a9-beb3-45e7ea13086b"});
    const chen = await db.getRepository(User).findOneByOrFail({id:"f026a269-e47b-4c04-89ff-cfe7f9ac4558"});
    expect(retired).toBeNull();
    expect(current).toMatchObject({enabled:true,employeeNo:"10005",wechatUserId:"zhoujiangliu1"});
    expect(chen).toMatchObject({enabled:true,employeeNo:"10022",wechatUserId:"chensisi1"});
    expect(await rawQuery("SELECT count(*)::int AS value FROM wecom_identity_change_history")).toEqual([{value:2}]);
    expect(await rawQuery("SELECT count(*)::int AS value FROM user_roles WHERE user_id='f79ac1f8-d926-4767-be19-3a4c14a8745b'")).toEqual([{value:0}]);
    const history = await rawQuery("SELECT before_json->'retiredUserArchive'->'roleLinks' AS roles,after_json->'retiredUser'->>'physicallyDeleted' AS deleted FROM wecom_identity_change_history WHERE change_key='identity-10005'");
    expect(history[0]).toMatchObject({roles:[{roleId:"9c22f749-fca9-46f5-85c5-a5c26f61d001",roleName:"白板"}],deleted:"true"});
    expect(await rawQuery("SELECT count(*)::int AS value FROM user_roles WHERE user_id='61bbbcaf-aa78-47a9-beb3-45e7ea13086b'")).toEqual([{value:1}]);
    expect(await rawQuery("SELECT count(*)::int AS value FROM audit_logs WHERE action='wecom.identity.change.confirmed'")).toEqual([{value:2}]);
    await expect(service.applyConfirmedIdentityResolutions(tenant,actor)).resolves.toMatchObject({applied:["identity-10005","identity-10022"]});
    expect(await rawQuery("SELECT count(*)::int AS value FROM wecom_identity_change_history")).toEqual([{value:2}]);
  });

  it("moves and renames stable departments, keeps explicit multi-approver configuration, and preserves the existing single-task rule", async () => {
    const unit = await unitByExternalId("316");
    const another = await db.getRepository(User).findOneByOrFail({wechatUserId:"another"});
    const version = (await db.getRepository(OrganizationUnit).findOneByOrFail({id:unit.id})).version;
    const body = {approvalUserIds:[another.id,current],expectedVersion:version};
    await expect(editor.setApprover(tenant,unit.id,body,actor)).rejects.toMatchObject({status:403});
    await db.getRepository(AdministratorGrant).insert({tenantId:tenant,userId:administrator,moduleCodes:["system"]});
    const saved = await editor.setApprover(tenant,unit.id,body,actor);
    expect((await editor.setApprover(tenant,unit.id,{...body,expectedVersion:saved.version},actor)).version).toBe(saved.version);
    expect(await rawQuery("SELECT count(*)::int AS value FROM audit_logs WHERE action='organization.approver.changed'")).toEqual([{value:1}]);
    const moved = groups.map(group => group.externalId === "17" ? {...group,name:"制造部",parentExternalId:"316",path:["合成集团","信息化管理部","制造部"]}
      : group.externalId === "18" ? {...group,path:["合成集团","信息化管理部","制造部","工段"]} : group);
    const originalId = (await unitByExternalId("17")).id;
    await service.sync(source(moved),actor);
    expect(await unitByExternalId("17")).toMatchObject({id:originalId,business_level:2,path_label:"合成集团 / 信息化管理部 / 制造部"});
    expect(await unitByExternalId("18")).toMatchObject({business_level:3,path_label:"合成集团 / 信息化管理部 / 制造部 / 工段"});
    expect((await db.transaction(m => resolveDepartmentApprover(m,tenant,unit.id)))?.id).toBe(another.id);
    await db.getRepository(User).update(another.id,{enabled:false});
    expect(await db.transaction(m => resolveDepartmentApprover(m,tenant,unit.id))).toBeNull();
    const result = await rows.rows({resource:"organization",search:"信息化管理部",sortField:"level"},request);
    expect(result.rows[0]).toMatchObject({id:unit.id,level:1,parentName:"合成集团",canUpdate:true,approverLabel:expect.stringContaining("（已失效）")});
    expect((await rawQuery("SELECT additional_approval_user_ids FROM organization_units WHERE id=$1",[unit.id]))[0].additional_approval_user_ids).toEqual([current]);
  });

  it("keeps valid data on source failure, validates reductions, and preserves omitted departments", async () => {
    const before = await wholeDirectory();
    await expect(service.sync({...source(),departments:[]},actor)).rejects.toMatchObject({status:400});
    const reduced = groups.slice(0,2);
    await expect(service.sync(sourceWithOnlyDepartment(reduced),actor)).rejects.toThrow("部门异常减少");
    const oneOmitted = groups.filter(group => group.externalId !== "20");
    await expect(service.sync(source(oneOmitted),actor)).resolves.toMatchObject({organizationRetained:1,organizationDisabled:0});
    expect((await wholeDirectory()).map(row=>row.id)).toEqual(before.map(row=>row.id));
    expect(await unitByExternalId("20")).toMatchObject({enabled:true,direct_active_count:null});
    expect(await unitByExternalId("19")).toMatchObject({direct_active_count:0,subtree_active_count:null});
  });

  it("allows a granted field editor to update only the departments inside the read and update scopes", async () => {
    const access = {
      tenantId:tenant,userId:current,permissions:["organization:*:read","organization:*:update",
        "organization:name:read","organization:approvalUserId:read","organization:approvalUserId:update"],
      tableDataScopes:[
        {resource:"organization",scope:"ALL",actions:["read"]},
        {resource:"organization",scope:"CUSTOM",actions:["update"],rules:[{fieldKey:"name",operator:"EQ",value:"空部门"}]}
      ]
    };
    const delegated = {userId:current,name:"合成委派权限",requestId:"wecom-scoped-update",access};
    const permitted = await unitByExternalId("19"), denied = await unitByExternalId("17");
    const directory = await rows.rows({resource:"organization"}, {user:{...access,sub:current}} as never);
    expect(directory.rows.find((row: Record<string,unknown>) => row.id===permitted.id)).toMatchObject({canUpdate:true});
    expect(directory.rows.find((row: Record<string,unknown>) => row.id===denied.id)).toMatchObject({canUpdate:false});
    const version = (await db.getRepository(OrganizationUnit).findOneByOrFail({id:permitted.id})).version;
    await expect(editor.setApprover(tenant,denied.id,{approvalUserIds:[current],expectedVersion:1},delegated)).rejects.toMatchObject({status:403});
    await expect(editor.setApprover(tenant,permitted.id,{approvalUserIds:[current],expectedVersion:version},
      {...delegated,access:{...access,permissions:access.permissions.filter(value=>!value.endsWith("approvalUserId:update"))}})).rejects.toMatchObject({status:403});
    const queries = new AdminQueryService(db.getRepository(User),null!,null!,null!,null!,null!);
    const module = await Test.createTestingModule({controllers:[AdminController],providers:[
      ...[User,Role,UserRole,Permission,OrganizationUnit,RoleOrganizationScope,Contact].map(entity => ({
        provide:getRepositoryToken(entity),useValue:{}
      })),
      {provide:ImportService,useValue:{}},{provide:DataSource,useValue:db},
      {provide:AdminQueryService,useValue:queries},{provide:AdminApplicationService,useValue:editor},
      {provide:TablePermissionGroupApplicationService,useValue:{}},{provide:AdministratorGrantApplicationService,useValue:{}}
    ]}).overrideGuard(AuthGuard).useValue({canActivate:(context: ExecutionContext) => {
      const req = context.switchToHttp().getRequest();
      req.user = {...access,sub:current,displayName:delegated.name,
        permissions:req.headers["x-test-read-only"] ? access.permissions.filter(permission => !permission.endsWith(":update")) : access.permissions};
      req.requestId = delegated.requestId;
      return true;
    }}).compile();
    const app = module.createNestApplication();
    await app.init();
    try {
      const server = requestHttp(app.getHttpServer());
      const endpoint = (id: string) => `/admin/organization-units/${id}/approver`;
      const body = {approvalUserIds:[current],expectedVersion:version};
      await server.patch(endpoint(denied.id)).send(body).expect(403);
      await server.patch(endpoint(permitted.id)).set("x-test-read-only","1").send(body).expect(403);
      const detail = await server.get(endpoint(permitted.id)).expect(200);
      expect(detail.body.name).toBe("空部门");
      expect(detail.body).not.toHaveProperty("pathLabel");
      await server.patch(endpoint(permitted.id)).send(body).expect(200,{version:version+1});
    } finally {
      await app.close();
    }
  });

  it("applies allowed filters and exports business values and committed stable ordering", async () => {
    const result = await rows.rows({resource:"organization",sortField:"level",filterGroup:JSON.stringify({
      logic:"AND",rules:[{field:"level",operator:"in",values:["0","1"]}]
    })},request);
    expect(result.rows.map(row => row.level)).toEqual([0,1,1,1]);
    const exportService = new TablePrintService(registry,db);
    const bytes = await exportService.exportXlsx("organization",{rangeType:"FILTERED",search:"空部门",columnKeys:["name","level","memberCount"],sortField:"level"},
      {...actor,tenantId:tenant,permissions:["*"],isSystemAdmin:true});
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes as never);
    expect(workbook.worksheets[0]?.getRow(2).values).toEqual(expect.arrayContaining(["空部门","一级部门"]));
  });

  it("serializes automatic and manual requests, and keeps the last success timestamp on fetch failure", async () => {
    const runs = new ContactSyncRunService(db,service,new NotificationService(db));
    const control = new ContactSyncController(service,runs);
    const unauthorized = {user:{sub:administrator,permissions:["organization:*:read"],tenantId:tenant}} as never;
    expect(() => control.start(unauthorized)).toThrow("仅系统管理员");
    let release!: (payload: WecomSyncPayload) => void;
    const adapter = jest.spyOn(runs as unknown as {readSource: () => Promise<WecomSyncPayload>},"readSource").mockImplementation(() => new Promise(resolve => {release=resolve;}));
    const first = await runs.start(tenant,"AUTOMATIC",actor);
    await expect(runs.start(tenant,"MANUAL",actor)).rejects.toMatchObject({status:409});
    release(source());
    await waitRun(runs,first.id,"SUCCEEDED_WITH_WARNINGS");
    const previous = await runs.status(tenant);
    adapter.mockRejectedValueOnce(new Error("SYNTHETIC_NETWORK_FAILURE"));
    const second = await runs.start(tenant,"MANUAL",actor);
    await waitRun(runs,second.id,"FAILED");
    expect((await runs.status(tenant)).lastSuccessAt).toEqual(previous.lastSuccessAt);
    expect((await runs.result(tenant,second.id)).errorMessage).not.toContain("SYNTHETIC_NETWORK_FAILURE");
    const alerts = await rawQuery("SELECT dedup_key,event_type FROM notification_outbox ORDER BY created_at");
    expect(alerts).toEqual(expect.arrayContaining([{dedup_key:`wecom-organization:${first.id}`,event_type:"wecom.organization.sync_issue"}]));
    const warningPayload = await rawQuery("SELECT payload->>'errorReason' AS reason FROM notification_outbox WHERE dedup_key=$1",[`wecom-organization:${first.id}`]);
    expect(warningPayload[0].reason).toContain("REUSED-100");
    expect(warningPayload[0].reason).toContain("合成人员 current");
    expect(await rawQuery("SELECT count(*)::int AS value FROM notification_rules WHERE rule_key='wecom.organization.sync_issue.operations'")).toEqual([{value:1}]);
    adapter.mockRestore();
  });

  async function waitRun(runs: ContactSyncRunService, id: string, state: string) {
    for (let attempt=0; attempt<60; attempt++) {
      const latest = await runs.result(tenant,id);
      if (latest.status !== "RUNNING") {
        expect(latest.status).toBe(state);
        const lockRunner = db.createQueryRunner();
        await lockRunner.connect();
        try {
          const [lock] = await lockRunner.query(
            "SELECT pg_try_advisory_lock(1279992391,1) AS acquired",
          );
          if (lock.acquired) {
            await lockRunner.query("SELECT pg_advisory_unlock(1279992391,1)");
            return;
          }
        } finally {
          await lockRunner.release();
        }
      }
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error("run did not finish");
  }
  function sourceWithOnlyDepartment(departments: typeof groups) {
    const full = source();
    return {...full,departments,contacts:[{...full.contacts[0]!,departmentExternalIds:["316"],
      departmentPaths:[["合成集团","信息化管理部"]]}]};
  }
});
