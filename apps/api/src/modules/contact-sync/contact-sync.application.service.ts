import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { v7 as uuidv7 } from "uuid";
import { DataSource, In, Repository } from "typeorm";
import { ApiKey, AuditLog, Contact, OrganizationUnit, RefreshToken, Role, User, UserRole } from "../../entities";
import { currentModificationActor, currentModificationActorId } from "../../modification-audit";
import { DEFAULT_USER_PASSWORD, isPrimaryAdminUsername } from "../../user-defaults";
import { normalizeOrganizationDisplayName, normalizeOrganizationPath } from "./contact-sync.normalization";
import type { WecomContactSnapshot, WecomDepartmentSnapshot, WecomSyncPayload } from "./contact-sync.types";

export type SyncActor = { tenantId?: string; userId: string | null; name: string; requestId: string; source: "web" | "api" | "import" };

const confirmedIdentityCases = [
  { key:"identity-10005", operation:"RETIRE_REISSUED_IDENTITY", employeeNo:"10005", oldId:"f79ac1f8-d926-4767-be19-3a4c14a8745b", oldWechatId:"zhoujiangliu", retainedId:"61bbbcaf-aa78-47a9-beb3-45e7ea13086b", newWechatId:"zhoujiangliu1" },
  { key:"identity-10022", operation:"RETAIN_USER_CHANGE_WECOM_ID", employeeNo:"10022", oldId:"f026a269-e47b-4c04-89ff-cfe7f9ac4558", oldWechatId:"chensisi", retainedId:"f026a269-e47b-4c04-89ff-cfe7f9ac4558", newWechatId:"chensisi1" }
] as const;

const pathKey = (path: string[]) => path.map((part) => part.trim()).filter(Boolean).join("\u001f");
const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const excludedDepartmentRoots = () => {
  const configured = (process.env.KDOS_WECOM_EXCLUDED_DEPARTMENT_ROOT_IDS ?? "65").split(",").map(value => value.trim()).filter(Boolean);
  return new Set(configured.length ? configured : ["65"]);
};

