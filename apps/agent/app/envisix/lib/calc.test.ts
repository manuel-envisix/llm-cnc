import { describe, expect, it } from 'vitest';
import { evalNumber } from './calc.ts';

describe('number fields that calculate (Estlcam)', () => {
  it('reads numbers and calculations', () => {
    expect(evalNumber('3,175')).toBe(3.175);
    expect(evalNumber('19-10,5')).toBe(8.5);
    expect(evalNumber('(160 - 136) / 2')).toBe(12);
    expect(evalNumber('2*3.175')).toBe(6.35);
    expect(evalNumber('-0.3')).toBe(-0.3);
    expect(evalNumber('−0,3')).toBe(-0.3);
    expect(evalNumber('.5+1')).toBe(1.5);
  });

  it('refuses anything else', () => {
    for (const bad of ['', 'abc', '1+', '(1', '1/0', 'alert(1)', '2**3', '1e3']) {
      expect(evalNumber(bad), bad).toBeNull();
    }
  });
});
