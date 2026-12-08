import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthGuard } from '../../auth';
import { expenseActor } from './abnormal-expense-basics.controller';
import { ExtraLogisticsApprovalApplication } from './extra-logistics-approval.application';
import { ExtraLogisticsApprovalQuery } from './extra-logistics-approval.query';
@ApiTags('异常费用·审批任务')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('abnormal-expense/approval-tasks')
export class ExtraLogisticsApprovalController {
  constructor(private readonly query:ExtraLogisticsApprovalQuery,private readonly app:ExtraLogisticsApprovalApplication){}
  @Get(':id') detail(@Param('id') id:string,@Req() req:Request&{user:any;requestId:string}){return this.query.detail(id,expenseActor(req));}
  @Post(':id/actions') act(@Param('id') id:string,@Body() body:unknown,@Req() req:Request&{user:any;requestId:string}){return this.app.act(id,body,req.headers['idempotency-key'],expenseActor(req));}
}
