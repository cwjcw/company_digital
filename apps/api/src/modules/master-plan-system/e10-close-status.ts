/** Order approval, normal completion and a specified close are independent.
 * Only trusted SQL aliases from query services are accepted here.
 * The finance importer publishes the raw rows and source_missing atomically.
 */
export type E10CloseLevel = 'allocation' | 'item' | 'order';
export function e10CloseSql(row: 'record' | 'i' | 'g' | 'a' | 'r' | 'm' | 'base_data' | 'monthly_data' | 'parent_week', level: E10CloseLevel = 'item') {
  const allocation = level === 'allocation';
  return `(SELECT CASE
    WHEN count(f.source_line_id)=0 OR count(DISTINCT (f.source_database,f.source_order_id))<>1
      OR bool_or(f.payload->>'approved' IS DISTINCT FROM 'Y')
      ${allocation ? `OR count(f.source_line_id)<>1 OR bool_or(NULLIF(${row}.customer_code,'') IS NOT NULL AND f.payload->>'customerCode' IS DISTINCT FROM ${row}.customer_code)` : ''}
      THEN '待核实'
    WHEN bool_and((f.payload->>'headerCloseCode'='1') IS TRUE) THEN '指定结束'
    WHEN bool_or(COALESCE(f.payload->>'headerCloseCode','') NOT IN ('0','2')) THEN '待核实'
    WHEN bool_and((f.payload->>'closeCode'='1') IS TRUE) THEN '指定结束'
    WHEN bool_or(f.payload->>'closeCode'='1' OR f.payload->>'hasSpecifiedCloseSchedule'='true') THEN '部分指定结束'
    WHEN bool_and(COALESCE(f.payload->>'closeCode','') IN ('0','2') OR
      (f.payload->>'closeCode'='冲突' AND f.payload->>'hasSpecifiedCloseSchedule'='false') IS TRUE) THEN '未指定结束'
    ELSE '待核实' END
    FROM finance_e10_lines f
    WHERE f.tenant_id=${row}.tenant_id AND NOT f.source_missing
      AND f.payload->>'orderNo'=NULLIF(${row}.order_number,'')
      ${level === 'order' ? '' : `AND f.payload->>'itemCode'=NULLIF(${row}.item_code,'')`}
      ${allocation ? `AND (NULLIF(${row}.order_sequence::text,'') IS NULL OR f.payload->>'sequence'=${row}.order_sequence::text)` : ''})`;
}

export function closeColumn(code: string): string {
  if (code === 'mps-weekly-process-plans') {
    return `(COALESCE((SELECT ${e10CloseSql('parent_week')} FROM mps_weekly_plans parent_week
      WHERE parent_week.tenant_id=record.tenant_id AND parent_week.id=record.weekly_plan_id),'待核实'))`;
  }
  return e10CloseSql('record',code==='mps-group-plans'?'order':code==='mps-order-allocations'?'allocation':'item');
}

export function summarizeClose(values: unknown[]) {
  if (!values.length) return '待核实';
  if (values.every(v=>v==='指定结束')) return '指定结束';
  if (values.some(v=>v==='指定结束'||v==='部分指定结束')) return '部分指定结束';
  return values.every(v=>v==='未指定结束')?'未指定结束':'待核实';
}
