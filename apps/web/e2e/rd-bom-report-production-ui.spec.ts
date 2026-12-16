import { expect, test, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Real credentials/tokens and production rows must never enter traces or failure attachments.
test.use({trace:'off',screenshot:'off',video:'off'});
test.afterEach(async({page})=>{
 const status=page.url().startsWith('http')?await page.evaluate(async()=>{const refreshToken=localStorage.getItem('refreshToken');if(!refreshToken)return 0;try{const response=await fetch('/api/v1/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({refreshToken})});localStorage.removeItem('accessToken');localStorage.removeItem('refreshToken');localStorage.removeItem('sessionUser');return response.status;}catch{return -1;}}).catch(()=>-1):0;
 if(status!==0)expect(status,'formal logout status').toBe(201);
});
const username=process.env.ADMIN_USERNAME??'',password=process.env.ADMIN_INITIAL_PASSWORD??'';
const require=createRequire(import.meta.url);
const { rdOrderBomDetailColumns }=require('@kdos/contracts');
const ExcelJS=require('../../api/node_modules/exceljs');
const evidenceDir=resolve(process.env.KDOS_RD_BOM_EVIDENCE_DIR??'../../outputs/rd-bom-capability');
async function readAuthenticated(page:Page,path:string){
 return page.evaluate(async path=>{const response=await fetch(path,{headers:{Authorization:`Bearer ${localStorage.getItem('accessToken')}`}});if(!response.ok)throw Error(`Read failed: ${response.status}`);return response.json();},path);
}
async function login(page:Page){
 let identity:any;
 await page.goto('/');
 try{
  await page.getByLabel('用户名',{exact:true}).fill(username);
  await page.getByLabel('密码',{exact:true}).fill(password);
  const response=page.waitForResponse(r=>r.url().endsWith('/auth/login'));
  const hydrated=page.waitForResponse(r=>r.url().endsWith('/auth/me')&&r.status()===200,{timeout:15000});
  await page.locator('button[type="submit"]').click();
  expect((await response).status(),'authorized administrator login status').toBe(201);
  identity=await (await hydrated).json();
 }catch{throw new Error('Authorized production login failed; credential details suppressed');}
 finally{await page.evaluate(()=>document.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(input=>input.value='')).catch(()=>{});}
 await expect.poll(()=>page.evaluate(()=>Boolean(localStorage.getItem('accessToken')))).toBe(true);
 await expect.poll(()=>page.evaluate(expected=>{const user=JSON.parse(localStorage.getItem('sessionUser')??'{}');return user.isSystemAdmin===expected.isSystemAdmin&&JSON.stringify(user.moduleAdminCodes??[])===JSON.stringify(expected.moduleAdminCodes??[])&&JSON.stringify(user.permissions??[])===JSON.stringify(expected.permissions??[]);},identity)).toBe(true);
 const refreshed=page.waitForResponse(r=>r.url().endsWith('/auth/me')&&r.status()===200,{timeout:15000});await page.reload();await refreshed;
}

test('production administrator receives row capability and opens/cancels the standard date editor without writes',async({page})=>{
 test.skip(!password||!username,'Requires runtime administrator credentials loaded from the project environment');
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
 expect([...headers].sort()).toEqual(rdOrderBomDetailColumns.map(([,label]:[string,string])=>label).sort());
 const buttons=page.getByRole('button',{name:'编辑研发预计日期',exact:true});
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
 const evidence={isSystemAdmin:identity.isSystemAdmin===true,rowCount:body.rows.length,rdCapabilityRows:body.rows.filter((r:Record<string,unknown>)=>r.canEditExpectedDate===true).length,pmcCapabilityRows:body.rows.filter((r:Record<string,unknown>)=>r.canEditPmcRequiredDate===true).length,rdEditButtonCount:await buttons.count(),detailLoaded:true,dialogOpened:true,dateRefilled:true,pickerOpened:true,cancelPreservedDate:true,dateWrites,pageErrors};
 mkdirSync(evidenceDir,{recursive:true,mode:0o700});writeFileSync(resolve(evidenceDir,'after.json'),JSON.stringify(evidence,null,2),{mode:0o600});
 console.log(JSON.stringify(evidence));
});

test('production selected-row update template previews then cancels without any business write',async({page})=>{
 test.skip(!password||!username,'Requires runtime administrator credentials loaded from the project environment');test.setTimeout(120000);
 let dateWrites=0,confirmWrites=0;page.on('request',request=>{
  if(request.url().includes('/rd-expected-date')&&request.method()!=='GET')dateWrites++;
  if(request.url().includes('/maintenance/import-confirm')&&request.method()==='POST')confirmWrites++;
 });
 await login(page);const rowsResponse=page.waitForResponse(r=>r.url().includes('/table-filters/rows?')&&r.url().includes('rd-order-bom-report'));await page.goto('/rd/bom-report');
 const result=await (await rowsResponse).json();expect(result.rows.length).toBeGreaterThan(0);
 const table=page.locator('.rd-bom-report-table').first();await expect(table.locator('tbody tr.ant-table-row').first()).toBeVisible({timeout:15000});
 await table.locator('tbody tr.ant-table-row').first().locator('input[type="checkbox"]').check();
 const pmcButton=page.getByRole('button',{name:/下载生管日期模板/}),pmcTemplateAvailable=await pmcButton.count()>0;
 const rdButton=page.getByRole('button',{name:/下载研发日期模板/}),rdTemplateAvailable=await rdButton.count()>0;
 if(!pmcTemplateAvailable&&!rdTemplateAvailable){
  const permissionState=await page.evaluate(()=>{const user=JSON.parse(localStorage.getItem('sessionUser')??'{}'),resource='rd-order-bom-report',permissions=user.permissions??[];return {isSystemAdmin:user.isSystemAdmin===true,moduleAdminCodes:user.moduleAdminCodes??[],resourcePermissions:permissions.filter((p:string)=>p.startsWith(`${resource}:`)),importAllowed:user.isSystemAdmin===true||permissions.includes('*')||permissions.includes(`${resource}:*:import`),batchUpdateAllowed:user.isSystemAdmin===true||permissions.includes('*')||permissions.includes(`${resource}:*:batch_update`),dateUpdateAllowed:user.isSystemAdmin===true||permissions.includes('*')||permissions.includes(`${resource}:rdExpectedDate:update`)};});
  const toolbarLabels=(await page.locator('.kdos-data-table-toolbar button').allTextContents()).map(text=>text.trim()).filter(Boolean);
  const probes=await page.evaluate(async allocationId=>Promise.all(['pmcRequiredDate','rdExpectedDate'].map(async fieldKey=>{
   const response=await fetch('/api/v1/rd/reports/order-bom/maintenance/template',{method:'POST',headers:{Authorization:`Bearer ${localStorage.getItem('accessToken')}`,'Content-Type':'application/json'},body:JSON.stringify({fieldKey,selectedIds:[allocationId]})});
   let message:string|null=null;if(!response.ok){try{const body=await response.json();message=typeof body.message==='string'?body.message:null;}catch{message='Non-JSON error response';}}
   return {fieldKey,status:response.status,message};
  })),result.rows[0].id);
  const evidence={templateControlsVisible:false,importButtonVisible:await page.getByRole('button',{name:'导入',exact:true}).count()>0,permissionState,toolbarLabels,permissionProbes:probes,dateWrites,confirmWrites};
  mkdirSync(evidenceDir,{recursive:true,mode:0o700});writeFileSync(resolve(evidenceDir,'template-permissions.json'),JSON.stringify(evidence,null,2),{mode:0o600});console.log(JSON.stringify(evidence));return;
 }
 if(pmcTemplateAvailable){
  expect(await pmcButton.isEnabled()).toBe(true);
  const pmcDownloadPromise=page.waitForEvent('download',{timeout:20000}).catch(()=>null),pmcResponsePromise=page.waitForResponse(r=>r.url().includes('maintenance/template')&&r.request().method()==='POST',{timeout:20000}).catch(()=>null);
  await pmcButton.click();const pmcResponse=await pmcResponsePromise,pmcDownload=await pmcDownloadPromise;
  if(!pmcResponse)throw new Error(JSON.stringify({pmcTemplateRequestObserved:false,buttonEnabled:await pmcButton.isEnabled(),visibleErrors:await page.locator('.ant-message-notice').allInnerTexts()}));
  expect(pmcResponse.ok(),'PMC template download status').toBe(true);if(!pmcDownload)throw new Error('PMC template response succeeded without a browser download event');
  expect(pmcDownload.suggestedFilename()).toBe('pmc-order-bom-date-update-template.xlsx');
  const pmcPath=await pmcDownload.path();expect(pmcPath).not.toBeNull();const pmcBook=new ExcelJS.Workbook();await pmcBook.xlsx.readFile(pmcPath!);
  const pmcHeaders=(pmcBook.worksheets[0]!.getRow(1).values as unknown[]).slice(1) as string[];expect(pmcHeaders.slice(-2)).toEqual(['记录ID','版本']);expect(pmcHeaders).toContain('生管要求日期');expect(pmcHeaders).not.toContain('研发预计日期');
  const pmcDateColumn=pmcHeaders.indexOf('生管要求日期')+1;expect(pmcDateColumn).toBeGreaterThan(0);pmcBook.worksheets[0]!.getCell(2,pmcDateColumn).value=new Date(Date.UTC(2027,0,31));
  const pmcEdited=Buffer.from(await pmcBook.xlsx.writeBuffer());mkdirSync(evidenceDir,{recursive:true,mode:0o700});writeFileSync(resolve(evidenceDir,'pmc-edited-preview.xlsx'),pmcEdited,{mode:0o600});
  const pmcUpload=page.locator('input[type="file"]').last();await pmcUpload.setInputFiles({name:'pmc-template-preview.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:pmcEdited});
  const pmcPreview=page.getByRole('dialog',{name:'导入预览'});await expect(pmcPreview).toBeVisible();await expect(pmcPreview.getByText(/生管要求日期/).last()).toBeVisible();await pmcPreview.locator('.ant-modal-footer button').first().click();await expect(pmcPreview).not.toBeVisible();
 }
 expect(rdTemplateAvailable).toBe(true);expect(await rdButton.isEnabled()).toBe(true);
 const rdDownloadPromise=page.waitForEvent('download',{timeout:20000}).catch(()=>null),rdResponsePromise=page.waitForResponse(r=>r.url().includes('maintenance/template')&&r.request().method()==='POST',{timeout:20000}).catch(()=>null);
 await rdButton.click();const rdResponse=await rdResponsePromise,download=await rdDownloadPromise;
 if(!rdResponse)throw new Error(JSON.stringify({rdTemplateRequestObserved:false,buttonEnabled:await rdButton.isEnabled(),visibleErrors:await page.locator('.ant-message-notice').allInnerTexts()}));
 expect(rdResponse.ok(),'RD template download status').toBe(true);if(!download)throw new Error('RD template response succeeded without a browser download event');
 expect(download.suggestedFilename()).toBe('rd-order-bom-date-update-template.xlsx');
 const downloadPath=await download.path();expect(downloadPath).not.toBeNull();
 const book=new ExcelJS.Workbook();await book.xlsx.readFile(downloadPath!);const sheet=book.worksheets[0]!;
 const headers=sheet.getRow(1).values as unknown[];expect(headers.slice(-2)).toEqual(['记录ID','版本']);expect(headers).toContain('研发预计日期');expect(headers).not.toContain('生管要求日期');expect(sheet.rowCount).toBe(2);
 const allocationId=String(sheet.getCell(2,headers.indexOf('记录ID')).text),version=Number(sheet.getCell(2,headers.indexOf('版本')).text);
 expect(allocationId).toMatch(/^[0-9a-f-]{36}$/i);expect(version).toBeGreaterThan(0);
 const before=await readAuthenticated(page,`/api/v1/rd/reports/order-bom/${encodeURIComponent(allocationId)}/rd-expected-date`);
 const rdDateColumn=headers.indexOf('研发预计日期');expect(rdDateColumn).toBeGreaterThan(0);sheet.getCell(2,rdDateColumn).value=new Date(Date.UTC(2027,0,31));
 const rdEdited=Buffer.from(await book.xlsx.writeBuffer());mkdirSync(evidenceDir,{recursive:true,mode:0o700});writeFileSync(resolve(evidenceDir,'rd-edited-preview.xlsx'),rdEdited,{mode:0o600});
 const fileInput=page.locator('input[type="file"]').last();await fileInput.setInputFiles({name:'selected-row-update.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:rdEdited});
 const preview=page.getByRole('dialog',{name:'导入预览'});await expect(preview).toBeVisible();await expect(preview.getByText(/上传记录数\s*1，成功匹配\s*1/)).toBeVisible();await expect(preview.getByText(/研发预计日期/).last()).toBeVisible();
 await preview.locator('.ant-modal-footer button').first().click();await expect(preview).not.toBeVisible();
 const after=await readAuthenticated(page,`/api/v1/rd/reports/order-bom/${encodeURIComponent(allocationId)}/rd-expected-date`);
 expect(after).toMatchObject({allocationId,rdExpectedDate:before.rdExpectedDate,version:before.version});expect(dateWrites).toBe(0);expect(confirmWrites).toBe(0);
 const evidence={selectedTemplateRows:1,pmcTemplateAvailable,pmcExcelDateEdited:pmcTemplateAvailable?'2027-01-31':null,pmcUploadPreviewOpened:pmcTemplateAvailable,pmcPreviewFieldLabel:pmcTemplateAvailable?'生管要求日期':null,rdTemplateDownloaded:true,rdExcelDateEdited:'2027-01-31',rdUploadPreviewOpened:true,validIdentityMetadata:true,previewFieldLabel:'研发预计日期',cancelPreservedDate:true,dateWrites,confirmWrites};
 mkdirSync(evidenceDir,{recursive:true,mode:0o700});writeFileSync(resolve(evidenceDir,'bulk-template-preview.json'),JSON.stringify(evidence,null,2),{mode:0o600});console.log(JSON.stringify(evidence));
});

test('production summary downloads retain numeric percentage cells and source-status display preferences',async({page})=>{
 test.skip(!password||!username,'Requires runtime administrator credentials loaded from the project environment');test.setTimeout(120000);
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

test('production detail presets share layout/editing and export their inbound-completion scope',async({page})=>{
 test.skip(!password||!username,'Requires runtime administrator credentials loaded from the project environment');test.setTimeout(240000);
 let pageErrors=0,dateWrites=0;page.on('pageerror',()=>pageErrors++);page.on('request',r=>{if(r.url().includes('/rd-expected-date')&&r.method()!=='GET')dateWrites++;});
 await login(page);await page.goto('/rd/bom-report');
 await expect(page.getByRole('radio',{name:'全部',exact:true})).toBeChecked();
 const prefPath='/api/v1/auth/preferences/table-config',prefQuery='?resource=rd-order-bom-report&viewKey=rd-bom-detail&configType=DISPLAY';
 await expect(page.getByRole('button',{name:/字段显示/})).toBeEnabled();
 const original=await readAuthenticated(page,prefPath+prefQuery);
 const readRows=async(preset:string)=>{const params=new URLSearchParams({resource:'rd-order-bom-report',context:JSON.stringify({view:'detail',detailView:preset}),page:'1',pageSize:'1000'});const rows:Record<string,unknown>[]=[];let total=0;for(let n=1;;n++){params.set('page',String(n));const r=await readAuthenticated(page,`/api/v1/table-filters/rows?${params}`);total=r.total;rows.push(...r.rows);if(rows.length>=total)break;}return {total,rows};};
 const results:Record<string,{total:number;rows:Record<string,unknown>[]}>= {};
 const exported=[];
 try{
  for(const [label,preset] of [['全部','all'],['已完成','completed'],['在手','in-hand']] as const){
   await page.getByRole('radio',{name:label,exact:true}).locator('..').click();
   await expect(page.locator('.rd-bom-report-table')).toBeVisible();
   const data=await readRows(preset);results[preset]=data;
   expect(data.rows.every(row=>typeof row.canEditExpectedDate==='boolean')).toBe(true);
   const edit=page.getByRole('button',{name:'编辑',exact:true});
   if(data.total){await expect(page.locator('.ant-table tbody tr.ant-table-row').first()).toBeVisible();await expect(edit.first()).toBeVisible();const latest=page.waitForResponse(r=>r.url().includes('/rd-expected-date')&&r.request().method()==='GET');await edit.first().click();const detail=await (await latest).json();const modal=page.getByRole('dialog',{name:'编辑研发预计日期'});await expect(modal).toBeVisible();await expect(modal.getByLabel('研发预计日期',{exact:true})).toHaveValue(detail.rdExpectedDate??'');await modal.getByRole('button',{name:/取\s*消/}).click();await expect(modal).not.toBeVisible();}
   const dl=page.waitForEvent('download'),res=page.waitForResponse(r=>r.url().includes('/table-exports/rd-order-bom-report'));
   await page.getByRole('button',{name:/导出当前视图/}).click();expect((await res).status()).toBe(200);
   const file=resolve(evidenceDir,`detail-${preset}.xlsx`);mkdirSync(evidenceDir,{recursive:true,mode:0o700});await (await dl).saveAs(file);chmodSync(file,0o600);const book=new ExcelJS.Workbook();await book.xlsx.load(readFileSync(file));const sheet=book.worksheets[0],head=sheet.getRow(1).values as unknown[];
   expect(sheet.rowCount-1).toBe(data.total);expect(head.indexOf('BOM状态')).toBeGreaterThan(0);
   expect(head.includes('canEditExpectedDate')).toBe(false);exported.push({preset,rows:sheet.rowCount-1,scopeMatchesCurrentView:true});
  }
  expect(results.all.total).toBe(results.completed.total+results['in-hand'].total);
  const done=new Set(results.completed.rows.map(row=>row.id));expect(results['in-hand'].rows.some(row=>done.has(row.id))).toBe(false);
  // Change only the authorized user's DISPLAY layout; never change order dates.
  const resizer=page.getByTestId('kdos-column-resizer-orderNumber');await resizer.scrollIntoViewIfNeeded();const box=await resizer.boundingBox();expect(Boolean(box)).toBe(true);const beforeWidth=Number(await page.locator('th[data-kdos-column-key="orderNumber"]').getAttribute('data-kdos-column-width'));await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);await page.mouse.down();await page.mouse.move(box!.x+box!.width/2+31,box!.y+box!.height/2,{steps:5});await page.mouse.up();
  await page.getByRole('button',{name:/字段显示/}).click();const drawer=page.getByRole('dialog',{name:'字段显示与个人视图'});const up=drawer.getByRole('button',{name:'订单号上移',exact:true});if(await up.isEnabled())await up.click();else await drawer.getByRole('button',{name:'订单号下移',exact:true}).click();const itemName=drawer.getByRole('checkbox',{name:'品名',exact:true}),wasVisible=await itemName.isChecked();await itemName.setChecked(!wasVisible);
  const saved=page.waitForResponse(r=>r.url().endsWith(prefPath)&&r.request().method()==='PUT');await drawer.getByRole('button',{name:'保存我的设置',exact:true}).click();expect((await saved).status()).toBe(200);await page.keyboard.press('Escape');
  const changed=await readAuthenticated(page,prefPath+prefQuery);expect(Boolean(changed.config.visibleFieldKeys.includes('itemName'))).toBe(!wasVisible);expect(changed.config.columnWidths.orderNumber).toBeGreaterThan(beforeWidth);
  for(const label of ['全部','已完成','在手']){await page.getByRole('radio',{name:label,exact:true}).locator('..').click();await expect(page.locator('th[data-kdos-column-key="itemName"]')).toHaveCount(wasVisible?0:1);await expect(page.locator('th[data-kdos-column-key="orderNumber"]')).toHaveAttribute('data-kdos-column-width',String(changed.config.columnWidths.orderNumber));const visibleOrder=await page.locator('th[data-kdos-column-key]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-kdos-column-key')).filter(key=>key&&!key.startsWith('__')));expect(JSON.stringify(visibleOrder)).toBe(JSON.stringify(changed.config.orderedFieldKeys.filter((key:string)=>changed.config.visibleFieldKeys.includes(key))));const config=await readAuthenticated(page,prefPath+prefQuery);expect(JSON.stringify(config.config)).toBe(JSON.stringify(changed.config));}
  expect(dateWrites).toBe(0);expect(pageErrors).toBe(0);
  const evidence={counts:{all:results.all.total,completed:results.completed.total,inHand:results['in-hand'].total},countIdentity:true,disjoint:true,inboundPresetScopeVerified:true,sharedResource:'rd-order-bom-report',sharedPreference:'rd-bom-detail',layoutShared:true,widthShared:true,orderShared:true,editDialogsOpened:true,dateWrites,pageErrors,exported};
  writeFileSync(resolve(evidenceDir,'multiview.json'),JSON.stringify(evidence,null,2),{mode:0o600});console.log(JSON.stringify(evidence));
 }finally{
  const restored=await page.evaluate(async({path,config})=>{const r=await fetch(path,{method:'PUT',headers:{Authorization:`Bearer ${localStorage.getItem('accessToken')}`,'Content-Type':'application/json'},body:JSON.stringify({resource:'rd-order-bom-report',viewKey:'rd-bom-detail',configType:'DISPLAY',config})});return r.status;},{path:prefPath,config:original.config??null});expect(restored).toBe(200);
  const actual=await readAuthenticated(page,prefPath+prefQuery);expect(JSON.stringify(actual.config)).toBe(JSON.stringify(original.config??null));
 }
});
