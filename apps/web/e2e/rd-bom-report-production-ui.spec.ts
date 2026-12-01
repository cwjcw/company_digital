import { expect, test, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Real credentials/tokens and production rows must never enter traces or failure attachments.
test.use({trace:'off',screenshot:'off',video:'off'});
const username=process.env.KNP_E2E_USERNAME??'admin',password=process.env.KNP_E2E_PASSWORD??'';
const require=createRequire(import.meta.url);
const { rdOrderBomDetailColumns }=require('@kdos/contracts');
const ExcelJS=require('../../api/node_modules/exceljs');
const evidenceDir=resolve('../../outputs/rd-bom-capability');
async function readAuthenticated(page:Page,path:string){
 return page.evaluate(async path=>{const response=await fetch(path,{headers:{Authorization:`Bearer ${localStorage.getItem('accessToken')}`}});if(!response.ok)throw Error(`Read failed: ${response.status}`);return response.json();},path);
}
async function login(page:Page){
 await page.goto('/');
 try{
  await page.getByLabel('用户名',{exact:true}).fill(username);
  await page.getByLabel('密码',{exact:true}).fill(password);
  const response=page.waitForResponse(r=>r.url().endsWith('/auth/login'));
  await page.locator('button[type="submit"]').click();
  expect((await response).status(),'authorized administrator login status').toBe(201);
 }catch{throw new Error('Authorized production login failed; credential details suppressed');}
 finally{await page.evaluate(()=>document.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(input=>input.value='')).catch(()=>{});}
 await expect.poll(()=>page.evaluate(()=>Boolean(localStorage.getItem('accessToken')))).toBe(true);
}

test('production administrator receives row capability and opens/cancels the standard date editor without writes',async({page})=>{
 test.skip(!password,'Requires runtime KNP_E2E_PASSWORD');
 let pageErrors=0,dateWrites=0;page.on('pageerror',()=>pageErrors++);
 page.on('request',request=>{if(request.url().includes('/rd-expected-date')&&request.method()!=='GET')dateWrites++;});
 await login(page);
 const identity=await readAuthenticated(page,'/api/v1/auth/me');
 expect(identity.isSystemAdmin===true||identity.moduleAdminCodes?.includes('rd')).toBe(true);
 const responsePromise=page.waitForResponse(r=>r.url().includes('/table-filters/rows?')&&r.url().includes('rd-order-bom-report'));
 await page.goto('/rd/bom-report');
 const response=await responsePromise,body=await response.json();
 expect(response.status()).toBe(200);
 expect(body.rows.length>0).toBe(true);
 expect(body.rows.every((row:Record<string,unknown>)=>typeof row.canEditExpectedDate==='boolean')).toBe(true);
 expect(body.rows.some((row:Record<string,unknown>)=>row.canEditExpectedDate===true)).toBe(true);
 await expect(page.getByRole('heading',{name:'BOM报表',exact:true})).toBeVisible();
 const table=page.locator('.ant-table').first();
 const headers=(await table.locator('thead th').allTextContents()).map(x=>x.trim()).filter(x=>x&&x!=='序号'&&x!=='操作');
 expect(headers).toEqual(rdOrderBomDetailColumns.map(([,label]:[string,string])=>label));
 const buttons=page.getByRole('button',{name:'编辑',exact:true});
 await expect(buttons.first()).toBeVisible();
 const detailResponse=page.waitForResponse(r=>r.url().includes('/rd-expected-date')&&r.request().method()==='GET');
 await buttons.first().click();
 const detail=await (await detailResponse).json();
 const modal=page.getByRole('dialog',{name:'编辑研发预计日期'});
 await expect(modal).toBeVisible();
 const input=modal.getByLabel('研发预计日期',{exact:true});
 await expect(input).toHaveValue(detail.rdExpectedDate??'');
 await input.click();
 await expect(page.locator('.ant-picker-dropdown:visible')).toBeVisible();
 await modal.locator('.ant-modal-title').click();
 await expect(page.locator('.ant-picker-dropdown:visible')).toHaveCount(0);
 await modal.getByRole('button',{name:/取\s*消/}).click();
 await expect(modal).not.toBeVisible();
 const repeated=await readAuthenticated(page,new URL((await detailResponse).url()).pathname);
 expect(repeated.rdExpectedDate===detail.rdExpectedDate).toBe(true);
 expect(dateWrites).toBe(0);expect(pageErrors).toBe(0);
 const evidence={isSystemAdmin:identity.isSystemAdmin===true,rowCount:body.rows.length,capabilityRows:body.rows.filter((r:Record<string,unknown>)=>r.canEditExpectedDate===true).length,editButtonCount:await buttons.count(),detailLoaded:true,dialogOpened:true,dateRefilled:true,pickerOpened:true,cancelPreservedDate:true,dateWrites,pageErrors};
 mkdirSync(evidenceDir,{recursive:true,mode:0o700});writeFileSync(resolve(evidenceDir,'after.json'),JSON.stringify(evidence,null,2),{mode:0o600});
 console.log(JSON.stringify(evidence));
});

test('production summary downloads retain numeric percentage cells and source-status display preferences',async({page})=>{
 test.skip(!password,'Requires runtime KNP_E2E_PASSWORD');test.setTimeout(120000);
 await login(page);await page.goto('/rd/bom-report');
 const evidence=[];
 for(const [view,label] of [['orders','订单BOM汇总'],['divisions','事业部BOM统计']] as const){
  const responsePromise=page.waitForResponse(r=>r.url().includes('/table-filters/rows?')&&r.url().includes(encodeURIComponent(`"${view}"`)));
  await page.getByRole('tab',{name:label,exact:true}).click();
  const firstResponse=await responsePromise,firstBody=await firstResponse.json();
  expect(firstBody.rows.length>0).toBe(true);
  const table=page.locator('.ant-table').first();
  await expect(table.locator('tbody tr.ant-table-row').first()).toBeVisible();
  const preference=await readAuthenticated(page,`/api/v1/auth/preferences/table-config?resource=rd-order-bom-report&viewKey=rd-bom-${view}&configType=DISPLAY`);
  const saved=preference?.config?.visibleFieldKeys;
  const statusVisible=await table.locator('th[data-kdos-column-key="sourceSyncStatus"]').count()>0;
  expect(statusVisible).toBe(Array.isArray(saved)?saved.includes('sourceSyncStatus'):false);
  await page.getByRole('button',{name:/字段显示/}).click();
  const status=page.getByRole('checkbox',{name:'同步状态',exact:true});await expect(status).toBeVisible();
  if(!statusVisible){await status.check();await expect(table.locator('th[data-kdos-column-key="sourceSyncStatus"]').first()).toBeVisible();await status.uncheck();}
  await page.keyboard.press('Escape');
  const exportButton=page.getByRole('button',{name:/导出当前视图/});await expect(exportButton).toBeVisible();
  const downloadPromise=page.waitForEvent('download');
  const exportResponse=page.waitForResponse(r=>r.url().includes('/table-exports/rd-order-bom-report'));
  await exportButton.click();
  const response=await exportResponse;
  expect(response.status()).toBe(200);
  const download=await downloadPromise;
  mkdirSync(evidenceDir,{recursive:true,mode:0o700});
  const file=resolve(evidenceDir,`${view}.xlsx`);await download.saveAs(file);chmodSync(file,0o600);
  const workbook=new ExcelJS.Workbook();await workbook.xlsx.load(readFileSync(file));const sheet=workbook.worksheets[0];
  const headings=sheet.getRow(1).values as unknown[];
  expect(headings.some(v=>v==='canEditExpectedDate')).toBe(false);
  const exportUrl=new URL(response.url()),params=new URLSearchParams(exportUrl.search);
  params.set('resource','rd-order-bom-report');params.set('pageSize','1000');params.delete('columnKeys');
  const expectedRows:Record<string,unknown>[]=[];
  for(let n=1;;n++){params.set('page',String(n));const result=await readAuthenticated(page,`/api/v1/table-filters/rows?${params}`);expectedRows.push(...result.rows);if(expectedRows.length>=result.total)break;}
  const divisionCol=headings.indexOf('承接事业部'),orderCol=headings.indexOf('订单号');
  let numericCells=0,blankCells=0;
  for(const [key,title] of [['completionRate','BOM完成率'],['initialBomCompletionRate','下单时BOM完成率']]){
   const index=headings.indexOf(title);if(index<0)continue;
   for(let n=2;n<=sheet.rowCount;n++){
    const cell=sheet.getCell(n,index),division=sheet.getCell(n,divisionCol).text,order=orderCol<0?null:sheet.getCell(n,orderCol).text;
    const expected=expectedRows.find(row=>row.divisionId===division&&(order===null||row.orderNumber===order));
    expect(Boolean(expected),'matching production summary record').toBe(true);
    if(expected?.[key]==null){expect(cell.value==null||cell.value==='').toBe(true);blankCells++;}
    else{expect(typeof cell.value).toBe('number');expect(cell.value).toBeCloseTo(Number(expected[key])/100,8);expect(cell.numFmt).toBe('0.00%');numericCells++;}
   }
  }
  expect(numericCells>0).toBe(true);
  evidence.push({view,downloaded:true,rows:sheet.rowCount-1,numericCells,blankCells,format:'0.00%',ratiosMatchProductionApi:true,sourceStatusInitiallyVisible:statusVisible,manualShowAvailable:true});
 }
 writeFileSync(resolve(evidenceDir,'excel.json'),JSON.stringify(evidence,null,2),{mode:0o600});console.log(JSON.stringify(evidence));
});
