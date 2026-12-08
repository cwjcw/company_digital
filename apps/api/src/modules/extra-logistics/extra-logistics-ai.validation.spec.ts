import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { LogisticsAiEvidence, LogisticsAiOutput } from '@kdos/contracts';
import { validateLogisticsAiOutput } from './extra-logistics-ai.validation';

describe('extra logistics untrusted AI output validation',()=>{
  const documentId='019b9b58-3000-7000-8000-000000000001',person='019b9b58-3000-7000-8000-000000000002',historical='019b9b58-3000-7000-8000-000000000003';
  let input:LogisticsAiEvidence,output:LogisticsAiOutput;
  beforeEach(()=>{
    input={schemaVersion:1,documentId,contentVersion:1,queriedAt:'2026-12-07T08:00:00.000Z',actualAmount:'100.00',incident:{description:'合成费用事实'},subjects:[{type:'PERSONNEL',id:person,position:'合成岗位',duties:'已核实职责'}],evidence:[{id:'FACT-1',status:'READ',text:'合成已核实职责和行为证据'}],rules:[{reference:'GL-ZJ-02:5',version:'1.0',text:'公司70%，责任单位30%'}],history:{queriedAt:'2026-12-07T08:00:00.000Z',categoryCode:'EXTRA_LOGISTICS',excludedDocumentId:documentId,readableMetrics:{total:true,category:true},coverage:{status:'COMPLETE',sources:['synthetic'],verifiedFrom:'2020-01-01',verifiedThrough:'2026-12-07T08:00:00.000Z',unresolvedRecords:0,note:'合成覆盖'},subjects:[{type:'PERSONNEL',id:person,totalResponsibilityCount:9,categoryResponsibilityCount:4,verifiedTotalCount:9,verifiedCategoryCount:4,canDrillTotal:true,canDrillCategory:true}]},historicalRecords:[{id:historical,values:{cause:'相同原因',corrective_action:'合成整改'}}],historyDetails:{permission:'ALLOWED',truncated:false,note:'合成必要历史'}};
    output={outcome:'SUGGESTION',questions:[],verified_facts:'合成实际职责和行为已核实',incident_nature:'B',reasoning:'按具体事实提出建议，不自动执行经济处罚',basic_skill:{decision:'YES',skill:'合成岗位基本技能',basis:'已提供的岗位培训证据',deviation:'具体履职偏差',causality:'偏差导致费用'},history_analysis:{total_count_interpretation:'历史9次，覆盖全部异常大类，不是累犯9次',category_count_interpretation:'额外运杂费4次，包含不同二级分类，不是累犯4次',same_cause_analysis:'仅提供1条可核实相近原因及整改告知事实',same_cause_confirmed_count:1,cited_document_ids:[historical]},ratios:{company:'70.0',department:'0.0',personnel:'30.0',third_party:'0.0'},subjects:[{subject_type:'PERSONNEL',subject_id:person,responsibility_nature:'履职偏差建议',facts:'合成事实',causality:'合成因果',rule_references:['GL-ZJ-02:5'],evidence_ids:['FACT-1'],suggested_ratio:'100.0'}],corrective_action:'合成改善建议',corrective_due_on:null};
  });
  const reject=()=>expect(()=>validateLogisticsAiOutput(output,input)).toThrow('AI_INVALID_OUTPUT');
  it('preserves separate total/category interpretations and evidence-based repeat count without mechanically increasing ratios',()=>{
    expect(validateLogisticsAiOutput(output,input)).toEqual(output);
    input.history.subjects[0].totalResponsibilityCount=100;input.history.subjects[0].categoryResponsibilityCount=50;
    expect(validateLogisticsAiOutput(output,input).ratios.personnel).toBe('30.0');
  });
  it.each(['total','category'])('cannot turn the %s responsibility count into an unsupported repeat count',metric=>{
    output.history_analysis.same_cause_confirmed_count=metric==='total'?9:4;reject();
  });
  it('rejects invented historical references and unauthorized or unread evidence',()=>{
    output.history_analysis.cited_document_ids=['019b9b58-3000-7000-8000-000000000099'];reject();
    output.history_analysis.cited_document_ids=[historical];input.evidence[0].status='FAILED';reject();
  });
  it('rejects invented personnel, rules and model-supplied commands',()=>{
    output.subjects[0].subject_id=documentId;reject();output.subjects[0].subject_id=person;
    output.subjects[0].rule_references=['not-provided-rule'];reject();output.subjects[0].rule_references=['GL-ZJ-02:5'];
    Object.assign(output,{execute_payroll:true});reject();
  });
  it('requires concrete supplementation questions and does not substitute a provider failure for business information gaps',()=>{
    output.outcome='NEEDS_INFORMATION';reject();output.questions=['请补充当时生效的作业要求及告知记录，以核实实际履职偏差。'];
    expect(validateLogisticsAiOutput(output,input).outcome).toBe('NEEDS_INFORMATION');
    Object.assign(output,{outcome:'AI_FAILED'});reject();
  });
  it('retains unknown ratios and blocks unsupported economic allocations, bad totals and dates',()=>{
    output.ratios.personnel=null;expect(validateLogisticsAiOutput(output,input).ratios.personnel).toBeNull();
    output.ratios.personnel='20.0';reject();output.ratios.personnel='30.0';
    output.subjects=[];reject();output.ratios={company:'100.0',department:'0.0',personnel:'0.0',third_party:'0.0'};
    output.corrective_due_on='2026-02-30';reject();
  });
  it('does not produce a verified repeat count when history details are denied',()=>{
    input.historyDetails.permission='DENIED';input.historicalRecords=[];output.history_analysis.cited_document_ids=[];
    output.history_analysis.same_cause_confirmed_count=0;reject();output.history_analysis.same_cause_confirmed_count=null;
    expect(validateLogisticsAiOutput(output,input).history_analysis.same_cause_confirmed_count).toBeNull();
  });
  it('keeps the published Skill schema aligned with the runtime output contract',()=>{
    const schema=JSON.parse(readFileSync(path.resolve(__dirname,'../../../../../.agents/skills/extra-logistics-expense-judgment/schemas/judgment-output.schema.json'),'utf8'));
    expect(new Set(Object.keys(output))).toEqual(new Set(schema.required));
    expect(schema.properties.incident_nature.enum).toContain('SUPPLIER');
    expect(new Set(Object.keys(output.history_analysis))).toEqual(new Set(schema.properties.history_analysis.required));
  });
});
