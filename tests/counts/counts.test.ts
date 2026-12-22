import { describe, expect, it } from 'vitest';
import {
  allVehicles,
  findPeakHour,
  hourVolumes,
  peakHourFactor,
} from '../../src/counts/counts.ts';
import { oneMovement } from '../helpers.ts';

const SEVEN = 7 * 60;
const window = { start: SEVEN, end: SEVEN + 120 };

describe('allVehicles', () => {
  it('adds every class', () => {
    expect(
      allVehicles({ cars: 67, singleUnit: 2, articulated: 1 }, { truckClasses: ['singleUnit', 'articulated'] }),
    ).toEqual({ vehicles: 70, trucks: 3 });
  });

  it('does not add trucks twice when the vehicle column includes them', () => {
    expect(allVehicles({ all: 70, heavy: 3 }, { truckClasses: ['heavy'], allVehiclesClass: 'all' })).toEqual({
      vehicles: 70,
      trucks: 3,
    });
  });

  it('keeps an uncounted class as missing, not 0', () => {
    expect(allVehicles({ cars: 67, heavy: null }, { truckClasses: ['heavy'] })).toEqual({
      vehicles: null,
      trucks: null,
    });
    expect(allVehicles({ cars: 67 }, { truckClasses: null }).trucks).toBeNull();
  });

  it('refuses a class the file does not have', () => {
    expect(() => allVehicles({ cars: 67 }, { truckClasses: ['heavy'] })).toThrow('no class named "heavy"');
  });
});

describe('findPeakHour', () => {
  it('finds the highest four back-to-back counts', () => {
    const peak = findPeakHour([oneMovement('A', SEVEN, [200, 240, 260, 250, 230])], { start: SEVEN, end: SEVEN + 75 });
    expect(peak).toEqual({ start: SEVEN + 15, total: 980, skipped: [] });
  });

  it('takes the earlier hour in a tie', () => {
    expect(findPeakHour([oneMovement('A', SEVEN, [50, 60, 60, 60, 50])], window).start).toBe(SEVEN);
  });

  it('gives a common hour that can differ from each intersection’s own', () => {
    const a = oneMovement('A', SEVEN, [100, 100, 100, 100, 10, 10]);
    const b = oneMovement('B', SEVEN, [10, 10, 150, 150, 150, 150]);
    expect(findPeakHour([a], window).start).toBe(SEVEN);
    expect(findPeakHour([b], window).start).toBe(SEVEN + 30);
    expect(findPeakHour([a, b], window)).toMatchObject({ start: SEVEN + 30, total: 820 });
  });

  it('never joins counts across a gap, and says which hours it skipped', () => {
    const count = oneMovement('A', SEVEN, [10, 10, 10, 10, 900]);
    count.intervals[4]!.start = SEVEN + 75;
    const peak = findPeakHour([count], { start: SEVEN, end: SEVEN + 180 });
    expect(peak).toMatchObject({ start: SEVEN, total: 40 });
    expect(peak.skipped[0]).toEqual({
      start: SEVEN + 15,
      problems: [{ intersection: 'A', message: 'no count at 8:00' }],
    });
  });

  it('skips and reports an hour with a missing value', () => {
    const peak = findPeakHour([oneMovement('A', SEVEN, [10, 10, 10, 10, null])], window);
    expect(peak.start).toBe(SEVEN);
    expect(peak.skipped.map((s) => s.problems[0]!.message)).toContain('S>N is missing at 8:00');
  });

  it('reports hours in the window that were not counted', () => {
    const peak = findPeakHour([oneMovement('A', SEVEN + 15, [10, 10, 10, 10])], { start: SEVEN, end: SEVEN + 75 });
    expect(peak.skipped).toEqual([
      { start: SEVEN, problems: [{ intersection: 'A', message: 'no count at 7:00' }] },
    ]);
  });

  it('keeps the whole hour inside the search window', () => {
    const count = oneMovement('A', SEVEN, [10, 10, 10, 10, 900]);
    expect(findPeakHour([count], { start: SEVEN, end: SEVEN + 60 }).start).toBe(SEVEN);
  });

  it('stops when no hour is complete', () => {
    expect(() => findPeakHour([oneMovement('A', SEVEN, [10, 10, 10])], window)).toThrow('No complete hour');
  });
});

describe('hourVolumes and peakHourFactor', () => {
  it('adds the four counts', () => {
    expect(hourVolumes(oneMovement('A', SEVEN, [70, 82, 85, 75]), SEVEN)).toEqual({ 'S>N': 312 });
  });

  it('refuses an hour with a duplicate row', () => {
    const count = oneMovement('A', SEVEN, [1, 2, 3, 4, 5]);
    count.intervals[4]!.start = SEVEN;
    expect(() => hourVolumes(count, SEVEN)).toThrow('2 counts at 7:00');
  });

  it('calculates the PHF', () => {
    expect(peakHourFactor([240, 260, 250, 230])).toBe(0.94);
    expect(peakHourFactor([0, 0, 0, 0])).toBeNull();
  });
});
