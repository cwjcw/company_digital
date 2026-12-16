import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthGuard } from '../../auth';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { AbnormalExpenseBasicsSpreadsheet } from './abnormal-expense-basics.spreadsheet';
import type { ExpenseActor, ExpenseRow } from './abnormal-expense.policy';
type ExpenseRequest=Request&{user:any;requestId:string};
export function expenseActor(req:ExpenseRequest):ExpenseActor{return {tenantId:req.user?.tenantId??process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN',userId:req.user?.sub??null,displayName:req.user?.displayName,username:req.user?.username,permissions:req.user?.permissions??[],isSystemAdmin:req.user?.isSystemAdmin===true,moduleAdminCodes:req.user?.moduleAdminCodes??[],tableDataScopes:req.user?.tableDataScopes??[],abnormalExpenseTestMode:req.user?.abnormalExpenseTestMode===true,requestId:req.requestId};}
@ApiTags('异常费用·基础表格')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('abnormal-expense/basics')
export class AbnormalExpenseBasicsController {
  constructor(private readonly app:AbnormalExpenseBasicsApplication,private readonly spreadsheet:AbnormalExpenseBasicsSpreadsheet){}
  @Get(':resource/template') async template(@Param('resource') code:string,@Query() query:ExpenseRow,@Req() req:ExpenseRequest,@Res() res:Response){
    const buffer=await this.spreadsheet.template(code,String(query.mode??'CREATE'),query,expenseActor(req));
    res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition','attachment; filename="abnormal_basic_import_template.xlsx"');res.setHeader('X-Content-Type-Options','nosniff');res.send(buffer);
  }
  @Post(':resource/import-preview') @UseInterceptors(FileInterceptor('file',{limits:{fileSize:20*1024*1024,files:1}}))
  preview(@Param('resource') code:string,@UploadedFile() file:Express.Multer.File|undefined,@Req() req:ExpenseRequest){return this.spreadsheet.preview(code,file?.buffer??Buffer.alloc(0),expenseActor(req));}
  @Post(':resource/import-confirm') confirm(@Param('resource') code:string,@Body() body:ExpenseRow,@Req() req:ExpenseRequest){return this.spreadsheet.confirm(code,body.previewId,expenseActor(req));}
  @Get(':resource/:id') detail(@Param('resource') code:string,@Param('id') id:string,@Req() req:ExpenseRequest){return this.app.detail(code,id,expenseActor(req));}
  @Post(':resource') create(@Param('resource') code:string,@Body() body:ExpenseRow,@Req() req:ExpenseRequest){return this.app.save(code,null,body,req.headers['idempotency-key'],expenseActor(req));}
  @Patch(':resource/:id') update(@Param('resource') code:string,@Param('id') id:string,@Body() body:ExpenseRow,@Req() req:ExpenseRequest){return this.app.save(code,id,body,req.headers['idempotency-key'],expenseActor(req));}
  @Delete(':resource/:id') remove(@Param('resource') code:string,@Param('id') id:string,@Query('expectedVersion') version:string,@Req() req:ExpenseRequest){return this.app.remove(code,id,Number(version),req.headers['idempotency-key'],expenseActor(req));}
}
