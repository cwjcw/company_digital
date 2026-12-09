import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AuthGuard } from '../../auth';
import { TableFilterController } from '../../common/filtering/table-filter.controller';
import { TableFilterRegistry } from '../../common/filtering/table-filter.registry';
import { FieldCandidateService } from '../../common/filtering/field-candidate.service';
import { OrganizationDirectoryService } from '../organization-directory/organization-directory.service';
import { RdOrderBomReportQueryService } from './rd-order-bom-report.query.service';
import { createUnifiedBomMatcher } from './unified-bom.matcher';

// The database is synthetic here; service projection, registered provider,
// controller filtering and Nest HTTP serialization are production implementations.
describe('R&D report service → public rows HTTP capability contract',()=>{
 let app:INestApplication;
 const actor:any={sub:'11111111-1111-4111-8111-111111111111',permissions:['*'],isSystemAdmin:true};
 const registry=new TableFilterRegistry();
 const db:any={transaction:async(callback:any)=>callback({query:async(sql:string)=>sql.includes('FROM mps_order_allocations')?[{
  id:'22222222-2222-4222-8222-222222222222',divisionId:null,divisionName:null,orderNumber:'SYNTHETIC',itemCode:'SYNTHETIC',
  orderDate:'2026-12-01',rdExpectedDate:null,canEditExpectedDate:sql.includes('AND (1=1)) AS "canEditExpectedDate"')
 }]:[]})};
 beforeAll(async()=>{
  new RdOrderBomReportQueryService(db,registry,{} as never,{read:async()=>({enabled:true,match:createUnifiedBomMatcher([],true),syncText:'synthetic',warning:null})} as never).onModuleInit();
  const module=await Test.createTestingModule({controllers:[TableFilterController],providers:[
   {provide:TableFilterRegistry,useValue:registry},{provide:DataSource,useValue:db},
   {provide:FieldCandidateService,useValue:{}},{provide:OrganizationDirectoryService,useValue:{}}
  ]}).overrideGuard(AuthGuard).useValue({canActivate:(context:any)=>{context.switchToHttp().getRequest().user=actor;return true;}}).compile();
  app=module.createNestApplication();app.setGlobalPrefix('api/v1');await app.init();
 });
 afterAll(async()=>{await app?.close();});
 it('returns the service-computed boolean through GET /table-filters/rows',async()=>{
  const {body}=await request(app.getHttpServer()).get('/api/v1/table-filters/rows').query({resource:'rd-order-bom-report',context:JSON.stringify({view:'detail'})}).expect(200);
  expect(body.rows[0]).toMatchObject({canEditExpectedDate:true,rdExpectedDate:null});
 });
 it('keeps hidden business fields hidden and cannot accept client-granted capabilities',async()=>{
  Object.assign(actor,{isSystemAdmin:false,permissions:['rd-order-bom-report:*:read','rd-order-bom-report:bomStatus:read'],tableDataScopes:[{resource:'rd-order-bom-report',scope:'ALL',actions:['read']}]});
  const {body}=await request(app.getHttpServer()).get('/api/v1/table-filters/rows').query({resource:'rd-order-bom-report',canEditExpectedDate:'true',fieldKeys:'itemCode',context:JSON.stringify({view:'detail',canEditExpectedDate:true})}).expect(200);
  expect(body.rows[0]).toEqual({id:'22222222-2222-4222-8222-222222222222',bomStatus:'N',canEditExpectedDate:false,canEditPmcRequiredDate:false});
 });
});
