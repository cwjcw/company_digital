import type { ResponsibilityHistoryResponse } from './abnormal-responsibility-history';

export type LogisticsAiSubjectType = 'DEPARTMENT' | 'PERSONNEL' | 'THIRD_PARTY';
export type LogisticsAiRatio = string | null;
export type LogisticsAiOutput = {
  outcome: 'NEEDS_INFORMATION' | 'SUGGESTION'; questions: string[];
  verified_facts: string; incident_nature: 'A' | 'B' | 'C' | 'SUPPLIER' | 'REVIEW'; reasoning: string;
  basic_skill: { decision: 'YES' | 'NO' | 'UNKNOWN' | 'NOT_APPLICABLE'; skill: string; basis: string; deviation: string; causality: string };
  history_analysis: { total_count_interpretation: string; category_count_interpretation: string; same_cause_analysis: string; same_cause_confirmed_count: number | null; cited_document_ids: string[] };
  ratios: { company: LogisticsAiRatio; department: LogisticsAiRatio; personnel: LogisticsAiRatio; third_party: LogisticsAiRatio };
  subjects: Array<{ subject_type: LogisticsAiSubjectType; subject_id: string; responsibility_nature: string; facts: string; causality: string; rule_references: string[]; evidence_ids: string[]; suggested_ratio: LogisticsAiRatio }>;
  corrective_action: string; corrective_due_on: string | null;
};

/** Built by authorized server Query Services, never accepted as a client judgment. */
export type LogisticsAiEvidence = {
  schemaVersion: 1; documentId: string; contentVersion: number; queriedAt: string;
  actualAmount: string; incident: Record<string, unknown>;
  subjects: Array<{ type: LogisticsAiSubjectType; id: string; position?: string; duties?: string }>;
  evidence: Array<{ id: string; status: 'READ' | 'UNAVAILABLE' | 'FAILED'; text: string | null; reason?: string }>;
  rules: Array<{ reference: string; version: string; text: string }>;
  history: ResponsibilityHistoryResponse;
  historicalRecords: Array<{ id: string; values: Record<string, unknown> }>;
  historyDetails: { permission: 'ALLOWED' | 'DENIED' | 'PARTIAL'; truncated: boolean; note: string };
};
