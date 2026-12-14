import { ExtraLogisticsArchiveQuery } from './extra-logistics-archive.query';
import { ExtraLogisticsAiResultQuery } from './extra-logistics-ai.result-query';
import { ExtraLogisticsAiRuntime } from './extra-logistics-ai.runtime';
import { ExtraLogisticsLifecycle } from './extra-logistics.lifecycle';
import { ExtraLogisticsApprovalApplication } from './extra-logistics-approval.application';
import { Body, Controller, Delete, GoneException, Get, Param, Patch, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthGuard } from '../../auth';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { ExtraLogisticsQuery } from './extra-logistics.query';
import { expenseActor } from './abnormal-expense-basics.controller';
import type { ExpenseRow } from './abnormal-expense.policy';
import { ExtraLogisticsFiles } from './extra-logistics.files';
type LogisticsRequest=Request&{user:any;requestId:string};
@ApiTags('异常费用·额外运杂费')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('abnormal-expense/extra-logistics')
export class ExtraLogisticsController {
  constructor(private readonly app:ExtraLogisticsApplication,private readonly query:ExtraLogisticsQuery,private readonly files:ExtraLogisticsFiles,private readonly approval:ExtraLogisticsApprovalApplication,private readonly lifecycle:ExtraLogisticsLifecycle,private readonly runtime:ExtraLogisticsAiRuntime,private readonly aiResult:ExtraLogisticsAiResultQuery,private readonly copies:ExtraLogisticsArchiveQuery){}
  @Post('files') @UseInterceptors(FileInterceptor('file',{limits:{fileSize:20*1024*1024,files:1}}))
  upload(@UploadedFile() file:Express.Multer.File|undefined,@Query('purpose') purpose:string,@Req() req:LogisticsRequest){return this.files.upload(file,purpose,expenseActor(req),req.query.task as string|undefined);}
  @Get('files/:id') async download(@Param('id') id:string,@Query('taskId') taskId:string|undefined,@Query('archiveCopyId') archiveCopyId:string|undefined,@Req() req:LogisticsRequest,@Res() res:Response){
    const file=await this.files.download(id,expenseActor(req),taskId,archiveCopyId,req.query.case as string|undefined);res.setHeader('Content-Type',file.contentType);res.setHeader('Content-Disposition',`attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(file.name)}`);res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');res.send(file.body);
  }
  // Do not let a bookmarked client bypass classified intake. Existing IDs still resolve through their original workflow.
  @Post(['','submit','import-preview','import-confirm'])
  retiredIntake(){throw new GoneException('旧版申请入口已关闭，请通过异常费用申请表提交分类分摊');}
  @Get('template') retiredTemplate(){throw new GoneException('旧版申请导入已关闭');}
  @Get('archive-copies/:id') archiveCopy(@Param('id') id:string,@Req() req:LogisticsRequest){return this.copies.detail(id,expenseActor(req));}
  @Get('configuration-options') configurationOptions(@Req() req:LogisticsRequest){return this.query.configurationOptions(expenseActor(req));}
  @Get('runtime-status') runtimeStatus(@Req() req:LogisticsRequest){return this.runtime.status(expenseActor(req));}
  @Get('options') options(@Req() req:LogisticsRequest){return this.query.options(expenseActor(req));}
  @Get('order-options') orderOptions(@Query() query:ExpenseRow,@Req() req:LogisticsRequest){return this.query.orderOptions(query,expenseActor(req));}
  @Get('sales-options') salesOptions(@Query() query:ExpenseRow,@Req() req:LogisticsRequest){return this.query.salesOptions(query,expenseActor(req));}
  @Post(':id/submit') submit(@Param('id') id:string,@Body() body:{values:ExpenseRow;noPersonnelAcknowledged?:boolean},@Req() req:LogisticsRequest){return this.app.save(id,body.values,req.headers['idempotency-key'],expenseActor(req),true,body.noPersonnelAcknowledged===true);}
  @Post(':id/lifecycle') lifecycleAction(@Param('id') id:string,@Body() body:unknown,@Req() req:LogisticsRequest){return this.lifecycle.act(id,body,req.headers['idempotency-key'],expenseActor(req));}
  @Post(':id/reopen-review') reopenReview(@Param('id') id:string,@Body() body:unknown,@Req() req:LogisticsRequest){return this.approval.reopenReview(id,body,req.headers['idempotency-key'],expenseActor(req));}
  @Post(':id/resume-configuration') resumeConfiguration(@Param('id') id:string,@Body() body:{expectedVersion:number;reason:string},@Req() req:LogisticsRequest){return this.approval.resumeConfiguration(id,body,req.headers['idempotency-key'],expenseActor(req));}
  @Get(':id/ai-result') aiFeedback(@Param('id') id:string,@Query('taskId') taskId:string|undefined,@Query('archiveCopyId') archiveCopyId:string|undefined,@Req() req:LogisticsRequest){return this.aiResult.result(id,expenseActor(req),taskId,archiveCopyId);}
  @Get(':id') detail(@Param('id') id:string,@Req() req:LogisticsRequest){return this.app.detail(id,expenseActor(req));}
  @Patch(':id') update(@Param('id') id:string,@Body() body:ExpenseRow,@Req() req:LogisticsRequest){return this.app.save(id,body,req.headers['idempotency-key'],expenseActor(req));}
  @Delete(':id') remove(@Param('id') id:string,@Query('expectedVersion') version:string,@Req() req:LogisticsRequest){return this.app.remove(id,Number(version),req.headers['idempotency-key'],expenseActor(req));}
}
