import { Body,Controller,Get,Param,Post,Query,Req,Res,UseGuards } from '@nestjs/common';
import type { Request,Response } from 'express';
import { AuthGuard } from '../../auth';
import { expenseActor } from './abnormal-expense-basics.controller';
import { ClassifiedApplication } from './classified.application';
import { ClassifiedQuery } from './classified.query';
type Session=Request&{user:any;requestId:string};
@Controller('abnormal-expense/classified')
@UseGuards(AuthGuard)
export class ClassifiedController{
  constructor(private readonly commands:ClassifiedApplication,private readonly query:ClassifiedQuery){}
  @Get() list(@Req() req:Session){return this.query.list(expenseActor(req));}
  @Get('options') options(@Query('task') task:string|undefined,@Req() req:Session){return this.query.options(expenseActor(req),task);}
  @Get('export') async export(@Req() req:Session,@Res() res:Response){
    const file=await this.query.export(expenseActor(req));
    res.setHeader('Content-Disposition','attachment; filename="classified_expenses.xlsx"');
    res.setHeader('Cache-Control','no-store');
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(file);
  }
  @Get(':id') detail(@Param('id') id:string,@Req() req:Session){return this.query.detail(id,expenseActor(req));}
  @Post() submit(@Body() body:Record<string,unknown>,@Req() req:Session){
    return this.commands.submit(body,req.headers['idempotency-key'],expenseActor(req));
  }
  @Post(':id/lifecycle') lifecycle(@Param('id') id:string,@Body() body:Record<string,unknown>,@Req() req:Session){
    return this.commands.lifecycle(id,body,req.headers['idempotency-key'],expenseActor(req));
  }
  @Post(':id/resubmit') resubmit(@Param('id') id:string,@Body() body:{values:Record<string,unknown>;expectedVersion:number},@Req() req:Session){
    return this.commands.submit(body.values,req.headers['idempotency-key'],expenseActor(req),{id,version:body.expectedVersion});
  }
  @Post(':id/actions') act(@Param('id') id:string,@Body() body:Record<string,unknown>,@Req() req:Session){
    return this.commands.act(id,body,req.headers['idempotency-key'],expenseActor(req));
  }
}
