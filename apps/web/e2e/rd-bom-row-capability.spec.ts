import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
import { tablePermissionFieldsFor } from '@kdos/contracts';

// Run after the standard API build. Only database/authentication boundaries are
// synthetic: the actual report service, public controller and Web table run together.
const require = createRequire(import.meta.url);
const { TableFilterRegistry } = require('../../api/dist/common/filtering/table-filter.registry.js');
const { TableFilterController } = require('../../api/dist/common/filtering/table-filter.controller.js');
const { RdOrderBomReportQueryService } = require('../../api/dist/modules/rd/rd-order-bom-report.query.service.js');
const { createUnifiedBomMatcher } = require('../../api/dist/modules/rd/unified-bom.matcher.js');
const resource='rd-order-bom-report';
const records=[
 {id:'11111111-1111-4111-8111-111111111111',orderNumber:'SYNTHETIC-IN',divisionId:'in',tracking:true},
 {id:'22222222-2222-4222-8222-222222222222',orderNumber:'SYNTHETIC-OUT',divisionId:'out',tracking:true},
 {id:'33333333-3333-4333-8333-333333333333',orderNumber:'SYNTHETIC-MISSING',divisionId:'in',tracking:false}
];
for(const kind of ['system-admin','rd-admin','scoped-editor','read-only']){
 test(`${kind}: report service → public rows filtering → real shared table`,async({page})=>{
  const user={sub:'44444444-4444-4444-8444-444444444444',username:'synthetic-user',displayName:'合成测试',mustChangePassword:false,
   isSystemAdmin:kind==='system-admin',moduleAdminCodes:kind==='rd-admin'?['rd']:[],
   permissions:[`${resource}:*:read`,...tablePermissionFieldsFor(resource).filter(f=>f.key!=='itemName').map(f=>`${resource}:${f.key}:read`),
    ...(kind==='read-only'?[]:[`${resource}:*:update`,`${resource}:rdExpectedDate:update`])],
   tableDataScopes:[{resource,scope:'ALL',actions:['read']},{resource,scope:'CUSTOM',actions:['update'],rules:[{fieldKey:'divisionId',operator:'EQ',value:'in'}]}]};
  const db={transaction:async(callback:any)=>callback({query:async(sql:string,params:unknown[]=[])=>{
   if(sql.includes('FROM mps_order_allocations'))return records.map(r=>({...r,itemCode:'SYNTHETIC',itemName:'hidden-name',orderDate:'2026-12-01',rdExpectedDate:null,
    trackedBomStatus:r===records[0]?'Y':'N',canEditExpectedDate:r.tracking&&!sql.includes('AND (FALSE)')&&(!params.includes('in')||r.divisionId==='in')}));
   if(sql.includes('SELECT tracking.rd_expected_date'))return [{rdExpectedDate:'2026-12-15'}];
   return [];
  }})};
  const registry=new TableFilterRegistry();
  const service=new RdOrderBomReportQueryService(db,registry,{}, {read:async()=>({enabled:true,match:createUnifiedBomMatcher([],true),syncText:'synthetic',warning:null})});service.onModuleInit();
  const controller=new TableFilterController({},registry,{},db);
  let detailReads=0,writes=0;
  await page.route('**/api/v1/**',async route=>{
   const req=route.request(),url=new URL(req.url()),path=url.pathname.replace('/api/v1','');
   let result:unknown=[];
   if(path==='/auth/me')result=user;
   else if(path==='/table-filters/resources')result=controller.registeredResources();
   else if(path==='/table-filters/rows')result=await controller.rows(Object.fromEntries(url.searchParams),{user});
   else if(path.endsWith('/rd-expected-date')){detailReads++;result=await service.getExpectedDate(records[0].id,{...user,userId:user.sub,tenantId:'KAINAN'});}
   else if(path==='/auth/preferences/table-config')result={config:null};
   if(['POST','PATCH','DELETE'].includes(req.method()))writes++;
   await route.fulfill({contentType:'application/json',body:JSON.stringify(result)});
  });
  await page.addInitScript(user=>{localStorage.setItem('accessToken','synthetic-browser-session');localStorage.setItem('sessionUser',JSON.stringify(user));},user);
  const responsePromise=page.waitForResponse(r=>r.url().includes('/table-filters/rows?'));
  await page.goto('/rd/bom-report');
  const body=await (await responsePromise).json();
  await expect(page.getByText('SYNTHETIC-IN',{exact:true})).toBeVisible();
  const expected=kind==='read-only'?0:kind==='scoped-editor'?1:2;
  await expect(page.getByRole('button',{name:'编辑',exact:true})).toHaveCount(expected);
  expect(body.rows.filter((r:any)=>r.canEditExpectedDate).length).toBe(expected);
  expect(body.rows.find((r:any)=>r.orderNumber==='SYNTHETIC-MISSING').canEditExpectedDate).toBe(false);
  if(kind==='scoped-editor'||kind==='read-only')expect(body.rows[0]).not.toHaveProperty('itemName');
  if(expected){
   await page.getByRole('row').filter({hasText:'SYNTHETIC-IN'}).getByRole('button',{name:'编辑',exact:true}).click();
   await expect(page.getByRole('dialog',{name:'编辑研发预计日期'})).toBeVisible();
   await expect(page.getByLabel('研发预计日期',{exact:true})).toHaveValue('2026-12-15');
   await page.getByRole('button',{name:/取\s*消/}).click();
   expect(detailReads).toBe(1);
  }
  for(const [label,preset,status,total] of [['已完成','completed','Y',1],['在手','in-hand','N',2],['全部','all',null,3]] as const){
   const response=page.waitForResponse(r=>{if(!r.url().includes('/table-filters/rows?'))return false;return JSON.parse(new URL(r.url()).searchParams.get('context')??'{}').detailView===preset;});
   await page.getByRole('radio',{name:label,exact:true}).locator('..').click();const result=await (await response).json();
   expect(result.total).toBe(total);if(status)expect(result.rows.every((row:any)=>row.bomStatus===status)).toBe(true);
   expect(result.rows.every((row:any)=>typeof row.canEditExpectedDate==='boolean')).toBe(true);
   const expectedButtons=kind==='read-only'?0:preset==='completed'?1:preset==='in-hand'?(kind==='scoped-editor'?0:1):expected;
   await expect(page.getByRole('button',{name:'编辑',exact:true})).toHaveCount(expectedButtons);
  }
  expect(writes).toBe(0);
 });
}
