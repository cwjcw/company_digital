import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";
import { AdministratorGrant, AuditLog, OrganizationUnit, Permission, Role, RoleGroup, RoleOrganizationScope, User, UserRole } from "../../entities";
import { DEFAULT_USER_PASSWORD, isPrimaryAdminUsername } from "../../user-defaults";
import bcrypt from "bcryptjs";
import type { TableFilterActor } from "../../common/filtering/table-filter.registry";
import { isOrganizationAdministrator, requireOrganizationApproverScope } from "../organization-directory/organization-governance.access";

type PermissionInput = Partial<Permission> & { resource?: string };
type RoleInput = {
  name?: string; description?: string; roleGroupId?: string | null;
  permissions?: PermissionInput[]; userIds?: string[]; organizationUnitIds?: string[];
};
type EmployeeActor = { userId: string | null; name: string; requestId: string };
type AdminActor = EmployeeActor;
const systemActor: AdminActor = { userId: null, name: "system", requestId: "system" };

@Injectable()
export class AdminApplicationService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(RoleGroup) private readonly roleGroups: Repository<RoleGroup>,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>
  ) {}

  async createOrganization(tenant:string,body:{name:string;level:number;parentId?:string|null;division?:string|null;sortOrder?:number;leaderUserIds?:string[]},actor:AdminActor) {
    const level=Number(body.level),leaders=body.leaderUserIds??[],order=Number(body.sortOrder??0);
    if(typeof body.name!=="string"||!body.name.trim()||!Number.isInteger(level)||level<1||level>5||!Number.isSafeInteger(order))
      throw new BadRequestException("组织名称必填，层级只能为 1 至 5 级");
    if((level>1)!==!!body.parentId)throw new BadRequestException("上级组织与层级不匹配");
    if(!Array.isArray(leaders)||new Set(leaders).size!==leaders.length||leaders.some(id=>typeof id!=="string"||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)))
      throw new BadRequestException("部门负责人无效");
    return this.dataSource.transaction(async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
      if(body.parentId&&!(await m.query("SELECT id FROM organization_units WHERE id=$1 AND enabled AND level=$2 FOR SHARE",[body.parentId,level-1])).length)
        throw new BadRequestException("上级组织必须是相邻的上一级");
      if(leaders.length&&(await m.query("SELECT id FROM users WHERE tenant_id=$1 AND id=ANY($2::uuid[]) AND enabled FOR SHARE",[tenant,leaders])).length!==leaders.length)
        throw new BadRequestException("负责人不存在或已停用");
      const [unit]=await m.query(`INSERT INTO organization_units(id,name,level,parent_id,division,sort_order,leader_user_ids,approval_user_id,created_by,updated_by)
        VALUES(uuidv7(),$1,$2,$3,$4,$5,$6::jsonb,$7,$8::uuid,$8::text)
        RETURNING id,name,level,parent_id AS "parentId",division,sort_order AS "sortOrder",leader_user_ids AS "leaderUserIds",
          approval_user_id AS "approvalUserId",version,enabled`,[body.name.trim(),level,body.parentId??null,body.division?.trim()||null,order,JSON.stringify(leaders),leaders.length===1?leaders[0]:null,actor.userId]);
      await m.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,after_json,request_id,source,created_by,updated_by)
        VALUES($1,$2::uuid,$3,'organization',$4,'organization.created',$5::jsonb,$6,'web',$2::uuid,$2::text)`,
        [tenant,actor.userId,actor.name,unit.id,JSON.stringify(unit),actor.requestId]);
      return unit;
    });
  }

  async updateLocalOrganization(id: string, patch: Partial<OrganizationUnit>) {
    return this.dataSource.transaction(async manager => {
      const unit = await manager.findOne(OrganizationUnit, {where:{id},lock:{mode:"pessimistic_write"}});
      if (unit?.wechatDepartmentId) throw new ForbiddenException("企业微信托管部门的组织属性为只读");
      return manager.update(OrganizationUnit,id,patch);
    });
  }

  async deleteLocalOrganization(id: string) {
    return this.dataSource.transaction(async manager => {
      const units = await manager.find(OrganizationUnit, {lock:{mode:"pessimistic_write"}});
      if (!units.some(unit => unit.id === id)) throw new BadRequestException("组织单元不存在");
      const children = new Map<string,string[]>();
      for (const unit of units) {
        if (!unit.parentId) continue;
        const siblings = children.get(unit.parentId) ?? [];
        siblings.push(unit.id);
        children.set(unit.parentId,siblings);
      }
      const ids = new Set([id]);
      for (const unitId of ids) {
        for (const child of children.get(unitId) ?? []) ids.add(child);
      }
      if (units.some(unit => ids.has(unit.id) && unit.wechatDepartmentId)) {
        throw new ForbiddenException("企业微信托管部门须保留历史关系");
      }
      await manager.delete(RoleOrganizationScope,[...ids].map(organizationUnitId => ({organizationUnitId})));
      await manager.delete(OrganizationUnit,[...ids]);
      return {deleted:ids.size};
    });
  }

  async setApprover(tenantId: string, id: string, body: {
    approvalUserId?: string | null; approvalUserIds?: string[]; expectedVersion: number
  }, actor: AdminActor & {access?: TableFilterActor}) {
    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
    const legacy = body && Object.hasOwn(body, "approvalUserId");
    const submitted = legacy ? (body.approvalUserId === null ? [] : [body.approvalUserId]) : body?.approvalUserIds;
    if (!uuid.test(id) || !body || !Number.isSafeInteger(body.expectedVersion) ||
        (legacy && Object.hasOwn(body, "approvalUserIds")) ||
        !Array.isArray(submitted) || submitted.some(value => typeof value !== "string" || !uuid.test(value)) ||
        Object.keys(body).some(key => !["approvalUserId", "approvalUserIds", "expectedVersion"].includes(key))) {
      throw new BadRequestException("权限审批人或组织版本无效");
    }
    const requested = submitted.map(value => (value as string).toLowerCase());
    if (new Set(requested).size !== requested.length) throw new BadRequestException("审批人不可重复");
    return this.dataSource.transaction(async m => {
      await m.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const [admin] = await m.query(`SELECT u.id FROM users u JOIN administrator_grants g ON g.tenant_id=u.tenant_id AND g.user_id=u.id
        WHERE u.enabled AND u.tenant_id=$1 AND u.id=$2::uuid AND (g.system_admin OR g.module_codes ? 'system')`, [tenantId, actor.userId]);
      if (!admin && (!actor.access || isOrganizationAdministrator(actor.access))) {
        throw new ForbiddenException("当前用户无权限编辑组织架构审批人");
      }
      const [unit] = await m.query(`SELECT version,approval_user_id,additional_approval_user_ids
        FROM organization_units WHERE id=$1 AND enabled FOR UPDATE`, [id]);
      if (actor.access) await requireOrganizationApproverScope(m,actor.access,id);
      if (!unit || unit.version !== body.expectedVersion) throw new ConflictException("部门已停用或版本已变化，请刷新");
      const previous: string[] = [unit.approval_user_id, ...unit.additional_approval_user_ids].filter(Boolean);
      const ordered = legacy && requested.length && previous.length > 1
        ? [...requested, ...previous.slice(1).filter(value => !requested.includes(value))]
        : requested;
      const primary = legacy ? requested[0] ?? null : ordered[0] ?? null;
      const additional = primary ? ordered.slice(1).sort() : ordered.sort();
      if (primary === unit.approval_user_id && JSON.stringify(additional) === JSON.stringify(unit.additional_approval_user_ids)) return {version: unit.version};

      const validate = [...new Set([...ordered.filter(value => !previous.includes(value)),
        ...(primary && primary !== unit.approval_user_id ? [primary] : [])])];
      if (validate.length && (await m.query("SELECT id FROM users WHERE id=ANY($1::uuid[]) AND tenant_id=$2 AND enabled FOR SHARE", [validate,tenantId])).length !== validate.length) {
        throw new BadRequestException("新增或设为首位的审批人必须是当前租户的有效在职人员");
      }
      const [after] = await m.query(`WITH changed AS (UPDATE organization_units
        SET approval_user_id=$2,additional_approval_user_ids=$3,version=version+1,updated_by=$4,updated_at=now()
        WHERE id=$1 RETURNING version,approval_user_id,additional_approval_user_ids) SELECT * FROM changed`, [id,primary,additional,actor.userId]);
      const changedFields = ["approval_user_id", "additional_approval_user_ids"].filter(key => JSON.stringify(unit[key]) !== JSON.stringify(after[key]));
      const fieldsOf = (row: Record<string, unknown>) => Object.fromEntries(changedFields.map(key => [key,row[key]]));
      await m.query(`INSERT INTO audit_logs(tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
        VALUES($1,$2::uuid,$3,'organization',$4,'organization.approver.changed',$5::jsonb,$6::jsonb,$7,'web',$2::uuid,$2::text)`,
        [tenantId,actor.userId,actor.name,id,JSON.stringify(fieldsOf(unit)),JSON.stringify(fieldsOf(after)),actor.requestId]);
      return {version: after.version};
    });
  }

  async resetUserPassword(tenantId: string, id: string, expectedVersion: unknown, actor: AdminActor & { isSystemAdmin: boolean }) {
    if (!actor.isSystemAdmin || !actor.userId) throw new ForbiddenException("仅系统管理员可以重置密码");
    if (expectedVersion !== undefined && (typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
      throw new BadRequestException("expectedVersion 必须是正整数");
    }
    return this.dataSource.transaction(async (manager) => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const operator = await manager.findOneBy(User, { id: actor.userId!, tenantId, enabled: true });
      const grant = await manager.findOneBy(AdministratorGrant, { tenantId, userId: actor.userId!, systemAdmin: true });
      if (!operator || !grant) throw new ForbiddenException("当前账号不是本租户有效系统管理员");
      const user = await manager.findOne(User, { where: { id, tenantId }, lock: { mode: "pessimistic_write" } });
      if (!user) throw new BadRequestException("用户不存在或不在当前租户");
      if (isPrimaryAdminUsername(user.username)) throw new BadRequestException("admin 账户不能重置为普通用户默认密码");
      if (expectedVersion !== undefined && expectedVersion !== user.version) throw new ConflictException("用户信息已变化，请刷新后重试");
      const beforeJson = { failures: user.passwordResetFailures ?? 0, locked: Boolean(user.passwordResetLockedAt), mustChangePassword: user.mustChangePassword, version: user.version };
      user.passwordHash = await bcrypt.hash(DEFAULT_USER_PASSWORD, 12);
      user.mustChangePassword = true;
      user.passwordResetFailures = 0;
      user.passwordResetLockedAt = null;
      user.updatedBy = operator.username;
      user.version += 1;
      await manager.save(User, user);
      // Passwords and hashes must never enter audit payloads or API responses.
      await manager.query(`INSERT INTO audit_logs(id,tenant_id,actor_id,actor_name,resource,record_id,action,before_json,after_json,request_id,source,created_by,updated_by)
        VALUES(uuidv7(),$1,$2::uuid,$3,'auth',$4,'password_reset.reset_by_admin',$5::jsonb,$6::jsonb,$7,'web',$2::uuid,$8)`,
      [tenantId, operator.id, operator.displayName ?? operator.username, user.id, JSON.stringify(beforeJson),
        JSON.stringify({ failures: 0, locked: false, mustChangePassword: true, version: user.version }), actor.requestId, operator.username]);
      return { id, reset: true, mustChangePassword: true, version: user.version };
    });
  }

  async assertCanDisableUser(userId: string, tenantId: string) {
    const user = await this.users.findOneBy({ id: userId });
    if (isPrimaryAdminUsername(user?.username)) throw new ConflictException("admin 是默认系统管理员，不能停用");
    const target = await this.dataSource.getRepository(AdministratorGrant).findOneBy({ tenantId, userId, systemAdmin: true });
    if (!target) return;
    const enabledSystemAdministrators = await this.dataSource.getRepository(AdministratorGrant).createQueryBuilder("grant")
      .innerJoin(User, "user", "user.id = grant.userId AND user.enabled = true")
      .where("grant.tenantId = :tenantId", { tenantId }).andWhere("grant.systemAdmin = true").getCount();
    if (enabledSystemAdministrators <= 1) throw new ConflictException("不能停用最后一名在职系统管理员");
  }

  async assertCanDisableUsers(userIds: string[], tenantId: string) {
    const ids = [...new Set(userIds)];
    if (!ids.length) return;
    const selectedUsers = await this.users.find({ where: ids.map((id) => ({ id })) });
    if (selectedUsers.some((user) => isPrimaryAdminUsername(user.username))) throw new ConflictException("admin 是默认系统管理员，不能停用");
    const repository = this.dataSource.getRepository(AdministratorGrant);
    const [enabledSystemAdministrators, selectedSystemAdministrators] = await Promise.all([
      repository.createQueryBuilder("grant").innerJoin(User, "user", "user.id = grant.userId AND user.enabled = true")
        .where("grant.tenantId = :tenantId", { tenantId }).andWhere("grant.systemAdmin = true").getCount(),
      repository.createQueryBuilder("grant").innerJoin(User, "user", "user.id = grant.userId AND user.enabled = true")
        .where("grant.tenantId = :tenantId", { tenantId }).andWhere("grant.systemAdmin = true")
        .andWhere("grant.userId IN (:...ids)", { ids }).getCount()
    ]);
    if (enabledSystemAdministrators - selectedSystemAdministrators < 1) throw new ConflictException("不能停用最后一名在职系统管理员");
  }

  listRoleGroups() {
    return this.roleGroups.find({ order: { sortOrder: "ASC", name: "ASC" } });
  }

  async createRoleGroup(input: { name?: string; sortOrder?: number; userIds?: unknown }, actor: AdminActor = systemActor) {
    if (input.userIds !== undefined) throw new BadRequestException("角色组不能关联用户");
    const name = String(input.name ?? "").trim();
    if (!name) throw new BadRequestException("角色组名称不能为空");
    if (await this.roleGroups.findOneBy({ name })) throw new ConflictException("角色组名称已存在");
    return this.dataSource.transaction(async (manager) => {
      const group = await manager.save(RoleGroup, { name, sortOrder: Number(input.sortOrder ?? 0) });
      await manager.save(AuditLog, {
        actorId: actor.userId, actorName: actor.name, resource: "role-groups", recordId: group.id,
        action: "role_group.created", beforeJson: null, afterJson: { name: group.name, sortOrder: group.sortOrder },
        requestId: actor.requestId, source: "web"
      });
      return group;
    });
  }

  async updateRoleGroup(id: string, input: { name?: string; sortOrder?: number; userIds?: unknown }, actor: AdminActor = systemActor) {
    if (input.userIds !== undefined) throw new BadRequestException("角色组不能关联用户");
    const group = await this.roleGroups.findOneBy({ id });
    if (!group) throw new BadRequestException("角色组不存在");
    const before = { name: group.name, sortOrder: group.sortOrder };
    if (input.name !== undefined) {
      const name = input.name.trim(); if (!name) throw new BadRequestException("角色组名称不能为空");
      const duplicate = await this.roleGroups.findOneBy({ name });
      if (duplicate && duplicate.id !== id) throw new ConflictException("角色组名称已存在");
      group.name = name;
    }
    if (input.sortOrder !== undefined) group.sortOrder = Number(input.sortOrder);
    return this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(RoleGroup, group);
      await manager.save(AuditLog, {
        actorId: actor.userId, actorName: actor.name, resource: "role-groups", recordId: saved.id,
        action: "role_group.updated", beforeJson: before, afterJson: { name: saved.name, sortOrder: saved.sortOrder },
        requestId: actor.requestId, source: "web"
      });
      return saved;
    });
  }

  async deleteRoleGroup(id: string, actor: AdminActor = systemActor) {
    const group = await this.roleGroups.findOneBy({ id });
    if (!group) throw new BadRequestException("角色组不存在");
    const count = await this.roles.countBy({ roleGroupId: id });
    if (count) throw new ConflictException("请先移动或删除组内角色，再删除角色组");
    return this.dataSource.transaction(async (manager) => {
      await manager.delete(RoleGroup, { id });
      await manager.save(AuditLog, {
        actorId: actor.userId, actorName: actor.name, resource: "role-groups", recordId: id,
        action: "role_group.deleted", beforeJson: { name: group.name, sortOrder: group.sortOrder }, afterJson: null,
        requestId: actor.requestId, source: "web"
      });
      return { deleted: true };
    });
  }

  private async validateRoleGroup(manager: DataSource["manager"], roleGroupId: string | null | undefined) {
    if (!roleGroupId) return null;
    const group = await manager.findOneBy(RoleGroup, { id: roleGroupId });
    if (!group) throw new BadRequestException("目标角色组不存在");
    return group.id;
  }

  async createRole(input: RoleInput, actor: AdminActor = systemActor) {
    const name = String(input.name ?? "").trim();
    if (!name) throw new BadRequestException("角色名称不能为空");
    if (name === "系统管理员") throw new ForbiddenException("系统管理员只能在“管理员”页面调整");
    if (await this.roles.findOneBy({ name })) throw new ConflictException("角色名称已存在");
    return this.dataSource.transaction(async (manager) => {
      const roleGroupId = await this.validateRoleGroup(manager, input.roleGroupId);
      const role = await manager.save(Role, { name, description: input.description?.trim() || null, roleGroupId });
      for (const permission of input.permissions ?? []) {
        if (!permission.resource) continue;
        await manager.save(Permission, { ...permission, roleId: role.id, resource: permission.resource, fieldKey: permission.fieldKey ?? "*" });
      }
      for (const userId of [...new Set(input.userIds ?? [])]) await manager.save(UserRole, { userId, roleId: role.id });
      for (const organizationUnitId of [...new Set(input.organizationUnitIds ?? [])]) await manager.save(RoleOrganizationScope, { roleId: role.id, organizationUnitId });
      await manager.save(AuditLog, {
        actorId: actor.userId, actorName: actor.name, resource: "permission-groups", recordId: role.id,
        action: "permission_group.created", beforeJson: null,
        afterJson: { name: role.name, permissions: input.permissions ?? [], userIds: input.userIds ?? [], organizationUnitIds: input.organizationUnitIds ?? [] },
        requestId: actor.requestId, source: "web"
      });
      return role;
    });
  }

  async updateRole(id: string, input: RoleInput, actor: AdminActor = systemActor) {
    return this.dataSource.transaction(async (manager) => {
      const role = await manager.findOneBy(Role, { id });
      if (!role) throw new ForbiddenException("角色不存在");
      const [beforePermissions, beforeUsers, beforeOrganizations] = await Promise.all([
        manager.find(Permission, { where: { roleId: id } }), manager.find(UserRole, { where: { roleId: id } }),
        manager.find(RoleOrganizationScope, { where: { roleId: id } })
      ]);
      const before = {
        name: role.name, description: role.description, roleGroupId: role.roleGroupId,
        permissions: beforePermissions, userIds: beforeUsers.map((link) => link.userId),
        organizationUnitIds: beforeOrganizations.map((scope) => scope.organizationUnitId)
      };
      if (input.name !== undefined) {
        const name = input.name.trim(); if (!name) throw new BadRequestException("角色名称不能为空");
        if (role.name === "系统管理员" || name === "系统管理员") throw new ForbiddenException("系统管理员只能在“管理员”页面调整");
        const duplicate = await manager.findOneBy(Role, { name });
        if (duplicate && duplicate.id !== id) throw new ConflictException("角色名称已存在");
        role.name = name;
      }
      if (input.description !== undefined) role.description = input.description.trim() || null;
      if (input.roleGroupId !== undefined) role.roleGroupId = await this.validateRoleGroup(manager, input.roleGroupId);
      await manager.save(role);
      if (input.permissions) {
        await manager.delete(Permission, { roleId: id });
        for (const permission of input.permissions) {
          if (!permission.resource) continue;
          await manager.save(Permission, { ...permission, roleId: id, resource: permission.resource, fieldKey: permission.fieldKey ?? "*" });
        }
      }
      if (input.userIds) {
        await manager.delete(UserRole, { roleId: id });
        for (const userId of [...new Set(input.userIds)]) await manager.save(UserRole, { userId, roleId: id });
      }
      if (input.organizationUnitIds) {
        await manager.delete(RoleOrganizationScope, { roleId: id });
        for (const organizationUnitId of [...new Set(input.organizationUnitIds)]) await manager.save(RoleOrganizationScope, { roleId: id, organizationUnitId });
      }
      const [afterPermissions, afterUsers, afterOrganizations] = await Promise.all([
        manager.find(Permission, { where: { roleId: id } }), manager.find(UserRole, { where: { roleId: id } }),
        manager.find(RoleOrganizationScope, { where: { roleId: id } })
      ]);
      await manager.save(AuditLog, {
        actorId: actor.userId, actorName: actor.name, resource: "permission-groups", recordId: role.id,
        action: "permission_group.updated", beforeJson: before,
        afterJson: {
          name: role.name, description: role.description, roleGroupId: role.roleGroupId,
          permissions: afterPermissions, userIds: afterUsers.map((link) => link.userId),
          organizationUnitIds: afterOrganizations.map((scope) => scope.organizationUnitId)
        }, requestId: actor.requestId, source: "web"
      });
      return role;
    });
  }

  async deleteRole(id: string, actor: AdminActor = systemActor) {
    const role = await this.roles.findOneBy({ id });
    if (!role) throw new BadRequestException("角色不存在");
    if (["系统管理员", "集团管理员"].includes(role.name)) throw new ForbiddenException("系统内置管理角色不能删除");
    return this.dataSource.transaction(async (manager) => {
      const [permissions, users, organizations] = await Promise.all([
        manager.find(Permission, { where: { roleId: id } }), manager.find(UserRole, { where: { roleId: id } }),
        manager.find(RoleOrganizationScope, { where: { roleId: id } })
      ]);
      await manager.delete(Role, { id });
      await manager.save(AuditLog, {
        actorId: actor.userId, actorName: actor.name, resource: "permission-groups", recordId: id,
        action: "permission_group.deleted",
        beforeJson: { name: role.name, description: role.description, roleGroupId: role.roleGroupId, permissions, userIds: users.map((link) => link.userId), organizationUnitIds: organizations.map((scope) => scope.organizationUnitId) },
        afterJson: null, requestId: actor.requestId, source: "web"
      });
      return { deleted: true };
    });
  }

  async employeeAction(id: string, input: { action?: string; targetUserId?: string; departmentPaths?: string[][] }, actor: EmployeeActor) {
    const action = String(input.action ?? "").toUpperCase();
    if (!["HANDOVER", "DISABLE", "TRANSFER", "DEPARTURE"].includes(action)) throw new BadRequestException("员工操作类型无效");
    if (["DISABLE", "DEPARTURE"].includes(action)) await this.assertCanDisableUser(id, process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN");
    return this.dataSource.transaction(async (manager) => {
      const user = await manager.findOneBy(User, { id });
      if (!user) throw new BadRequestException("员工不存在");
      const before = { enabled: user.enabled, departmentPaths: user.departmentPaths };
      if (action === "HANDOVER") {
        if (!input.targetUserId || input.targetUserId === id) throw new BadRequestException("请选择其他在职员工接收工作");
        const target = await manager.findOneBy(User, { id: input.targetUserId, enabled: true });
        if (!target) throw new BadRequestException("接收人不存在或已停用");
      }
      if (action === "TRANSFER") {
        if (!Array.isArray(input.departmentPaths) || !input.departmentPaths.length) throw new BadRequestException("请选择转入部门");
        user.departmentPaths = input.departmentPaths; await manager.save(user);
      }
      if (action === "DISABLE" || action === "DEPARTURE") { user.enabled = false; await manager.save(user); }
      await manager.save(AuditLog, {
        actorId: actor.userId, actorName: actor.name, resource: "users", recordId: id,
        action: `employee.${action.toLowerCase()}`, beforeJson: before,
        afterJson: { enabled: user.enabled, departmentPaths: user.departmentPaths, targetUserId: input.targetUserId ?? null },
        requestId: actor.requestId, source: "web"
      });
      return { id, action, enabled: user.enabled, departmentPaths: user.departmentPaths };
    });
  }
}
