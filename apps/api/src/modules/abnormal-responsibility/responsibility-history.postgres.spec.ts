import { DataSource, type QueryRunner } from 'typeorm';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { AbnormalResponsibilityHistory1796622000000 } from '../../migrations/1796622000000-AbnormalResponsibilityHistory';
import { ResponsibilityHistoryQuery, historyRelation } from './responsibility-history.query';
import { TableFilterRegistry } from '../../common/filtering/table-filter.registry';
import { TableFilterController } from '../../common/filtering/table-filter.controller';
import { FieldCandidateService } from '../../common/filtering/field-candidate.service';
import { ResponsibilityHistoryFilterSource } from './responsibility-history.filter-source';
import { HISTORY, HISTORY_DETAILS, HISTORY_FACTS } from './responsibility-history.policy';
const socket=process.env.ABNORMAL_V51_TEST_PG_SOCKET;
const integration=socket?describe:describe.skip;
integration('V5.1 responsibility history isolated PostgreSQL',()=>{
  let db:DataSource,query:ResponsibilityHistoryQuery,rows:TableFilterController; const registry=new TableFilterRegistry();
  const tenant='HISTORY_TEST',otherTenant='HISTORY_OTHER',user=randomUUID(),otherUser=randomUUID(),primary=randomUUID(),secondary=randomUUID(),secondary2=randomUUID(),newPrimary=randomUUID(),person=randomUUID();
  const actor={tenantId:tenant,userId:user,permissions:['*'],isSystemAdmin:true};
  const schema=`history_test_${randomUUID().replace(/-/g,'')}`;
  const role=`history_reader_${randomUUID().replace(/-/g,'')}`;
  const subject=(type:'PRIMARY_DEPARTMENT'|'SECONDARY_DEPARTMENT'|'PERSONNEL',id:string)=>({type,id});
  const request=(code='EXTRA_LOGISTICS',excludedDocumentId?:string)=>({categoryCode:code,excludedDocumentId,subjects:[subject('PRIMARY_DEPARTMENT',primary),subject('SECONDARY_DEPARTMENT',secondary),subject('SECONDARY_DEPARTMENT',secondary2),subject('PERSONNEL',person)]});
  beforeAll(async()=>{
    if(!socket||!socket.startsWith(path.resolve(__dirname,'../../../../../test/abnormal-v51')+path.sep)||!socket.endsWith('/pg_socket'))throw Error('Requires dedicated isolated V5.1 Unix socket');
    db=new DataSource({type:'postgres',host:socket,username:'postgres',database:'postgres',extra:{options:`-c search_path=${schema},public`}});await db.initialize();await db.query(`CREATE SCHEMA ${schema}`);
    await db.query('CREATE TABLE users(id uuid PRIMARY KEY,tenant_id text);CREATE TABLE organization_units(id uuid PRIMARY KEY)');
    await db.query('INSERT INTO users VALUES($1,$3),($2,$4),($5,$3)',[user,otherUser,tenant,otherTenant,person]);
    await db.query('INSERT INTO organization_units VALUES($1),($2),($3),($4)',[primary,secondary,secondary2,newPrimary]);
    await db.transaction(async m=>new AbnormalResponsibilityHistory1796622000000().up({query:(sql:string,params?:unknown[])=>m.query(sql,params)} as QueryRunner));
    await db.query('ALTER TABLE abnormal_responsibility_documents ADD COLUMN test_batch_id uuid');
    await db.query(`CREATE ROLE ${role} NOLOGIN;GRANT USAGE ON SCHEMA ${schema} TO ${role};GRANT SELECT ON ALL TABLES IN SCHEMA ${schema} TO ${role}`);
    query=new ResponsibilityHistoryQuery(db);
    new ResponsibilityHistoryFilterSource(registry,db).onModuleInit();
    rows=new TableFilterController(new FieldCandidateService(db),registry,{listEnabled:async()=>[]} as never,db);
  });
  afterAll(async()=>{if(db?.isInitialized){await db.query(`DROP SCHEMA ${schema} CASCADE;DROP ROLE ${role}`);await db.destroy();}});
  beforeEach(async()=>{
    await db.query('TRUNCATE abnormal_responsibility_sources,abnormal_responsibility_facts,abnormal_responsibility_documents CASCADE');
    await db.query("UPDATE abnormal_responsibility_coverage SET status='COMPLETE',sources='[\"synthetic\"]',verified_from='2020-01-01',verified_through=now(),unresolved_records=0,note='隔离合成数据覆盖完整'");
  });
  const doc=async(code='EXTRA_LOGISTICS',status='CONFIRMED',docTenant=tenant,number=`SYN-${randomUUID()}`)=>(await db.query(`INSERT INTO abnormal_responsibility_documents(tenant_id,document_no,category_code,category_name,subcategory_names,status,confirmed_at,confirmation_evidence,created_by,updated_by,primary_department_id) VALUES($1,$2,$3,'合成大类','["品质原因","交付原因"]',$4,now(),'{}',$5::uuid,$5::text,$6) RETURNING id`,[docTenant,number,code,status,docTenant===tenant?user:otherUser,primary]))[0].id as string;
  const fact=async(documentId:string,type='DEPARTMENT',id=secondary,options:{primary?:string;secondary?:string;status?:string;amount?:string;tenant?:string}={})=>db.query(`INSERT INTO abnormal_responsibility_facts(tenant_id,document_id,subject_type,subject_id,subject_name,primary_department_id,secondary_department_id,confirmation_status,responsibility_nature,responsibility_facts,bearing_amount,confirmed_by,confirmed_at) VALUES($1,$2,$3,$4,'合成主体',$5,$6,$7,'管理责任','已核实的实际履职偏差',$8,$9,now())`,[options.tenant??tenant,documentId,type,id,options.primary??primary,options.secondary??(type==='DEPARTMENT'?id:secondary),options.status??'CONFIRMED',options.amount??'0.00',options.tenant===otherTenant?otherUser:user]);
  it('counts all major categories, includes all secondary categories, deduplicates subjects/documents and preserves zero amounts',async()=>{
    const a=await doc(),b=await doc('POWDER_SCRAP'),c=await doc();
    for(const id of [a,b,c]){await fact(id);await fact(id);await fact(id,'PERSONNEL',person);await fact(id,'PERSONNEL',person);}
    await fact(a,'DEPARTMENT',secondary2);
    const result=await query.batch(request(),actor);
    expect(result.subjects.map(s=>[s.totalResponsibilityCount,s.categoryResponsibilityCount])).toEqual([[3,2],[3,2],[1,1],[3,2]]);
    for(const s of result.subjects)expect(s.categoryResponsibilityCount!).toBeLessThanOrEqual(s.totalResponsibilityCount!);
    expect((await query.batch(request('POWDER_SCRAP'),actor)).subjects[0].categoryResponsibilityCount).toBe(1);
  });
  it('excludes marked test responsibility documents from formal history counts',async()=>{
    const formal=await doc(),test=await doc();await fact(formal,'PERSONNEL',person);await fact(test,'PERSONNEL',person);
    await db.query('UPDATE abnormal_responsibility_documents SET test_batch_id=$2::uuid WHERE id=$1::uuid',[test,randomUUID()]);
    const result=await query.batch(request(),actor);
    expect(result.subjects.find(s=>s.type==='PERSONNEL'&&s.id===person)).toMatchObject({totalResponsibilityCount:1,categoryResponsibilityCount:1});
  });
  it('excludes unconfirmed, excluded, pending-review, withdrawn, void, foreign-tenant and current source aliases',async()=>{
    for(const state of ['WITHDRAWN','VOID','PENDING_REVIEW']){const id=await doc('EXTRA_LOGISTICS',state);await fact(id);}
    const proposed=await doc();await fact(proposed,'PERSONNEL',person,{status:'SUGGESTED'});await fact(proposed,'DEPARTMENT',secondary,{status:'EXCLUDED'});
    const foreign=await doc('EXTRA_LOGISTICS','CONFIRMED',otherTenant);await fact(foreign,'PERSONNEL',person,{tenant:otherTenant});
    const current=await doc();await fact(current);await fact(current,'PERSONNEL',person);
    const alias=randomUUID();await db.query("INSERT INTO abnormal_responsibility_sources(tenant_id,source_system,source_document_id,document_id) VALUES($1,'legacy',$2,$3),($1,'migrated',$4,$3)",[tenant,alias,current,randomUUID()]);
    expect((await query.batch(request('EXTRA_LOGISTICS',alias),actor)).subjects.map(s=>s.totalResponsibilityCount)).toEqual([0,0,0,0]);
    expect((await query.batch(request('EXTRA_LOGISTICS',current),actor)).subjects[0].totalResponsibilityCount).toBe(0);
  });
  it('does not infer department responsibility from personnel, or rewrite history after organization changes',async()=>{
    const a=await doc();await fact(a,'PERSONNEL',person);
    const b=await doc();await fact(b,'DEPARTMENT',secondary);
    expect((await query.batch(request(),actor)).subjects.map(s=>s.totalResponsibilityCount)).toEqual([1,1,0,1]);
    // Query another current primary; the saved historical primary remains authoritative.
    const input={categoryCode:'EXTRA_LOGISTICS',subjects:[subject('PRIMARY_DEPARTMENT',newPrimary),subject('PERSONNEL',person)]};
    expect((await query.batch(input,actor)).subjects.map(s=>s.totalResponsibilityCount)).toEqual([0,1]);
  });
  it('reports incomplete/unknown coverage without converting verified zero into a complete zero',async()=>{
    await db.query("UPDATE abnormal_responsibility_coverage SET status='PARTIAL',unresolved_records=5 WHERE tenant_id=$1",[tenant]);
    const result=await query.batch(request(),actor);expect(result.coverage.status).toBe('PARTIAL');expect(result.subjects[0]).toMatchObject({totalResponsibilityCount:null,categoryResponsibilityCount:null,verifiedTotalCount:0});
    await db.query('DELETE FROM abnormal_responsibility_coverage WHERE tenant_id=$1',[tenant]);
    expect((await query.batch(request(),actor)).coverage.status).toBe('UNKNOWN');
    await db.query("INSERT INTO abnormal_responsibility_coverage(tenant_id,status,note) VALUES($1,'COMPLETE','合成完整')",[tenant]);
  });
  it('uses independent summary/detail permissions and scopes without falsely promising matching drilldown',async()=>{
    const a=await doc();await fact(a,'PERSONNEL',person);
    const permissions=[`${HISTORY}:*:read`,...['subject_type','subject_id','total_responsibility_count','category_responsibility_count'].map(f=>`${HISTORY}:${f}:read`)];
    const scoped={...actor,isSystemAdmin:false,permissions,tableDataScopes:[{resource:HISTORY,scope:'ALL'}]};
    const result=await query.batch(request(),scoped);expect(result.subjects[3]).toMatchObject({totalResponsibilityCount:1,canDrillTotal:false});
    permissions.push(`${HISTORY_DETAILS}:*:read`,`${HISTORY_DETAILS}:document_no:read`,`${HISTORY_DETAILS}:category_name:read`);
    expect((await query.batch(request(),scoped)).subjects[3].canDrillTotal).toBe(false);
    scoped.tableDataScopes.push({resource:HISTORY_DETAILS,scope:'ALL'});
    expect((await query.batch(request(),scoped)).subjects[3].canDrillTotal).toBe(true);
  });
  it('returns deduplicated matching drilldown through the actual standard table endpoint',async()=>{
    const a=await doc(),b=await doc('POWDER_SCRAP'),c=await doc();
    for(const id of [a,b,c]){await fact(id);await fact(id,'DEPARTMENT',secondary2);}
    const req={user:{sub:user,tenantId:tenant,permissions:['*'],isSystemAdmin:true}} as never;
    const context={subjectType:'PRIMARY_DEPARTMENT',subjectId:primary};
    const all=await rows.rows({resource:HISTORY_DETAILS,context:JSON.stringify(context)},req);
    const category=await rows.rows({resource:HISTORY_DETAILS,context:JSON.stringify({...context,categoryCode:'EXTRA_LOGISTICS'})},req);
    expect(all.total).toBe(3);expect(all.rows).toHaveLength(3);expect(new Set(all.rows.map(r=>r.id)).size).toBe(3);
    expect(category.total).toBe(2);expect(category.rows).toHaveLength(2);
    const summary=await query.batch(request(),actor);expect(summary.subjects[0].totalResponsibilityCount).toBe(all.total);expect(summary.subjects[0].categoryResponsibilityCount).toBe(category.total);
    await expect(rows.rows({resource:HISTORY_DETAILS,context:'{}'},req)).rejects.toThrow();
  });
  it('omits ungranted metric values while allowing the independently granted metric',async()=>{
    const permissions=[`${HISTORY}:*:read`,...['subject_type','subject_id','total_responsibility_count'].map(f=>`${HISTORY}:${f}:read`)];
    const limited={...actor,isSystemAdmin:false,permissions,tableDataScopes:[{resource:HISTORY,scope:'ALL'}]};
    const result=await query.batch(request(),limited);expect(result.readableMetrics).toEqual({total:true,category:false});
    expect(result.subjects[0].totalResponsibilityCount).toBe(0);expect(Object.hasOwn(result.subjects[0],'categoryResponsibilityCount')).toBe(false);expect(Object.hasOwn(result.subjects[0],'verifiedCategoryCount')).toBe(false);
  });
  it('enforces real RLS for a non-owner, non-superuser connection identity',async()=>{
    const own=await doc(),foreign=await doc('EXTRA_LOGISTICS','CONFIRMED',otherTenant);
    await fact(own);await fact(foreign,'DEPARTMENT',secondary,{tenant:otherTenant});
    await db.transaction(async m=>{
      await m.query(`SET LOCAL ROLE ${role}`);await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
      const visible:Array<{id:string}>=await m.query('SELECT id FROM abnormal_responsibility_documents');expect(visible.map(r=>r.id)).toEqual([own]);
      const facts:Array<{document_id:string}>=await m.query('SELECT document_id FROM abnormal_responsibility_facts');expect(facts.map(r=>r.document_id)).toEqual([own]);
    });
  });
  it('uses one bounded aggregation for a realistic synthetic history and records the SQL plan',async()=>{
    await db.query(`INSERT INTO abnormal_responsibility_documents(tenant_id,document_no,category_code,category_name,status,confirmed_at,confirmation_evidence,created_by,updated_by)
      SELECT $1,'SYN-'||n,CASE WHEN n%2=0 THEN 'EXTRA_LOGISTICS' ELSE 'DESIGN_CHANGE' END,'合成大类','CONFIRMED',now(),'{}',$2::uuid,$2::text FROM generate_series(1,5000) n`,[tenant,user]);
    await db.query(`INSERT INTO abnormal_responsibility_facts(tenant_id,document_id,subject_type,subject_id,subject_name,primary_department_id,secondary_department_id,confirmation_status,responsibility_nature,responsibility_facts,bearing_amount,confirmed_by,confirmed_at)
      SELECT $1::text,id,'DEPARTMENT',$2::uuid,'合成主体',$3::uuid,$2::uuid,'CONFIRMED','管理责任','合成核实事实',0,$4::uuid,now() FROM abnormal_responsibility_documents WHERE tenant_id=$1::text`,[tenant,secondary,primary,user]);
    await db.query('ANALYZE abnormal_responsibility_facts;ANALYZE abnormal_responsibility_documents');
    const params:unknown[]=[tenant];const relation=historyRelation(params,request(),actor);
    const [result]=await db.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${relation} SELECT type,id,COUNT(DISTINCT document_id) FROM matched GROUP BY type,id`,params);
    const plan=result['QUERY PLAN'][0];expect(plan['Execution Time']).toBeLessThan(8000);
    console.info('Synthetic history SQL plan:',JSON.stringify({documents:5000,executionMs:plan['Execution Time'],planningMs:plan['Planning Time']}));
    const counts=await query.batch(request(),actor);expect(counts.subjects[0]).toMatchObject({totalResponsibilityCount:5000,categoryResponsibilityCount:2500});
  });
  it('reflects exclusion and revocation without changing previously captured AI inputs',async()=>{
    const id=await doc();await fact(id,'PERSONNEL',person);const snapshot=await query.batch(request(),actor);
    await db.query("UPDATE abnormal_responsibility_facts SET confirmation_status='EXCLUDED',version=version+1 WHERE document_id=$1",[id]);
    expect((await query.batch(request(),actor)).subjects[3].totalResponsibilityCount).toBe(0);
    expect(snapshot.subjects[3].totalResponsibilityCount).toBe(1);
  });
  it('enforces one canonical responsibility number across old and new source aliases',async()=>{
    const id=await doc('EXTRA_LOGISTICS','CONFIRMED',tenant,'SYN-CANONICAL-001');await fact(id);await fact(id,'DEPARTMENT',secondary2);
    await db.query("INSERT INTO abnormal_responsibility_sources(tenant_id,source_system,source_document_id,document_id) VALUES($1,'legacy','old-001',$2),($1,'extra-logistics','new-001',$2)",[tenant,id]);
    await expect(doc('POWDER_SCRAP','CONFIRMED',tenant,'SYN-CANONICAL-001')).rejects.toMatchObject({code:'23505'});
    expect((await query.batch(request(),actor)).subjects[0]).toMatchObject({totalResponsibilityCount:1,categoryResponsibilityCount:1});
    await expect(db.query(`INSERT INTO abnormal_responsibility_facts(tenant_id,document_id,subject_type,subject_id,subject_name,confirmation_status,responsibility_nature,responsibility_facts,confirmed_by,confirmed_at) VALUES($1,$2,'DEPARTMENT',$3,'合成','CONFIRMED','管理','合成事实',$4,now())`,[tenant,id,secondary,user])).rejects.toMatchObject({code:'23514'});
  });
  it('captures all six metric families and authorized evidence in one immutable historical snapshot',async()=>{
    const a=await doc(),b=await doc('POWDER_SCRAP');
    for(const id of [a,b]){await fact(id);await fact(id,'PERSONNEL',person);}
    await db.query("UPDATE abnormal_responsibility_facts SET cause='合成相近原因',corrective_action='合成整改措施',corrective_followup='已告知且核实落实' WHERE document_id=$1",[a]);
    const snapshot=await db.transaction('REPEATABLE READ',async m=>{
      await m.query("SELECT set_config('app.tenant_id',$1,true)",[tenant]);
      return query.captureIn(m,request(),actor);
    });
    expect(snapshot.summary.subjects[0]).toMatchObject({totalResponsibilityCount:2,categoryResponsibilityCount:1});
    expect(snapshot.records).toHaveLength(2);expect(snapshot.facts).toHaveLength(6);expect(snapshot.detailPermission).toBe('ALLOWED');
    expect(snapshot.facts.some(f=>f.documentId===a&&f.values.corrective_action==='合成整改措施')).toBe(true);
    const limited=await db.transaction(m=>query.captureIn(m,request(),actor,1));expect(limited.truncated).toBe(true);expect(limited.records).toHaveLength(1);
    await db.query("UPDATE abnormal_responsibility_facts SET cause='后续改判原因',confirmation_status='EXCLUDED' WHERE document_id=$1",[a]);
    expect(snapshot.facts.some(f=>f.values.cause==='合成相近原因')).toBe(true);
  });
  it('crops AI historical facts by independent field and data access without substituting zero',async()=>{
    const a=await doc();await fact(a,'PERSONNEL',person);
    const permissions=[`${HISTORY}:*:read`,`${HISTORY_DETAILS}:*:read`,`${HISTORY_FACTS}:*:read`,...['subject_type','subject_id','total_responsibility_count','category_responsibility_count'].map(f=>`${HISTORY}:${f}:read`),...['document_no','category_name'].map(f=>`${HISTORY_DETAILS}:${f}:read`),`${HISTORY_FACTS}:cause:read`];
    const limited={...actor,isSystemAdmin:false,permissions,tableDataScopes:[{resource:HISTORY,scope:'ALL'},{resource:HISTORY_DETAILS,scope:'ALL'}]};
    const captured=await db.transaction(m=>query.captureIn(m,request(),limited));
    expect(captured.summary.subjects[3].totalResponsibilityCount).toBe(1);expect(captured.facts).toEqual([]);
    limited.tableDataScopes.push({resource:HISTORY_FACTS,scope:'ALL'});
    const cropped=await db.transaction(m=>query.captureIn(m,request(),limited));
    expect(cropped.detailPermission).toBe('PARTIAL');expect(cropped.facts).toHaveLength(1);expect(cropped.facts[0].values).toEqual({cause:null});
    expect(Object.keys(cropped.records[0].values).sort()).toEqual(['category_name','document_no']);
  });
  it('uses only the current formally confirmed revision for counts, both drilldowns and AI facts while retaining prior snapshots',async()=>{
    const id=await doc();await fact(id);await fact(id,'PERSONNEL',person);const old=await db.transaction(m=>query.captureIn(m,request(),actor));
    await fact(id,'DEPARTMENT',secondary2);await db.query('UPDATE abnormal_responsibility_facts SET responsibility_revision=2 WHERE document_id=$1 AND subject_id=$2',[id,secondary2]);await db.query('UPDATE abnormal_responsibility_documents SET current_revision=2 WHERE id=$1',[id]);
    const summary=await query.batch(request(),actor);expect(summary.subjects.map(subject=>[subject.totalResponsibilityCount,subject.categoryResponsibilityCount])).toEqual([[1,1],[0,0],[1,1],[0,0]]);
    const req={user:{sub:user,tenantId:tenant,permissions:['*'],isSystemAdmin:true}} as never;
    for(const categoryCode of [undefined,'EXTRA_LOGISTICS']){for(const [subjectId,expected] of [[secondary,0],[secondary2,1]] as const){const context={subjectType:'SECONDARY_DEPARTMENT',subjectId,...(categoryCode?{categoryCode}:{})},result=await rows.rows({resource:HISTORY_DETAILS,context:JSON.stringify(context)},req);expect(result.total).toBe(expected);expect(result.rows).toHaveLength(expected);}}
    const current=await db.transaction(m=>query.captureIn(m,request(),actor));expect(current.facts).toHaveLength(2);expect(current.facts.every(fact=>fact.subject.id!==person&&fact.subject.id!==secondary)).toBe(true);expect(old.facts.some(fact=>fact.subject.id===person)).toBe(true);expect(await db.query('SELECT id FROM abnormal_responsibility_facts WHERE document_id=$1',[id])).toHaveLength(3);
  });

});
