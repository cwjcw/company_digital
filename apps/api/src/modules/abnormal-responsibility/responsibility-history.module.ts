import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiKey, User } from '../../entities';
import { AuthGuard } from '../../auth';
import { TableFilterModule } from '../../common/filtering/table-filter.module';
import { ResponsibilityHistoryController } from './responsibility-history.controller';
import { ResponsibilityHistoryFilterSource } from './responsibility-history.filter-source';
import { ResponsibilityHistoryQuery } from './responsibility-history.query';
@Module({imports:[TypeOrmModule.forFeature([User,ApiKey]),TableFilterModule],controllers:[ResponsibilityHistoryController],providers:[AuthGuard,ResponsibilityHistoryQuery,ResponsibilityHistoryFilterSource],exports:[ResponsibilityHistoryQuery]})
export class ResponsibilityHistoryModule {}
