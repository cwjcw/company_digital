import { ClassifiedController } from './classified.controller';
import { ClassifiedApplication } from './classified.application';
import { ClassifiedQuery } from './classified.query';
import { ExtraLogisticsArchiveQuery } from './extra-logistics-archive.query';
import { ExtraLogisticsSalesQuery } from './extra-logistics-sales.query';
import { ExtraLogisticsSpreadsheet } from './extra-logistics.spreadsheet';
import { ExtraLogisticsAiResultQuery } from './extra-logistics-ai.result-query';
import { ExtraLogisticsAiRuntime } from './extra-logistics-ai.runtime';
import { ExtraLogisticsLifecycle } from './extra-logistics.lifecycle';
import { ExtraLogisticsApprovalQuery } from './extra-logistics-approval.query';
import { ExtraLogisticsApprovalApplication } from './extra-logistics-approval.application';
import { ExtraLogisticsApprovalController } from './extra-logistics-approval.controller';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthGuard } from '../../auth';
import { ApiKey, User } from '../../entities';
import { TableFilterModule } from '../../common/filtering/table-filter.module';
import { OrganizationDirectoryModule } from '../organization-directory/organization-directory.module';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { AbnormalExpenseBasicsController } from './abnormal-expense-basics.controller';
import { AbnormalExpenseBasicsFilterSource } from './abnormal-expense-basics.filter-source';
import { AbnormalExpenseBasicsSpreadsheet } from './abnormal-expense-basics.spreadsheet';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { ExtraLogisticsQuery } from './extra-logistics.query';
import { ExtraLogisticsController } from './extra-logistics.controller';
import { ExtraLogisticsFiles } from './extra-logistics.files';
import { AiModelClient } from '../../integrations/ai/ai-model.client';
import { ResponsibilityHistoryModule } from '../abnormal-responsibility/responsibility-history.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExtraLogisticsAiAnalyzer } from './extra-logistics-ai.analyzer';
import { ExtraLogisticsAiJobs } from './extra-logistics-ai.jobs';
import { ExtraLogisticsAiQuery } from './extra-logistics-ai.query';
import { ExtraLogisticsNotifications } from './extra-logistics.notifications';
import { ExtraLogisticsResponsibility } from './extra-logistics.responsibility';
import { ExtraLogisticsWorkflow } from './extra-logistics.workflow';

@Module({imports:[TypeOrmModule.forFeature([User,ApiKey]),TableFilterModule,OrganizationDirectoryModule,ResponsibilityHistoryModule,NotificationsModule],controllers:[ClassifiedController,ExtraLogisticsApprovalController,AbnormalExpenseBasicsController,ExtraLogisticsController],providers:[ClassifiedApplication,ClassifiedQuery,ExtraLogisticsSalesQuery,ExtraLogisticsArchiveQuery,ExtraLogisticsSpreadsheet,ExtraLogisticsAiResultQuery,ExtraLogisticsAiRuntime,ExtraLogisticsLifecycle,ExtraLogisticsApprovalQuery,ExtraLogisticsApprovalApplication,AuthGuard,AbnormalExpenseBasicsApplication,AbnormalExpenseBasicsFilterSource,AbnormalExpenseBasicsSpreadsheet,ExtraLogisticsApplication,ExtraLogisticsQuery,ExtraLogisticsFiles,AiModelClient,ExtraLogisticsAiAnalyzer,ExtraLogisticsAiQuery,ExtraLogisticsAiJobs,ExtraLogisticsNotifications,ExtraLogisticsResponsibility,ExtraLogisticsWorkflow]})
export class AbnormalExpenseModule {}
