import {describe,it,expect} from 'vitest';
import {allocationPreview,judgmentPreview} from './abnormal-cost-amount-preview';

describe('abnormal cost monetary preview',()=>{
  it('matches the three-layer split and preserves zero versus unknown',()=>{
    expect(judgmentPreview('10000','60','50')).toEqual({loss:'6000.00',company:'3000.00',personnel:'3000.00'});
    expect(judgmentPreview('10000',null,'50').loss).toBeNull();
    expect(judgmentPreview('10000','0','50').loss).toBe('0.00');
  });
  it('preserves total cents and stable identity for ties',()=>{
    expect(allocationPreview('0.01',[{id:'b',ratio:'50'},{id:'a',ratio:'50'}])).toEqual({a:'0.01',b:'0.00'});
    expect(judgmentPreview('0.01','100','50')).toEqual({loss:'0.01',company:'0.01',personnel:'0.00'});
  });
  it('previews incomplete drafts without inventing missing ratios',()=>{
    expect(allocationPreview('100.00',[{id:'a',ratio:'30'},{id:'b',ratio:null}])).toEqual({a:'30.00',b:null});
  });
});
