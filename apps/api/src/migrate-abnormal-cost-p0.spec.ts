import { DataSource } from 'typeorm';
import { migrateAbnormalCostP0 } from './migrate-abnormal-cost-p0';
import { AbnormalCostP01722920141000 } from './migrations/1722920141000-AbnormalCostP0';

jest.mock('./data-source',()=>({__esModule:true,default:{options:{type:'postgres'}}}));
jest.mock('typeorm',()=>({DataSource:jest.fn()}));

describe('P0 migration runner safety',()=>{
  const state={prerequisites:true,rules:false,request_columns:0,judgment_columns:0};
  const setup=(schema=state,ledger:unknown[]=[])=>{
    const db={initialize:jest.fn(),destroy:jest.fn(),query:jest.fn().mockResolvedValueOnce([schema]).mockResolvedValueOnce(ledger),runMigrations:jest.fn().mockResolvedValue([{name:'AbnormalCostP01722920141000'}])};
    (DataSource as unknown as jest.Mock).mockImplementation(()=>db);return db;
  };
  it('selects exactly the authorized migration and executes one transaction',async()=>{
    const db=setup();await migrateAbnormalCostP0();expect(DataSource).toHaveBeenLastCalledWith(expect.objectContaining({migrations:[AbnormalCostP01722920141000],migrationsRun:false}));expect(db.runMigrations).toHaveBeenCalledWith({transaction:'all'});expect(db.destroy).toHaveBeenCalled();
  });
  it('is idempotent only when schema and ledger agree',async()=>{
    const db=setup({...state,rules:true,request_columns:4,judgment_columns:10},[{timestamp:'1722920141000'}]);expect(await migrateAbnormalCostP0()).toEqual([]);expect(db.runMigrations).not.toHaveBeenCalled();
  });
  it('refuses partial structures and ledger mismatch without running or editing migrations',async()=>{
    for(const [schema,ledger] of [[{...state,request_columns:1},[]],[state,[{timestamp:'1722920141000'}]],[{...state,prerequisites:false},[]]] as const){const db=setup(schema,[...ledger]);await expect(migrateAbnormalCostP0()).rejects.toThrow();expect(db.runMigrations).not.toHaveBeenCalled();expect(db.destroy).toHaveBeenCalled();}
  });
});
