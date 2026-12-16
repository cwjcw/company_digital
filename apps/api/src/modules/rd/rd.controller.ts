import { Body, Controller, Get, Headers, Param, Patch, Post, Query, Req, Res, UnauthorizedException, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AuthGuard } from "../../auth";
import { RdApplicationService } from "./rd.application.service";
import { RdQueryService } from "./rd.query.service";
import { RdOrderBomReportQueryService } from "./rd-order-bom-report.query.service";
import type { RdActor } from "./rd.types";

type RdRequest = Request & { user: any; requestId: string };

@ApiTags("研发中心")
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller("rd")
export class RdController {
  constructor(private readonly application: RdApplicationService, private readonly queries: RdQueryService, private readonly bomReport: RdOrderBomReportQueryService) {}

  @Get("items") listItems(@Query() query: Record<string, unknown>, @Req() request: RdRequest) { return this.queries.listItems(query, this.actor(request)); }
  @Get("items/status") status(@Req() request: RdRequest) { return this.queries.status(this.actor(request)); }
  @Post("items/sync") sync(@Body() body: { mode?: "FULL" | "INCREMENTAL" }, @Req() request: RdRequest) { return this.application.sync(body.mode === "FULL" ? "FULL" : "INCREMENTAL", this.actor(request)); }
  @Get("reports/order-bom/:allocationId/rd-expected-date") getBomExpectedDate(@Param("allocationId") allocationId: string, @Req() request: RdRequest) {
    return this.bomReport.getExpectedDate(allocationId,this.actor(request));
  }
  @Patch("reports/order-bom/:allocationId/rd-expected-date") updateBomExpectedDate(@Param("allocationId") allocationId: string, @Body() body: { expectedVersion?: unknown; rdExpectedDate?: unknown }, @Req() request: RdRequest) {
    return this.bomReport.updateExpectedDate(allocationId, body, this.actor(request));
  }
  @Patch("reports/order-bom/:allocationId/pmc-required-date") updateBomPmcRequiredDate(@Param("allocationId") allocationId: string, @Body() body: { expectedVersion?: unknown; pmcRequiredDate?: unknown }, @Req() request: RdRequest) {
    return this.bomReport.updatePmcRequiredDate(allocationId, body, this.actor(request));
  }
  @Patch("reports/order-bom/maintenance/batch") batchUpdateBomExpectedDate(@Body() body: { records?: unknown; rdExpectedDate?: unknown; idempotencyKey?: unknown }, @Req() request: RdRequest) {
    return this.bomReport.batchUpdateExpectedDates(body,this.actor(request));
  }
  @Patch("reports/order-bom/maintenance/batch-pmc-required-date") batchUpdateBomPmcRequiredDate(@Body() body: { records?: unknown; pmcRequiredDate?: unknown; idempotencyKey?: unknown }, @Req() request: RdRequest) {
    return this.bomReport.batchUpdatePmcRequiredDates(body,this.actor(request));
  }
  @Post("reports/order-bom/maintenance/template") async bomExpectedDateTemplate(@Body() body: Record<string,unknown>, @Req() request: RdRequest, @Res() response: Response) {
    const file=await this.bomReport.updateTemplate(body,this.actor(request));response.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const fileName=body.fieldKey==='pmcRequiredDate'?'pmc-order-bom-date-update-template.xlsx':'rd-order-bom-date-update-template.xlsx';
    response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Content-Disposition',`attachment; filename="${fileName}"`);response.send(file);
  }
  @Post("reports/order-bom/maintenance/import-preview") @UseInterceptors(FileInterceptor("file",{limits:{fileSize:10*1024*1024}})) previewBomExpectedDateImport(@UploadedFile() file:Express.Multer.File|undefined,@Body() body:Record<string,unknown>,@Req() request:RdRequest) {
    return this.bomReport.previewUpdateImport(file?.buffer??Buffer.alloc(0),body,this.actor(request));
  }
  @Post("reports/order-bom/maintenance/import-confirm") confirmBomExpectedDateImport(@Body() body:{previewId?:string},@Req() request:RdRequest) {
    return this.bomReport.confirmUpdateImport(String(body.previewId??''),this.actor(request));
  }
  @Get("material-duplicates/scans/latest") latestScan(@Req() request: RdRequest) { return this.queries.latestScan(this.actor(request)); }
  @Post("material-duplicates/check") async check(@Body() body: { itemName?: string; specification?: string; limit?: number }, @Req() request: RdRequest) {
    const abort = new AbortController(); const onAbort = () => abort.abort();
    request.on("aborted", onAbort); request.on("close", onAbort);
    try { return await this.queries.check(body, this.actor(request), abort.signal); }
    finally { request.off("aborted", onAbort); request.off("close", onAbort); }
  }
  @Post("material-duplicates/scans") startScan(@Body() body: { mode?: "FULL" | "INCREMENTAL" }, @Req() request: RdRequest) { return this.application.startScan(this.actor(request), body.mode === "FULL" ? "FULL" : "INCREMENTAL"); }
  @Get("material-duplicates/scans/:id") scan(@Param("id") id: string, @Query() query: Record<string, unknown>, @Req() request: RdRequest) { return this.queries.scan(id, query, this.actor(request)); }
  @Get("material-duplicates/scans/:id/results") scanResults(@Param("id") id: string, @Query() query: Record<string, unknown>, @Req() request: RdRequest) { return this.queries.scan(id, query, this.actor(request)); }

