import { Header,Body,Controller,Get,Param,Patch,Post,Query,Req,Res,UseGuards } from '@nestjs/common';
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
  @Post('history/:id/assessment') assessment(@Param('id') id:string,@Body() body:Record<string,unknown>,@Req() req:Session){
    return this.commands.historicalAssessment(id,body,expenseActor(req));
  }
  @Post('history/:id/dispatch') dispatch(@Param('id') id:string,@Body() body:{version:number},@Req() req:Session){
    return this.commands.dispatchHistory(id,body.version,expenseActor(req));
  }
  @Get('sample-review') @Header('Cache-Control','private, no-store')
  sampleReview(@Req() req:Session){return this.query.sampleReview(expenseActor(req));}
  @Get('duty-files') @Header('Cache-Control','private, no-store')
  dutyFiles(@Req() req:Session){return this.query.dutyFiles(expenseActor(req));}
  @Get('test-mode') testMode(@Req() req:Session){return this.commands.testMode(expenseActor(req));}
  @Post('test-batches') openTestBatch(@Req() req:Session){return this.commands.openTestBatch(expenseActor(req));}
  @Patch('test-batches/:id/clock') testClock(@Param('id') id:string,@Body() body:{testClockAt:string;expectedVersion:number},@Req() req:Session){return this.commands.setTestClock(id,body.testClockAt,body.expectedVersion,expenseActor(req));}
  @Post('test-batches/:id/close') closeTestBatch(@Param('id') id:string,@Body() body:{expectedVersion:number},@Req() req:Session){return this.commands.closeTestBatch(id,body.expectedVersion,expenseActor(req));}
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
