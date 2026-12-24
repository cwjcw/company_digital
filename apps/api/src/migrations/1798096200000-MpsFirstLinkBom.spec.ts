import type { QueryRunner } from 'typeorm';
import { RdAllocationBomTracking1722920138000 } from './1722920138000-RdAllocationBomTracking';
import { MpsFirstLinkBom1798096200000 } from './1798096200000-MpsFirstLinkBom';
import * as discovered from './1798096200000-MpsFirstLinkBom';

it('exposes only the constructible migration to TypeORM directory discovery', () => {
  expect(Object.values(discovered)).toEqual([MpsFirstLinkBom1798096200000]);
  expect(new discovered.MpsFirstLinkBom1798096200000().name).toBe('MpsFirstLinkBom1798096200000');
});

async function fixture() {
  let original = '';
  const readSource = async (sql: string) => {
    if (sql.startsWith('CREATE FUNCTION rd_allocation_bom_event()')) original=sql.split('$$')[1];
    return [];
  };
  await new RdAllocationBomTracking1722920138000().up({query:readSource} as unknown as QueryRunner);
  expect(original).toContain('UPDATE rd_allocation_bom_state');
  let body=original;
  const writes:string[]=[];
  const query=async (sql:string)=>{
    if (sql.startsWith('SELECT f.prosrc')) return [{body}];
    writes.push(sql);
    body=sql.split('$first_link$')[1];
    return [];
  };
  return {db:{query,isTransactionActive:true} as unknown as QueryRunner, original,writes,read:()=>body,
    drift:()=>{body+=' -- changed';}};
}

describe('MPS allocation link and BOM capture boundary',()=>{
  it('keeps invoker rights, the normal capture body and exact rollback',async()=>{
    const f=await fixture(),change=new MpsFirstLinkBom1798096200000();
    await change.up(f.db);
    expect(f.writes).toHaveLength(1);
    expect(f.writes[0]).toContain('SECURITY INVOKER');
    expect(f.writes[0]).not.toMatch(/SECURITY DEFINER|GRANT |DISABLE TRIGGER/);
    expect(f.read()).toContain("current_user='mps_demand_link_service'");
    expect(f.read()).toContain('OLD.monthly_plan_id IS NULL AND NEW.monthly_plan_id IS NOT NULL');
    expect(f.read()).toContain("(to_jsonb(NEW)-'monthly_plan_id') = (to_jsonb(OLD)-'monthly_plan_id')");
    await change.down(f.db);
    expect(f.read()).toEqual(f.original);
  });
  it('refuses nontransactional updates and changed trigger definitions in either direction',async()=>{
    const f=await fixture(),change=new MpsFirstLinkBom1798096200000();
    await expect(change.up({...f.db,isTransactionActive:false} as QueryRunner)).rejects.toThrow('事务');
    f.drift();
    await expect(change.up(f.db)).rejects.toThrow('基线');
    expect(f.writes).toHaveLength(0);
    const altered=await fixture();
    await change.up(altered.db);
    altered.drift();
    await expect(change.down(altered.db)).rejects.toThrow('基线');
    expect(altered.writes).toHaveLength(1);
  });
});
