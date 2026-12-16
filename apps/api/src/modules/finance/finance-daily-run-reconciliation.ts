/** Reconcile daily API runs with generic audit rows; audit_logs.record_id is varchar. */
export const priorFinanceDailyMovementSql = `SELECT r.id,r.changed_count AS "changedCount",r.completed_at AS "completedAt",r.source_summary AS "sourceSummary"
  FROM finance_e10_movement_runs r JOIN audit_logs a ON a.tenant_id=r.tenant_id AND a.record_id=r.id::text AND a.resource='finance-e10-changes' AND a.action='finance.movements.started'
  WHERE r.tenant_id=$1 AND r.status='SUCCESS' AND a.request_id LIKE $2 ORDER BY a.created_at DESC LIMIT 1`;

export const priorFinanceDailyAttemptCountSql = `SELECT count(DISTINCT request_id)::integer count FROM audit_logs WHERE tenant_id=$1 AND resource='finance-e10-lines' AND action='finance.e10.refresh.started' AND request_id LIKE $2`;

export const priorFinanceDailyBalanceSql = `SELECT r.id FROM finance_e10_runs r JOIN audit_logs a ON a.tenant_id=r.tenant_id AND a.record_id=r.id::text AND a.resource='finance-e10-lines' AND a.action='finance.e10.refresh.started'
  WHERE r.tenant_id=$1 AND r.status='SUCCESS' AND a.request_id LIKE $2 ORDER BY a.created_at DESC LIMIT 1`;
