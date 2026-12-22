import { describe, expect, it } from 'vitest';
import { fallingGrowth, type GrowthPeriod, growthFactor, grownVolumes } from '../../src/volumes/growth.ts';
import { round, roundToTotal } from '../../src/volumes/rounding.ts';

const period = (from: number, to: number, rate: number, method: GrowthPeriod['method'] = 'compounded') => ({
  from,
  to,
  rate,
  method,
});

describe('growthFactor', () => {
  it('compounds', () => {
    expect(growthFactor([period(2026, 2036, 0.02)])).toBeCloseTo(1.21899, 5);
  });

  it('can be linear', () => {
    expect(growthFactor([period(2026, 2036, 0.02, 'linear')])).toBeCloseTo(1.2, 10);
  });

  it('can change rate or method partway', () => {
    expect(growthFactor([period(2026, 2031, 0.04), period(2031, 2046, 0.015)])).toBeCloseTo(1.5211, 5);
    expect(growthFactor([period(2026, 2031, 0.04), period(2031, 2046, 0.015, 'linear')])).toBeCloseTo(1.4904, 5);
  });

  it('is 1 when no years pass', () => {
    expect(growthFactor([period(2026, 2026, 0.02)])).toBe(1);
  });

  it('refuses gaps, reversed years and rates typed as whole percentages', () => {
    expect(() => growthFactor([period(2026, 2030, 0.02), period(2031, 2040, 0.02)])).toThrow('starts again in 2031');
    expect(() => growthFactor([period(2030, 2026, 0.02)])).toThrow('cannot run');
    expect(() => growthFactor([period(2026, 2030, 2)])).toThrow('not a share');
    expect(() => growthFactor([])).toThrow('at least one');
  });

  it('flags a later year with a lower factor', () => {
    expect(
      fallingGrowth([
        { year: 2046, factor: 1.1 },
        { year: 2031, factor: 1.2 },
      ]),
    ).toEqual([[2031, 2046]]);
  });
});

describe('grownVolumes', () => {
  it('rounds to whole vehicles', () => {
    expect(grownVolumes({ a: 312, b: 0 }, 1.02 ** 10)).toEqual({ a: 380, b: 0 });
  });
});

describe('round', () => {
  it('rounds halves up, as Excel does', () => {
    expect([round(2.5), round(-2.5), round(1.005, 2), round(2.4999), round(-0.2)]).toEqual([3, -3, 1.01, 2, 0]);
  });

  it('refuses a value that is not a number', () => {
    expect(() => round(Number.NaN)).toThrow();
  });

  it('keeps a total exact', () => {
    expect(roundToTotal([100 / 3, 100 / 3, 100 / 3], 100)).toEqual([34, 33, 33]);
    // 523.64, 43.64 and 32.73: normal rounding would give 601
    expect(roundToTotal([480, 40, 30].map((v) => (v * 600) / 550), 600)).toEqual([523, 44, 33]);
    expect(() => roundToTotal([1, 2], 4)).toThrow('add up to 3');
  });
});
