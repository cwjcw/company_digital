import { allocateCents, judgmentAmounts } from './abnormal-cost-p0-calculation';

describe('abnormal cost P0 exact calculations', () => {
  it('calculates each loss layer without using binary floating point', () => {
    expect(judgmentAmounts('10000.00', '60', '50.0')).toEqual({ loss: '6000.00', company: '3000.00', personnel: '3000.00' });
    expect(allocateCents('3000.00', [{ id: 'a', ratio: '15' }, { id: 'b', ratio: '35' }, { id: 'c', ratio: '50' }])).toEqual({ a: '450.00', b: '1050.00', c: '1500.00' });
    expect(judgmentAmounts('1000.00', '100', '100.0')).toEqual({ loss: '1000.00', company: '1000.00', personnel: '0.00' });
  });
  it('distinguishes an unknown base from zero', () => {
    expect(judgmentAmounts('10.00', null, '100')).toEqual({ loss: null, company: null, personnel: null });
    expect(judgmentAmounts('10.00', '0', '100')).toEqual({ loss: '0.00', company: '0.00', personnel: '0.00' });
    expect(judgmentAmounts('10.00', '60', null)).toEqual({ loss: '6.00', company: null, personnel: null });
  });
  it('distributes cents deterministically with a stable row ID tie break', () => {
    expect(allocateCents('0.01', [{ id: 'b', ratio: '50' }, { id: 'a', ratio: '50' }])).toEqual({ a: '0.01', b: '0.00' });
    expect(allocateCents('1.00', [{ id: 'c', ratio: '33.4' }, { id: 'b', ratio: '33.3' }, { id: 'a', ratio: '33.3' }])).toEqual({ c: '0.34', a: '0.33', b: '0.33' });
  });
  it('rejects malformed or incomplete splits', () => {
    expect(() => allocateCents('1.00', [{ id: 'a', ratio: '99' }])).toThrow();
    expect(() => allocateCents('1.00', [{ id: 'a', ratio: '50' }, { id: 'a', ratio: '50' }])).toThrow();
    expect(() => judgmentAmounts('1.00', '100.5', '50')).toThrow();
  });
});
