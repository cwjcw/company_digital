import { ForbiddenException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { historyInput, ResponsibilityHistoryQuery, responsibilityMatchSql } from './responsibility-history.query';
import { HISTORY, HISTORY_DETAILS, historyCan, historyField, historyScope } from './responsibility-history.policy';
const actor={tenantId:'SYNTHETIC',userId:randomUUID(),permissions:['*'],isSystemAdmin:true};
describe('responsibility history input and authorization',()=>{
  it('requires stable major-category codes and unique typed identities',()=>{
    const id=randomUUID();expect(historyInput({categoryCode:'EXTRA_LOGISTICS',subjects:[{type:'PERSONNEL',id},{type:'PERSONNEL',id}]}).subjects).toHaveLength(1);
    for(const input of [{categoryCode:'额外运杂费',subjects:[]},{categoryCode:'EXTRA_LOGISTICS',subCategory:'交付原因',subjects:[]},{categoryCode:'EXTRA_LOGISTICS',subjects:[{type:'PERSONNEL',id:'姓名'}]},{categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:'display-number',subjects:[]}])expect(()=>historyInput(input)).toThrow();
  });
  it('does not grant history read from create permission or another module administrator',async()=>{
    const query=new ResponsibilityHistoryQuery({transaction:jest.fn()} as never);
    for(const permissions of [[],['extra-logistics-expenses:*:create']])await expect(query.batch({categoryCode:'EXTRA_LOGISTICS',subjects:[]},{...actor,isSystemAdmin:false,permissions,moduleAdminCodes:['workflow','planning']})).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('requires the two separate count fields and subject identity fields',async()=>{
    const query=new ResponsibilityHistoryQuery({transaction:jest.fn()} as never);
    await expect(query.batch({categoryCode:'EXTRA_LOGISTICS',subjects:[]},{...actor,isSystemAdmin:false,permissions:[`${HISTORY}:*:read`,`${HISTORY}:total_responsibility_count:read`]})).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('uses only explicit current-resource scopes, with no planning-admin bypass',()=>{
    expect(historyScope({...actor,isSystemAdmin:false,permissions:[],moduleAdminCodes:['planning']},HISTORY,[])).toContain('1=0');
    expect(historyScope(actor,HISTORY,[])).toContain("record.test_batch_id IS NULL");
    expect(historyScope({...actor,isSystemAdmin:false,permissions:[],tableDataScopes:[{resource:HISTORY_DETAILS,scope:'ALL'}]},HISTORY,[])).toContain('1=0');
    expect(responsibilityMatchSql()).not.toContain('bearing_amount');
  });
  it('grants only server-verified abnormal-expense test mode access to formal history and still excludes test-batch rows',()=>{
    const testActor={...actor,isSystemAdmin:false,permissions:[],moduleAdminCodes:[],abnormalExpenseTestMode:true};
    expect(historyCan(testActor,HISTORY)).toBe(true);
    expect(historyField(testActor,HISTORY,'total_responsibility_count')).toBe(true);
    expect(historyCan({...testActor,abnormalExpenseTestMode:false},HISTORY)).toBe(false);
    expect(historyScope(testActor,HISTORY,[])).toContain("record.test_batch_id IS NULL");
  });
});
