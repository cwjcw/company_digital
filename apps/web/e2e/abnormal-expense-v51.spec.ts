import { expect,test,type Page } from '@playwright/test';
// Real SPA and forms, synthetic Query projections only; no production writes.
test.use({trace:'off',screenshot:'off',video:'off',actionTimeout:10000});
const primary='019b0000-0000-7000-8000-000000000001',secondary='019b0000-0000-7000-8000-000000000002',person='019b0000-0000-7000-8000-000000000003',expense='019b0000-0000-7000-8000-000000000004',departmentRow='019b0000-0000-7000-8000-000000000005',personRow='019b0000-0000-7000-8000-000000000006',task='019b0000-0000-7000-8000-000000000007',copy='019b0000-0000-7000-8000-000000000008';
const base='/abnormal-expense/extra-logistics',resource='extra-logistics-expenses';
const actor={sub:person,username:'fixture-reader',displayName:'合成人员',permissions:['*'],isSystemAdmin:true,moduleAdminCodes:[],mustChangePassword:false};
const options={users:[{id:person,name:'合成人员',username:'fixture-reader',position:'合成岗位',enabled:true,department_ids:[secondary]}],departments:[{id:primary,pathLabel:'合成一级部门',level:2,enabled:true,leader_user_ids:[person]},{id:secondary,pathLabel:'合成一级部门 / 合成二级部门',parent_id:primary,level:3,enabled:true,leader_user_ids:[]}],receivingDepartmentIds:[primary],initiator:{id:person,name:'合成人员',departmentIds:[secondary],defaultDepartmentId:secondary},subcategories:[],stages:[],severities:[]};
const detail={id:expense,version:7,document_no:'SYN-EXPENSE-001',description:'合成原始异常内容',actual_amount:'100.00',departments:[{id:departmentRow,primary_department_id:primary,secondary_department_id:secondary,leader_id:person}],personnel:[{id:personRow,department_row_id:departmentRow,user_id:person,position:'合成岗位',duties:'合成具体职责'}],stage_ids:[],item_codes:[],product_files:[],evidence_files:[],sop_files:[]};
async function fixture(page:Page,settings:{login?:boolean;special?:'task'|'copy'}={}){
  const user=settings.special?{...actor,permissions:[],isSystemAdmin:false}:actor;
  const batches:any[]=[],drills:any[]=[],mainReads:string[]=[],specialReads:string[]=[],writes:string[]=[];
  if(!settings.login)await page.addInitScript(u=>{localStorage.setItem('accessToken','synthetic-fixture');localStorage.setItem('sessionUser',JSON.stringify(u));},user);
  await page.route('**/api/v1/**',async route=>{
    const call=route.request(),url=new URL(call.url()),path=url.pathname.replace('/api/v1','');
    if(path==='/auth/login')return route.fulfill({json:{accessToken:'synthetic-fixture',refreshToken:'synthetic-refresh',user}});
    if(path==='/auth/me')return route.fulfill({json:user});
    if(path==='/auth/preferences/table-config')return route.fulfill({json:{config:null}});
    if(path===base+'/options')return route.fulfill({json:options});
    if(path===base+'/'+expense){mainReads.push(path);return route.fulfill({json:detail});}
    if(path===base+'/'+expense+'/ai-result')return route.fulfill({json:{feedback:{state:'PENDING',message:'合成尚无判责结果'},record:null}});
    if(path===`/abnormal-expense/approval-tasks/${task}`){specialReads.push(path);return route.fulfill({json:{id:task,expenseId:expense,expenseVersion:7,version:3,content_version:2,status:'PENDING',stage_key:'DEPARTMENT',description:'合成人工审批原始快照',canUpdate:false,editableFields:[],departments:[],personnel:[],responsibility_decisions:[],approval_history:[]}});}
    if(path===`${base}/archive-copies/${copy}`){specialReads.push(path);return route.fulfill({json:{id:copy,expenseId:expense,document_no:'SYN-FROZEN-001',description:'合成正式归档快照',archive_valid:true,departments:[],personnel:[],approval_history:[]}});}
    if(path==='/abnormal-responsibility-history/batch'){
      const input=call.postDataJSON();batches.push(input);return route.fulfill({json:{categoryCode:'EXTRA_LOGISTICS',queriedAt:'2026-12-08T08:00:00Z',excludedDocumentId:expense,readableMetrics:{total:true,category:true},coverage:{status:'COMPLETE',note:'合成完整覆盖'},subjects:input.subjects.map((subject:any)=>{const offset=subject.type==='PRIMARY_DEPARTMENT'?0:subject.type==='SECONDARY_DEPARTMENT'?1:2;return {...subject,totalResponsibilityCount:11+offset,categoryResponsibilityCount:3+offset,verifiedTotalCount:11+offset,verifiedCategoryCount:3+offset,canDrillTotal:true,canDrillCategory:true};})}});
    }
    if(path==='/table-filters/rows'){
      const code=url.searchParams.get('resource');
      if(code===resource)return route.fulfill({json:{rows:[{id:expense,version:1,document_no:'SYN-EXPENSE-001',canUpdate:true}],total:1,page:1,pageSize:100}});
      if(code==='abnormal-responsibility-history-details'){
        const context=JSON.parse(url.searchParams.get('context')??'{}');drills.push(context);const count=context.categoryCode?3:11;
        return route.fulfill({json:{rows:Array.from({length:count},(_,index)=>({id:`synthetic-history-${index}`,document_no:`SYN-HIST-${context.categoryCode?'C':'T'}${String(index+1).padStart(2,'0')}`,category_name:context.categoryCode||index<3?'额外运杂费':'粉末报废',reason:'合成已确认的具体责任事实',bearing_amount:'0.00'})),total:count,page:1,pageSize:100}});
      }
      return route.fulfill({json:{rows:[],total:0,page:1,pageSize:100}});
    }
    if(call.method()!=='GET'){writes.push(path);return route.abort();}
    return route.fulfill({json:[]});
  });
  return {batches,drills,mainReads,specialReads,writes};
}
async function login(page:Page){await page.getByLabel('用户名',{exact:true}).fill('fixture-reader');await page.getByLabel('密码',{exact:true}).fill('synthetic-fixture-password');await page.getByRole('button',{name:/^登\s*录$/}).click();}

