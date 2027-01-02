import { describe, expect, it } from 'vitest';
import { countedLinks } from '../../src/study/future.ts';
import { calculate, networkOf } from '../../src/study/results.ts';
import type { FutureYear, Study } from '../../src/study/study.ts';
import { countFile, DATE, networkFile, study } from './fixture.ts';

const year = (change: Partial<FutureYear> = {}): FutureYear => ({
  id: 'y1', name: '', after: null, year: '2040', rate: '2', method: 'compounded', source: '', network: 'n1', confirmed: '', ...change,
});
const future = (change: Partial<Study> = {}) => calculate(study(change)).future;

describe('growth to a future year', () => {
  it('runs from the year of the counts by both methods', () => {
    const { countYear, years } = future({ futureYears: [year()] });
    expect(countYear).toBe(2030);
    expect(years[0]!.factors.compounded).toBeCloseTo(1.02 ** 10, 12);
    expect(years[0]!.factors.linear).toBeCloseTo(1.2, 12);
  });

  it('grows every movement on its own', () => {
    const results = calculate(study({ futureYears: [year({ method: 'linear' })] }));
    const volumes = results.nodes.flatMap((n) => Object.values(results.slots.get(`${n}|am`)!.volumes!));
    expect(results.future.years[0]!.totals).toMatchObject([{
      before: volumes.reduce((a, b) => a + b, 0),
      after: volumes.reduce((a, v) => a + Math.round(v * 1.2), 0),
    }]);
  });

  it('gives no total while a count is missing', () => {
    const file = countFile();
    const rows = file.sheets[0]!.rows.map((r, i) => (i >= 4 && i <= 5 ? [...r.slice(0, 3), null, ...r.slice(4)] : r));
    expect(future({ futureYears: [year()], countFiles: [{ ...file, sheets: [{ name: 'Vehicles', rows }, ...file.sheets.slice(1)] }] }).years[0]!.totals).toEqual([]);
  });

  it('has to be confirmed again when the rate or method changes, but not the years from Scope', () => {
    const confirmed = future({ futureYears: [year()] }).years[0]!.signature;
    const isConfirmed = (change: Partial<FutureYear>, s: Partial<Study> = {}) => future({ ...s, futureYears: [year({ confirmed, ...change })] }).years[0]!.confirmed;
    expect(isConfirmed({ source: 'Agency study' })).toBe(true);
    expect([isConfirmed({ year: '2041' }), isConfirmed({ rate: '2.1' }), isConfirmed({ method: 'linear' }), isConfirmed({}, { countYear: '2029' })]).toEqual([true, false, false, true]);
  });

  it.each([
    [{ year: '' }, 'year missing'],
    [{ year: '2029' }, 'year must not be before 2030'],
    [{ rate: '' }, 'growth rate missing'],
    [{ rate: 'two' }, 'growth rate: "two" is not a number'],
    [{ rate: '150' }, 'growth rate must be under 100%'],
    [{ network: null }, 'Synchro network not assigned'],
  ])('lists what is wrong with %j', (change, message) => {
    expect(future({ futureYears: [year(change)] }).years[0]!.errors).toContain(message);
  });

  it('refuses the same year twice', () => {
    expect(future({ futureYears: [year(), year({ id: 'y2' })] }).years.map((y) => y.errors)).toEqual([['year entered twice'], ['year entered twice']]);
  });

  it('shows a later year that grows less', () => {
    expect(future({ futureYears: [year(), year({ id: 'y2', year: '2045', rate: '0.5' })] }).errors).toContain('2045: growth is lower than 2040');
  });

  it('asks for the count year when counts are from two years', () => {
    const file = countFile();
    const sheets = file.sheets.map((s) => ({ ...s, rows: s.rows.map((r) => (r[2] === 2 ? [DATE + 364, ...r.slice(1)] : r)) }));
    const both = { countFiles: [{ ...file, sheets }] };
    expect(future(both).countYear).toBeNull();
    expect(future(both).errors).toContain('Counts are from 2030 and 2031. Enter count year');
    expect(future({ ...both, countYear: '2031' }).countYear).toBe(2031);
  });
});

it('lists the scenarios in year order', () => {
  expect(future({ futureYears: [year(), year({ id: 'y2', year: '2035' })] }).scenarios.map((s) => s.name)).toEqual([
    '2030 Existing', '2035 No Build', '2035 Build', '2040 No Build', '2040 Build',
  ]);
});

describe('PHF and heavy vehicle settings', () => {
  it('stop the factors when one is missing', () => {
    const { slots, future: f } = calculate(study({ cutoff: '' }));
    expect(slots.get('1|am')!.factors).toBeNull();
    expect(f.settingsConfirmed).toBe(false);
  });
  it('have to be confirmed again when one changes', () => {
    const settingsConfirmed = future().settingsSignature;
    expect(future({ settingsConfirmed }).settingsConfirmed).toBe(true);
    expect(future({ settingsConfirmed, cutoff: '30' }).settingsConfirmed).toBe(false);
  });
});

describe('balance between counted intersections', () => {
  it('compares what leaves one with what arrives at the next', () => {
    const results = calculate(study());
    const { slots, network } = results;
    const total = (node: number, side: 'from' | 'to', neighbor: number) =>
      Object.entries(slots.get(`${node}|am`)!.volumes!).filter(([id]) => id.split('>')[side === 'from' ? 0 : 1] === String(neighbor)).reduce((sum, [, v]) => sum + v, 0);
    expect(countedLinks(network!, [1, 2])).toHaveLength(1);
    expect(results.future.gaps.map((g) => [g.from, g.to, g.sent, g.arriving])).toEqual([
      ['1', '2', total(1, 'to', 2), total(2, 'from', 1)],
      ['2', '1', total(2, 'to', 1), total(1, 'from', 2)],
    ]);
  });

  it('goes straight on through intersections without a count', () => {
    const network = networkOf(networkFile());
    // Without node 2 in the counts, node 1 reaches the node on the far side of it.
    const far = network.movements.find((m) => m.node === 2 && m.from === 1 && m.turn === 'through')!.to;
    expect(countedLinks(network, [1, far])).toEqual([
      { a: { intersection: '1', leg: '2' }, b: { intersection: String(far), leg: '2' }, between: [2] },
    ]);
  });

  it('holds one intersection and changes the other when balancing is on', () => {
    const before = future();
    const after = future({ heldNode: '1' });
    expect(after.balanced.get('am')!.remaining).toEqual([]);
    expect(after.existing.get('1|am')).toEqual(before.existing.get('1|am'));
    expect(after.existing.get('2|am')).not.toEqual(before.existing.get('2|am'));
  });

  it('says so when the held intersection has no count', () => {
    expect(future({ heldNode: '9' }).errors).toContain('Volume balancing: intersection 9 has no count');
  });
});
