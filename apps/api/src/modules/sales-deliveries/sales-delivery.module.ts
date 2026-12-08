import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User,ApiKey } from '../../entities';
import { AuthGuard } from '../../auth';
import { TableFilterModule } from '../../common/filtering/table-filter.module';
import { SalesDeliveryQuery } from './sales-delivery.query';
import { SalesDeliveryController } from './sales-delivery.controller';
@Module({imports:[TypeOrmModule.forFeature([User,ApiKey]),TableFilterModule],controllers:[SalesDeliveryController],providers:[AuthGuard,SalesDeliveryQuery],exports:[SalesDeliveryQuery]})
export class SalesDeliveryModule {}
