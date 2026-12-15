import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { AuthGuard } from "../../auth";
import { ContactSyncApplicationService } from "./contact-sync.application.service";
import { ContactSyncRunService, assertOrganizationSyncTenant } from "./contact-sync-run.service";
import { canReadOrganization, isOrganizationAdministrator } from "../organization-directory/organization-governance.access";
import type { WecomSyncPayload } from "./contact-sync.types";

type SyncRequest = Request & { user: { sub: string; displayName?: string; username: string; permissions?: string[]; apiKeyId?: string; tenantId?: string; isSystemAdmin?: boolean; moduleAdminCodes?: string[] }; requestId: string };

function requireScope(request: SyncRequest, action: "read" | "import" | "export") {
  const permissions = request.user.permissions ?? [];
  if (permissions.includes("*") || permissions.includes(`contacts:*:${action}`)) return;
  throw new ForbiddenException(`API Key 缺少 contacts:*:${action} 权限`);
}

const tenantOf = (request: SyncRequest) => request.user.tenantId ?? process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN";
const organizationActor = (request: SyncRequest) => ({...request.user,tenantId:tenantOf(request),
  userId:request.user.sub,permissions:request.user.permissions ?? []});

function requireOrganizationAdmin(request: SyncRequest) {
  assertOrganizationSyncTenant(tenantOf(request));
  if (!isOrganizationAdministrator(organizationActor(request))) {
    throw new ForbiddenException("仅系统管理员或系统管理模块管理员可以管理组织架构同步");
  }
}

@ApiTags("企业微信通讯录同步")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("integrations/wecom/contacts")
export class ContactSyncController {
  constructor(private readonly service: ContactSyncApplicationService, private readonly runs: ContactSyncRunService) {}

  @Get("runs/status")
  async status(@Req() request: SyncRequest) {
    const actor = organizationActor(request);
    if (!canReadOrganization(actor)) throw new ForbiddenException("当前用户没有组织架构查看权限");
    const status = await this.runs.status(actor.tenantId);
    const canSync = isOrganizationAdministrator(actor);
    const latest = status.latest && {...status.latest, errorMessage:canSync ? status.latest.errorMessage : undefined};
    return {...status,latest,canSync};
  }

  @Get("runs/:id")
  result(@Param("id", new ParseUUIDPipe()) id: string, @Req() request: SyncRequest) {
    if (request.user.apiKeyId) requireScope(request, "import");
    else requireOrganizationAdmin(request);
    return this.runs.result(tenantOf(request), id);
  }

  @Post("runs")
  @HttpCode(202)
  start(@Req() request: SyncRequest) {
    const trigger = request.user.apiKeyId ? "AUTOMATIC" : "MANUAL";
    if (trigger === "AUTOMATIC") requireScope(request, "import");
    else requireOrganizationAdmin(request);
    return this.runs.start(tenantOf(request), trigger, {
      userId: request.user.sub, name: request.user.displayName ?? request.user.username,
      requestId: request.requestId, source: trigger === "AUTOMATIC" ? "api" : "web"
    });
  }

  @Get("identity-resolution/plan")
  identityResolutionPlan(@Req() request: SyncRequest) {
    requireOrganizationAdmin(request);
    return this.service.confirmedIdentityResolutionPlan(tenantOf(request));
  }

  @Post("identity-resolution/apply-confirmed-cases")
  @HttpCode(200)
  applyIdentityResolution(@Body() body: {confirmation?:string}, @Req() request: SyncRequest) {
    requireOrganizationAdmin(request);
    if (body?.confirmation !== "确认处理已核实的工号10005与10022身份变更") {
      throw new ForbiddenException("缺少明确的身份维护确认语句");
    }
    return this.service.applyConfirmedIdentityResolutions(tenantOf(request), {
      tenantId:tenantOf(request),userId:request.user.sub,name:request.user.displayName ?? request.user.username,
      requestId:request.requestId,source:"web"
    });
  }

  @Get("snapshot")
  snapshot(@Req() request: SyncRequest) {
    assertOrganizationSyncTenant(tenantOf(request));
    requireScope(request, "export");
    return this.service.snapshot(tenantOf(request));
  }

  @Post("sync")
  sync(@Body() payload: WecomSyncPayload, @Query("dryRun") dryRun: string | undefined, @Req() request: SyncRequest) {
    assertOrganizationSyncTenant(tenantOf(request));
    requireScope(request, "import");
    if (dryRun !== "true") throw new ForbiddenException("正式同步请使用组织架构同步运行入口");
    return this.service.sync(payload, {
      tenantId: tenantOf(request),
      userId: request.user.sub,
      name: request.user.displayName ?? request.user.username,
      requestId: request.requestId,
      source: request.user.apiKeyId ? "api" : "web"
    }, dryRun === "true");
  }
}
