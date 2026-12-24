import { describe, expect, it } from 'vitest';
import type { IntersectionCount } from '../../src/counts/counts.ts';
import { type FactorSettings, peakHourFactors, UNCOUNTED_DEFAULTS, uncountedFactors } from '../../src/counts/factors.ts';
import { interval, movement } from '../helpers.ts';

const settings: FactorSettings = { cutoff: 20, defaultTruckPercent: 2, phfMethod: 'approach' };

/** South approach is busy, west approach is below the cutoff, north approach is empty. */
const count = (): IntersectionCount => ({
  intersection: 'A',
  movements: [
    movement('S', 'S'),
    movement('S', 'W'),
    movement('S', 'N'),
    movement('W', 'S'),
    movement('W', 'E'),
    movement('N', 'S'),
  ],
  intervals: [0, 1, 2, 3].map((q) =>
    interval(
      420 + 15 * q,
      { 'S>S': 2, 'S>W': 10, 'S>N': [70, 82, 85, 75][q]!, 'W>S': 1, 'W>E': q === 0 ? 5 : 2, 'N>S': 0 },
      { 'S>S': 0, 'S>W': 1, 'S>N': [2, 2, 3, 2][q]!, 'W>S': 1, 'W>E': 0, 'N>S': 0 },
      { N: 1, S: 2, E: 3, W: 4 },
    ),
  ),
});

const find = (id: string, changes: Partial<FactorSettings> = {}, data = count()) =>
  peakHourFactors(data, 420, { ...settings, ...changes }).find((f) => f.movements[0] === id)!;

describe('peakHourFactors', () => {
  it('uses PHF by approach and truck % by movement', () => {
    // 360 vehicles, highest quarter 97. 9 trucks in 312.
    expect(find('S>N')).toEqual({
      movements: ['S>N'],
      phf: 0.93,
      phfRule: 'approach',
      truckPercent: 3,
      truckRule: 'movement',
      pedestrians: 0,
    });
  });

  it('counts a U-turn with the left turn', () => {
    // 4 trucks in 40 + 8 vehicles
    expect(find('S>W')).toMatchObject({ movements: ['S>W', 'S>S'], truckPercent: 8, pedestrians: 16 });
  });

  it('falls back below the cutoff', () => {
    // Approach: 15 vehicles, 4 trucks. Intersection: 375 vehicles, highest quarter 100.
    expect(find('W>E')).toMatchObject({
      phf: 0.94,
      phfRule: 'intersection',
      truckPercent: 27,
      truckRule: 'approach',
    });
  });

  it('lets the engineer change the cutoff', () => {
    expect(find('W>E', { cutoff: 10 })).toMatchObject({ phf: 0.63, phfRule: 'approach', truckRule: 'movement' });
  });

  it('uses the default truck % only for an approach with no vehicles', () => {
    expect(find('N>S')).toMatchObject({ truckPercent: 2, truckRule: 'default', phfRule: 'intersection' });
    expect(find('N>S', { cutoff: 0 })).toMatchObject({ truckPercent: 2, truckRule: 'default' });
  });

  it('can use one PHF for the whole intersection', () => {
    expect(find('S>N', { phfMethod: 'intersection' })).toMatchObject({ phf: 0.94, phfRule: 'intersection' });
  });

  it('lists a missing truck count instead of using 0 or the default', () => {
    const data = count();
    for (const row of data.intervals) row.trucks = null;
    expect(find('S>N', {}, data)).toMatchObject({ truckPercent: null, truckRule: 'missing' });
    expect(find('N>S', {}, data)).toMatchObject({ truckPercent: null, truckRule: 'missing' });
    expect(find('S>N', { enteredTruckPercent: { 'S>N': 4 } }, data)).toMatchObject({
      truckPercent: 4,
      truckRule: 'entered',
    });
  });

  it('keeps uncounted pedestrians as missing', () => {
    const data = count();
    for (const row of data.intervals) row.pedestrians = null;
    expect(find('S>W', {}, data).pedestrians).toBeNull();
  });

  it('stops when a movement has more trucks than vehicles', () => {
    const data = count();
    data.intervals[0]!.trucks!['S>N'] = 71;
    expect(() => find('S>N', {}, data)).toThrow('more trucks than vehicles');
  });
});

describe('uncountedFactors', () => {
  const movements = [movement('S', 'S'), movement('S', 'W'), movement('S', 'N')];

  it('starts from a PHF of 0.92 and 2% trucks, and leaves pedestrians unknown', () => {
    const values = { phf: 0.92, phfRule: 'default', truckPercent: 2, truckRule: 'default', pedestrians: null };
    expect(uncountedFactors(movements)).toEqual([
      { movements: ['S>W', 'S>S'], ...values },
      { movements: ['S>N'], ...values },
    ]);
  });

  it('uses what the engineer typed', () => {
    const typed = { ...UNCOUNTED_DEFAULTS, truckPercent: 4, enteredPhf: { 'S>N': 0.88 }, enteredTruckPercent: { 'S>W': 0 } };
    expect(uncountedFactors(movements, typed)).toMatchObject([
      { phf: 0.92, phfRule: 'default', truckPercent: 0, truckRule: 'entered' },
      { phf: 0.88, phfRule: 'entered', truckPercent: 4, truckRule: 'default' },
    ]);
  });
});
