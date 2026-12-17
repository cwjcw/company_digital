/** Reconcile daily API runs with generic audit rows; audit_logs.record_id is varchar. */
export const priorFinanceDailyMovementSql = `SELECT r.id,r.changed_count AS "changedCount",r.completed_at AS "completedAt",r.source_summary AS "sourceSummary"
  FROM finance_e10_movement_runs r JOIN audit_logs a ON a.tenant_id=r.tenant_id AND a.record_id=r.id::text AND a.resource='finance-e10-changes' AND a.action='finance.movements.started'
  WHERE r.tenant_id=$1 AND r.status='SUCCESS' AND a.request_id LIKE $2 ORDER BY a.created_at DESC LIMIT 1`;

/** One daily attempt can start either or both stages; request_id is the shared attempt identity. */
export const priorFinanceDailyAttemptCountSql = `SELECT count(DISTINCT request_id)::integer count FROM audit_logs
  WHERE tenant_id=$1 AND request_id LIKE $2 AND (
   (resource='finance-daily-orchestration' AND action='finance.daily.attempt.started') OR
   (resource='finance-e10-lines' AND action='finance.e10.refresh.started') OR
   (resource='finance-e10-changes' AND action='finance.movements.started'))`;

export const reserveFinanceDailyAttemptSql = `SELECT count(DISTINCT request_id)::integer count FROM audit_logs
  WHERE tenant_id=$1 AND request_id LIKE $2 AND (
   (resource='finance-daily-orchestration' AND action='finance.daily.attempt.started') OR
   (resource='finance-e10-lines' AND action='finance.e10.refresh.started') OR
   (resource='finance-e10-changes' AND action='finance.movements.started'))`;

const financeRunPollColumns:Record<string,string>={
 finance_e10_runs:'status,changed_count AS "changedCount",error_summary AS "errorSummary",source_summary AS "sourceSummary",page_count AS "pageCount",line_count AS "lineCount",started_at AS "startedAt",completed_at AS "completedAt"',
 finance_e10_movement_runs:'status,changed_count AS "changedCount",error_summary AS "errorSummary",source_summary AS "sourceSummary",started_at AS "startedAt",completed_at AS "completedAt"'
};
/** Use only the persisted contract of each run table; table names are a fixed allowlist. */
export function financeRunPollSql(table:string):string {
 const columns=financeRunPollColumns[table];
 if(!columns)throw Object.assign(new Error('Unsupported finance run table'),{code:'FINANCE_RUN_TABLE_INVALID'});
 return `SELECT ${columns} FROM ${table} WHERE tenant_id=$1::varchar AND id=$2::uuid`;
}

export const priorFinanceDailyBalanceSql = `SELECT r.id FROM finance_e10_runs r JOIN audit_logs a ON a.tenant_id=r.tenant_id AND a.record_id=r.id::text AND a.resource='finance-e10-lines' AND a.action='finance.e10.refresh.started'
  WHERE r.tenant_id=$1 AND r.status='SUCCESS' AND a.request_id LIKE $2 ORDER BY a.created_at DESC LIMIT 1`;
