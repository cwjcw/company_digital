import { extraLogisticsApprovalFields } from '@kdos/contracts';
const taskKeys=new Set(['stage_key','assignee_id','status','due_at','completed_at','represented_roles']);
const complex=new Set(['responsibility_decisions','approval_history']);
/** A server-owned projection of the instance's frozen original business data.
 * Returning/reopening a form never exposes a newer instance to an old assignee. */
const snapshot="(CASE WHEN task.review_snapshot='{}'::jsonb THEN instance.business_snapshot ELSE task.review_snapshot END)";
export const approvalRecordSource=`(SELECT task.*,${snapshot} AS business_snapshot,instance.definition_snapshot AS workflow_snapshot,instance.initial_content_version,instance.content_version AS instance_content_version,instance.review_round AS instance_review_round,
  expense.version AS expense_version,expense.workflow_instance_id AS current_workflow_instance_id,expense.status AS current_expense_status,expense.current_stage,
  CASE WHEN instance.id=expense.workflow_instance_id THEN expense.status WHEN instance.status='ACTIVE' THEN 'APPROVING' ELSE instance.status END AS expense_status,
  ${extraLogisticsApprovalFields.filter(field=>!taskKeys.has(field.key)&&!complex.has(field.key)&&!['expense_status','opinion','financial_confirmation'].includes(field.key)).map(field=>{
    if(field.key==='document_no')return 'expense.document_no';
    if(field.key.endsWith('_responsibility_count'))return `NULL::integer AS ${field.key}`;
    const value=`${snapshot}->>'${field.key}'`;
    return `${field.multiple||['structured','attachment'].includes(field.type)?`${snapshot}->'${field.key}'`:field.type==='number'?`NULLIF(${value},'')::numeric`:field.type==='date'?`NULLIF(${value},'')::date`:field.type==='datetime'?`NULLIF(${value},'')::timestamptz`:value} AS ${field.key}`;
  }).join(',')},NULL::jsonb responsibility_decisions,NULL::jsonb approval_history,
  (SELECT event.opinion FROM extra_logistics_approval_events event WHERE event.tenant_id=task.tenant_id AND event.task_id=task.id AND event.event_type IN('DRAFT_SAVED','APPROVED','RETURNED') ORDER BY event.created_at DESC,event.id DESC LIMIT 1) opinion,
  EXISTS(SELECT 1 FROM extra_logistics_approval_events event WHERE event.tenant_id=task.tenant_id AND event.task_id=task.id AND event.event_type='APPROVED' AND event.content_version=task.content_version AND task.status='APPROVED' AND event.after_json->>'financialConfirmed'='true') financial_confirmation
  FROM extra_logistics_approval_tasks task JOIN abnormal_workflow_instances instance ON instance.tenant_id=task.tenant_id AND instance.id=task.workflow_instance_id AND instance.business_id=task.expense_id
  JOIN extra_logistics_expenses expense ON expense.tenant_id=task.tenant_id AND expense.id=task.expense_id WHERE expense.deleted_at IS NULL)`;
