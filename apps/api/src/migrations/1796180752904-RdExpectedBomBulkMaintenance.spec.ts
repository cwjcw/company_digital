import { RdExpectedBomBulkMaintenance1796180752904 } from './1796180752904-RdExpectedBomBulkMaintenance';

describe('R&D expected BOM bulk maintenance migration',()=>{
  it('adds an independent human-date version and tenant/user-bound preview storage',async()=>{
    const query=jest.fn().mockResolvedValue([]);await new RdExpectedBomBulkMaintenance1796180752904().up({query} as never);
    expect(query.mock.calls[0]?.[0]).toContain('rd_expected_date_version integer NOT NULL DEFAULT 1');
    const ddl=query.mock.calls[1]?.[0] as string;expect(ddl).toContain('rd_bom_expected_date_import_previews');expect(ddl).toContain('FORCE ROW LEVEL SECURITY');expect(ddl).toContain('current_setting');
  });
  it('refuses rollback after a manual date or date-version change',async()=>{
    const query=jest.fn().mockResolvedValueOnce([{has_changes:true}]);await expect(new RdExpectedBomBulkMaintenance1796180752904().down({query} as never)).rejects.toThrow('Forward-only');expect(query).toHaveBeenCalledTimes(1);
  });
  it('removes only unused additive structures on a clean rollback',async()=>{
    const query=jest.fn().mockResolvedValueOnce([{has_changes:false}]).mockResolvedValue([]);await new RdExpectedBomBulkMaintenance1796180752904().down({query} as never);
    expect(query.mock.calls.map(([sql])=>sql)).toEqual(expect.arrayContaining(['DROP TABLE IF EXISTS rd_bom_expected_date_import_previews','ALTER TABLE rd_allocation_bom_state DROP CONSTRAINT ck_rd_expected_date_version, DROP COLUMN rd_expected_date_version']));
  });
});
