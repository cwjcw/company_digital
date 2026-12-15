import { ForbiddenException } from "@nestjs/common";
import { buildDataScopeClause } from "../../common/filtering/data-scope";
import type { TableFilterActor } from "../../common/filtering/table-filter.registry";

export const organizationGovernanceColumns = {
  name: "name", parentId: "parent_id", parentName: "parent_name", pathLabel: "path_label",
  wechatDepartmentId: "wechat_department_id", level: "business_level", division: "division",
  id: "id", approvalUserId: "approval_user_id", version: "version", leaderUserIds: "leader_user_ids", enabled: "enabled",
  memberCount: "direct_active_count", subtreeMemberCount: "subtree_active_count", syncedAt: "wecom_synced_at",
  createdBy: "created_by", createdAt: "created_at", updatedBy: "updated_by", updatedAt: "updated_at"
};

export const isOrganizationAdministrator = (actor: TableFilterActor) =>
  actor.isSystemAdmin === true || actor.moduleAdminCodes?.includes("system") === true;

export function canReadOrganization(actor: TableFilterActor) {
  return actor.tenantId === (process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN") &&
    (isOrganizationAdministrator(actor) || actor.permissions.includes("organization:*:read"));
}

export function canEditOrganizationApprover(actor: TableFilterActor) {
  return canReadOrganization(actor) && (isOrganizationAdministrator(actor) ||
    ["organization:*:update", "organization:approvalUserId:read", "organization:approvalUserId:update"]
      .every(permission => actor.permissions.includes(permission)));
}

export function organizationGovernanceScope(actor: TableFilterActor, params: unknown[], action = "read") {
  if (!canReadOrganization(actor)) return "FALSE";
  if (isOrganizationAdministrator(actor)) return "TRUE";
  return buildDataScopeClause({
    resource: "organization", action, columns:organizationGovernanceColumns, params,
    actor: {...actor,moduleAdminCodes:[]}, memberArrayFields:["leaderUserIds"], numericFields:["level","memberCount","subtreeMemberCount"]
  });
}

export async function requireOrganizationApproverScope(
  db: {query(sql: string, parameters?: unknown[]): Promise<unknown[]>}, actor: TableFilterActor, id: string
) {
  if (!canEditOrganizationApprover(actor)) throw new ForbiddenException("当前用户无权限编辑组织架构审批人");
  if (isOrganizationAdministrator(actor)) return;
  const parameters: unknown[] = [id];
  const readable = organizationGovernanceScope(actor,parameters,"read");
  const editable = organizationGovernanceScope(actor,parameters,"update");
  if (!(await db.query(`SELECT id FROM organization_governance record WHERE id=$1 AND enabled AND (${readable}) AND (${editable})`, parameters)).length) {
    throw new ForbiddenException("当前用户无权限编辑此部门的审批人");
  }
}
