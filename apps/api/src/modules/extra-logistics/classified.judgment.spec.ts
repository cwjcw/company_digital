import { abnormalNatureRules,abnormalPersonnelReferences } from '@kdos/contracts';
import { AiCallError } from '../../integrations/ai/ai-model.client';
import { positions } from './classified.domain';
import { decodeClassified } from './classified.validation';
import { assessFlash,checkJudgment,reviewReasons } from './classified.judgment';
import { approvedCases,historyProjection } from './classified.casebook';
import type { ExpenseRow as Row } from './abnormal-expense.policy';

function sample(){
  const rules=abnormalPersonnelReferences.map(r=>({role_code:r.code,general_ratio:r.general,serious_ratio:r.serious,major_ratio:r.major,catastrophic_ratio:r.catastrophic}));
  const posts=positions('12000',rules,{DIRECT:['018f0000-0000-7000-8000-000000000001']},true);
  const task={number:'YCWL202612170010201',amount:'480.00',payload:{posts}};
  const evidence:Row={departmentCount:1,refs:['APPLICATION','SOURCE_0'],categories:['交期事故'],severity:'严重事故',posts,
    sources:[{id:'SOURCE_0',role:'PMC',rule:{policy_clause:'7.2.3'},localFact:'签收后延误改约，产生等待费',sopStatus:'有明确规则，执行存在偏差',sop:'收到信息后立即通知承运商'}],
    rules:{'abnormal-cost-bearing-rules':abnormalNatureRules.map(n=>({rule_code:n.code,policy_clause:n.clause,company_bearing_ratio:n.companyRatio,responsible_unit_ratio:n.responsibleUnitRatio}))}};
  const answer:Row={review:false,nature:'B',natureClause:'5',special:'NONE',repeat:false,basis:'本部门日常流程执行偏差',facts:'延误改约',sop:'已签收',skill:'YES',skillReason:'接受过相关培训',
    unknown:'无',history:'未知',evidence:['SOURCE_0'],findings:[{id:'SOURCE_0',role:'PMC',clause:'7.2.3',quote:'延误改约',cause:'延误导致等待'}],
    posts:posts.map(p=>({id:p.id,ratio:p.ratio,fact:'签收后延误改约',reason:'采用参考比例',clause:'8',evidence:['SOURCE_0']}))};
  const severe={...answer,nature:'A',severityProof:{source:'SOURCE_0',quote:'签收后延误改约',preventable:'已具备改约条件',bExcluded:'曾接收多次现场指令仍明确拒绝'}};
  const run=async(responses:Row[],validate=async()=>{})=>{
    const sent:Row[]=[];
    const result=await assessFlash(task,evidence,{complete:async(alias:string,system:string,input:Row)=>{
      sent.push({alias,system,input:structuredClone(input)});
      const content=responses.shift();
      if(content instanceof Error)throw content;
      return {content,modelId:'deepseek-flash',provider:'deepseek',inputTokens:11,outputTokens:7};
    }} as never,validate);
    return {...result,sent};
  };
  return {task,evidence,answer,severe,run};
}
describe('classified expense Flash review',()=>{
  function guided(){
    const fixture=sample(),e=fixture.evidence;
    e.guided=true;e.applicationMaterials={entries:[]};
    e.sources[0].materials={entries:[]};
    e.departmentMaterials={entries:[{key:'jobRef',value:'任务 #01'},{key:'ability',value:'是'},
      {key:'performance',value:'存在偏差'},{key:'causality',value:'可以'}]};
    return fixture;
  }
  it('always independently verifies the named proposal and conserves the pool',async()=>{
    const {answer,run}=guided(),r=await run([answer,answer]);
    expect(r.state).toBe('DONE');expect(r.sent).toHaveLength(2);expect(r.allocation!.company).toBe('336.00');
    expect(r.allocation!.finals.some(f=>f.userId&&Number(f.amount)>0)).toBe(true);
  });
  it('rejects assigning positive amounts to a named role with no recorded deviation',async()=>{
    const test=guided();
    test.evidence.jobChecks=[{role:'DIRECT',performance:'按要求完成',ability:'是',causality:'不能'}];
    expect((await test.run([test.answer,test.answer])).state).toBe('MANUAL');
  });
  it('requires the specific difference and denies attribution against contrary job evidence',async()=>{
    const a=guided(),b=guided();
    const mismatch=await a.run([a.answer,a.severe]);
    expect(mismatch.state).toBe('MANUAL');expect(mismatch.output.questions[0]).toContain('第 5 条');
    b.evidence.departmentMaterials.entries[1].value='否';
    expect((await b.run([b.answer,b.answer])).state).toBe('MANUAL');
  });
  it('does not resolve unverified staff with a generic verification checkbox',async()=>{
    const {evidence:e,run}=guided();
    e.departmentMaterials={entries:[{key:'vacancy',label:'岗位',value:'人员尚未确认'}],unresolved:true};
    e.supplement='补充材料';e.additionalMaterials={entries:[{key:'verified',value:'已补齐'}]};
    const result=await run([]);expect(result.state).toBe('MANUAL');expect(result.sent).toHaveLength(0);
  });
  it('blocks unresolved material, then sends the same supplement and scoped facts to both independent passes',async()=>{
    const {answer,run,evidence}=sample();
    evidence.applicationMaterials={entries:[{key:'multi',value:'是'}]};
    evidence.sources[0].materials={entries:[{key:'tlink',value:'晚于约定交付时间'}],unresolved:true};
    evidence.departmentMaterials={entries:[{key:'defence',value:'已向承运人预警'}]};
    const blocked=await run([]);
    expect(blocked.state).toBe('MANUAL');
    expect(blocked.sent).toHaveLength(0);
    evidence.supplement='已调取预警和签收记录';
    evidence.additionalMaterials={entries:[{key:'verified',value:'已补齐'},{key:'verifyRef',value:'签收回执第 2 行'}]};
    const done=await run([answer,answer]);
    expect(done.state).toBe('DONE');
    expect(done.sent).toHaveLength(2);
    expect(done.sent[0]!.input).toMatchObject(evidence);
    expect(done.sent[1]!.input).toEqual(done.sent[0]!.input);
    expect(done.sent.every(s=>s.system.includes('additionalMaterials'))).toBe(true);
    expect(done.output.assessment.reasons).toEqual(expect.arrayContaining(['多笔费用核对','人工补证']));
    evidence.sources[0].materials.compliance=true;
    expect((await run([])).state).toBe('MANUAL');
  });
  it('uses one pass for routine work and calculates the current department amount on the server',async()=>{
    const {answer,run}=sample();
    const r=await run([answer]);
    expect(r).toMatchObject({state:'DONE',allocation:{company:'336.00'},usage:{input:11,output:7}});
    expect(r.output.basis).toContain('GL-ZJ-02 第5条 B类，来源 PMC 7.2.3');
    expect(r.sent).toHaveLength(1);
  });
  it('requires an independent same-model pass on A with identical evidence, never the first verdict',async()=>{
    const {severe,run}=sample();
    const r=await run([severe,severe]);
    expect(r.state).toBe('DONE');expect(r.usage.input).toBe(22);
    expect(r.output.assessment.reasons).toEqual(['A 类责任']);
    expect(r.sent.map(s=>s.alias)).toEqual(['kdos-abnormal-judge','kdos-abnormal-judge']);
    expect(r.sent[0]!.input).toEqual(r.sent[1]!.input);
    expect(r.sent[0]!.system).not.toEqual(r.sent[1]!.system);
    expect(JSON.stringify(r.sent[1])).not.toContain(severe.severityProof.bExcluded);
  });
  it('flags each risk factor before any proposed result',()=>{
    const {answer,evidence}=sample();
    Object.assign(evidence,{departmentCount:2,categories:['品质','交期'],severity:'重大事故',casebook:[{}],supplement:'补充'});
    Object.assign(evidence.sources[0],{sopStatus:'未确认',adjustment:'管理偏差'});
    expect(reviewReasons(evidence,answer)).toEqual(['多部门','多来源','重大事故','制度依据待复核','调整分摊比例','有同类申诉改判','人工补证']);
  });
  it.each(['nature','skill','ratios'])('withholds allocation for disagreement on %s',async(field)=>{
    const {answer,evidence,run}=sample();
    evidence.departmentCount=2;
    const other=structuredClone(answer);
    if(field==='nature')other.nature='C';
    if(field==='skill')other.skill='NO';
    if(field==='ratios'){
      for(const p of other.posts)if(['DIRECT','TEAM_LEAD'].includes(p.id)){
        p.ratio=String(Number(p.ratio)+(p.id==='DIRECT'?1:-1));p.clause='8.1';
      }
    }
    const r=await run([answer,other]);
    expect(r.state).toBe('MANUAL');expect(r.allocation).toBeUndefined();
    expect(r.output.assessment.differences.length).toBeGreaterThan(0);
    expect(r.output.nature).toBeUndefined();
  });
  it.each(['wrongRole','wrongClause','otherFact','fakeEvidence','missingSource','duplicate','extraAmount','wrongNatureClause','changedPost'])('rejects %s and caps malformed responses',async(type)=>{
    const {answer,run}=sample();
    if(type==='wrongRole')answer.findings[0].role='PRODUCTION';
    if(type==='wrongClause')answer.findings[0].clause='7.2.2';
    if(type==='otherFact')answer.findings[0].quote='首件检查遗漏';
    if(type==='fakeEvidence')answer.posts[0].evidence=['SOURCE_8'];
    if(type==='missingSource')answer.evidence=['APPLICATION'];
    if(type==='duplicate')answer.posts[0]=answer.posts[1];
    if(type==='extraAmount')answer.amount='480';
    if(type==='wrongNatureClause')answer.natureClause='5.2';
    if(type==='changedPost')answer.posts[0].ratio='10';
    const r=await run([answer,answer]);
    expect(r).toMatchObject({state:'FAILED',output:{error:'AI_INVALID_OUTPUT',assessment:{calls:2,retried:true}}});
    expect(r.allocation).toBeUndefined();
  });
  it('shares the single technical retry across both stages',async()=>{
    const {severe,run}=sample();
    const r=await run([{},severe,{}]);
    expect(r).toMatchObject({state:'FAILED',output:{assessment:{calls:3,retried:true}}});
    expect(r.usage.calls.map((c:Row)=>c.stage)).toEqual(['INITIAL','INITIAL','REVIEW']);
    expect((await run([{},severe,severe])).state).toBe('DONE');
  });
  it('stops after authority changes and never creates results',async()=>{
    const {run,severe}=sample();let checks=0;
    const r=await run([severe,severe],async()=>{if(++checks===3)throw new AiCallError('AI_AUTHORIZATION_CHANGED');});
    expect(r).toMatchObject({state:'FAILED',output:{error:'AI_AUTHORIZATION_CHANGED'}});
    expect(r.sent).toHaveLength(1);expect(r.allocation).toBeUndefined();
  });
  it('requires a human for repeat, special, disputed, unsupported A and uncertain skill',async()=>{
    const {answer,evidence,run}=sample();
    evidence.sources[0].sopStatus='尚未确认';
    for(const change of [{repeat:true},{special:'CAP'},{nature:'A'},{skill:'NOT_APPLICABLE'}]){
      const r=await run([{...answer,...change}]);
      expect(r.state).toBe('MANUAL');expect(r.sent).toHaveLength(1);expect(r.allocation).toBeUndefined();
    }
    expect((await run([{review:true,reason:'有异议，需提交证据'}])).state).toBe('MANUAL');
  });
  it('withholds supplier and unsubstantiated cases locally',async()=>{
    const {run,evidence}=sample();
    for(const change of [{supplier:true},{supplier:false,localFact:''}]){
      Object.assign(evidence.sources[0],change);
      const r=await run([]);expect(r.state).toBe('MANUAL');expect(r.sent).toHaveLength(0);
    }
  });
  it('does not turn configuration drift into an alternate payout',async()=>{
    const {evidence,answer,run}=sample();
    evidence.rules['abnormal-cost-bearing-rules'][1].responsible_unit_ratio='60';
    expect(await run([answer])).toMatchObject({state:'FAILED',output:{error:'AI_CONFIG_INVALID',assessment:{calls:1}}});
  });
  it('only flags matched persons and posts as possible repeats and does not expose past descriptions',()=>{
    const {evidence,answer}=sample();
    const reason='已经签收异常但没有按时改约';
    const subject={type:'PERSONNEL',id:'synthetic'};
    const history={detailPermission:'ALLOWED',summary:{readableMetrics:{category:true},coverage:{status:'COMPLETE'},subjects:[subject]},
      records:[{id:'r',values:{category_code:'EXTRA_LOGISTICS',reason}}],
      facts:[{documentId:'r',subject,values:{position_snapshot:'直接岗',corrective_action:'合成内部记录'}}]};
    const check=(label:string)=>historyProjection(history as never,[subject],[{users:['synthetic'],label}],reason);
    const projected=check('直接岗');
    expect(projected.possibleRepeat).toBe(true);
    expect(check('管理岗').possibleRepeat).toBe(false);
    expect(JSON.stringify(projected)).not.toContain('签收');
    expect(JSON.stringify(projected)).not.toContain('合成内部记录');
    expect(reviewReasons({...evidence,history:projected},answer)).toContain('同人同岗出现相同原因描述，需核实');
  });
  it('preserves unknown coverage and hides unauthorized historical details',async()=>{
    const history={detailPermission:'DENIED',summary:{coverage:{status:'UNKNOWN'},subjects:[
      {type:'PERSONNEL',id:'opaque',totalResponsibilityCount:null,categoryResponsibilityCount:null,verifiedTotalCount:7,verifiedCategoryCount:2}]}};
    const h=historyProjection(history as never,[{id:'opaque'}]);
    expect(h.subjects).toEqual([{person:1,total:null,category:null,verifiedTotal:7,verifiedCategory:2}]);
    expect(h.checks).toEqual([]);expect(JSON.stringify(h)).not.toContain('opaque');
    expect(await approvedCases({} as never,'tenant',{},history as never,[])).toEqual([]);
  });
});

