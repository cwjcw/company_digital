import {expect,it} from 'vitest';
import {mappedUnit} from './classified-expense';
const bindings={QUALITY_CENTER:'qc',RECEIVING_DIVISION_3:'three',RD_CENTER:'rd'};
const units=[{id:'rd',name:'研发中心',parent_id:'org'},{id:'three',name:'事业三部',parent_id:'org'},
  {id:'qa',name:'三部品管部',parent_id:'qc'},{id:'other',name:'三部品管部',parent_id:'qa'}];
it('maps the design role and the direct division quality team independently',()=>{
  expect(mappedUnit('DESIGN','three',units,bindings)).toBe('rd');
  expect(mappedUnit('QUALITY','three',units,bindings)).toBe('qa');
});
it('does not guess a department from an ambiguous name, disabled unit or nested team',()=>{
  expect(mappedUnit('QUALITY','three',[...units,{id:'duplicate',name:'三部品管',parent_id:'qc'}],bindings)).toBeNull();
  expect(mappedUnit('QUALITY','three',units.filter(u=>u.id!=='qa'),bindings)).toBeNull();
  expect(mappedUnit('DESIGN','three',units.slice(1),bindings)).toBeNull();
});
