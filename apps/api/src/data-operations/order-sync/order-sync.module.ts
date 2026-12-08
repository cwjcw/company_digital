import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthGuard } from "../../auth";
import { ApiKey, User } from "../../entities";
import { OrderSyncApplicationService } from "./order-sync.application.service";
import { OrderSyncController } from "./order-sync.controller";
import { OrderSyncRepository } from "./order-sync.repository";
import { FormalProjectionRepository } from "./formal-projection.repository";
import { NotificationsModule } from "../../modules/notifications/notifications.module";
import { SalesDeliveryReader } from '../../integrations/sales-deliveries/sales-delivery.reader';
import { SalesDeliverySyncRepository } from './sales-delivery-sync.repository';
import { SalesDeliverySyncApplication } from './sales-delivery-sync.application';

@Module({ imports:[TypeOrmModule.forFeature([ApiKey,User]),NotificationsModule],controllers: [OrderSyncController], providers: [AuthGuard,OrderSyncApplicationService,OrderSyncRepository,FormalProjectionRepository,SalesDeliveryReader,SalesDeliverySyncRepository,SalesDeliverySyncApplication], exports: [OrderSyncApplicationService,SalesDeliverySyncApplication] })
export class OrderSyncModule {}