  private actor(request: RdRequest): RdActor { return { tenantId: process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN", userId: request.user?.sub ?? null, username: request.user?.displayName ?? request.user?.username ?? "unknown", permissions: request.user?.permissions ?? [], moduleAdminCodes: request.user?.moduleAdminCodes ?? [], isSystemAdmin: request.user?.isSystemAdmin === true, tableDataScopes: request.user?.tableDataScopes ?? [], requestId: request.requestId, source: request.user?.apiKeyId ? "api" : "web" }; }
}

@Controller("internal/rd")
export class RdInternalController {
  constructor(private readonly application: RdApplicationService, private readonly queries: RdQueryService) {}

  @Post("items/sync") sync(@Headers("x-kdos-internal-token") token: string | undefined, @Headers("x-kdos-tenant-id") tenantId: string | undefined, @Body() body: { mode?: "FULL" | "INCREMENTAL" }) {
    this.assertInternal(token, tenantId);
    return this.application.sync(body.mode === "FULL" ? "FULL" : "INCREMENTAL", this.internalActor(tenantId!, "rd-n8n-sync"));
  }

  @Post("material-duplicates/scans") startScan(@Headers("x-kdos-internal-token") token: string | undefined, @Headers("x-kdos-tenant-id") tenantId: string | undefined, @Body() body: { mode?: "FULL" | "INCREMENTAL"; changedItemIds?: string[] }) {
    this.assertInternal(token, tenantId);
    return this.application.startScan(this.internalActor(tenantId!, "rd-n8n-scan"), body?.mode === "FULL" ? "FULL" : "INCREMENTAL", body?.changedItemIds);
  }

  @Get("material-duplicates/scans/:id") scanStatus(@Headers("x-kdos-internal-token") token: string | undefined, @Headers("x-kdos-tenant-id") tenantId: string | undefined, @Param("id") scanId: string) {
    this.assertInternal(token, tenantId);
    return this.queries.scanStatus(scanId, this.internalActor(tenantId!, "rd-n8n-scan-status"));
  }

  private assertInternal(token: string | undefined, tenantId: string | undefined) {
    if (!process.env.KDOS_RD_INTERNAL_TOKEN || token !== process.env.KDOS_RD_INTERNAL_TOKEN) throw new UnauthorizedException("内部同步凭据无效");
    if (!tenantId || tenantId !== (process.env.KDOS_DEFAULT_TENANT_CODE ?? "KAINAN")) throw new UnauthorizedException("租户不匹配");
  }

  private internalActor(tenantId: string, username: string): RdActor {
    return { tenantId, userId: "0199e000-0000-7000-8000-000000000001", username, permissions: ["*"], moduleAdminCodes: ["rd"], isSystemAdmin: true, tableDataScopes: [], requestId: `n8n-${Date.now()}`, source: "api" };
  }
}
