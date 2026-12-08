import type { TablePermissionFieldDefinition } from './index';

/** Stable business identities. Labels can change without changing statistics. */
export const abnormalMajorCategories = [
  { code: 'PROCESS_REPLENISHMENT', name: '内部制程不良补料' },
  { code: 'OBSOLETE_MATERIAL', name: '呆滞物料报废' },
  { code: 'POWDER_SCRAP', name: '粉末报废' },
  { code: 'ABNORMAL_LABOR', name: '异常工时' },
  { code: 'DESIGN_CHANGE', name: '设变费用' },
  { code: 'EXTRA_LOGISTICS', name: '额外运杂费' }
] as const;
export const responsibilitySubjectTypes = ['PRIMARY_DEPARTMENT', 'SECONDARY_DEPARTMENT', 'PERSONNEL'] as const;
export type ResponsibilitySubjectType = typeof responsibilitySubjectTypes[number];
export type ResponsibilitySubject = { type: ResponsibilitySubjectType; id: string };
export type ResponsibilityHistoryRequest = { categoryCode: string; excludedDocumentId?: string | null; subjects: ResponsibilitySubject[] };
export type ResponsibilityHistoryCoverage = {
  status: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN'; sources: string[];
  verifiedFrom: string | null; verifiedThrough: string | null; unresolvedRecords: number | null; note: string;
};
export type ResponsibilityHistoryCounts = ResponsibilitySubject & {
  totalResponsibilityCount?: number | null; categoryResponsibilityCount?: number | null;
  verifiedTotalCount?: number; verifiedCategoryCount?: number;
  canDrillTotal: boolean; canDrillCategory: boolean;
};
export type ResponsibilityHistoryResponse = {
  queriedAt: string; categoryCode: string; excludedDocumentId: string | null;
  readableMetrics: { total: boolean; category: boolean };
  coverage: ResponsibilityHistoryCoverage; subjects: ResponsibilityHistoryCounts[];
};
export type ResponsibilityHistorySnapshot = {
  schemaVersion: 1; summary: ResponsibilityHistoryResponse;
  detailPermission: 'ALLOWED' | 'DENIED' | 'PARTIAL'; truncated: boolean;
  records: Array<{ id: string; subjects: ResponsibilitySubject[]; values: Record<string, unknown> }>;
  facts: Array<{ documentId: string; subject: ResponsibilitySubject; values: Record<string, unknown> }>;
};
/** Subject-specific fields are granted independently from whole-document data. */
export const responsibilityHistoryFactColumns = {
  subject_name:'subject_name', historical_primary_department:'primary_department_name', historical_secondary_department:'secondary_department_name',
  historical_department_assignments:'department_snapshots', position_snapshot:'position_snapshot', responsibility_nature:'responsibility_nature', responsibility_facts:'responsibility_facts',
  cause:'cause', corrective_action:'corrective_action', corrective_followup:'corrective_followup',
  rule_evidence:'rule_evidence', subject_bearing_ratio:'bearing_ratio', subject_bearing_amount:'bearing_amount'
} as const;
export const responsibilityHistoryFactFields: TablePermissionFieldDefinition[] = [
  {key:'historical_department_assignments',label:'历史责任部门及岗位身份',type:'structured',editable:false,filterable:false},
  ...Object.entries({subject_name:'责任主体',historical_primary_department:'历史一级部门',historical_secondary_department:'历史二级部门',position_snapshot:'历史岗位',responsibility_nature:'责任性质',responsibility_facts:'责任事实',cause:'具体异常原因',corrective_action:'历史整改措施',corrective_followup:'整改落实情况',rule_evidence:'责任制度依据'}).map(([key,label])=>({key,label,type:'text' as const,editable:false,filterable:false})),
  {key:'subject_bearing_ratio',label:'主体承担比例',type:'number',format:'percentage',percentageScale:'percent',editable:false,filterable:false},
  {key:'subject_bearing_amount',label:'主体承担金额',type:'number',format:'currency',exactNumeric:true,editable:false,filterable:false}
];
export const responsibilityHistorySummaryFields: TablePermissionFieldDefinition[] = [
  { key: 'subject_type', label: '责任主体类型', type: 'text', editable: false },
  { key: 'subject_id', label: '责任主体', type: 'text', editable: false },
  { key: 'total_responsibility_count', label: '历史责任总次数', type: 'number', format: 'integer', editable: false, filterable: false },
  { key: 'category_responsibility_count', label: '该类责任次数', type: 'number', format: 'integer', editable: false, filterable: false }
];
export const responsibilityHistoryDetailFields: TablePermissionFieldDefinition[] = [
  { key: 'document_no', label: '责任单号', type: 'text', editable: false },
  { key: 'category_code', label: '异常大类编码', type: 'text', editable: false },
  { key: 'category_name', label: '异常大类', type: 'text', editable: false },
  { key: 'subcategory_names', label: '异常二级分类', type: 'text', multiple: true, editable: false },
  { key: 'initiated_on', label: '发起日期', type: 'date', editable: false },
  { key: 'confirmed_at', label: '责任确认日期', type: 'datetime', editable: false },
  { key: 'primary_department_id', label: '历史一级责任部门', type: 'department', editable: false },
  { key: 'reason', label: '判定依据', type: 'text', editable: false },
  { key: 'bearing_amount', label: '承担金额', type: 'number', format: 'currency', exactNumeric: true, editable: false }
];
