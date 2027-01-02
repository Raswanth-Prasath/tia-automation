import { describe, expect, it } from 'vitest';
import { number, percent } from '../../src/study/future.ts';
import { sharesOf, tabOf } from '../../src/study/routing.ts';
import { findScope } from '../../src/study/scope.ts';
import { replaceCount } from '../../src/study/results.ts';
import { cellKey, type Study } from '../../src/study/study.ts';
import { findToDo } from '../../src/study/todo.ts';
import { landUse, run, site } from './build.ts';
import { countFile, study } from './fixture.ts';

function toDo(change: Partial<Study> = {}) {
  const r = run(change);
  const scope = findScope(r.s, r.results, r.plan.developments);
  return { ...r, scope, toDo: findToDo(r.s, r.results, r.plan, scope, r.scenarios, r.files) };
}

describe('typed numbers', () => {
  it('can have thousands commas, and a percent its sign', () => {
    expect(['1,200', ' -12.5 ', '1,234,567.8', '.5'].map(number)).toEqual([1200, -12.5, 1234567.8, 0.5]);
    expect(['60%', '60 %', '60'].map(percent)).toEqual([60, 60, 60]);
  });
  it('are refused when they can mean something else', () => {
    // A percent sign where trips belong is a mistake.
    expect(['60%', '12,5', '1,20', '1.200,5', '', '-', '1e3', 'abc'].map(number)).toEqual(Array(8).fill(null));
  });
  it('that are not numbers are named', () => {
    const { plan } = run({ developments: [site({ landUses: [landUse({ trips: { am: { in: '35%', out: '80', passBy: '0', captureIn: '', captureOut: '' } } })] })] });
    expect(plan.tripErrors).toEqual(['Site, Shops: AM entering trips: "35%" is not a number']);
  });
});

describe('a land use that opens outside the study years', () => {
  const early = (outsideConfirmed?: string) => [site({ landUses: [landUse({ openingYear: '2029', ...(outsideConfirmed ? { outsideConfirmed } : {}) })] })];
  it('stays on the to-do list until it is confirmed', () => {
    const { s, toDo: list } = toDo({ developments: early() });
    const item = list.find((t) => t.step === 'trips')!;
    const after = item.fix!.kind === 'confirm' ? item.fix!.set(s) : s;
    expect(toDo({ developments: after.developments }).toDo.filter((t) => t.step === 'trips')).toEqual([]);
  });
  it('comes back when the years change', () => {
    const { plan } = run({ developments: early() });
    const { signature } = plan.developments[0]!.landUses[0]!.outside!;
    expect(run({ developments: early(signature), countYear: '2031' }).plan.developments[0]!.landUses[0]!.outside!.confirmed).toBe(false);
  });
});

describe('the to-do list', () => {
  it('has the files that changed since the export', () => {
    const { files } = run();
    const exported = Object.fromEntries(files.map((f) => [f.result.key, f.signature]));
    expect(toDo({ exported }).toDo.filter((t) => t.step === 'export')).toEqual([]);
    const { toDo: list } = toDo({ exported, developments: [site({ gateways: { 101: '50', 102: '50' } })] });
    expect(list.filter((t) => t.step === 'export').map((t) => t.where)).toEqual(['2040_2 Build AM.csv']);
  });
  it('has counted intersections that are not in the study, and adds them', () => {
    const { s, toDo: list } = toDo({ scopeNodes: ['1'] });
    const item = list.find((t) => t.key.startsWith('not in scope'))!;
    expect(item.title).toBe('Counted, but not in the study: 2');
    expect(item.fix!.kind === 'confirm' && item.fix!.set(s).scopeNodes).toEqual(['1', '2']);
    expect(toDo().scope.notInScope).toEqual([]);
  });
  it('has new intersections that are in no Synchro file', () => {
    const entry = { id: 't', name: 'Some new driveway', counted: false };
    expect(toDo({ typedIntersections: [entry] }).scope.errors).toContain('Some new driveway not found in any Synchro file');
    expect(toDo({ typedIntersections: [{ ...entry, node: '3' }] }).scope.newNodes.get('t')).toBe(3);
  });
  it('opens the tab of Trip distribution with the problem', () => {
    const { toDo: list } = toDo({ developments: [site({ passBy: {} })], restrictions: [{ id: 'r', node: '1', movement: '', uturn: '', year: '' }] });
    expect(new Set(list.filter((t) => t.step === 'distribution').map((t) => t.tab))).toEqual(new Set(['passBy', 'closed']));
    expect(tabOf('Trips by road add up to 90%, not 100%')).toBe('roads');
  });
});

it('sees when the percentages by road changed after routes were made from them', () => {
  const before = sharesOf(site());
  expect(sharesOf(site({ gateways: { 102: '40', 101: '60', 103: '' } }))).toBe(before);
  expect(sharesOf(site({ gateways: { 101: '50', 102: '50' } }))).not.toBe(before);
});

it('tells when the counts are from another year than the count year', () => {
  expect(toDo().scope.otherDates).toEqual([]);
  expect(toDo({ countYear: '2031' }).scope.otherDates).toEqual([2030]);
});

describe('a newer version of a count file', () => {
  const rows = (file: ReturnType<typeof countFile>) => file.sheets[0]!.rows as unknown[][];
  it('keeps the matches and the corrections, also when rows moved', () => {
    const old = countFile({ nodes: { 1: 1 } });
    const next = countFile({ id: 'new', trucksIncluded: null });
    // Row 5 comes first now, and the counter corrected the first count of row 3.
    const [moved] = rows(next).splice(4, 1);
    rows(next).splice(1, 0, moved!);
    const third = rows(next).find((r) => r[1] === rows(old)[2]![1] && r[2] === 1)!;
    third[3] = 77;
    const header = String(rows(old)[0]![3]);
    const s = study({ countFiles: [old], corrections: {
      [cellKey('c1', 'Vehicles', 5, header)]: { value: '9', reason: 'Miscount' }, [cellKey('c1', 'Vehicles', 3, header)]: { value: '8', reason: '' },
    } });
    const { study: after, dropped } = replaceCount(s, 'c1', next);
    expect(dropped).toBe(1);
    expect(after.corrections).toEqual({ [cellKey('c1', 'Vehicles', 2, header)]: { value: '9', reason: 'Miscount' } });
    expect(after.countFiles[0]).toMatchObject({ id: 'c1', trucksIncluded: true, nodes: { 1: 1 } });
    expect(after.countFiles).toHaveLength(1);
  });
  it('lists the same problem on many rows once', () => {
    const file = countFile();
    for (const row of rows(file).slice(1)) row[0] = '1/15/2030';
    const list = toDo({ countFiles: [file] }).toDo.filter((t) => t.step === 'setup' && t.where.includes('Vehicles'));
    expect(list.map((t) => t.where)).toEqual(['counts.xlsx, Vehicles, 16 rows from row 2']);
  });
});
