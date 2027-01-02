import { readFileSync } from 'node:fs';
import { calculate } from '../../src/study/results.ts';
import { findFiles, findPlan, findScenarios } from '../../src/study/scenarios.ts';
import type { DevelopmentEntry, FutureYear, LandUseEntry, NetworkFile, Study } from '../../src/study/study.ts';
import { networkFile, study } from './fixture.ts';

/** The grid with driveway 3 between intersections 1 and 2. Its end is node 107. */
export const withDriveway = (): NetworkFile => ({
  id: 'n2', name: 'driveway.csv', text: readFileSync(new URL('../fixtures/synchro/driveway.csv', import.meta.url), 'utf8'), encoding: 'utf-8',
});
export const landUse = (change: Partial<LandUseEntry> = {}): LandUseEntry => ({
  id: 'u1', name: 'Shops', code: '', size: '', unit: '', openingYear: '2035', alreadyCounted: '', source: '', ite: null, daily: '', net: false, passByInput: 'trips',
  trips: { am: { in: '120', out: '80', passBy: '20', captureIn: '', captureOut: '' } }, ...change,
});
export const site = (change: Partial<DevelopmentEntry> = {}): DevelopmentEntry => ({
  id: 'd1', name: 'Site', kind: 'site', capture: false, landUses: [landUse()], routing: 'percent',
  gateways: { 101: '60', 102: '40' }, outside: '', driveways: { 107: '100' }, routes: [], passBy: { EB: '50', WB: '50' }, ...change,
});
export const year = (change: Partial<FutureYear> = {}): FutureYear => ({ id: 'y1', name: '', after: null, year: '2040', rate: '0', method: 'compounded', source: '', network: 'n2', confirmed: '', ...change });

/** Confirms and checks everything, as the engineer would. */
export function run(change: Partial<Study> = {}) {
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
