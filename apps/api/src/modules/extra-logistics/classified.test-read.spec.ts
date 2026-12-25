import {classifiedReadFilter} from './classified.test-read';
import {ClassifiedApplication} from './classified.application';
import {classifiedDetail} from './classified.query';
const id=(i:number)=>'018f0000-0000-7000-8000-'+String(i).padStart(12,'0');
const viewer:any={tenantId:'A',userId:id(1),permissions:[],moduleAdminCodes:['abnormal-expense']};
const grant={tenantId:'A',userId:id(1),batchId:id(2),rootIds:[id(3),id(4)]};
const key='KDOS_ABNORMAL_TEST_READ_GRANT';
const normal='record.test_batch_id IS NULL';
describe('test receipt read scope',()=>{
  let prev:string|undefined;
  beforeEach(()=>{prev=process.env[key];process.env[key]=JSON.stringify(grant);});
  afterEach(()=>{if(prev===undefined)delete process.env[key];else process.env[key]=prev;});
  it('binds tenant actor to an exact batch and root list, not a role or a name',()=>{
    const params:unknown[]=['A',id(1)];
    expect(classifiedReadFilter(viewer,params)).toBe('('+normal+' OR (record.test_batch_id=$3::uuid AND record.id=ANY($4::uuid[])))');
    expect(params.slice(2)).toEqual([grant.batchId,grant.rootIds]);
  });
  it.each([{tenantId:'other'},{userId:id(8)},{userId:null},{moduleAdminCodes:[]},{moduleAdminCodes:['planning']}])('fails closed for %j',change=>{
    const params:unknown[]=[];
    expect(classifiedReadFilter({...viewer,...change},params)).toBe(normal);
    expect(params).toHaveLength(0);
  });
  it.each(['','{','{}','null','[]',JSON.stringify({...grant,rootIds:[]}),JSON.stringify({...grant,rootIds:['*']}),JSON.stringify({...grant,unknown:true})])('invalid config %s',value=>{
    process.env[key]=value;expect(classifiedReadFilter(viewer,[])).toBe(normal);
  });
  it('does not grant export or change the authorised test operator',()=>{
    expect(classifiedReadFilter(viewer,[],true)).toBe(normal);
    expect(classifiedReadFilter({...viewer,abnormalExpenseTestMode:true},[])).toBe('true');
  });
  it.each(['ACTIVE','ARCHIVED','RETURNED'])('is read only even as module admin and task owner for %s',async status=>{
    const rows=[[{test_batch_id:id(2),status,readable:true,initiator_id:id(1),revision:1}],
      [{id:id(6),kind:'DEPARTMENT',status:'PENDING',payload:{},assignee_id:id(1)}],[],[]];
    const basics:any={transaction:(_a:unknown,cb:(manager:unknown)=>unknown)=>cb({query:async()=>rows.shift()})};
    const record=await classifiedDetail(basics,id(3),viewer);
    expect(record.canManage).toBe(false);expect(record.canRevise).toBe(false);
    expect(record.tasks[0].action).toBeNull();
  });
  it.each(['WITHDRAW','VOID','REJUDGE'])('rejects %s in the command handler',async action=>{
    const query=jest.fn(async()=>[{test_batch_id:id(2),status:'ARCHIVED',version:1}]);
    const app=new ClassifiedApplication({transaction:(_a:any,cb:(manager:unknown)=>unknown)=>cb({query}),receiptIn:(_m:any,_a:any,_k:any,_b:any,fn:()=>unknown)=>fn()} as any,{} as any,{} as any,{} as any);
    await expect(app.lifecycle(id(3),{action,reason:'test read only',expectedVersion:1},'key',viewer)).rejects.toThrow('测试单仅限测试操作员管理');
    expect(query).toHaveBeenCalledTimes(1);
  });
});
