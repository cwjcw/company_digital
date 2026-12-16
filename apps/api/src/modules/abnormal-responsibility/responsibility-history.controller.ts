import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../../auth';
import { ResponsibilityHistoryQuery } from './responsibility-history.query';
import type { HistoryActor } from './responsibility-history.policy';

@ApiTags('异常费用·历史责任')
@ApiBearerAuth()
@UseGuards(AuthGuard)
@Controller('abnormal-responsibility-history')
export class ResponsibilityHistoryController {
  constructor(private readonly query:ResponsibilityHistoryQuery){}
  @Post('batch') batch(@Body() body:unknown,@Req() request:{user:{sub:string;tenantId:string;permissions:string[];isSystemAdmin?:boolean;abnormalExpenseTestMode?:boolean;moduleAdminCodes?:string[];tableDataScopes?:HistoryActor['tableDataScopes']}}){
    const u=request.user;
    return this.query.batch(body,{tenantId:u.tenantId??process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN',userId:u.sub,permissions:u.permissions??[],isSystemAdmin:u.isSystemAdmin,abnormalExpenseTestMode:u.abnormalExpenseTestMode===true,moduleAdminCodes:u.moduleAdminCodes??[],tableDataScopes:u.tableDataScopes??[]});
  }
}