@Injectable()
export class ContactSyncApplicationService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Contact) private readonly contacts: Repository<Contact>,
    @InjectRepository(OrganizationUnit) private readonly organizations: Repository<OrganizationUnit>,
    @InjectRepository(ApiKey) private readonly apiKeys: Repository<ApiKey>,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>
  ) {}

  async snapshot(tenantId = process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN") {
    const [users, contacts, organizations] = await Promise.all([
      this.users.find({ where: {tenantId}, order: { username: "ASC" } }),
      this.contacts.find({ order: { wechatUserId: "ASC" } }),
      this.organizations.find({ order: { level: "ASC", sortOrder: "ASC", name: "ASC" } })
    ]);
    return {
      capturedAt: new Date().toISOString(),
      users: users.map((user) => { const safe: Partial<User> = { ...user }; delete safe.passwordHash; return safe; }),
      contacts,
      organizations
    };
  }

  private async normalize(payload: WecomSyncPayload) {
    if (!payload || !Array.isArray(payload.departments) || !Array.isArray(payload.contacts)) throw new BadRequestException("企业微信同步快照格式无效");
    const verified = payload.verifiedCoverage === true;
    const rawDepartments = payload.departments
      .map((entry, index) => {
        const path = normalizeOrganizationPath(entry.path ?? []);
        return {
          externalId: String(entry.externalId ?? "").trim(), name: path.at(-1) ?? normalizeOrganizationDisplayName(entry.name),
          parentExternalId: entry.parentExternalId == null ? null : String(entry.parentExternalId).trim() || null,
          path, sortOrder: Number(entry.sortOrder ?? index)
        };
      })
      .filter((entry) => entry.externalId && entry.name && entry.path.length);
    const rawDepartmentById = new Map(rawDepartments.map(department => [department.externalId, department]));
    const excludedRoots = excludedDepartmentRoots();
    const isExcludedDepartment = (externalId: string) => {
      const seen = new Set<string>(); let cursor = rawDepartmentById.get(externalId);
      while (cursor) {
        if (excludedRoots.has(cursor.externalId)) return true;
        if (seen.has(cursor.externalId)) return false;
        seen.add(cursor.externalId);
        cursor = cursor.parentExternalId ? rawDepartmentById.get(cursor.parentExternalId) : undefined;
      }
      return false;
    };
    const excludedDepartmentIds = new Set(rawDepartments.filter(entry => isExcludedDepartment(entry.externalId)).map(entry => entry.externalId));
    const departments = rawDepartments.filter(entry => !excludedDepartmentIds.has(entry.externalId));
    const departmentIds = new Set(departments.map((entry) => entry.externalId));
    if (!departments.length || departmentIds.size !== departments.length) {
      throw new BadRequestException("企业微信快照未包含组织架构或含重复 ID，本次同步已终止");
    }
    for (const department of departments) {
      if (department.parentExternalId && !departmentIds.has(department.parentExternalId)) {
        throw new BadRequestException(`企业微信组织快照缺少上级部门（${department.externalId}），为保护组织关系，本次同步已终止`);
      }
    }
    if (verified) {
      const byId = new Map(departments.map(department => [department.externalId, department]));
      for (const department of departments) {
        const names: string[] = [];
        const seen = new Set<string>();
        let cursor: WecomDepartmentSnapshot | undefined = department;
        while (cursor) {
          if (seen.has(cursor.externalId) || (!cursor.parentExternalId && cursor.externalId !== "1")) {
            throw new BadRequestException("企业微信部门层级存在循环或无法追溯到集团根节点");
          }
          seen.add(cursor.externalId);
          names.unshift(cursor.name);
          cursor = cursor.parentExternalId ? byId.get(cursor.parentExternalId) : undefined;
        }
        if (!sameJson(names, department.path)) throw new BadRequestException("企业微信部门层级与路径不一致");
      }
    }
    const rawContacts = payload.contacts.map((entry) => ({
      ...entry,
      wechatUserId: String(entry.wechatUserId ?? "").trim(), employeeNoSource: entry.employeeNo == null ? null : String(entry.employeeNo),
      employeeNo: String(entry.employeeNo ?? "").trim() || null,
      employeeNoFormatIssue: entry.employeeNo != null && String(entry.employeeNo).trim() !== String(entry.employeeNo),
      name: String(entry.name ?? "").trim(), position: String(entry.position ?? "").trim() || null,
      telephone: String(entry.telephone ?? "").trim() || null, mobile: String(entry.mobile ?? "").trim() || null,
      email: String(entry.email ?? "").trim() || null, alias: String(entry.alias ?? "").trim() || null,
      gender: String(entry.gender ?? "").trim() || null,
      directLeaders: [...new Set((entry.directLeaders ?? []).map(String).filter(Boolean))],
      departmentLeaderExternalIds: [...new Set((entry.departmentLeaderExternalIds ?? []).map(String).filter((id) => departmentIds.has(String(id))))],
      departmentPaths: [...new Map((entry.departmentPaths ?? []).map((path) => {
        const normalized = normalizeOrganizationPath(path);
        return [pathKey(normalized), normalized] as const;
      })).values()],
      departmentExternalIds: [...new Set(entry.departmentExternalIds ?? [])].sort(),
      enabled: Boolean(entry.enabled)
    })).filter((entry) => entry.wechatUserId && entry.name);
    const rawContactCount = rawContacts.length;
    const contacts = rawContacts.flatMap(entry => {
      const sourceDepartmentIds = entry.departmentExternalIds.length ? entry.departmentExternalIds : [...new Set(entry.departmentPaths.flatMap(path =>
        rawDepartments.filter(department => sameJson(department.path,path)).map(department => department.externalId)))];
      const departmentExternalIds = sourceDepartmentIds.filter(id => !excludedDepartmentIds.has(id) && departmentIds.has(id));
      const pathsFromIds = departmentExternalIds.map(id => rawDepartmentById.get(id)?.path).filter((path): path is string[] => Boolean(path?.length));
      const departmentPaths = [...new Map(pathsFromIds.map(path => [pathKey(path), path] as const)).values()];
      return departmentPaths.length ? [{ ...entry, departmentExternalIds, departmentPaths }] : [];
    });
    const rawDepartmentIds = new Set(rawDepartments.map(department => department.externalId));
    if (verified && (!rawContacts.length || rawContacts.some(entry =>
      typeof entry.employed !== "boolean" || !entry.departmentExternalIds.length || entry.departmentExternalIds.some(id => !rawDepartmentIds.has(id))))) {
      throw new BadRequestException("企业微信人员快照缺少有效部门归属");
    }
    const duplicate = contacts.find((entry, index) => contacts.findIndex((candidate) => candidate.wechatUserId === entry.wechatUserId) !== index);
    if (duplicate) throw new BadRequestException("企业微信快照包含重复成员");
    return { departments, contacts, rawDepartmentCount: rawDepartments.length, rawContactCount,
      excludedDepartmentCount: excludedDepartmentIds.size, excludedDepartmentExternalIds: [...excludedDepartmentIds],
      excludedContactCount: rawContactCount - contacts.length };
  }

  private async preview(departments: WecomDepartmentSnapshot[], contacts: WecomContactSnapshot[], tenantId: string,
    sourceCounts?: {rawDepartmentCount:number;rawContactCount:number;excludedDepartmentCount:number;excludedContactCount:number;excludedDepartmentExternalIds:string[]}) {
    const [localUsers, localContacts, localOrganizations] = await Promise.all([this.users.find({where:{tenantId}}), this.contacts.find(), this.organizations.find()]);
    const incomingIds = new Set(contacts.map((entry) => entry.wechatUserId));
    const incomingEmployeeNos = new Set(contacts.map((entry) => entry.employeeNo).filter(Boolean));
    const matchedUsers = localUsers.filter((user) => incomingIds.has(user.wechatUserId ?? "") || incomingEmployeeNos.has(user.employeeNo) || incomingEmployeeNos.has(user.username));
    const managedUsers = localUsers.filter((user) => user.enabled && !isPrimaryAdminUsername(user.username) && (user.wechatUserId || user.employeeNo));
    const employeeNoGroups = new Map<string, WecomContactSnapshot[]>();
    for (const contact of contacts) {
      const key = contact.employeeNo ?? (contact.employeeNoFormatIssue ? "（空白工号）" : null);
      if (key) employeeNoGroups.set(key, [...(employeeNoGroups.get(key) ?? []), contact]);
    }
    const employeeNumberConflictDetails = [...employeeNoGroups].flatMap(([employeeNo, people]) => {
      const owner = localUsers.find(user => user.employeeNo === employeeNo);
      const matched = people.map(person => localUsers.find(user => user.wechatUserId === person.wechatUserId)).filter((user): user is User => Boolean(user));
      const malformedNumber = people.some(person => person.employeeNoFormatIssue);
      if (people.length < 2 && !malformedNumber && (!owner || matched.some(user => user.id === owner.id))) return [];
      const participants = [
        ...people.map(person => ({ identityType: "WECOM_IN_SCOPE", name: person.name, wecomUserId: person.wechatUserId,
          kdosUserId: localUsers.find(user => user.wechatUserId === person.wechatUserId)?.id ?? null,
          departmentPaths: person.departmentPaths, wecomEmployeeNo: person.employeeNoSource ?? person.employeeNo, employeeNoFormatIssue: person.employeeNoFormatIssue ?? false,
          kdosEmployeeNo: localUsers.find(user => user.wechatUserId === person.wechatUserId)?.employeeNo ?? null,
          accountEnabled: localUsers.find(user => user.wechatUserId === person.wechatUserId)?.enabled ?? null })),
        ...(owner && !people.some(person => person.wechatUserId === owner.wechatUserId) ? [{ identityType: "KDOS_EXISTING_OWNER", name: owner.displayName,
          wecomUserId: owner.wechatUserId ?? null, kdosUserId: owner.id, departmentPaths: owner.departmentPaths ?? [],
          wecomEmployeeNo: null, kdosEmployeeNo: owner.employeeNo, accountEnabled: owner.enabled }] : [])
      ];
      const sourceDuplicate = people.length > 1;
      return [{ employeeNo, conflictType: malformedNumber ? "EMPLOYEE_NO_WHITESPACE_VARIANT" : sourceDuplicate ? "WECOM_DUPLICATE_EMPLOYEE_NO" : "KDOS_EMPLOYEE_NO_ALREADY_OWNED",
        cause: malformedNumber ? "企业微信工号含前后空格；检测到规范化后可能与精确工号冲突，已阻止写入用户工号" : sourceDuplicate ? "多个在同步范围内的不同企业微信身份使用相同工号" : "KDOS 历史用户仍占用该工号，当前企业微信身份未绑定此用户",
        resolution: "不合并身份；保留既有KDOS工号，当前新身份工号不写入users，其他有效字段及部门关系继续同步",
        affectsOtherSynchronization: false, hrFollowUp: "核实员工身份连续性及正式工号，并通过受审计的身份维护流程处理",
        participants }];
    });
    const organizationById = new Map(localOrganizations.map((entry) => [entry.id, entry]));
    const organizationPath = (unit: OrganizationUnit) => {
      const path: string[] = []; let cursor: OrganizationUnit | undefined = unit; const seen = new Set<string>();
      while (cursor && !seen.has(cursor.id)) { seen.add(cursor.id); path.unshift(cursor.name); cursor = cursor.parentId ? organizationById.get(cursor.parentId) : undefined; }
      return pathKey(path);
    };
    const desiredDepartmentIds = new Set(departments.map((entry) => entry.externalId));
    const desiredPaths = new Set(departments.map((entry) => pathKey(entry.path)));
    const excludedIds = new Set(sourceCounts?.excludedDepartmentExternalIds ?? []);
    const retainedById = localOrganizations.filter(entry => entry.enabled && entry.wechatDepartmentId && !excludedIds.has(entry.wechatDepartmentId) && !desiredDepartmentIds.has(entry.wechatDepartmentId));
    const previousCount = localOrganizations.filter(entry => entry.enabled && entry.wechatDepartmentId && !excludedIds.has(entry.wechatDepartmentId)).length;
    if (retainedById.length > Math.max(2, previousCount * 0.1)) {
      throw new BadRequestException("企业微信可见部门异常减少，为保护现有组织关系，本次同步已终止");
    }
    const identityConflicts = departments.flatMap((entry) => {
      const samePath = localOrganizations.find((local) => organizationPath(local) === pathKey(entry.path));
      return samePath?.wechatDepartmentId && samePath.wechatDepartmentId !== entry.externalId
        ? [{ externalId: entry.externalId, existingExternalId: samePath.wechatDepartmentId, path: entry.path.join(" / ") }]
        : [];
    });
    if (localContacts.filter((entry) => entry.enabled).length >= 50 && contacts.length < localContacts.filter((entry) => entry.enabled).length * 0.5) {
      throw new BadRequestException("企业微信返回人数不足本地在职通讯录的 50%，为防止错误批量离职，本次同步已终止");
    }
    return {
      incomingDepartments: departments.length,
      incomingContacts: contacts.length,
      rawIncomingDepartments: sourceCounts?.rawDepartmentCount ?? departments.length,
      rawIncomingContacts: sourceCounts?.rawContactCount ?? contacts.length,
      excludedDepartments: sourceCounts?.excludedDepartmentCount ?? 0,
      excludedContacts: sourceCounts?.excludedContactCount ?? 0,
      organizationAdds: departments.filter((entry) => !localOrganizations.some((local) => local.wechatDepartmentId === entry.externalId || (!local.wechatDepartmentId && organizationPath(local) === pathKey(entry.path)))).length,
      organizationDeletes: 0,
      organizationRetained: localOrganizations.filter((entry) => !excludedIds.has(entry.wechatDepartmentId ?? "") && !desiredDepartmentIds.has(entry.wechatDepartmentId ?? "") && !desiredPaths.has(organizationPath(entry))).length,
      organizationIdentityConflicts: identityConflicts,
      contactAdds: contacts.filter((entry) => !localContacts.some((local) => local.wechatUserId === entry.wechatUserId)).length,
      contactDepartures: localContacts.filter((entry) => entry.enabled && !incomingIds.has(entry.wechatUserId)).length,
      userAdds: contacts.length - matchedUsers.length,
      userDepartures: managedUsers.filter((user) => !incomingIds.has(user.wechatUserId ?? "") && !incomingEmployeeNos.has(user.employeeNo)).length,
      employeeNumberConflicts: employeeNumberConflictDetails.length, employeeNumberConflictDetails
    };
  }

  async sync(payload: WecomSyncPayload, actor: SyncActor, dryRun = false, runId?: string) {
    const tenant = actor.tenantId ?? process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN";
    const normalized = await this.normalize(payload);
    if (!dryRun && payload.verifiedCoverage !== true) throw new BadRequestException("正式同步需要已核验的企业微信快照");
    const sourceCounts = { rawDepartmentCount: normalized.rawDepartmentCount, rawContactCount: normalized.rawContactCount,
      excludedDepartmentCount: normalized.excludedDepartmentCount, excludedContactCount: normalized.excludedContactCount,
      excludedDepartmentExternalIds: normalized.excludedDepartmentExternalIds };
    const preview = await this.preview(normalized.departments, normalized.contacts, tenant, sourceCounts);
    if (preview.organizationIdentityConflicts.length) {
      await this.dataSource.transaction(async manager => {
        await manager.save(AuditLog, {
          tenantId: tenant, actorId: actor.userId, actorName: actor.name, resource: "contacts", recordId: null,
          action: "wecom.organization.sync_identity_conflict", beforeJson: null,
          afterJson: { conflictCount: preview.organizationIdentityConflicts.length, conflicts: preview.organizationIdentityConflicts },
          requestId: actor.requestId, source: actor.source
        });
      });
      throw new BadRequestException({
        message: "企业微信部门ID变化但组织路径相同，已停止自动重绑；请核验组织身份后处理",
        conflicts: preview.organizationIdentityConflicts
      });
    }
    if (dryRun) return { dryRun: true, ...preview };
    return this.dataSource.transaction(async (manager) => {
      const [lock] = await manager.query("SELECT pg_try_advisory_xact_lock(1279992391, 2) AS acquired");
      if (!lock.acquired) throw new ConflictException("已有企业微信通讯录写入正在进行");
      await manager.query("SELECT set_config('app.tenant_id',$1,true)", [tenant]);
      if (runId && !(await manager.query(`SELECT id FROM wecom_organization_sync_runs
        WHERE id=$1 AND tenant_id=$2 AND status='RUNNING' FOR UPDATE`, [runId,tenant])).length) {
        throw new ConflictException("同步运行已中断");
      }
      const existingOrganizations = await manager.find(OrganizationUnit, { lock: {mode:"pessimistic_write"}, order: { level: "ASC", sortOrder: "ASC" } });
      const existingByExternalId = new Map(existingOrganizations.filter((entry) => entry.wechatDepartmentId).map((entry) => [entry.wechatDepartmentId!, entry]));
      const existingUnmanagedByPath = new Map<string, OrganizationUnit>();
      const existingById = new Map(existingOrganizations.map((entry) => [entry.id, entry]));
      const currentPath = (unit: OrganizationUnit) => {
        const result: string[] = []; let cursor: OrganizationUnit | undefined = unit; const seen = new Set<string>();
        while (cursor && !seen.has(cursor.id)) { seen.add(cursor.id); result.unshift(cursor.name); cursor = cursor.parentId ? existingById.get(cursor.parentId) : undefined; }
        return result;
      };
      for (const unit of existingOrganizations) {
        const path = pathKey(currentPath(unit));
        if (!unit.wechatDepartmentId) existingUnmanagedByPath.set(path, unit);
      }
      const desiredByExternalId = new Map<string, OrganizationUnit>();
      let organizationAdds = 0;
      const topologyUpdated = new Set<string>();
      for (const department of [...normalized.departments].sort((left, right) => left.path.length - right.path.length || left.sortOrder - right.sortOrder)) {
        const parent = department.parentExternalId ? desiredByExternalId.get(department.parentExternalId) : undefined;
        const division = department.path.find(part => part.includes("事业部")) ?? null;
        let unit = existingByExternalId.get(department.externalId) ?? existingUnmanagedByPath.get(pathKey(department.path));
        if (!unit) {
          unit = manager.create(OrganizationUnit, { id: uuidv7(), wechatDepartmentId: department.externalId, name: department.name, level: department.path.length, parentId: parent?.id ?? null, division, sortOrder: department.sortOrder, enabled: true });
          organizationAdds++;
        } else {
          const changed = unit.wechatDepartmentId !== department.externalId || unit.name !== department.name || unit.parentId !== (parent?.id ?? null) || unit.level !== department.path.length || unit.division !== division || unit.sortOrder !== department.sortOrder || !unit.enabled;
          unit.wechatDepartmentId = department.externalId; unit.name = department.name; unit.parentId = parent?.id ?? null;
          unit.level = department.path.length; unit.division = division; unit.sortOrder = department.sortOrder; unit.enabled = true;
          if (changed) topologyUpdated.add(department.externalId);
        }
        unit = await manager.save(unit);
        desiredByExternalId.set(department.externalId, unit);
      }
      const desiredOrganizationIds = new Set([...desiredByExternalId.values()].map((entry) => entry.id));
      const desiredPathsAfterSync = new Set(normalized.departments.map((entry) => pathKey(entry.path)));
      const obsoleteOrganizations = existingOrganizations.filter((entry) => !desiredOrganizationIds.has(entry.id) && !desiredPathsAfterSync.has(pathKey(currentPath(entry))));
      // Missing departments are retained with their IDs, enabled state and role scopes intact.
      // A complete snapshot may still represent an intentional retirement; an administrator
      // must review the audit record before disabling or removing that business identity.

      const [localContacts, localUsers, whiteboard] = await Promise.all([
        manager.find(Contact), manager.find(User), manager.findOneBy(Role, { name: "白板" })
      ]);
      const contactByWechatId = new Map(localContacts.map((entry) => [entry.wechatUserId, entry]));
      const userByWechatId = new Map(localUsers.filter((entry) => entry.tenantId === tenant && entry.wechatUserId).map((entry) => [entry.wechatUserId!, entry]));
      const userByEmployeeNo = new Map(localUsers.filter((entry) => entry.employeeNo).map((entry) => [entry.employeeNo!, entry]));
      const userByUsername = new Map(localUsers.map((entry) => [entry.username, entry]));
      const disabledUserIds: string[] = [];
      const reservedEmployeeNos = new Set(normalized.contacts.flatMap(entry => entry.employeeNo ? [entry.employeeNo] : []));
      const duplicateEmployeeNos = new Set<string>();
      const seenEmployeeNos = new Set<string>();
      for (const incoming of normalized.contacts) {
        const number = incoming.employeeNo;
        if (number && seenEmployeeNos.has(number)) duplicateEmployeeNos.add(number);
        if (number) seenEmployeeNos.add(number);
      }
      let contactAdds = 0; let contactUpdates = 0; let userAdds = 0; let userUpdates = 0; let employeeNumberConflicts = 0;
      for (const incoming of normalized.contacts) {
        let contact = contactByWechatId.get(incoming.wechatUserId);
        if (!contact) { contact = manager.create(Contact, { wechatUserId: incoming.wechatUserId }); contactAdds++; }
        else if (!sameJson([contact.employeeNo, contact.name, contact.position, contact.telephone, contact.directLeaders, contact.departmentPaths, contact.enabled], [incoming.employeeNo, incoming.name, incoming.position, incoming.telephone, incoming.directLeaders, incoming.departmentPaths, incoming.enabled])) contactUpdates++;
        Object.assign(contact, { employeeNo: incoming.employeeNo, name: incoming.name, position: incoming.position, telephone: incoming.telephone, directLeaders: incoming.directLeaders, departmentPaths: incoming.departmentPaths, enabled: incoming.enabled });
        await manager.save(contact);
        const owner = incoming.employeeNo ? userByEmployeeNo.get(incoming.employeeNo) : undefined;
        const login = userByUsername.get(incoming.employeeNo ?? incoming.wechatUserId);
        const canLink = (candidate: User | undefined) => candidate && candidate.tenantId === tenant &&
          !candidate.wechatUserId && !isPrimaryAdminUsername(candidate.username);
        const ambiguousNumber = Boolean(incoming.employeeNo && duplicateEmployeeNos.has(incoming.employeeNo));
        const legacyAccount = ambiguousNumber ? undefined : canLink(owner) ? owner : canLink(login) ? login : undefined;
        let user = userByWechatId.get(incoming.wechatUserId) ?? legacyAccount;
        // A WeCom binding is an identity, not a reusable attribute of the employee number.
        // Preserve historic credentials and grants when a number has been reissued.
        const conflict = ambiguousNumber || Boolean(owner && owner.id !== user?.id) || incoming.employeeNoFormatIssue === true;
        if (conflict) employeeNumberConflicts++;
        const employeeNo = conflict ? user?.employeeNo ?? null : incoming.employeeNo;
        const wasNew = !user;
        const previousEmployeeNo = user?.employeeNo;
        if (!user) {
          const requested = employeeNo ?? incoming.wechatUserId;
          const username = userByUsername.has(requested) || isPrimaryAdminUsername(requested) ||
            (!employeeNo && reservedEmployeeNos.has(requested))
            ? `wecom_${createHash("sha256").update(incoming.wechatUserId).digest("hex").slice(0, 24)}` : requested;
          user = manager.create(User, { tenantId: tenant, username, displayName: incoming.name,
            passwordHash: await bcrypt.hash(DEFAULT_USER_PASSWORD, 12), mustChangePassword: true, lastLoginAt: null });
          userAdds++;
        }
        if (!wasNew && user.enabled && !incoming.enabled) disabledUserIds.push(user.id);
        const values = { displayName: incoming.name, enabled: incoming.enabled && (wasNew || user.enabled), employeeNo, wechatUserId: incoming.wechatUserId,
          position: incoming.position, departmentPaths: incoming.departmentPaths,
          division: incoming.departmentPaths.flat().find((part) => part.includes("事业部")) ?? null,
          mobile: incoming.mobile ?? incoming.telephone, email: incoming.email, alias: incoming.alias, gender: incoming.gender };
        const changed = wasNew || Object.entries(values).some(([key, value]) => !sameJson(user![key as keyof User], value));
        if (changed) {
          Object.assign(user, values);
          user = await manager.save(user);
          if (!wasNew) userUpdates++;
        }
        if (previousEmployeeNo && previousEmployeeNo !== employeeNo) userByEmployeeNo.delete(previousEmployeeNo);
        if (employeeNo) userByEmployeeNo.set(employeeNo, user);
        userByUsername.set(user.username, user);
        userByWechatId.set(incoming.wechatUserId, user);
        if (wasNew && whiteboard) await manager.createQueryBuilder().insert().into(UserRole).values({ userId: user.id, roleId: whiteboard.id }).orIgnore().execute();
      }

      const synchronizedUserByWechatId = userByWechatId;
      let organizationLeaderUpdates = 0;
      for (const [externalId, organization] of desiredByExternalId) {
        const leaderUserIds = normalized.contacts
          .filter((contact) => contact.enabled && contact.departmentLeaderExternalIds.includes(externalId))
          .map((contact) => synchronizedUserByWechatId.get(contact.wechatUserId)?.id)
          .filter((id): id is string => Boolean(id))
          .filter((id, index, ids) => ids.indexOf(id) === index)
          .sort();
        const currentLeaderUserIds = [...(organization.leaderUserIds ?? [])].sort();
        if (!sameJson(currentLeaderUserIds, leaderUserIds)) {
          organization.leaderUserIds = leaderUserIds;
          if (!existingById.has(organization.id) && leaderUserIds.length === 1) organization.approvalUserId = leaderUserIds[0]!;
          await manager.save(organization);
          organizationLeaderUpdates += 1;
          if (existingById.has(organization.id)) topologyUpdated.add(externalId);
        }
      }

      // A visible snapshot cannot establish that an omitted person has left the company.
      // Explicitly disabled source records are still processed and their sessions revoked.
      if (disabledUserIds.length) await manager.update(RefreshToken, { userId: In(disabledUserIds), revokedAt: null }, { revokedAt: new Date() });

      const memberships = normalized.contacts.flatMap(person => (person.departmentExternalIds ?? []).map(externalId => ({
        department_id: desiredByExternalId.get(externalId)!.id, wechat_user_id: person.wechatUserId, employed: person.employed
      })));
      const organizationIds = [...desiredOrganizationIds];
      const excludedOrganizationIds = existingOrganizations.filter(unit => unit.wechatDepartmentId && normalized.excludedDepartmentExternalIds.includes(unit.wechatDepartmentId)).map(unit => unit.id);
      if (excludedOrganizationIds.length) await manager.query("DELETE FROM wecom_department_memberships WHERE department_id=ANY($1::uuid[])", [excludedOrganizationIds]);
      const membershipRows = JSON.stringify(memberships);
      await manager.query(`DELETE FROM wecom_department_memberships current WHERE department_id=ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS incoming(department_id uuid,wechat_user_id text)
          WHERE incoming.department_id=current.department_id AND incoming.wechat_user_id=current.wechat_user_id)`, [organizationIds,membershipRows]);
      await manager.query(`INSERT INTO wecom_department_memberships(department_id,wechat_user_id,employed)
        SELECT department_id,wechat_user_id,employed FROM jsonb_to_recordset($1::jsonb) AS s(department_id uuid,wechat_user_id text,employed boolean)
        ON CONFLICT (department_id,wechat_user_id) DO UPDATE SET employed=EXCLUDED.employed
        WHERE wecom_department_memberships.employed IS DISTINCT FROM EXCLUDED.employed`, [membershipRows]);
      await manager.query(`WITH RECURSIVE closure AS (
          SELECT id AS ancestor,id AS child,ARRAY[id] AS seen FROM organization_units WHERE id=ANY($1::uuid[])
          UNION ALL
          SELECT closure.ancestor,d.id,closure.seen||d.id FROM closure JOIN organization_units d ON d.parent_id=closure.child
          WHERE d.enabled AND NOT d.id=ANY(closure.seen)
        ), direct AS (
          SELECT department_id,count(*)::integer AS total FROM wecom_department_memberships WHERE employed GROUP BY department_id
        ), subtree AS (
          SELECT closure.ancestor, bool_and(closure.child=ANY($1::uuid[])) AS covered,count(DISTINCT m.wechat_user_id)::integer AS total
          FROM closure LEFT JOIN wecom_department_memberships m ON m.department_id=closure.child AND m.employed GROUP BY closure.ancestor
        )
        UPDATE organization_units d SET
          wecom_synced_at=CASE WHEN d.id=ANY($1::uuid[]) THEN now() ELSE d.wecom_synced_at END,
          direct_active_count=CASE WHEN d.id=ANY($1::uuid[]) THEN COALESCE(direct.total,0) END,
          subtree_active_count=CASE WHEN subtree.covered THEN subtree.total END
        FROM organization_units source LEFT JOIN direct ON direct.department_id=source.id
        LEFT JOIN subtree ON subtree.ancestor=source.id WHERE d.id=source.id
          AND (d.id=ANY($1::uuid[]) OR d.direct_active_count IS NOT NULL OR d.subtree_active_count IS NOT NULL)`, [organizationIds]);

      const retainedDepartments = obsoleteOrganizations.filter(unit => !normalized.excludedDepartmentExternalIds.includes(unit.wechatDepartmentId ?? ""));
      const result = { dryRun: false, ...preview, organizationAdds, organizationUpdates: topologyUpdated.size, organizationLeaderUpdates,
        organizationDeletes: 0, organizationDisabled: 0, organizationRetained: retainedDepartments.length,
        organizationRetainedDetails: retainedDepartments.map(unit => ({ externalId: unit.wechatDepartmentId, name: unit.name, path: currentPath(unit) })),
        contactAdds, contactUpdates, contactDepartures: 0, userAdds, userUpdates, userDepartures: disabledUserIds.length,
        employeeNumberConflicts, memberships: memberships.length, dataIntegrity: "VERIFIED_VISIBLE_SCOPE" };
      await manager.save(AuditLog, { tenantId: tenant, actorId: actor.userId, actorName: actor.name, resource: "contacts", recordId: null, action: "wecom.full_sync", beforeJson: { localContacts: localContacts.length, localUsers: localUsers.length, localOrganizations: existingOrganizations.length }, afterJson: { ...result, capturedAt: payload.capturedAt, sourceHash: payload.sourceHash }, requestId: actor.requestId, source: actor.source });
      const runStatus = result.employeeNumberConflicts || result.organizationRetained || result.organizationIdentityConflicts.length ? "SUCCEEDED_WITH_WARNINGS" : "SUCCEEDED";
      if (runId) await manager.query(`UPDATE wecom_organization_sync_runs
        SET status=$4,finished_at=clock_timestamp(),metrics=$2::jsonb WHERE id=$1 AND tenant_id=$3`, [runId,JSON.stringify(result),tenant,runStatus]);
      return result;
    });
  }

  async confirmedIdentityResolutionPlan(tenantId: string) {
    const users = await this.dataSource.query(`SELECT id,tenant_id,username,display_name,employee_no,wechat_user_id,enabled,department_paths
      FROM users WHERE id=ANY($1::uuid[]) ORDER BY id`, [[...new Set(confirmedIdentityCases.flatMap(item => [item.oldId,item.retainedId]))]]);
    const history = await this.dataSource.query(`SELECT change_key FROM wecom_identity_change_history WHERE tenant_id=$1`, [tenantId]);
    const recordedKeys = new Set(history.map((row:any)=>row.change_key));
    const references: Record<string,Array<{table:string;column:string;count:number}>> = {};
    for (const userId of new Set(confirmedIdentityCases.flatMap(item => [item.oldId,item.retainedId]))) {
      const [owner] = users.filter((row: any) => row.id === userId);
      if (!owner) { references[userId] = []; continue; }
      const columns = await this.dataSource.query(`SELECT ns.nspname AS schema_name, rel.relname AS table_name, att.attname AS column_name
        FROM pg_constraint con JOIN pg_class rel ON rel.oid=con.conrelid JOIN pg_namespace ns ON ns.oid=rel.relnamespace
        JOIN unnest(con.conkey) WITH ORDINALITY AS key(attnum,ord) ON true
        JOIN pg_attribute att ON att.attrelid=rel.oid AND att.attnum=key.attnum
        WHERE con.contype='f' AND con.confrelid='users'::regclass AND ns.nspname=current_schema()
        ORDER BY rel.relname,att.attname`);
      references[userId] = [];
      for (const ref of columns) {
        const [count] = await this.dataSource.query(`SELECT count(*)::int AS count FROM ${this.dataSource.driver.escape(ref.table_name)} WHERE ${this.dataSource.driver.escape(ref.column_name)}::text=$1`, [userId]);
        if (count.count) references[userId]!.push({table:ref.table_name,column:ref.column_name,count:count.count});
      }
    }
    return { generatedAt:new Date().toISOString(), cases:confirmedIdentityCases.map(item => ({...item,
      priorChangeRecorded:recordedKeys.has(item.key),
      oldUser:users.find((row:any)=>row.id===item.oldId) ?? null,
      retainedUser:users.find((row:any)=>row.id===item.retainedId) ?? null,
      oldUserReferences:references[item.oldId] ?? [],
      action:item.employeeNo==="10005" ? "archive the retired user's identity and Whiteboard role; remove only the retired user_roles links and user row when no other references exist; otherwise retain a disabled archived user" :
        "rebind the existing stable KDOS UUID to the confirmed current WeCom ID; revoke existing sessions and API keys",
      preconditions:["all stored user identifiers, WeCom IDs, employee numbers, names and enabled states must still match the confirmed case", "no different KDOS user may own the target employee number or current WeCom ID", "no role/permission union or audit/business-record rewrite is performed"]
    }))};
  }

  async applyConfirmedIdentityResolutions(tenantId: string, actor: SyncActor) {
    return this.dataSource.transaction(async manager => {
      await manager.query("SELECT set_config('app.tenant_id',$1,true)",[tenantId]);
      const [lock] = await manager.query("SELECT pg_try_advisory_xact_lock(1279992391,3) AS acquired");
      if (!lock.acquired) throw new ConflictException("已有组织身份维护操作正在进行");
      const applied: string[] = [];
      for (const item of confirmedIdentityCases) {
        const [recorded] = await manager.query("SELECT id FROM wecom_identity_change_history WHERE tenant_id=$1 AND change_key=$2",[tenantId,item.key]);
        if (recorded) { applied.push(item.key); continue; }
        const rows = await manager.query(`SELECT id,tenant_id,username,display_name,employee_no,wechat_user_id,enabled,department_paths
          FROM users WHERE id=ANY($1::uuid[]) FOR UPDATE`,[[...new Set([item.oldId,item.retainedId])]]);
        const oldUser = rows.find((row:any)=>row.id===item.oldId);
        const retainedUser = rows.find((row:any)=>row.id===item.retainedId);
        if (!oldUser || !retainedUser || oldUser.tenant_id!==tenantId || retainedUser.tenant_id!==tenantId ||
          oldUser.wechat_user_id!==item.oldWechatId || oldUser.employee_no!==item.employeeNo ||
          item.employeeNo==="10005" && (retainedUser.wechat_user_id!==item.newWechatId || retainedUser.display_name!=="周江柳") ||
          item.employeeNo==="10022" && (oldUser.id!==retainedUser.id || oldUser.display_name!=="陈思思") ||
          item.employeeNo==="10005" && (oldUser.enabled || !retainedUser.enabled || ![null,item.employeeNo].includes(retainedUser.employee_no)) ||
          item.employeeNo==="10022" && (!oldUser.enabled || oldUser.enabled!==retainedUser.enabled)) {
          throw new ConflictException(`身份维护前置条件已变化：${item.key}，已中止全部操作`);
        }
        const [duplicate] = await manager.query("SELECT id FROM users WHERE employee_no=$1 AND id<>$2 LIMIT 1 FOR UPDATE",[item.employeeNo,item.oldId]);
        if (item.employeeNo==="10005" && duplicate && duplicate.id!==item.oldId) {
          const [expectedCurrent] = await manager.query("SELECT id FROM users WHERE id=$1 AND employee_no=$2",[item.retainedId,item.employeeNo]);
          if (duplicate.id!==item.retainedId || !expectedCurrent) throw new ConflictException(`工号${item.employeeNo}被其他用户占用，已中止`);
        } else if (item.employeeNo==="10022" && duplicate) throw new ConflictException(`工号${item.employeeNo}另有用户占用，已中止`);
        const [targetIdentity] = await manager.query("SELECT id FROM users WHERE tenant_id=$1 AND wechat_user_id=$2 AND id<>$3 LIMIT 1 FOR UPDATE",[tenantId,item.newWechatId,item.retainedId]);
        if (targetIdentity) throw new ConflictException(`企业微信身份${item.newWechatId}已绑定其他KDOS UUID，已中止`);
        const before: Record<string,unknown> = { oldUser:{id:oldUser.id,displayName:oldUser.display_name,employeeNo:oldUser.employee_no,wechatUserId:oldUser.wechat_user_id,enabled:oldUser.enabled},
          retainedUser:{id:retainedUser.id,displayName:retainedUser.display_name,employeeNo:retainedUser.employee_no,wechatUserId:retainedUser.wechat_user_id,enabled:retainedUser.enabled} };
        let after: Record<string,unknown>;
        if (item.employeeNo==="10005") {
          const referenceColumns = await manager.query(`SELECT ns.nspname AS schema_name, rel.relname AS table_name, att.attname AS column_name
            FROM pg_constraint con JOIN pg_class rel ON rel.oid=con.conrelid JOIN pg_namespace ns ON ns.oid=rel.relnamespace
            JOIN unnest(con.conkey) WITH ORDINALITY AS key(attnum,ord) ON true
            JOIN pg_attribute att ON att.attrelid=rel.oid AND att.attnum=key.attnum
            WHERE con.contype='f' AND con.confrelid='users'::regclass AND ns.nspname=current_schema()
            ORDER BY rel.relname,att.attname`);
          const references: Array<{table:string;column:string;count:number}> = [];
          for (const ref of referenceColumns) {
            const [count] = await manager.query(`SELECT count(*)::int AS count FROM ${this.dataSource.driver.escape(ref.table_name)} WHERE ${this.dataSource.driver.escape(ref.column_name)}::text=$1`,[item.oldId]);
            if (count.count) references.push({table:ref.table_name,column:ref.column_name,count:count.count});
          }
          const roleLinks = await manager.query(`SELECT ur.id,ur.role_id,r.name AS role_name FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 FOR UPDATE`,[item.oldId]);
          const onlyWhiteboardRoleLinks = roleLinks.every((role:any)=>role.role_name==="白板");
          const removableReferences = references.every(ref=>ref.table==="user_roles" && ref.column==="user_id") &&
            references.reduce((sum,ref)=>sum+ref.count,0)===roleLinks.length && onlyWhiteboardRoleLinks;
          const oldUserArchive = {id:oldUser.id,username:oldUser.username,displayName:oldUser.display_name,employeeNo:oldUser.employee_no,
            wechatUserId:oldUser.wechat_user_id,enabled:oldUser.enabled,departmentPaths:oldUser.department_paths,
            roleLinks:roleLinks.map((role:any)=>({roleId:role.role_id,roleName:role.role_name}))};
          await manager.query("UPDATE api_keys SET enabled=false,updated_at=now(),version=version+1 WHERE user_id=$1 AND enabled",[item.oldId]);
          await manager.query("UPDATE refresh_tokens SET revoked_at=now(),updated_at=now(),version=version+1 WHERE user_id=$1 AND revoked_at IS NULL",[item.oldId]);
          await manager.query("UPDATE contacts SET enabled=false,updated_at=now(),version=version+1 WHERE wechat_user_id=$1",[item.oldWechatId]);
          if (removableReferences) {
            await manager.query("DELETE FROM user_roles WHERE user_id=$1",[item.oldId]);
            await manager.query("DELETE FROM users WHERE id=$1",[item.oldId]);
          } else {
            await manager.query("UPDATE users SET employee_no=NULL,wechat_user_id=NULL,enabled=false,updated_at=now(),version=version+1 WHERE id=$1",[item.oldId]);
          }
          await manager.query("UPDATE users SET employee_no=$2,updated_at=now(),version=version+1 WHERE id=$1",[item.retainedId,item.employeeNo]);
          before.retiredUserArchive=oldUserArchive;
          after={retiredUser:{id:item.oldId,employeeNo:null,wechatUserId:null,enabled:false,physicallyDeleted:removableReferences},retainedUser:{id:item.retainedId,employeeNo:item.employeeNo,wechatUserId:item.newWechatId,enabled:true},
            immutableReferencesRewritten:false,retainedReferences:removableReferences?[]:references,archivedRoleLinks:oldUserArchive.roleLinks};
        } else {
          const [newContact] = await manager.query("SELECT wechat_user_id,employee_no,name FROM contacts WHERE wechat_user_id=$1 FOR UPDATE",[item.newWechatId]);
          if (newContact && (newContact.employee_no!==item.employeeNo || newContact.name!=="陈思思")) throw new ConflictException("当前企业微信通讯录身份属性不符合已确认人员，已中止");
          const [oldContact] = await manager.query("SELECT wechat_user_id FROM contacts WHERE wechat_user_id=$1 FOR UPDATE",[item.oldWechatId]);
          if (!newContact && !oldContact) throw new ConflictException("缺少旧或当前企业微信通讯录记录，已中止");
          if (!newContact) await manager.query(`INSERT INTO contacts(wechat_user_id,employee_no,name,position,telephone,direct_leaders,department_paths,enabled)
            SELECT $2,$3,name,position,telephone,direct_leaders,department_paths,true FROM contacts WHERE wechat_user_id=$1`,[item.oldWechatId,item.newWechatId,item.employeeNo]);
          await manager.query("UPDATE contacts SET enabled=false,updated_at=now(),version=version+1 WHERE wechat_user_id=$1",[item.oldWechatId]);
          await manager.query("UPDATE users SET wechat_user_id=$2,updated_at=now(),version=version+1 WHERE id=$1",[item.retainedId,item.newWechatId]);
          await manager.query("UPDATE api_keys SET enabled=false,updated_at=now(),version=version+1 WHERE user_id=$1 AND enabled",[item.retainedId]);
          await manager.query("UPDATE refresh_tokens SET revoked_at=now(),updated_at=now(),version=version+1 WHERE user_id=$1 AND revoked_at IS NULL",[item.retainedId]);
          after={retainedUser:{id:item.retainedId,employeeNo:item.employeeNo,wechatUserId:item.newWechatId,enabled:true},oldContact:{wechatUserId:item.oldWechatId,enabled:false},sessionsRevoked:true,permissionsMerged:false};
        }
        await manager.query(`INSERT INTO wecom_identity_change_history(tenant_id,change_key,old_user_id,retained_user_id,old_wechat_user_id,new_wechat_user_id,employee_no,operation,before_json,after_json,actor_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11)`,[tenantId,item.key,item.oldId,item.retainedId,item.oldWechatId,item.newWechatId,item.employeeNo,item.operation,JSON.stringify(before),JSON.stringify(after),actor.userId]);
        await manager.save(AuditLog,{tenantId,actorId:actor.userId,actorName:actor.name,resource:"contacts",recordId:item.key,
          action:"wecom.identity.change.confirmed",beforeJson:before,afterJson:after,requestId:actor.requestId,source:actor.source});
        applied.push(item.key);
      }
      return {applied,historyRetained:true,permissionsUnion:false};
    });
  }

  async normalizeExistingOrganizationDisplayNames(actor: SyncActor) {
    return this.dataSource.transaction(async (manager) => {
      const organizations = await manager.find(OrganizationUnit);
      const contacts = await manager.find(Contact);
      const users = await manager.find(User);
      let organizationUpdates = 0; let contactUpdates = 0; let userUpdates = 0;
      for (const organization of organizations) {
        const name = normalizeOrganizationDisplayName(organization.name);
        if (name === organization.name) continue;
        organization.name = name;
        await manager.save(OrganizationUnit, organization);
        organizationUpdates += 1;
      }
      for (const contact of contacts) {
        const departmentPaths = (contact.departmentPaths ?? []).map(normalizeOrganizationPath);
        if (sameJson(contact.departmentPaths, departmentPaths)) continue;
        contact.departmentPaths = departmentPaths;
        await manager.save(Contact, contact);
        contactUpdates += 1;
      }
      for (const user of users) {
        const departmentPaths = (user.departmentPaths ?? []).map(normalizeOrganizationPath);
        if (sameJson(user.departmentPaths, departmentPaths)) continue;
        user.departmentPaths = departmentPaths;
        await manager.save(User, user);
        userUpdates += 1;
      }
      const result = { organizationUpdates, contactUpdates, userUpdates, displayName: "凯南" };
      await manager.save(AuditLog, {
        actorId: actor.userId, actorName: actor.name, resource: "contacts", recordId: null,
        action: "wecom.organization_display_names_normalized", beforeJson: { aliases: ["厦门凯南展示制品有限公司", "凯南展示制品有限公司"] },
        afterJson: result, requestId: actor.requestId, source: actor.source
      });
      return result;
    });
  }

  async provisionApiKey() {
    const adminRole = await this.roles.findOneBy({ name: "系统管理员" });
    if (!adminRole) throw new Error("系统管理员角色不存在");
    const links = await this.userRoles.findBy({ roleId: adminRole.id });
    const candidates = links.length ? await this.users.findBy({ id: In(links.map((entry) => entry.userId)), enabled: true }) : [];
    const user = candidates.find((entry) => isPrimaryAdminUsername(entry.username)) ?? candidates[0];
    if (!user) throw new Error("没有可用于通讯录同步的在职系统管理员账号");
    const secret = `fdt_${randomBytes(32).toString("base64url")}`;
    const existing = await this.apiKeys.findOneBy({ name: "企业微信通讯录同步" });
    const record = existing ?? this.apiKeys.create({ name: "企业微信通讯录同步", expiresAt: null, lastUsedAt: null, enabled: true });
    Object.assign(record, { keyHash: createHash("sha256").update(secret).digest("hex"), scopes: ["contacts:*:read", "contacts:*:import", "contacts:*:export"], userId: user.id, roleId: adminRole.id, enabled: true, lastUsedAt: null });
    await this.apiKeys.save(record);
    await this.dataSource.getRepository(AuditLog).save({ actorId: currentModificationActorId() ?? user.id, actorName: currentModificationActor(), resource: "api-keys", recordId: record.id, action: "wecom.sync_key.provisioned", beforeJson: null, afterJson: { name: record.name, userId: user.id, scopes: record.scopes }, requestId: "contact-sync-provision", source: "api" });
    return { apiKey: secret, id: record.id };
  }
}