test('six independent metric cells share one batch and total/category numbers drill into their exact distinct scopes',async({page})=>{
  const f=await fixture(page);await page.goto(base);await page.locator(`section[data-resource="${resource}"]`).getByText('SYN-EXPENSE-001',{exact:true}).dblclick();const form=page.getByRole('dialog',{name:'查看额外运杂费',exact:true});
  await expect(form.getByText('合成原始异常内容',{exact:true})).toBeVisible();await expect(form.getByRole('button',{name:'查看历史责任总次数明细'})).toHaveCount(3);await expect(form.getByRole('button',{name:'查看该类责任次数明细'})).toHaveCount(3);
  for(const value of ['11','12','13','3','4','5'])await expect(form.getByText(value,{exact:true})).toHaveCount(1);
  expect(f.batches).toHaveLength(1);expect(f.batches[0]).toMatchObject({categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:expense});expect(f.batches[0].subjects).toHaveLength(3);expect(f.batches[0]).not.toHaveProperty('subcategory_id');
  await form.getByRole('button',{name:'查看该类责任次数明细'}).first().click();const category=page.getByRole('dialog',{name:'该类责任历史明细',exact:true});await expect(category.getByText('SYN-HIST-C03',{exact:true})).toBeVisible();expect(f.drills.at(-1)).toMatchObject({subjectType:'PRIMARY_DEPARTMENT',subjectId:primary,categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:expense});
  await category.getByRole('button',{name:/^关\s*闭$/}).click();await form.getByRole('button',{name:'查看历史责任总次数明细'}).first().click();const total=page.getByRole('dialog',{name:'全部责任历史明细',exact:true});await expect(total.getByText('SYN-HIST-T04',{exact:true})).toBeVisible();expect(f.drills.at(-1)).toMatchObject({subjectType:'PRIMARY_DEPARTMENT',subjectId:primary,excludedDocumentId:expense});expect(f.drills.at(-1)).not.toHaveProperty('categoryCode');expect(f.batches).toHaveLength(1);expect(f.writes).toEqual([]);
});
test('an original-document notification survives login and opens a fresh readonly source record',async({page})=>{
  const f=await fixture(page,{login:true}),target=base+'/'+expense;await page.goto(target);await login(page);await expect(page).toHaveURL(new RegExp(target+'$'));await expect(page.getByRole('dialog',{name:'查看额外运杂费',exact:true}).getByText('合成原始异常内容',{exact:true})).toBeVisible();expect(f.mainReads).toHaveLength(1);expect(f.writes).toEqual([]);
});
for(const special of ['task','copy'] as const)test(`a ${special} notification survives login and uses only its assigned frozen projection`,async({page})=>{
  const f=await fixture(page,{login:true,special}),target=`${base}/${expense}?${special}=${special==='task'?task:copy}`;await page.goto(target);await login(page);await expect(page).toHaveURL(url=>url.pathname===base+'/'+expense&&url.searchParams.get(special)===(special==='task'?task:copy));
  const dialog=page.getByRole('dialog',{name:special==='task'?'额外运杂费人工审批':'查看额外运杂费归档抄送',exact:true});await expect(dialog.getByText(special==='task'?'合成人工审批原始快照':'合成正式归档快照',{exact:true})).toBeVisible();expect(f.specialReads).toHaveLength(1);expect(f.mainReads).toEqual([]);expect(f.writes).toEqual([]);await expect(dialog.getByRole('button',{name:/保存|确认当前版本并通过|退回发起人/})).toHaveCount(0);
});
