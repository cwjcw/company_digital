import type { MigrationInterface, QueryRunner } from 'typeorm';
const legacyTables=['abnormal_responsibility_requests','abnormal_responsibility_judgments','abnormal_categories','abnormal_cost_attachments'];
/** Final cutover protection; original rows/statuses/files and all permissions
 * remain retained. New basics, independent orders and new workflows stay live. */
export class LegacyAbnormalCostReadonly1796622300000 implements MigrationInterface {
  name='LegacyAbnormalCostReadonly1796622300000';
  async up(r:QueryRunner):Promise<void>{
    // First finish old writers, then lock their complete remaining queue. A
    // dispatcher cannot claim SKIP LOCKED rows while cutover is in progress.
    await r.query(`LOCK TABLE ${legacyTables.join(',')} IN SHARE ROW EXCLUSIVE MODE`);
    const notices:Array<{status:string;locked_at:string|null}>=await r.query("SELECT id,status,locked_at FROM notification_outbox WHERE event_type='workflow.abnormal.judgment_assigned' AND status IN('PENDING','FAILED','PROCESSING') FOR UPDATE");
    if(notices.some(row=>row.status==='PROCESSING'))throw Error('LEGACY_ABNORMAL_NOTIFICATION_IN_FLIGHT_REVIEW_REQUIRED');
    await r.query(`CREATE FUNCTION guard_retired_abnormal_cost() RETURNS trigger LANGUAGE plpgsql AS $body$
      BEGIN RAISE EXCEPTION 'LEGACY_ABNORMAL_COST_RETIRED' USING ERRCODE='55000'; END $body$`);
    for(const table of legacyTables)await r.query(`CREATE TRIGGER tr_legacy_abnormal_readonly BEFORE INSERT OR UPDATE OR DELETE ON ${table} FOR EACH ROW EXECUTE FUNCTION guard_retired_abnormal_cost()`);
    const rules=await r.query("SELECT id,tenant_id,enabled,version FROM notification_rules WHERE event_type='workflow.abnormal.judgment_assigned' AND enabled FOR UPDATE");
    for(const rule of rules){
      await r.query("UPDATE notification_rules SET enabled=false,version=version+1,updated_at=now(),updated_by=NULL WHERE tenant_id=$1 AND id=$2::uuid",[rule.tenant_id,rule.id]);
      await r.query(`INSERT INTO audit_logs(tenant_id,resource,record_id,action,before_json,after_json,request_id,source)
        VALUES($1,'notification-rules',$2,'abnormal.legacy.rule_retired',$3::jsonb,$4::jsonb,'migration:1796622300000','api')`,[rule.tenant_id,rule.id,JSON.stringify({enabled:true,version:rule.version}),JSON.stringify({enabled:false,version:rule.version+1,executionSource:'system'})]);
    }
    const queued=await r.query("UPDATE notification_outbox SET status='FAILED',failed_at=now(),next_retry_at=NULL,last_error='LEGACY_ABNORMAL_COST_RETIRED',locked_at=NULL,locked_by=NULL,updated_at=now(),version=version+1 WHERE event_type='workflow.abnormal.judgment_assigned' AND status IN('PENDING','FAILED') AND (last_error IS DISTINCT FROM 'LEGACY_ABNORMAL_COST_RETIRED' OR next_retry_at IS NOT NULL) RETURNING id,tenant_id");
    for(const notice of queued)await r.query(`INSERT INTO audit_logs(tenant_id,resource,record_id,action,after_json,request_id,source)
      VALUES($1,'notification-outbox',$2,'abnormal.legacy.notice_quarantined','{"reason":"LEGACY_ABNORMAL_COST_RETIRED","executionSource":"system"}'::jsonb,'migration:1796622300000','api')`,[notice.tenant_id,notice.id]);
    // Record non-sensitive retained quantities, never infer responsibility.
    for(const table of legacyTables)await r.query(`INSERT INTO audit_logs(tenant_id,resource,record_id,action,after_json,request_id,source)
      SELECT tenant_id,$1,NULL,'abnormal.legacy.table_readonly',jsonb_build_object('retainedRows',count(*),'originalStatesPreserved',true,'executionSource','system'),'migration:1796622300000','api' FROM ${table} GROUP BY tenant_id`,[table]);
  }
  async down(r:QueryRunner):Promise<void>{
    for(const table of legacyTables)await r.query(`DROP TRIGGER IF EXISTS tr_legacy_abnormal_readonly ON ${table}`);
    await r.query('DROP FUNCTION IF EXISTS guard_retired_abnormal_cost()');
    // Restore only the unchanged rule version disabled by this migration.
    // Quarantined notices require manual review; never replay stale messages.
    await r.query(`UPDATE notification_rules rule SET enabled=true,version=rule.version+1,updated_at=now(),updated_by=NULL
      FROM audit_logs audit WHERE audit.tenant_id=rule.tenant_id AND audit.record_id=rule.id::text
        AND audit.action='abnormal.legacy.rule_retired' AND audit.request_id='migration:1796622300000'
        AND rule.enabled=false AND rule.version=(audit.after_json->>'version')::integer`);
  }
}
