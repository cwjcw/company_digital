import { RdPmcRequiredBomDate1796760000000 } from './1796760000000-RdPmcRequiredBomDate';

describe('R&D PMC required BOM date migration',()=>{
  it('adds a nullable business date with an independent positive optimistic version',async()=>{
    const query=jest.fn().mockResolvedValue([]);
    await new RdPmcRequiredBomDate1796760000000().up({query} as never);
    expect(query.mock.calls[0]?.[0]).toContain('ADD COLUMN pmc_required_date date');
    expect(query.mock.calls[1]?.[0]).toContain('pmc_required_date_version integer NOT NULL DEFAULT 1 CHECK (pmc_required_date_version > 0)');
  });
  it('is forward only so saved business dates and version history cannot be discarded',async()=>{
    await expect(new RdPmcRequiredBomDate1796760000000().down()).rejects.toThrow('Forward-only');
  });
});
