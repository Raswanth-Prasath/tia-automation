import { describe, expect, it } from 'vitest';
import { fillUncounted, type Road, type StudyIntersection } from '../../src/volumes/uncounted.ts';
import { negativeVolumes } from '../../src/volumes/volumes.ts';
import { movement } from '../helpers.ts';

const make = (id: string, movements: string[], counted = true): StudyIntersection => ({
  id,
  movements: movements.map((m) => movement(m[0]!, m[2]!)),
  counted,
});
const road = (north: string, south: string): Road => ({
  a: { intersection: north, leg: 'S' },
  b: { intersection: south, leg: 'N' },
});

/** North to south on one road: A counted, driveways D1 (east side) and D2 (west side), B counted. */
const A = make('A', ['N>S', 'W>S', 'E>S', 'S>S', 'S>N', 'S>E']);
const D1 = make('D1', ['N>S', 'N>E', 'S>N', 'S>E', 'E>N', 'E>S'], false);
const D2 = make('D2', ['N>S', 'N>W', 'S>N', 'S>W', 'W>N', 'W>S'], false);
const B = make('B', ['N>S', 'N>E', 'S>N', 'E>N']);
const counted = {
  A: { 'N>S': 800, 'W>S': 110, 'E>S': 80, 'S>S': 10, 'S>N': 600, 'S>E': 50 },
  B: { 'N>S': 900, 'N>E': 60, 'S>N': 560, 'E>N': 40 },
};
const all = [A, D1, D2, B];
const roads = [road('A', 'D1'), road('D1', 'D2'), road('D2', 'B')];

describe('fillUncounted', () => {
  it('carries the traffic past a driveway that has no trips yet', () => {
    const { D1: d1, D2: d2 } = fillUncounted(counted, all, roads);
    // 800 + 110 + 80 + 10 U-turns leave A southbound. 560 + 40 leave B northbound.
    expect(d1).toEqual({ 'N>S': 1000, 'N>E': 0, 'S>N': 600, 'S>E': 0, 'E>N': 0, 'E>S': 0 });
    expect(d2).toMatchObject({ 'N>S': 1000, 'S>N': 600 });
  });

  it('takes off the cars that turn in and passes along those that turn out', () => {
    const site = {
      ...counted,
      D1: { 'N>E': 30, 'S>E': 20, 'E>N': 15, 'E>S': 25 },
      D2: { 'N>W': 12, 'S>W': 8, 'W>N': 5, 'W>S': 7 },
    };
    const result = fillUncounted(site, all, roads);
    expect(result.D1).toEqual({ ...site.D1, 'N>S': 1000 - 30, 'S>N': 600 - 8 + 5 - 20 });
    expect(result.D2).toEqual({ ...site.D2, 'N>S': 970 + 25 - 12, 'S>N': 600 - 8 });
    expect(result.A).toEqual(counted.A);
    expect(site.D1).not.toHaveProperty('N>S');
  });

  it('gives the same answer whatever the order of the intersections and roads', () => {
    const flipped = roads.map(({ a, b }) => ({ a: b, b: a })).reverse();
    expect(fillUncounted(counted, [...all].reverse(), flipped)).toEqual(fillUncounted(counted, all, roads));
  });

  it('replaces a through volume from the routes, which the next intersection already has', () => {
    const { D1: d1 } = fillUncounted({ ...counted, D1: { 'N>S': 40 } }, all, roads);
    expect(d1!['N>S']).toBe(1000);
  });

  it('keeps the traffic that crosses the road from one driveway to another', () => {
    const cross = make('D', ['N>S', 'S>N', 'E>W', 'W>E'], false);
    const result = fillUncounted({ ...counted, D: { 'E>W': 9 } }, [A, cross, B], [road('A', 'D'), road('D', 'B')]);
    expect(result.D).toEqual({ 'N>S': 1000, 'S>N': 600, 'E>W': 9, 'W>E': 0 });
  });

  it('shows when more cars turn in than arrive', () => {
    const result = fillUncounted({ ...counted, D1: { 'N>E': 1003 } }, [A, D1, B], [road('A', 'D1'), road('D1', 'B')]);
    expect(negativeVolumes(result)).toEqual([{ intersection: 'D1', movement: 'N>S', volume: -3 }]);
  });

  it('works back from a counted intersection where the road ends behind the driveways', () => {
    // Nobody counted south of D2, so northbound starts from the 600 + 50 + 10 cars that arrive at A.
    const north = { ...counted, D1: { 'N>E': 30, 'S>E': 20, 'E>N': 15, 'E>S': 25 }, D2: { 'N>W': 12, 'S>W': 8, 'W>N': 5, 'W>S': 7 } };
    const result = fillUncounted(north, [A, D1, D2], roads.slice(0, 2));
    expect(result.D1).toMatchObject({ 'N>S': 970, 'S>N': 660 - 15 });
    // 645 through and 20 turning in at D1, minus the 5 that turn on at D2.
    expect(result.D2).toMatchObject({ 'N>S': 970 + 25 - 12, 'S>N': 665 - 5 });
  });

  it('stops when a volume is missing instead of taking it as 0', () => {
    const { 'W>S': _, ...rest } = counted.A;
    expect(() => fillUncounted({ ...counted, A: rest }, all, roads)).toThrow('There is no volume for W>S at A');
  });

  it('stops where the road has no through movement, or no count to start from', () => {
    const end = make('T', ['N>E', 'N>W', 'E>N', 'W>N'], false);
    expect(() => fillUncounted(counted, [A, end], [road('A', 'T')])).toThrow('no through movement from leg N');
    const ring = [road('D1', 'D2'), road('D2', 'D1')];
    expect(() => fillUncounted({}, [D1, D2], ring)).toThrow('No counted intersection leads to');
    expect(() => fillUncounted(counted, all, [...roads, road('A', 'D2')])).toThrow('more than one road');
  });
});
