import { expect, test, type Page } from '@playwright/test';
// V5.1 formally retires old entry/approval UI. Exercise retained history in the
// real SPA/shared table; all business HTTP is synthetic and intercepted.
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:10000});
const admin='019a0000-0000-7000-8000-000000000001',department='019a0000-0000-7000-8000-000000000002',category='019a0000-0000-7000-8000-000000000003',attachment='019a0000-0000-7000-8000-000000000004',id='019a0000-0000-7000-8000-000000000099';
const request='abnormal-responsibility-requests',judgment='abnormal-responsibility-judgments';
const user={sub:admin,username:'fixture-admin',displayName:'合成管理员',permissions:['*'],isSystemAdmin:true,moduleAdminCodes:[],mustChangePassword:false};
const options={users:[{id:admin,name:'合成历史人员',username:'fixture-admin',enabled:true}],departments:[{id:department,name:'合成事业部',pathLabel:'合成事业部'}],categories:[{id:category,category_name:'合成品质'}],severities:[],expenseCategories:[],bearingRules:[{id:'current-rule',rule_name:'当前新规则'}]};
const main={id,version:4,abnormal_no:'SYN-LEGACY-REQUEST',customer_code:'合成客户',major_category:'粉末报废',sub_categories:['回收粉'],order_no:'SYN-ORDER',item_codes:['SYN-ITEM'],division_id:department,initiator_id:admin,abnormal_description:'合成保留旧事项，尚未核实',confirmed_amount:'123.45',estimated_amount:'120.00',powder_period:'2026-11',monthly_powder_kg:'1000.00',monthly_output_area:'4500.00',powder_coverage_rate:'4.50',detail_attachment:[{id:attachment,name:'合成原附件.txt'}],responsibility_judgments:[],other_attachments:[]};
const decision={id,version:4,judgment_no:'SYN-LEGACY-JUDGMENT',category_id:category,judgment_department_id:department,judge_user_id:admin,judgment_status:'PENDING',bearing_rule_id:'current-rule',bearing_rule_snapshot:{rule_name:'原审核规则',policy_reference:'原审核制度第七条',version:2},company_bearing_amount:'17.23',personnel_bearing_amount:'0.00',responsibility_allocations:[{id:'legacy-line',responsible_user_id:admin,responsibility_ratio:'100.0',adjusted_ratio:'100.0',responsibility_amount:'0.00',adjusted_amount:'0.00'}],judgment_evidence:[],request_context:main,abnormal_request_link:`/workflow/abnormal-cost/requests/${id}`};
async function fixture(page:Page,settings:{kind?:string;authenticated?:boolean;denied?:boolean;limited?:boolean}={}){
  const kind=settings.kind??'judgments',resource=kind==='requests'?request:kind==='categories'?'abnormal-categories':judgment;
  const actor=settings.limited?{...user,isSystemAdmin:false,permissions:[`${judgment}:*:read`,`${judgment}:judgment_no:read`,`${judgment}:judgment_status:read`,`${judgment}:responsibility_allocations:read`]}:user;
  const writes:string[]=[],reads:string[]=[];
  if(settings.authenticated!==false)await page.addInitScript(u=>{localStorage.setItem('accessToken','synthetic-fixture');localStorage.setItem('sessionUser',JSON.stringify(u));},actor);
  await page.route('**/api/v1/**',async route=>{
    const call=route.request(),url=new URL(call.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/auth/login')return route.fulfill({json:{accessToken:'synthetic-fixture',refreshToken:'synthetic-refresh',user:actor}});
    if(path==='/auth/me')return route.fulfill({json:actor});
    if(path==='/abnormal-cost/options')return route.fulfill({json:options});
    if(path==='/auth/preferences/table-config')return route.fulfill({json:{config:null}});
    if(path==='/table-filters/rows')return route.fulfill({json:{rows:[kind==='requests'?{...main,confirmed_amount:'10.00'}:kind==='categories'?{id,version:1,category_name:'合成旧类别'}:{...decision,company_bearing_amount:'999.99'}],total:1,page:1,pageSize:100}});
    if(path===`/abnormal-cost/resources/${resource}/${id}/attachments/${attachment}`)return route.fulfill({body:'legacy-original-file',headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="legacy-original.txt"'}});
    if(path===`/abnormal-cost/resources/${resource}/${id}`){reads.push(path);return settings.denied?route.fulfill({status:403,json:{message:'合成历史范围已收紧'}}):route.fulfill({json:kind==='requests'?main:kind==='categories'?{id,version:4,category_name:'合成旧类别',remark:'只读旧备注'}:decision});}
    if(call.method()!=='GET'){if(path.startsWith('/abnormal-cost/'))writes.push(path);return route.abort();}
    return route.fulfill({json:[]});
  });
  return {resource,writes,reads};
}
async function open(page:Page,resource:string){await page.locator(`section[data-resource="${resource}"]`).getByRole('button',{name:/^查\s*看$/}).first().click();return page.getByRole('dialog',{name:'查看旧版历史记录',exact:true});}

test('retained judgment reads original parent, unresolved state and frozen policy without recalculating money or signing',async({page})=>{
  const f=await fixture(page);await page.goto('/workflow/abnormal-cost/judgments');const dialog=await open(page,f.resource);
  await expect(dialog.getByText('SYN-LEGACY-REQUEST',{exact:true})).toBeVisible();await expect(dialog.getByText('原审核规则',{exact:true})).toBeVisible();await expect(dialog.getByText('原审核制度第七条',{exact:true})).toBeVisible();await expect(dialog.getByText('17.23',{exact:true})).toBeVisible();await expect(dialog.getByText('原状态：待判定（历史事项尚未核实）',{exact:true})).toBeVisible();
  await expect(dialog.getByText('999.99',{exact:true})).toHaveCount(0);await expect(dialog.getByRole('button',{name:/保存|完成|编辑|上传/})).toHaveCount(0);expect(f.reads).toHaveLength(1);expect(f.writes).toEqual([]);
});
test('retained powder values and attachments stay readonly with original exact money',async({page})=>{
  const f=await fixture(page,{kind:'requests'});await page.goto('/workflow/abnormal-cost/requests');const dialog=await open(page,f.resource);
  await expect(dialog.getByText('2026-11',{exact:true})).toBeVisible();await expect(dialog.getByText('4.50',{exact:true})).toBeVisible();await expect(dialog.getByText('123.45',{exact:true})).toBeVisible();await expect(dialog.locator('input,textarea')).toHaveCount(0);
  const download=page.waitForEvent('download');await dialog.getByRole('button',{name:'合成原附件.txt',exact:true}).click();expect((await download).suggestedFilename()).toBe('合成原附件.txt');expect(f.writes).toEqual([]);
});
test('legacy URL uses the single new expense navigation and no old workflow tree',async({page})=>{
  await fixture(page);await page.goto('/workflow/abnormal-cost/judgments');await expect(page.locator('.ant-layout-sider').getByText('基础表格',{exact:true})).toBeVisible();await expect(page.locator('.ant-layout-sider').getByText('额外运杂费',{exact:true})).toBeVisible();await expect(page.locator('[data-menu-id*="workflow-abnormal"]')).toHaveCount(0);
});
test('history details adapt four/two/one columns and keep only the close bar available',async({page})=>{
  const f=await fixture(page,{kind:'requests'});await page.setViewportSize({width:1500,height:900});await page.goto('/workflow/abnormal-cost/requests');const dialog=await open(page,f.resource),grid=dialog.locator('.abnormal-request-info-grid').last();
  const columns=()=>grid.evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length);
  await expect.poll(columns).toBe(4);await page.setViewportSize({width:950,height:850});await expect.poll(columns).toBe(2);await page.setViewportSize({width:620,height:850});await expect.poll(columns).toBe(1);await expect(dialog.getByRole('button',{name:/^关\s*闭$/})).toBeVisible();
  const box=await dialog.boundingBox();expect(box).not.toBeNull();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(621);
  expect(await dialog.locator('.ant-modal-body').evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);expect(f.writes).toEqual([]);
  if(process.env.KDOS_ABNORMAL_V51_SCREENSHOTS)await page.screenshot({path:`${process.env.KDOS_ABNORMAL_V51_SCREENSHOTS}/legacy-history-mobile.png`});
});
test('fresh permission rejection leaves the historical form closed rather than showing a list cache',async({page})=>{
  const f=await fixture(page,{denied:true});await page.goto('/workflow/abnormal-cost/judgments');await page.locator(`section[data-resource="${f.resource}"]`).getByRole('button',{name:/^查\s*看$/}).first().click();await expect(page.getByText(/读取最新历史记录失败/)).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(0);expect(f.reads).toHaveLength(1);expect(f.writes).toEqual([]);
});
test('a retained notification target survives login and opens fresh authorized readonly details',async({page})=>{
  const f=await fixture(page,{authenticated:false}),target=`/workflow/abnormal-cost/judgments/${id}`;await page.goto(target);await page.getByLabel('用户名',{exact:true}).fill('fixture-admin');await page.getByLabel('密码',{exact:true}).fill('synthetic-fixture-password');await page.getByRole('button',{name:/^登\s*录$/}).click();await expect(page).toHaveURL(new RegExp(target+'$'));
  const dialog=page.getByRole('dialog',{name:'查看旧版历史记录',exact:true});await expect(dialog.getByText('SYN-LEGACY-JUDGMENT',{exact:true})).toBeVisible();await expect(dialog.getByRole('link',{name:'查看旧版异常信息'})).toHaveAttribute('href',`/workflow/abnormal-cost/requests/${id}`);expect(f.writes).toEqual([]);
});
test('retired categories have no create/edit/delete/template/import UI even for an administrator',async({page})=>{
  const f=await fixture(page,{kind:'categories'});await page.goto('/workflow/abnormal-cost/categories');await expect(page.getByRole('button',{name:/新增|编辑|删除|导入|模板/})).toHaveCount(0);const dialog=await open(page,f.resource);await expect(dialog.getByText('只读旧备注',{exact:true})).toBeVisible();await expect(dialog.locator('input,textarea')).toHaveCount(0);expect(f.writes).toEqual([]);
});
test('a scoped reader sees saved allocations but no denied nested amounts, parent details or export',async({page})=>{
  const f=await fixture(page,{limited:true});await page.goto('/workflow/abnormal-cost/judgments');const dialog=await open(page,f.resource);await expect(dialog.getByText('合成历史人员',{exact:true})).toBeVisible();await expect(dialog.getByRole('columnheader',{name:'责任金额',exact:true})).toHaveCount(0);await expect(dialog.getByText('17.23',{exact:true})).toHaveCount(0);await expect(dialog.getByText('合成客户',{exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:/导出/})).toHaveCount(0);expect(f.writes).toEqual([]);
});
