import {Controller, ForbiddenException, Get, Header, Param, Req, UseGuards} from '@nestjs/common';
import type {Request} from 'express';
import {AuthGuard} from '../../auth';
import {TablePrintService} from '../../common/printing/table-print.service';
import {expenseActor} from './abnormal-expense-basics.controller';
import {expenseAdmin} from './abnormal-expense.policy';
import {ClassifiedQuery} from './classified.query';
import {LOGISTICS} from './extra-logistics.policy';
import {expensePacket} from './expense-packet';

@Controller('abnormal-expense/classified')
@UseGuards(AuthGuard)
export class ExpensePacketController {
  constructor(private readonly records:ClassifiedQuery, private readonly printing:TablePrintService) {}
  @Get(':id/packet')
  @Header('Cache-Control','private, no-store')
  async document(@Param('id') id:string, @Req() req:Request & {user:any;requestId:string}) {
    const actor=expenseActor(req);
    if(!actor.userId||!actor.tenantId||!expenseAdmin(actor))throw new ForbiddenException('没有整单打印权限');
    const header=this.printing.documentHeader(actor,LOGISTICS);
    const root=await this.records.detail(id,actor);
    if(!root.readable||root.test_batch_id&&!actor.abnormalExpenseTestMode)
      throw new ForbiddenException('只读测试授权不包含整单打印');
    return expensePacket(root,header);
  }
}
