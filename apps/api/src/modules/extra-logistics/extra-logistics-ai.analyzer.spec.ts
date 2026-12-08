import { randomUUID } from 'node:crypto';
import type { LogisticsAiEvidence, LogisticsAiOutput } from '@kdos/contracts';
import { AiCallError, AiModelClient } from '../../integrations/ai/ai-model.client';
import { ExtraLogisticsAiAnalyzer, logisticsAiInstructions } from './extra-logistics-ai.analyzer';

describe('extra logistics real adapter boundary and immutable evidence',()=>{
  let input:LogisticsAiEvidence,output:LogisticsAiOutput;
  const complete=jest.fn(),client={complete} as unknown as AiModelClient;
  const policy={system:'合成只读判责指令',skillSha256:'synthetic-skill',schemaSha256:'synthetic-schema'};
  beforeEach(()=>{
    jest.clearAllMocks();const id=randomUUID(),primary=randomUUID(),secondary=randomUUID(),person=randomUUID();
    input={schemaVersion:1,documentId:id,contentVersion:3,queriedAt:'2026-12-07T08:00:00.000Z',actualAmount:'100.00',incident:{description:'缺少当时适用的SOP及实际执行证据'},subjects:[{type:'DEPARTMENT',id:primary},{type:'DEPARTMENT',id:secondary},{type:'PERSONNEL',id:person,position:'合成岗位'}],evidence:[],rules:[],history:{queriedAt:'2026-12-07T08:00:00.000Z',categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:id,readableMetrics:{total:true,category:true},coverage:{status:'COMPLETE',sources:['synthetic'],verifiedFrom:'2020-01-01',verifiedThrough:'2026-12-07T08:00:00.000Z',unresolvedRecords:0,note:'合成范围'},subjects:[{type:'PRIMARY_DEPARTMENT',id:primary},{type:'SECONDARY_DEPARTMENT',id:secondary},{type:'PERSONNEL',id:person}].map(s=>({...s,type:s.type as 'PRIMARY_DEPARTMENT'|'SECONDARY_DEPARTMENT'|'PERSONNEL',totalResponsibilityCount:0,categoryResponsibilityCount:0,verifiedTotalCount:0,verifiedCategoryCount:0,canDrillTotal:true,canDrillCategory:true}))},historicalRecords:[],historyDetails:{permission:'ALLOWED',truncated:false,note:'合成无历史'}};
    output={outcome:'NEEDS_INFORMATION',questions:['请补充当时适用的作业要求及告知记录，以核实具体履职偏差。'],verified_facts:'当前只有合成事件描述，关键职责与行为尚未核实。',incident_nature:'REVIEW',reasoning:'无法确认具体职责及因果，需补充事实。',basic_skill:{decision:'UNKNOWN',skill:'',basis:'缺少岗位及培训要求',deviation:'尚未核实',causality:'尚未核实'},history_analysis:{total_count_interpretation:'总次数覆盖全部大类，只作参考',category_count_interpretation:'当前大类次数不是实际同因重复次数',same_cause_analysis:'未发现已确认的同类责任记录。',same_cause_confirmed_count:0,cited_document_ids:[]},ratios:{company:null,department:null,personnel:null,third_party:null},subjects:[],corrective_action:'补充事实后再提出建议',corrective_due_on:null};
    complete.mockImplementation(async()=>({modelId:'deepseek-flash',provider:'deepseek',content:output,inputTokens:100,outputTokens:80,startedAt:'2026-12-07T08:00:01.000Z',finishedAt:'2026-12-07T08:00:02.000Z',providerRequestId:'synthetic-request'}));
  });
  it('makes one server-side model call containing all six metrics and records versioned evidence and usage',async()=>{
    const result=await new ExtraLogisticsAiAnalyzer(client).analyze(input,policy);
    expect(complete).toHaveBeenCalledTimes(1);expect(complete.mock.calls[0][0]).toBe('kdos-abnormal-judge');
    expect(complete.mock.calls[0][2].history.subjects).toHaveLength(3);
    expect(result).toMatchObject({documentId:input.documentId,contentVersion:3,completion:{inputTokens:100,outputTokens:80},skillSha256:policy.skillSha256,amounts:{company:null,personnel:null}});
    expect(result.inputSha256).toMatch(/^[a-f0-9]{64}$/);expect(result.output.outcome).toBe('NEEDS_INFORMATION');
    expect(Object.isFrozen(result.inputSnapshot.history.subjects)).toBe(true);
  });
  it('freezes the submitted version before awaiting the provider and does not rewrite old snapshots',async()=>{
    complete.mockImplementation(async()=>{input.contentVersion=4;input.history.subjects[0].totalResponsibilityCount=99;return {modelId:'deepseek-flash',provider:'deepseek',content:output,inputTokens:1,outputTokens:1,startedAt:'synthetic',finishedAt:'synthetic',providerRequestId:null};});
    const result=await new ExtraLogisticsAiAnalyzer(client).analyze(input,policy);
    expect(result.contentVersion).toBe(3);expect(result.inputSnapshot.history.subjects[0].totalResponsibilityCount).toBe(0);
  });
  it('does not send missing, conflicting or unauthorized history to the provider as zero',async()=>{
    input.history.readableMetrics.category=false;
    await expect(new ExtraLogisticsAiAnalyzer(client).analyze(input,policy)).rejects.toMatchObject({code:'AI_EVIDENCE_UNAVAILABLE'});
    expect(complete).not.toHaveBeenCalled();input.history.readableMetrics.category=true;
    input.history.subjects[0].categoryResponsibilityCount=1;
    await expect(new ExtraLogisticsAiAnalyzer(client).analyze(input,policy)).rejects.toMatchObject({code:'AI_EVIDENCE_UNAVAILABLE'});
  });
  it('passes provider outages through as technical failures, without inventing supplementation questions',async()=>{
    complete.mockRejectedValue(new AiCallError('AI_RATE_LIMITED',true));
    await expect(new ExtraLogisticsAiAnalyzer(client).analyze(input,policy)).rejects.toMatchObject({code:'AI_RATE_LIMITED',retryable:true});
  });
  it('loads the actual versioned Skill, institution evidence and schema as server instructions',async()=>{
    const instructions=await logisticsAiInstructions();expect(instructions.system).toContain('same_cause_confirmed_count');
    expect(instructions.system).toContain('GL-ZJ-02');expect(instructions.system).toContain('历史责任总次数');
    expect(instructions.skillSha256).toMatch(/^[a-f0-9]{64}$/);
    await expect(logisticsAiInstructions('/nonexistent/synthetic-project')).rejects.toMatchObject({code:'AI_INSTRUCTIONS_UNAVAILABLE'});
  });
});
