import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { responsibilitySubjectTypes, responsibilityHistoryFactColumns, type ResponsibilityHistoryRequest, type ResponsibilityHistoryResponse, type ResponsibilityHistorySnapshot, type ResponsibilitySubject } from '@kdos/contracts';
import { HISTORY, HISTORY_DETAILS, HISTORY_FACTS, historyAssert, historyCan, historyColumns, historyField, historyScope, type HistoryActor } from './responsibility-history.policy';

const metricAccess=(actor:HistoryActor)=>({total:historyField(actor,HISTORY,'total_responsibility_count'),category:historyField(actor,HISTORY,'category_responsibility_count')});
function assertSummary(actor:HistoryActor){
  historyAssert(actor,HISTORY);
  if(!['subject_type','subject_id'].every(field=>historyField(actor,HISTORY,field))||!Object.values(metricAccess(actor)).some(Boolean))throw new ForbiddenException('无历史责任统计字段权限');
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function historyInput(raw: unknown): ResponsibilityHistoryRequest {
  if(!raw || typeof raw!=='object' || Array.isArray(raw))throw new BadRequestException('历史责任查询条件无效');
  const value=raw as Record<string,unknown>;
  if(Object.keys(value).some(key=>!['categoryCode','excludedDocumentId','subjects'].includes(key)) || typeof value.categoryCode!=='string'||!/^[A-Z][A-Z0-9_]{1,79}$/.test(value.categoryCode))throw new BadRequestException('必须使用异常大类正式编码');
  if(value.excludedDocumentId!=null && (typeof value.excludedDocumentId!=='string'||!uuid.test(value.excludedDocumentId)))throw new BadRequestException('当前异常单身份无效');
  if(!Array.isArray(value.subjects)||value.subjects.length>200)throw new BadRequestException('单次最多查询200个责任主体');
  const subjects:ResponsibilitySubject[]=[];
  for(const subject of value.subjects){
    if(!subject||typeof subject!=='object'||Array.isArray(subject)||Object.keys(subject).some(key=>!['type','id'].includes(key))||!responsibilitySubjectTypes.includes(subject.type)||typeof subject.id!=='string'||!uuid.test(subject.id))throw new BadRequestException('责任主体必须使用真实类型和唯一ID');
    const item={type:subject.type,id:subject.id.toLowerCase()} as ResponsibilitySubject;
    if(!subjects.some(s=>s.type===item.type&&s.id===item.id))subjects.push(item);
  }
  return {categoryCode:value.categoryCode,excludedDocumentId:value.excludedDocumentId ? String(value.excludedDocumentId).toLowerCase():null,subjects};
}

/** One identity relation is shared by counts, drilldown and AI snapshots. */
export const responsibilityMatchSql = (subject='s') => `f.confirmation_status='CONFIRMED' AND (
 (${subject}.type='PERSONNEL' AND f.subject_type='PERSONNEL' AND f.subject_id=${subject}.id) OR
 (${subject}.type='SECONDARY_DEPARTMENT' AND f.subject_type='DEPARTMENT' AND f.secondary_department_id=${subject}.id AND f.subject_id=${subject}.id) OR
 (${subject}.type='PRIMARY_DEPARTMENT' AND f.subject_type='DEPARTMENT' AND (f.primary_department_id=${subject}.id OR f.subject_id=${subject}.id))
)`;
export function historyRelation(params:unknown[],input:ResponsibilityHistoryRequest,actor:HistoryActor) {
  params.push(JSON.stringify(input.subjects)); const subjects=params.length;
  params.push(input.excludedDocumentId??null); const excluded=params.length;
  const scope=historyScope(actor,HISTORY,params);
  return `WITH subjects AS (SELECT type,id::uuid FROM jsonb_to_recordset($${subjects}::jsonb) AS s(type text,id text)),
    eligible AS (SELECT record.* FROM abnormal_responsibility_documents record WHERE record.tenant_id=$1 AND (${scope}) AND record.id IS DISTINCT FROM $${excluded}::uuid AND NOT EXISTS (SELECT 1 FROM abnormal_responsibility_sources alias WHERE alias.tenant_id=$1 AND alias.document_id=record.id AND alias.source_document_id=$${excluded}::text)),
    matched AS (SELECT DISTINCT s.type,s.id,d.id document_id,d.category_code FROM subjects s JOIN abnormal_responsibility_facts f ON f.tenant_id=$1 AND (${responsibilityMatchSql()}) JOIN eligible d ON d.id=f.document_id AND f.responsibility_revision=d.current_revision)`;
}
@Injectable()
export class ResponsibilityHistoryQuery {
  constructor(private readonly db:DataSource){}
  async batch(raw:unknown,actor:HistoryActor):Promise<ResponsibilityHistoryResponse> {
    assertSummary(actor);
    const input=historyInput(raw);
    return this.db.transaction('REPEATABLE READ',async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[actor.tenantId]);
      await m.query("SET LOCAL statement_timeout='8s'");
      const [category]=await m.query('SELECT code FROM abnormal_major_categories WHERE tenant_id=$1 AND code=$2',[actor.tenantId,input.categoryCode]);
      if(!category)throw new BadRequestException('异常大类不存在');
      return this.batchIn(m,input,actor);
    });
  }
  /** Called inside the AI command's repeatable-read snapshot using its authorized actor. */
  async batchIn(m:EntityManager,input:ResponsibilityHistoryRequest,actor:HistoryActor):Promise<ResponsibilityHistoryResponse> {
    assertSummary(actor);
    const params:unknown[]=[actor.tenantId]; const relation=historyRelation(params,input,actor);
    params.push(input.categoryCode);const categoryIndex=params.length;
    const drillAllowed=historyCan(actor,HISTORY_DETAILS)&&['document_no','category_name'].every(field=>historyField(actor,HISTORY_DETAILS,field));
    const detailScope=drillAllowed?historyScope(actor,HISTORY_DETAILS,params):'false';
    const rows:Array<{type:ResponsibilitySubject['type'];id:string;total:string;category:string;drill_total:string;drill_category:string}>=await m.query(`${relation}
      SELECT s.type,s.id,COUNT(DISTINCT d.document_id)::text total,
        COUNT(DISTINCT d.document_id) FILTER(WHERE d.category_code=$${categoryIndex})::text category,
        COUNT(DISTINCT d.document_id) FILTER(WHERE ${detailScope})::text drill_total,
        COUNT(DISTINCT d.document_id) FILTER(WHERE d.category_code=$${categoryIndex} AND (${detailScope}))::text drill_category
      FROM subjects s LEFT JOIN matched d ON d.type=s.type AND d.id=s.id LEFT JOIN abnormal_responsibility_documents record ON record.tenant_id=$1 AND record.id=d.document_id
      GROUP BY s.type,s.id`,params);
    const [coverage]=await m.query('SELECT status,sources,verified_from::text,verified_through,unresolved_records,note,now() queried_at FROM abnormal_responsibility_coverage WHERE tenant_id=$1',[actor.tenantId]);
    const complete=coverage?.status==='COMPLETE',access=metricAccess(actor);
    return {queriedAt:coverage?.queried_at?new Date(coverage.queried_at).toISOString():new Date().toISOString(),categoryCode:input.categoryCode,excludedDocumentId:input.excludedDocumentId??null,
      readableMetrics:access,coverage:{status:coverage?.status??'UNKNOWN',sources:coverage?.sources??[],verifiedFrom:coverage?.verified_from??null,verifiedThrough:coverage?.verified_through?new Date(coverage.verified_through).toISOString():null,unresolvedRecords:coverage?.unresolved_records??null,note:coverage?.note??'历史数据覆盖尚未核验，不表示没有责任记录。'},
      subjects:input.subjects.map(subject=>{const r=rows.find(row=>row.type===subject.type&&row.id===subject.id);const total=Number(r?.total??0),category=Number(r?.category??0);return {...subject,...(access.total?{totalResponsibilityCount:complete?total:null,verifiedTotalCount:total}:{}),...(access.category?{categoryResponsibilityCount:complete?category:null,verifiedCategoryCount:category}:{}),canDrillTotal:access.total&&drillAllowed&&Number(r?.drill_total??0)===total,canDrillCategory:access.category&&drillAllowed&&Number(r?.drill_category??0)===category};})};
  }
  /** Captures counts and authorized historical evidence in the caller's MVCC snapshot.
   * The AI Application Command persists this value as-is; later facts never rewrite it.
   * No direct AI/client database access and no separate request for each metric.
   */
  async captureIn(m:EntityManager,raw:unknown,actor:HistoryActor,maxRecords=1000):Promise<ResponsibilityHistorySnapshot> {
    const input=historyInput(raw);
    if(!Number.isInteger(maxRecords)||maxRecords<1||maxRecords>2000)throw new BadRequestException('历史快照上限无效');
    const summary=await this.batchIn(m,input,actor);
    if(!historyCan(actor,HISTORY_DETAILS)||!['document_no','category_name'].every(field=>historyField(actor,HISTORY_DETAILS,field)))return {schemaVersion:1,summary,detailPermission:'DENIED',truncated:false,records:[],facts:[]};
    const params:unknown[]=[actor.tenantId],relation=historyRelation(params,input,actor),scope=historyScope(actor,HISTORY_DETAILS,params);
    const fields=Object.entries(historyColumns).filter(([key])=>key!=='id'&&historyField(actor,HISTORY_DETAILS,key));
    const selected=fields.map(([key,column])=>`'${key}',record.${column}`).join(',');
    params.push(maxRecords+1);
    const found:Array<{id:string;subjects:ResponsibilitySubject[];values:Record<string,unknown>}>=await m.query(`${relation}
      SELECT record.id,jsonb_agg(DISTINCT jsonb_build_object('type',d.type,'id',d.id)) subjects,jsonb_build_object(${selected}) AS "values"
      FROM matched d JOIN abnormal_responsibility_documents record ON record.tenant_id=$1 AND record.id=d.document_id
      WHERE (${scope}) GROUP BY record.id ORDER BY record.confirmed_at DESC,record.id LIMIT $${params.length}`,params);
    const truncated=found.length>maxRecords,records=found.slice(0,maxRecords);
    const factFields=historyCan(actor,HISTORY_FACTS)?Object.entries(responsibilityHistoryFactColumns).filter(([key])=>historyField(actor,HISTORY_FACTS,key)):[];
    let facts:ResponsibilityHistorySnapshot['facts']=[];
    if(records.length&&factFields.length){
      const projection=factFields.map(([key,column])=>`'${key}',f.${column}`).join(',');
      const factParams:unknown[]=[actor.tenantId,JSON.stringify(input.subjects),records.map(record=>record.id)],factScope=historyScope(actor,HISTORY_FACTS,factParams);
      facts=await m.query(`WITH subjects AS (SELECT type,id::uuid FROM jsonb_to_recordset($2::jsonb) AS s(type text,id text))
        SELECT f.document_id AS "documentId",jsonb_build_object('type',s.type,'id',s.id) subject,jsonb_build_object(${projection}) AS "values"
        FROM subjects s JOIN abnormal_responsibility_facts f ON f.tenant_id=$1 AND (${responsibilityMatchSql()})
        JOIN abnormal_responsibility_documents record ON record.tenant_id=$1 AND record.id=f.document_id AND f.responsibility_revision=record.current_revision
        WHERE f.document_id=ANY($3::uuid[]) AND (${factScope}) ORDER BY f.document_id,s.type,s.id,f.id`,factParams);
    }
    const expectedPairs=records.flatMap(record=>record.subjects.map(subject=>`${record.id}:${subject.type}:${subject.id}`));
    const capturedPairs=new Set(facts.map(fact=>`${fact.documentId}:${fact.subject.type}:${fact.subject.id}`));
    const partial=summary.subjects.some(subject=>!subject.canDrillTotal)||factFields.length<Object.keys(responsibilityHistoryFactColumns).length||expectedPairs.some(pair=>!capturedPairs.has(pair));
    return {schemaVersion:1,summary,detailPermission:partial?'PARTIAL':'ALLOWED',truncated,records,facts};
  }
}