describe('v6.4 validation and parallel execution',()=>{
  it('normalizes only exact JSON integer tokens before existing checks',()=>{
    const {task,evidence,answer}=sample();
    const canonical={...answer,posts:answer.posts.map((p:Row)=>({...p,ratio:String(Number(p.ratio))}))};
    const raw=JSON.stringify({...answer,natureClause:5,posts:answer.posts.map((p:Row)=>({...p,ratio:Number(p.ratio)}))});
    const norm=decodeClassified(raw);
    expect(norm.normalizedFields).toHaveLength(7);
    expect(checkJudgment(norm.content,evidence,task).allocation).toEqual(checkJudgment(canonical,evidence,task).allocation);
    expect(decodeClassified('{"review":false,"natureClause":5.00000000000000001}').normalizedFields).toEqual([]);
    for(const token of ['-0','2e1','20.00000000000000001','-5','101','20.5']){
      const bad=decodeClassified(raw.replace('"ratio":20','"ratio":'+token));
      expect(bad.normalizedFields).not.toContain('posts[0].ratio');
      expect(()=>checkJudgment(bad.content,evidence,task)).toThrow('AI_INVALID_OUTPUT');
    }
  });
  it('does not turn a missing reference into a citation or copy an untrusted field into a retry prompt',async()=>{
    const {answer,run}=sample();
    const bad=structuredClone(answer);bad.posts[0].evidence=['never_send_this_again'];
    const r=await run([bad,answer]);
    expect(r.state).toBe('DONE');
    expect(r.usage.calls[0].validation).toEqual({path:'posts[0].evidence',code:'SOURCE_REQUIRED',expected:'array',actual:'array'});
    expect(r.sent[1]!.system).toContain('posts[0].evidence');
    expect(JSON.stringify(r.usage)).not.toContain('never_send_this_again');
    expect(JSON.stringify(r.sent)).not.toContain('never_send_this_again');
    expect(r.sent[0]!.input.outputSlots.posts).toHaveLength(6);
    expect(r.sent[0]!.input.outputSlots.findings).toEqual([{id:'SOURCE_0',role:'PMC',clause:'7.2.3'}]);
  });
  it('waits for both independent calls even when the review completes first',async()=>{
    const {task,evidence,answer}=sample();evidence.departmentCount=2;
    let release!:()=>void;const block=new Promise<void>(done=>{release=done;});
    let n=0;
    const result=await assessFlash(task,evidence,{complete:async(_a:string,sys:string,input:Row)=>{
      const i=++n;
      if(i===1){input.sources[0].localFact='mutated';await block;}
      else{expect(sys).toContain('独立执行复核');expect(input.sources[0].localFact).not.toBe('mutated');release();}
      return {content:answer,inputTokens:i,outputTokens:7,finishedAt:i===1?'2026-01-01T00:01:02Z':'2026-01-01T00:01:01Z'};
    }} as never,async()=>{});
    expect(n).toBe(2);
    expect(result.usage).toMatchObject({parallel:true,input:3,finishedAt:'2026-01-01T00:01:02Z'});
    expect(result.state).toBe('DONE');
  });
  it('respects the single shared retry without retrying a paired manual decision or returning a partial allocation',async()=>{
    const {evidence,answer,run}=sample();evidence.departmentCount=2;
    const both=await run([{},{}]);
    expect(both.state).toBe('FAILED');expect(both.sent).toHaveLength(2);
    const stop=await run([{review:true,reason:'请核实'},{}]);
    expect(stop.state).toBe('MANUAL');expect(stop.sent).toHaveLength(2);
    const failed=await run([answer,{},{}]);
    expect(failed.state).toBe('FAILED');expect(failed.sent).toHaveLength(3);
    expect(failed.allocation).toBeUndefined();
    for(const responses of [[answer,{},answer],[{},answer,answer]]){
      const ok=await run(responses);
      expect(ok.state).toBe('DONE');expect(ok.usage.calls).toHaveLength(3);
      expect(ok.usage.parallel).toBe(true);
    }
  });
  it('rechecks authority at the join and blocks results after permission or revision changes',async()=>{
    const {evidence,answer,run}=sample();evidence.departmentCount=2;let checks=0;
    const r=await run([answer,answer],async()=>{if(++checks===5)throw new AiCallError('AI_AUTHORIZATION_CHANGED');});
    expect(r.output.error).toBe('AI_AUTHORIZATION_CHANGED');expect(r.state).toBe('FAILED');expect(r.allocation).toBeUndefined();
  });
  it('does not retry a manual or denied parallel result',async()=>{
    const {evidence,answer,run}=sample();evidence.supplement='new evidence';
    const r=await run([answer,new AiCallError('AI_AUTHORIZATION_CHANGED')]);
    expect(r.output.error).toBe('AI_AUTHORIZATION_CHANGED');
    expect(r.sent).toHaveLength(2);expect(r.allocation).toBeUndefined();
  });

  it('records only safe type details and preserves provider usage for a truncated completion',async()=>{
    const {answer,run}=sample();
    const bad=structuredClone(answer);bad.posts[2].ratio=10.251;
    const a=await run([bad,answer]);
    expect(a.usage.calls[0].validation).toEqual({path:'posts[2].ratio',code:'DECIMAL_STRING',expected:'string',actual:'number'});
    const b=await run([new AiCallError('AI_INVALID_OUTPUT',false,'TRUNCATED',{input:17,output:8192}),answer]);
    expect(b.usage).toMatchObject({input:28,output:8199});
    expect(b.usage.calls[0]).toMatchObject({elapsedMs:expect.any(Number),validation:{path:'response',code:'TRUNCATED'}});
  });
  it('keeps an SOP-only escalation sequential when the first result already requests evidence',async()=>{
    const {run,evidence}=sample();evidence.sources[0].sopStatus='待查';evidence.sources[0].sop='';
    const r=await run([{review:true,reason:'需核培训记录'}]);
    expect(r.usage.parallel).toBe(false);expect(r.sent).toHaveLength(1);expect(r.state).toBe('MANUAL');
  });
});
