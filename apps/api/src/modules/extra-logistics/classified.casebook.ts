import type { ResponsibilityHistorySnapshot } from '@kdos/contracts';
import type { EntityManager } from 'typeorm';
import type { ExpenseRow as Row } from './abnormal-expense.policy';

// Live index, no copied case text. A reversal or new revision immediately
// removes the old precedent. Even an authorized test run cannot seed it.
export async function approvedCases(m:EntityManager,tenant:string,task:Row,history:ResponsibilityHistorySnapshot,sources:Row[]){
  if(history.detailPermission!=='ALLOWED'||!history.summary.readableMetrics.category)return [];
  const departmentFacts=new Set(history.facts.filter(f=>f.subject.type==='PRIMARY_DEPARTMENT'&&f.subject.id===task.payload.primaryId).map(f=>f.documentId));
  const allowed=history.records.filter(record=>record.values.category_code==='EXTRA_LOGISTICS'&&
    record.subjects.some(s=>s.type==='PRIMARY_DEPARTMENT'&&s.id===task.payload.primaryId)&&
    departmentFacts.has(record.id))
    .map(record=>record.id);
  if(!allowed.length)return [];
  const pairs=sources.map(s=>({role:s.role,rule:s.payload.rule.id,version:String(s.payload.rule.version)}));
  // Never return internal IDs, opinions, employee data or historical amounts.
  return m.query(`WITH candidates AS (
    SELECT DISTINCT e.id,h.confirmed_at,s.role,d.payload->'rule'->>'policy_clause' AS clause,
      p.payload#>>'{humanDecision,before,nature}' AS original,
      p.payload#>>'{humanDecision,after,nature}' AS revised,
      p.payload#>>'{humanDecision,mode}' AS mode,
      EXISTS (
        SELECT 1 FROM jsonb_to_recordset(p.payload#>'{humanDecision,before,rows}') AS prior(id text,amount numeric,ratio numeric)
        JOIN jsonb_to_recordset(p.payload#>'{humanDecision,after,rows}') AS revised_row(id text,amount numeric,ratio numeric) USING(id)
        WHERE prior.amount<>revised_row.amount OR prior.ratio<>revised_row.ratio
      ) AS changed
    FROM classified_expenses e JOIN abnormal_responsibility_documents h
      ON h.id=e.id AND h.tenant_id=e.tenant_id AND h.current_revision=e.revision
    JOIN classified_tasks p ON p.tenant_id=e.tenant_id AND p.root_id=e.id AND p.revision=e.revision
    JOIN classified_tasks appeal ON appeal.tenant_id=e.tenant_id AND appeal.root_id=e.id AND appeal.revision=e.revision
      AND appeal.kind='APPEAL' AND appeal.status='RESOLVED' AND appeal.id::text=p.payload#>>'{humanDecision,appealId}'
      AND appeal.payload#>>'{firstOpinion,approve}'='true' AND appeal.payload#>>'{secondOpinion,approve}'='true'
    JOIN classified_shares s ON s.tenant_id=e.tenant_id AND s.personal_id=p.id AND s.root_id=e.id
    JOIN classified_tasks d ON d.id=s.department_id AND d.tenant_id=e.tenant_id AND d.root_id=e.id AND d.revision=e.revision
    JOIN jsonb_to_recordset($5::jsonb) AS target(role text,rule text,version text)
      ON target.role=s.role AND target.rule=d.payload#>>'{rule,id}' AND target.version=d.payload#>>'{rule,version}'
    WHERE e.tenant_id=$1 AND e.id=ANY($2::uuid[]) AND e.id<>$3 AND p.unit_id=$4 AND e.status='ARCHIVED'
      AND p.kind='PERSONAL' AND p.status='DONE' AND h.status='CONFIRMED'
      AND h.test_batch_id IS NULL AND e.test_batch_id IS NULL AND h.category_code='EXTRA_LOGISTICS'
  ) SELECT role,clause,original,revised,mode,count(*)::int AS count FROM candidates
    WHERE original IN ('A','B','C') AND revised IN ('A','B','C') AND mode IN ('RATIO','AMOUNT') AND (original<>revised OR changed)
    GROUP BY role,clause,original,revised,mode ORDER BY max(confirmed_at) DESC,role,clause,original,revised,mode LIMIT 8`,
  [tenant,allowed,task.root_id,task.unit_id,JSON.stringify(pairs)]) as Promise<Row[]>;
}

export function historyProjection(h:ResponsibilityHistorySnapshot,members:Row[],posts:Row[]=[],reason?:string){
  const person=(id:string)=>members.findIndex(m=>m.id===id)+1;
  const normalize=(value:unknown)=>typeof value==='string'?value.normalize('NFKC').replace(/\s+/gu,''):'';
  const current=normalize(reason);
  const records=new Map((h.detailPermission==='ALLOWED'?h.records:[]).filter(r=>r.values.category_code==='EXTRA_LOGISTICS').map(r=>[r.id,r.values]));
  const checked=new Set<string>();
  const checks:Row[]=[];
  let possibleRepeat=false;
  if(h.detailPermission==='ALLOWED'&&h.summary.readableMetrics.category){
    for(const f of h.facts){
      if(f.subject.type!=='PERSONNEL'||!records.has(f.documentId)||!person(f.subject.id))continue;
      const key=f.documentId+'/'+f.subject.id;
      const role=posts.find(p=>p.users.includes(f.subject.id));
      const samePost=!!role?.label&&role.label===f.values.position_snapshot;
      const sameText=current.length>=8&&[f.values.cause,records.get(f.documentId)?.reason].some(value=>normalize(value)===current);
      // A matching description is a reason to inspect the incident, never a penalty multiplier.
      if(samePost&&sameText)possibleRepeat=true;
      if(checked.has(key))continue;
      checked.add(key);
      checks.push({person:person(f.subject.id),samePost,sameText,causeRecorded:!!f.values.cause,
        correctionRecorded:!!f.values.corrective_action,followupRecorded:!!f.values.corrective_followup});
    }
  }
  return {coverage:h.summary.coverage.status,truncated:h.truncated,permission:h.detailPermission,
    subjects:h.summary.subjects.map(s=>({
      person:s.type==='PERSONNEL'?person(s.id):'部门',
      total:s.totalResponsibilityCount??null,category:s.categoryResponsibilityCount??null,
      verifiedTotal:s.verifiedTotalCount??null,verifiedCategory:s.verifiedCategoryCount??null
    })),
    possibleRepeat,checks:checks.sort((a,b)=>Number(b.samePost&&b.sameText)-Number(a.samePost&&a.sameText)).slice(0,20),
    repeat:'未经人工逐案核实，不能认定同因重复或加重责任'};
}
