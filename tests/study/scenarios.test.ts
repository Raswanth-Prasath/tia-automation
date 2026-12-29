import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calculate } from '../../src/study/results.ts';
import { findFiles, findPlan, findScenarios } from '../../src/study/scenarios.ts';
import type { DevelopmentEntry, FutureYear, LandUseEntry, NetworkFile, RestrictionEntry, Study } from '../../src/study/study.ts';
import { networkFile, NODES, study } from './fixture.ts';

/** The grid with driveway 3 between intersections 1 and 2. Its end is node 107. */
const withDriveway = (): NetworkFile => ({
  id: 'n2', name: 'driveway.csv', text: readFileSync(new URL('../fixtures/synchro/driveway.csv', import.meta.url), 'utf8'), encoding: 'utf-8',
});
const landUse = (change: Partial<LandUseEntry> = {}): LandUseEntry => ({
  id: 'u1', name: 'Shops', code: '', size: '', unit: '', openingYear: '2035', alreadyCounted: '', source: '', ite: null, daily: '', net: false, passByInput: 'trips',
  trips: { am: { in: '120', out: '80', passBy: '20', captureIn: '', captureOut: '' } }, ...change,
});
const site = (change: Partial<DevelopmentEntry> = {}): DevelopmentEntry => ({
  id: 'd1', name: 'Site', kind: 'site', capture: false, landUses: [landUse()], routing: 'percent',
  gateways: { 101: '60', 102: '40' }, outside: '', driveways: { 107: '100' }, routes: [], passBy: { EB: '50', WB: '50' }, ...change,
});
const year = (change: Partial<FutureYear> = {}): FutureYear => ({ id: 'y1', name: '', after: null, year: '2040', rate: '0', method: 'compounded', source: '', network: 'n2', confirmed: '', ...change });

/** Confirms and checks everything, as the engineer would. */
function run(change: Partial<Study> = {}) {
  let s = study({ networks: [networkFile(), withDriveway()], futureYears: [year()], developments: [site()], ...change });
  const first = calculate(s);
  s = {
    ...s, locationsConfirmed: first.locations, settingsConfirmed: first.future.settingsSignature,
    futureYears: s.futureYears.map((y, i) => ({ ...y, confirmed: first.future.years[i]!.signature })),
    checked: Object.fromEntries([...first.slots].map(([key, slot]) => [key, slot.signature])),
  };
  const results = calculate(s);
  const plan = findPlan(s, results);
  const scenarios = findScenarios(s, results, plan);
  const at = (kind: string, y = 2040) => scenarios.find((x) => x.scenario.kind === kind && x.scenario.year === y)!;
  return { s, results, plan, scenarios, at, files: findFiles(s, results, plan, scenarios) };
}

describe('scenario volumes', () => {
  it('add the site to Build only, on the shortest routes', () => {
    const { at } = run();
    const [noBuild, build] = [at('no build'), at('build')];
    expect(build.errors).toEqual([]);
    const added = (node: string, movement: string) => build.volumes[node]![movement]! - noBuild.volumes[node]![movement]!;
    // 100 new trips in and 60 out. Leg 2 of intersection 1 leads to the driveway in the later network.
    expect([added('1', '101>2'), added('1', '2>101')]).toEqual([60, 36]);
    expect([added('2', '102>1'), added('2', '1>102')]).toEqual([40, 24]);
    // The 20 pass-by cars turn in from both directions and go on the same way.
    expect([added('3', '1>107'), added('3', '2>107'), added('3', '107>1'), added('3', '107>2')]).toEqual([70, 50, 46, 34]);
    expect([added('3', '1>2'), added('3', '2>1')]).toEqual([-10, -10]);
  });

  it('take the through volume of a driveway without a count from the intersections beside it', () => {
    const { at } = run();
    const { volumes } = at('no build');
    const into = (node: string, to: string) => Object.entries(volumes[node]!).filter(([m]) => m.endsWith(`>${to}`)).reduce((n, [, v]) => n + v, 0);
    expect(volumes['3']!['1>2']).toBe(into('1', '2'));
    expect(volumes['3']!['2>1']).toBe(into('2', '1'));
  });

  it('put other developments in No Build, from the year they open', () => {
    const early = run({ developments: [site({ kind: 'other' })], futureYears: [year({ year: '2034' })] }).at('no build', 2034);
    expect(Object.values(early.others).flatMap(Object.values).every((v) => v === 0)).toBe(true);
    const late = run({ developments: [site({ kind: 'other' })] });
    expect(late.at('no build').others['1']!['101>2']).toBe(60);
    expect(late.at('build').volumes).toEqual(late.at('no build').volumes);
  });

  it('send a blocked turn to a U-turn, and keep every car', () => {
    const blocked: RestrictionEntry = { id: 'r1', node: '3', movement: '2>107', uturn: '1', year: '' };
    const { at, plan } = run({ restrictions: [blocked] });
    expect(plan.routeErrors).toEqual([]);
    const build = at('build').volumes;
    expect(build['3']!['2>107']).toBe(0);
    expect(build['3']!['1>107']).toBe(120);
    expect(build['1']!['2>2']).toBe(50);
    expect(at('no build').rerouted).toEqual({});
  });

  it('are not given while something is missing', () => {
    const noShare = run({ developments: [site({ gateways: { 101: '60' } })] });
    expect(noShare.plan.routeErrors).toEqual(['Site: Trips by road add up to 60%, not 100%']);
    expect(noShare.at('build').errors.map((e) => e.step)).toEqual(['distribution']);
    expect(noShare.at('build').volumes).toEqual({});
    expect(noShare.at('no build').errors).toEqual([]);
    const noRate = run({ futureYears: [year({ rate: '' })] });
    expect(noRate.at('no build').volumes).toEqual({});
    expect(noRate.at('no build').errors[0]).toMatchObject({ step: 'growth' });
    const noTrips = run({ developments: [site({ landUses: [landUse({ trips: {} })] })] });
    expect(noTrips.at('build').errors).toContainEqual({ step: 'trips', text: 'Site, Shops: AM entering or exiting trips missing' });
    const noYear = run({ developments: [site({ landUses: [landUse({ openingYear: '' })] })] });
    expect(noYear.plan.tripErrors).toEqual(['Site, Shops: opening year missing']);
  });
});

