import { RdBomInboundLookupIndexes1796760100000 } from './1796760100000-RdBomInboundLookupIndexes';
import { rdBomInboundLineIdentityIndexSql, rdBomOrderLineIdentityIndexSql } from '../migrations-support/rd-bom-inbound-lookup-indexes.sql';

describe('R&D BOM inbound lookup indexes migration',()=>{
  it('creates selective source-identity indexes through the migration interface',async()=>{
    const query=jest.fn().mockResolvedValueOnce([{exists:true}]).mockResolvedValue([]);
    const migration=new RdBomInboundLookupIndexes1796760100000();
    await migration.up({query} as never);
    expect(Object.hasOwn(migration,'transaction')).toBe(false);
    expect(query.mock.calls[1]?.[0]).toContain('CREATE INDEX IF NOT EXISTS idx_erp_staging_raw_order_line_identity');
    expect(query.mock.calls[1]?.[0]).toContain('ON erp_staging_raw_records(tenant_id,order_number,item_code,source_system,source_database,source_order_id)');
    expect(query.mock.calls[2]?.[0]).toContain('CREATE INDEX IF NOT EXISTS idx_erp_staging_raw_inbound_line_identity');
    expect(query.mock.calls[2]?.[0]).toContain('ON erp_staging_raw_records(tenant_id,source_system,source_database,source_order_id,item_code)');
  });
  it('refuses to build if the ERP staging table is missing',async()=>{
    const migration=new RdBomInboundLookupIndexes1796760100000();
    await expect(migration.up({query:jest.fn().mockResolvedValue([{exists:false}])} as never)).rejects.toThrow('ERP staging table is absent');
  });
  it('does not drop required indexes during rollback',async()=>{
    await expect(new RdBomInboundLookupIndexes1796760100000().down()).rejects.toThrow('Forward-only');
  });
  it('offers a concurrent build path for the production strict runner',()=>{
    expect(rdBomOrderLineIdentityIndexSql(true)).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS');
    expect(rdBomInboundLineIdentityIndexSql(true)).toContain('CREATE INDEX CONCURRENTLY IF NOT EXISTS');
  });
});
