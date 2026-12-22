import { describe, expect, it } from 'vitest';
import { balance, type BalanceIntersection, findGaps, type Link } from '../../src/volumes/balance.ts';
import { movement } from '../helpers.ts';

const make = (id: string, volumes: Record<string, number>): BalanceIntersection => ({
  id,
  movements: Object.keys(volumes).map((m) => movement(m[0]!, m[2]!)),
  volumes,
});

/** Three intersections on a north-south road, A at the north end. */
const A = make('A', { 'N>S': 820, 'W>S': 110, 'E>S': 70, 'S>N': 500, 'S>E': 100 });
const B = make('B', {
  'N>E': 90,
  'N>S': 760,
  'N>W': 50,
  'S>N': 480,
  'W>N': 40,
  'E>N': 30,
  'S>E': 20,
});
const C = make('C', { 'N>S': 700, 'N>E': 60, 'S>N': 510 });
const AB: Link = { a: { intersection: 'A', leg: 'S' }, b: { intersection: 'B', leg: 'N' } };
const BC: Link = { a: { intersection: 'B', leg: 'S' }, b: { intersection: 'C', leg: 'N' } };

describe('findGaps', () => {
  it('compares both directions and changes nothing', () => {
    expect(findGaps([A, B], [AB])).toEqual([
      { from: 'A', to: 'B', sent: 1000, arriving: 900 },
      { from: 'B', to: 'A', sent: 550, arriving: 600 },
    ]);
  });
});

describe('balance', () => {
  it('scales the next intersection to match the held one', () => {
    const { volumes, remaining } = balance([A, B], [AB], 'A');
    expect(volumes.A).toEqual(A.volumes);
    expect(volumes.B).toMatchObject({ 'N>E': 100, 'N>S': 844, 'N>W': 56 });
    // 480, 40 and 30 × 600 ÷ 550
    expect(volumes.B).toMatchObject({ 'S>N': 523, 'W>N': 44, 'E>N': 33, 'S>E': 20 });
    expect(remaining).toEqual([]);
    expect(B.volumes['N>S']).toBe(760);
  });

  it('works outward along the road in either direction', () => {
    for (const held of ['A', 'B', 'C']) {
      const result = balance([A, B, C], [BC, AB], held);
      expect(result.remaining).toEqual([]);
      expect(result.volumes[held]).toEqual([A, B, C].find((i) => i.id === held)!.volumes);
    }
  });

  it('allows for vehicles that join between two intersections', () => {
    const link: Link = { ...AB, joinsAtoB: -100, joinsBtoA: 50 };
    expect(balance([A, B], [link], 'A')).toMatchObject({ volumes: { B: B.volumes }, remaining: [], lowered: [] });
    const flipped: Link = { a: AB.b, b: AB.a, joinsAtoB: 50, joinsBtoA: -100 };
    expect(balance([A, B], [flipped], 'A').volumes.B).toEqual(B.volumes);
  });

  it('lists every count that goes down', () => {
    expect(balance([A, B], [AB], 'B').lowered).toContainEqual({
      intersection: 'A',
      movement: 'N>S',
      before: 820,
      after: 738,
    });
  });

  it('keeps U-turns as counted and still matches both directions', () => {
    const withUturn = make('B', { ...B.volumes, 'N>N': 10 });
    const { volumes, remaining } = balance([A, withUturn], [AB], 'A');
    expect(volumes.B!['N>N']).toBe(10);
    expect(remaining).toEqual([]);
  });

  it('reports a link it cannot balance', () => {
    const empty = make('B', { 'N>S': 0, 'S>N': 600 });
    expect(balance([A, empty], [AB], 'A').remaining).toEqual([
      { from: 'A', to: 'B', sent: 1000, arriving: 0, reason: 'the volumes there are 0 or too small to scale' },
    ]);
  });

  it('reports a loop and an unconnected intersection instead of forcing them', () => {
    const second: Link = { a: { intersection: 'A', leg: 'E' }, b: { intersection: 'C', leg: 'S' } };
    expect(balance([A, B, C], [AB, BC, second], 'A').remaining[0]!.reason).toBe('this link closes a loop');
    const D = make('D', { 'N>S': 5, 'S>N': 5 });
    const CD: Link = { a: { intersection: 'C', leg: 'S' }, b: { intersection: 'D', leg: 'N' } };
    expect(balance([A, B, C, D], [AB, CD], 'A').remaining[0]!.reason).toBe('not connected to the held intersection');
  });
});
