import { ClassifiedAiJobs, ClassifiedAiQuery } from './classified.ai';
import { ClassifiedApplication } from './classified.application';
import { ExtraLogisticsSalesQuery } from './extra-logistics-sales.query';
/** Dedicated composition root: no HTTP listener, ERP adapters, ordinary API
 * schedulers, public controllers or credentials unrelated to this AI project. */
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import dataSource from '../../data-source';
import { entities } from '../../entities';
import { AuthService } from '../../auth';
import { MailService } from '../../mail.service';
import { AiModelClient } from '../../integrations/ai/ai-model.client';
import { ResponsibilityHistoryQuery } from '../abnormal-responsibility/responsibility-history.query';
import { NotificationService } from '../notifications/notification.service';
import { AbnormalExpenseBasicsApplication } from './abnormal-expense-basics.application';
import { ExtraLogisticsApplication } from './extra-logistics.application';
import { ExtraLogisticsAiAnalyzer } from './extra-logistics-ai.analyzer';
import { ExtraLogisticsAiQuery } from './extra-logistics-ai.query';
import { ExtraLogisticsAiJobs } from './extra-logistics-ai.jobs';
import { ExtraLogisticsAiRuntime } from './extra-logistics-ai.runtime';
import { ExtraLogisticsWorkflow } from './extra-logistics.workflow';
import { ExtraLogisticsNotifications } from './extra-logistics.notifications';
@Module({imports:[TypeOrmModule.forRoot({...dataSource.options,autoLoadEntities:false,migrationsRun:false,synchronize:false}),TypeOrmModule.forFeature(entities),JwtModule.register({global:true})],providers:[ClassifiedAiJobs,ClassifiedAiQuery,ClassifiedApplication,ExtraLogisticsSalesQuery,AuthService,MailService,AiModelClient,ResponsibilityHistoryQuery,NotificationService,AbnormalExpenseBasicsApplication,ExtraLogisticsApplication,ExtraLogisticsAiAnalyzer,ExtraLogisticsAiQuery,ExtraLogisticsAiJobs,ExtraLogisticsAiRuntime,ExtraLogisticsWorkflow,ExtraLogisticsNotifications]})
export class ExtraLogisticsAiWorkerModule {}
export async function startExtraLogisticsAiWorker(){
  if(process.env.KDOS_ABNORMAL_AI_CONSUMER_ROLE!=='worker')throw new Error('AI_WORKER_ROLE_REQUIRED');
  const app=await NestFactory.createApplicationContext(ExtraLogisticsAiWorkerModule,{logger:['error','warn'],abortOnError:false});app.enableShutdownHooks();return app;
}
if(require.main===module)void startExtraLogisticsAiWorker().catch(()=>{process.stderr.write('AI_WORKER_BOOT_FAILED\n');process.exitCode=1;});
