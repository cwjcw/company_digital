import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../../auth';
import { SalesDeliveryQuery } from './sales-delivery.query';
import type { TableFilterActor } from '../../common/filtering/table-filter.registry';
@Controller('sales-deliveries')
@UseGuards(AuthGuard)
export class SalesDeliveryController {
  constructor(private readonly query:SalesDeliveryQuery){}
  @Get('availability') availability(@Req() request:{user:TableFilterActor & {sub:string};requestId:string}){
    return this.query.availability({...request.user,userId:request.user.sub,tenantId:request.user.tenantId??process.env.KDOS_DEFAULT_TENANT_CODE??'KAINAN',requestId:request.requestId});
  }
}