describe('trips of a land use', () => {
  const adjusted = (change: Partial<LandUseEntry>) => run({ developments: [site({ landUses: [landUse(change)] })] }).plan.developments[0]!.landUses[0]!.reduced.am;
  it('take pass-by off once', () => {
    expect(adjusted({})).toEqual({ newTrips: { in: 100, out: 60 }, passByCars: 20 });
    expect(adjusted({ net: true })).toEqual({ newTrips: { in: 120, out: 80 }, passByCars: 20 });
    expect(adjusted({ passByInput: 'percent' })).toEqual({ newTrips: { in: 96, out: 64 }, passByCars: 20 });
  });

  it('need a new look when the size changes after they came from the ITE file', () => {
    const uses = [landUse({ code: '820', size: '50', unit: '1000 Sq. Ft. GLA', ite: { code: '820', size: '45', unit: '1000 Sq. Ft. GLA' } })];
    expect(run({ developments: [site({ landUses: uses })] }).plan.tripErrors).toEqual(['Site, Shops: code, size or unit changed after the trips were filled in']);
  });
});

describe('routes picked on the map', () => {
  it('give the same volumes as the percentages', () => {
    const routes = [['in', [101, 1, 3, 107], '60'], ['in', [102, 2, 3, 107], '40'], ['out', [107, 3, 1, 101], '60'], ['out', [107, 3, 2, 102], '40']] as const;
    const picked = site({ routing: 'routes', gateways: {}, driveways: {}, routes: routes.map(([kind, nodes, share], i) => ({ id: String(i), kind, nodes: [...nodes], share })) });
    expect(run({ developments: [picked] }).at('build').volumes).toEqual(run().at('build').volumes);
  });
});

describe('Synchro files', () => {
  it('are written for every scenario and period', () => {
    const { files } = run();
    expect(files.map((f) => [f.file.fileName, f.errors])).toEqual([
      ['2030_1 Existing AM.csv', []], ['2040_1 No Build AM.csv', []], ['2040_2 Build AM.csv', []],
    ]);
    const text = new TextDecoder().decode(files[2]!.file.bytes!);
    // NBL, NBR, EBT, EBR, WBL and WBT of the driveway, under their own columns.
    const { volumes } = run().at('build');
    const [out1, out2, east, right, left, west] = ['107>1', '107>2', '1>2', '1>107', '2>107', '2>1'].map((m) => volumes['3']![m]);
    expect(text).toContain(`Volume,3,${out1},,${out2},,,,,${east},${right},${left},${west},`);
    expect(text).toContain('PHF,3,0.92,,0.92');
  });

  it('stop while a count is not checked, and change when a volume does', () => {
    const { s } = run();
    const again = (change: Partial<Study>) => { const x = { ...s, ...change }; const r = calculate(x); const p = findPlan(x, r); return findFiles(x, r, p, findScenarios(x, r, p)); };
    const { [`${NODES[1]}|am`]: _, ...checked } = s.checked;
    expect(again({ checked }).map((f) => [f.signature, f.errors])).toEqual(Array(3).fill(['', [{ step: 'counts', text: 'Intersection 2, AM: counts not checked', node: 2 }]]));
    const more = again({ developments: [site({ landUses: [landUse({ trips: { am: { in: '130', out: '80', passBy: '20', captureIn: '', captureOut: '' } } })] })] });
    expect(more.map((f, i) => f.signature === again({})[i]!.signature)).toEqual([true, true, false]);
  });
});

describe('improvement scenarios', () => {
  it('have the Build volumes of their year, on their own network', () => {
    const improved = { ...withDriveway(), id: 'n3', name: 'improved.csv' };
    const { at, files } = run({ networks: [networkFile(), withDriveway(), improved], improvements: [{ id: 'm1', year: 'y1', network: 'n3' }] });
    expect(at('improved').errors).toEqual([]);
    expect(at('improved').volumes).toEqual(at('build').volumes);
    expect(files).toHaveLength(4);
  });
});
