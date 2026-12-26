import {Body,Controller,Get,Header,Post,Req,UseGuards} from '@nestjs/common';
import type {Request} from 'express';
import {AuthGuard} from '../../auth';
import {expenseActor} from './abnormal-expense-basics.controller';
import {HistoryRunApplication} from './history-run.application';
type Authorized=Request & {user:any;requestId:string};

@Controller('abnormal-expense/history-run')
@UseGuards(AuthGuard)
export class HistoryRunController{
  constructor(private app:HistoryRunApplication){}
  @Get()
  @Header('Cache-Control','private, no-store')
  list(@Req() req:Authorized){return this.app.list(expenseActor(req));}
  @Post('import')
  load(@Req() req:Authorized,@Body() body:Record<string,unknown>){return this.app.load(expenseActor(req),body);}
  @Post('preview')
  run(@Req() req:Authorized,@Body() body:{seqs:number[]}){return this.app.run(expenseActor(req),body.seqs);}
}
