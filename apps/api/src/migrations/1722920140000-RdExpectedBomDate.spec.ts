import { RdExpectedBomDate1722920140000 } from './1722920140000-RdExpectedBomDate';

describe('RdExpectedBomDate1722920140000',()=>{
  it('adds a nullable date without backfilling and refuses to drop saved user values',async()=>{
    const query=jest.fn().mockResolvedValueOnce([]);
    await new RdExpectedBomDate1722920140000().up({query} as never);
    expect(query).toHaveBeenCalledWith('ALTER TABLE rd_allocation_bom_state ADD COLUMN rd_expected_date date');
    const down=jest.fn().mockResolvedValueOnce([{has_values:true}]);
    await expect(new RdExpectedBomDate1722920140000().down({query:down} as never)).rejects.toThrow('non-reversible');
    expect(down).toHaveBeenCalledTimes(1);
  });
  it('allows schema rollback only while the new field remains unused',async()=>{
    const query=jest.fn().mockResolvedValueOnce([{has_values:false}]).mockResolvedValueOnce([]);
    await new RdExpectedBomDate1722920140000().down({query} as never);
    expect(query).toHaveBeenLastCalledWith('ALTER TABLE rd_allocation_bom_state DROP COLUMN rd_expected_date');
  });
});
