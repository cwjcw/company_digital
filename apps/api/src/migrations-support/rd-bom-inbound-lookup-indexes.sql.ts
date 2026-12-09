export const rdBomOrderLineIdentityIndexSql = (concurrently = false) => `CREATE INDEX ${concurrently ? 'CONCURRENTLY ' : ''}IF NOT EXISTS idx_erp_staging_raw_order_line_identity
  ON erp_staging_raw_records(tenant_id,order_number,item_code,source_system,source_database,source_order_id)
  INCLUDE(status_code)
  WHERE record_type='ORDER_LINE' AND source_active AND COALESCE(is_cancelled,false)=false`;

export const rdBomInboundLineIdentityIndexSql = (concurrently = false) => `CREATE INDEX ${concurrently ? 'CONCURRENTLY ' : ''}IF NOT EXISTS idx_erp_staging_raw_inbound_line_identity
  ON erp_staging_raw_records(tenant_id,source_system,source_database,source_order_id,item_code)
  INCLUDE(quantity,status_code)
  WHERE record_type='INBOUND_LINE' AND source_active AND order_link_stable AND COALESCE(is_cancelled,false)=false`;
