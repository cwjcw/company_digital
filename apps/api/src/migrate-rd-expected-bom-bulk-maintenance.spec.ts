import { DataSource } from 'typeorm';
import { migrateRdExpectedBomBulkMaintenance } from './migrate-rd-expected-bom-bulk-maintenance';
import dataSource from './data-source';

jest.mock('./data-source',()=>({__esModule:true,default:{options:{type:'postgres'}}}));
jest.mock('typeorm',()=>({DataSource:jest.fn()}));

function setup(state:any,ledger:any[]=[]){const db={initialize:jest.fn(),destroy:jest.fn(),query:jest.fn().mockResolvedValueOnce([state]).mockResolvedValueOnce(ledger),runMigrations:jest.fn().mockResolvedValue([{name:'RdExpectedBomBulkMaintenance1796180752904'}])};(DataSource as unknown as jest.Mock).mockImplementation(()=>db);return db;}

describe('R&D expected BOM bulk maintenance migration runner',()=>{
  beforeEach(()=>jest.clearAllMocks());
  const ready={state_exists:true,date_exists:true,version_exists:false,previews_exist:false};
  it('runs exactly the dedicated additive migration',async()=>{const db=setup(ready);await migrateRdExpectedBomBulkMaintenance();expect(DataSource).toHaveBeenCalledWith(expect.objectContaining({migrations:[expect.any(Function)],migrationsRun:false}));expect(db.runMigrations).toHaveBeenCalledWith({transaction:'all'});expect(db.destroy).toHaveBeenCalled();expect(dataSource).toBeDefined();});
  it('accepts an already applied migration only when both structures match',async()=>{const db=setup({...ready,version_exists:true,previews_exist:true},[{timestamp:'1796180752904'}]);await expect(migrateRdExpectedBomBulkMaintenance()).resolves.toEqual([]);expect(db.runMigrations).not.toHaveBeenCalled();});
  it('rejects missing prerequisites, ledger/schema mismatch and unexpected migration sets',async()=>{
    for(const [state,ledger] of [[{...ready,state_exists:false},[]],[{...ready,version_exists:true},[]],[{...ready},[{timestamp:'1796180752904'}]]] as const){const db=setup(state,[...ledger]);await expect(migrateRdExpectedBomBulkMaintenance()).rejects.toThrow();expect(db.runMigrations).not.toHaveBeenCalled();expect(db.destroy).toHaveBeenCalled();}
    const db=setup(ready);db.runMigrations.mockResolvedValue([{name:'other'}]);await expect(migrateRdExpectedBomBulkMaintenance()).rejects.toThrow('Unexpected migration set');
  });
});
