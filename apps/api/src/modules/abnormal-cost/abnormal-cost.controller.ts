import { Controller, Delete, Get, GoneException, Param, Patch, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthGuard } from '../../auth';
import { AbnormalCostApplicationService } from './abnormal-cost.application.service';
import { AbnormalCostQueryService } from './abnormal-cost.query.service';
import { costResource, type AbnormalActor } from './abnormal-cost.policy';
type CostRequest=Request&{user:any;requestId:string};
@ApiTags('异常费用·旧版历史只读')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('abnormal-cost')
export class AbnormalCostController {
  constructor(private readonly app:AbnormalCostApplicationService,private readonly queries:AbnormalCostQueryService){}
  private retired():never{throw new GoneException('旧版异常费用已改为历史只读，请使用 /abnormal-expense/extra-logistics；基础表格请使用 /abnormal-expense/basics。');}
  private actor(req:CostRequest):AbnormalActor{return {tenantId:req.user?.tenantId??process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN',userId:req.user?.sub??null,displayName:req.user?.displayName,username:req.user?.username,permissions:req.user?.permissions??[],isSystemAdmin:req.user?.isSystemAdmin===true,moduleAdminCodes:req.user?.moduleAdminCodes??[],tableDataScopes:req.user?.tableDataScopes??[],requestId:req.requestId};}
  @Get('order-options') orderOptions(){return this.retired();}
  @Get('order-status') orderStatus(@Req() req:CostRequest){return this.queries.orderStatus(this.actor(req));}
  @Get('options') options(@Req() req:CostRequest){return this.queries.options(this.actor(req));}
  @Post('attachments') upload(){return this.retired();}
  @Get('resources/:resource/template') template(){return this.retired();}
  @Post('resources/:resource/import-preview') preview(){return this.retired();}
  @Post('resources/:resource/import-confirm') confirm(){return this.retired();}
  @Get('resources/:resource/:id') detail(@Param('resource') code:string,@Param('id') id:string,@Req() req:CostRequest){return this.app.detail(costResource(code).code,id,this.actor(req));}
  @Get('resources/:resource/:id/attachments/:attachmentId') async attachment(@Param('resource') code:string,@Param('id') id:string,@Param('attachmentId') attachmentId:string,@Req() req:CostRequest,@Res() res:Response){
    const file=await this.app.attachment(costResource(code).code,id,attachmentId,this.actor(req));res.setHeader('Content-Type','application/octet-stream');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);res.send(file.content);
  }
  @Get('resources/:resource/:id/attachment-preview/:attachmentId') async attachmentPreview(@Param('resource') code:string,@Param('id') id:string,@Param('attachmentId') attachmentId:string,@Req() req:CostRequest){const file=await this.app.attachment(costResource(code).code,id,attachmentId,this.actor(req));return {rows:file.parsedRows};}
  @Post('requests') createRequest(){return this.retired();}
  @Post('requests/:id/judgments') addJudgment(){return this.retired();}
  @Patch('requests/:id') updateRequest(){return this.retired();}
  @Patch('judgments/:id') updateJudgment(){return this.retired();}
  @Post('resources/:resource') createBasic(){return this.retired();}
  @Patch('resources/:resource/:id') updateBasic(){return this.retired();}
  @Delete('resources/:resource/:id') remove(){return this.retired();}
}
