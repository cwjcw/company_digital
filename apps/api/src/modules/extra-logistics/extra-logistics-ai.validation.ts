import Decimal from 'decimal.js';
import type { LogisticsAiEvidence, LogisticsAiOutput } from '@kdos/contracts';
import { AiCallError } from '../../integrations/ai/ai-model.client';

const invalid = (): never => { throw new AiCallError('AI_INVALID_OUTPUT'); };
type Row=Record<string,unknown>;
function object(value:unknown,keys:string[]):Row {
  if(!value||typeof value!=='object'||Array.isArray(value))return invalid();
  const row=value as Row;
  if(Object.keys(row).length!==keys.length||keys.some(key=>!Object.hasOwn(row,key)))return invalid();
  return row;
}
function text(value:unknown,max=4000,required=false):string {
  if(typeof value!=='string'||value.length>max||required&&!value.trim()||Array.from(value).some(char=>char.charCodeAt(0)<32&&![9,10,13].includes(char.charCodeAt(0))))return invalid();
  return value;
}
function option<T extends string>(value:unknown,allowed:readonly T[]):T {
  if(typeof value!=='string'||!allowed.includes(value as T))return invalid();return value as T;
}
function array(value:unknown,max:number):unknown[]{if(!Array.isArray(value)||value.length>max)return invalid();return value;}
function strings(value:unknown,max=100):string[]{return array(value,max).map(item=>text(item,4000,true));}
function ratio(value:unknown):string|null {
  if(value===null)return null;
  if(typeof value!=='string'||!/^(?:100(?:\.0)?|[0-9]{1,2}(?:\.[0-9])?)$/.test(value))return invalid();
  return new Decimal(value).toFixed(1);
}
function references(value:unknown,allowed:Set<string>):string[]{
  const items=strings(value);if(new Set(items).size!==items.length||items.some(id=>!allowed.has(id)))return invalid();return items;
}

/** Treat every model output as untrusted: identities and references must exist in this exact input. */
export function validateLogisticsAiOutput(value:unknown,input:LogisticsAiEvidence):LogisticsAiOutput {
  const row=object(value,['outcome','questions','verified_facts','incident_nature','reasoning','basic_skill','history_analysis','ratios','subjects','corrective_action','corrective_due_on']);
  const outcome=option(row.outcome,['NEEDS_INFORMATION','SUGGESTION'] as const),questions=strings(row.questions,30);
  if(outcome==='NEEDS_INFORMATION'&&!questions.length)return invalid();
  if(outcome==='SUGGESTION'&&questions.length)return invalid();
  const verified_facts=text(row.verified_facts,10000,outcome==='SUGGESTION');
  const basic=object(row.basic_skill,['decision','skill','basis','deviation','causality']);
  const decision=option(basic.decision,['YES','NO','UNKNOWN','NOT_APPLICABLE'] as const);
  const basic_skill={decision,skill:text(basic.skill,4000,decision==='YES'),basis:text(basic.basis,4000,decision==='YES'||decision==='NO'),deviation:text(basic.deviation,4000),causality:text(basic.causality,4000)};
  const history=object(row.history_analysis,['total_count_interpretation','category_count_interpretation','same_cause_analysis','same_cause_confirmed_count','cited_document_ids']);
  const historicalIds=new Set(input.historicalRecords.map(record=>record.id));
  const cited=references(history.cited_document_ids,historicalIds),repeated=history.same_cause_confirmed_count;
  if(repeated!==null&&(typeof repeated!=='number'||!Number.isSafeInteger(repeated)||repeated<0||repeated>cited.length))return invalid();
  // Without readable historical facts no exact repeat count can be substantiated.
  if(input.historyDetails.permission==='DENIED'&&repeated!==null)return invalid();
  const history_analysis={total_count_interpretation:text(history.total_count_interpretation,4000,true),category_count_interpretation:text(history.category_count_interpretation,4000,true),same_cause_analysis:text(history.same_cause_analysis,10000,true),same_cause_confirmed_count:repeated as number|null,cited_document_ids:cited};
  const ratiosRow=object(row.ratios,['company','department','personnel','third_party']);
  const ratios={company:ratio(ratiosRow.company),department:ratio(ratiosRow.department),personnel:ratio(ratiosRow.personnel),third_party:ratio(ratiosRow.third_party)};
  if(Object.values(ratios).every(v=>v!==null)&&!Object.values(ratios).reduce((sum,n)=>sum.plus(n!),new Decimal(0)).eq(100))return invalid();
  const subjectIds=new Set(input.subjects.map(subject=>`${subject.type}:${subject.id}`));
  const evidenceIds=new Set(input.evidence.filter(e=>e.status==='READ'&&e.text?.trim()).map(e=>e.id));
  const ruleIds=new Set(input.rules.map(rule=>rule.reference));
  const subjects=array(row.subjects,200).map(value=>{
    const s=object(value,['subject_type','subject_id','responsibility_nature','facts','causality','rule_references','evidence_ids','suggested_ratio']);
    const subject_type=option(s.subject_type,['DEPARTMENT','PERSONNEL','THIRD_PARTY'] as const),subject_id=text(s.subject_id,200,true);
    if(!subjectIds.has(`${subject_type}:${subject_id}`))return invalid();
    return {subject_type,subject_id,responsibility_nature:text(s.responsibility_nature,200,true),facts:text(s.facts,4000,true),causality:text(s.causality,4000,true),rule_references:references(s.rule_references,ruleIds),evidence_ids:references(s.evidence_ids,evidenceIds),suggested_ratio:ratio(s.suggested_ratio)};
  });
  if(new Set(subjects.map(s=>`${s.subject_type}:${s.subject_id}`)).size!==subjects.length)return invalid();
  for(const [party,type] of [['department','DEPARTMENT'],['personnel','PERSONNEL'],['third_party','THIRD_PARTY']] as const){
    if(ratios[party]!==null&&new Decimal(ratios[party]!).gt(0)&&!subjects.some(s=>s.subject_type===type&&s.evidence_ids.length))return invalid();
  }
  const date=row.corrective_due_on;
  if(date!==null&&(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(`${date}T00:00:00Z`))||new Date(`${date}T00:00:00Z`).toISOString().slice(0,10)!==date))return invalid();
  return {outcome,questions,verified_facts,incident_nature:option(row.incident_nature,['A','B','C','SUPPLIER','REVIEW'] as const),reasoning:text(row.reasoning,20000,true),basic_skill,history_analysis,ratios,subjects,corrective_action:text(row.corrective_action,4000),corrective_due_on:date as string|null};
}
