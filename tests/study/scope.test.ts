import { describe, expect, it } from 'vitest';
import { addNetworks, removeNetwork, replaceNetwork } from '../../src/study/networks.ts';
import { calculate } from '../../src/study/results.ts';
import { findPlan, findScenarios } from '../../src/study/scenarios.ts';
import { addYear, findScope, setYear } from '../../src/study/scope.ts';
import type { Study } from '../../src/study/study.ts';
import { findToDo } from '../../src/study/todo.ts';
import { networkFile, study } from './fixture.ts';

function run(s: Study) {
  const results = calculate(s);
  const plan = findPlan(s, results);
  const scope = findScope(s, results, plan.developments);
  return { results, plan, scope, toDo: findToDo(s, results, plan, scope, findScenarios(s, results, plan)) };
}
const typed = (name: string, counted = true) => ({ id: name, name, counted });

describe('scope', () => {
  it('links typed intersections to the Synchro file by name, in either street order', () => {
    const before = study({ networks: [], existingNetwork: null, typedIntersections: [typed('1st Ave and MAIN St'), typed('Nowhere Rd'), typed('New driveway', false)] });
    const after = addNetworks(before, [networkFile()]);
    expect(after.scopeNodes).toEqual(['1']);
    expect(after.typedIntersections.map((t) => t.name)).toEqual(['Nowhere Rd', 'New driveway']);
    // The new driveway isn't expected in the existing network.
    expect(run(after).scope.errors.filter((e) => /not found in grid/.test(e))).toEqual([`Nowhere Rd not found in ${networkFile().name}`]);
  });

  it('moves the years after opening with the opening year, until one is typed', () => {
    let s = study({ futureYears: [] });
    s = addYear(s, { name: 'Opening year', year: '2030', after: 0 });
    s = addYear(s, { name: '20 years after opening', year: '2050', after: 20 });
    s = addYear(s, { name: '5 years after opening', year: '2035', after: 5 });
    expect(s.futureYears.map((y) => y.year)).toEqual(['2030', '2035', '2050']);
    s = setYear(s, s.futureYears[1]!.id, '2036');
    s = setYear(s, s.futureYears[0]!.id, '2028');
    expect(s.futureYears.map((y) => y.year)).toEqual(['2028', '2036', '2048']);
  });

  it('keeps the years while the opening year is half typed', () => {
    let s = addYear(study({ futureYears: [] }), { name: '', year: '2030', after: 0 });
    s = addYear(s, { name: '', year: '2040', after: 10 });
    expect(setYear(s, s.futureYears[0]!.id, '20').futureYears[1]!.year).toBe('2040');
  });

  it('drops the agreement when the scope changes', () => {
    const s = study({ scopeNodes: ['1'] });
    const agreed = { ...s, scopeAgreed: run(s).scope.signature };
    expect(run(agreed).scope.agreed).toBe(true);
    expect(run({ ...agreed, scopeNodes: ['1', '2'] }).scope.agreed).toBe(false);
  });

  it('picks the highest limit reached, and none while trips are missing', () => {
    const landUse = {
      id: 'u', name: 'Shops', code: '', size: '', unit: '', openingYear: '2030', alreadyCounted: '', source: '', ite: null, daily: '', net: false, passByInput: 'trips' as const,
      trips: { am: { in: '120', out: '80', passBy: '20', captureIn: '', captureOut: '' } },
    };
    const site = { id: 'd', name: 'Site', kind: 'site' as const, capture: false, landUses: [landUse], routing: 'percent' as const, gateways: {}, outside: '', driveways: {}, routes: [], passBy: {} };
    const limits = [{ id: 'a', from: '100', type: 'Short study' }, { id: 'b', from: '160', type: 'Full study' }, { id: 'c', from: '161', type: 'Larger' }];
    const s = study({ developments: [site], agency: { name: '', basis: 'new', limits, type: '' } } as Partial<Study>);
    // 200 trips less 20 pass-by cars, in and out.
    expect(run(s).scope).toMatchObject({ largest: { trips: 160 }, type: 'Full study' });
    const blank = { ...site, landUses: [{ ...landUse, trips: {} }] };
    expect(run({ ...s, developments: [blank] }).scope).toMatchObject({ largest: null, reached: null });
  });
});

describe('networks', () => {
  it('put a replaced file wherever the old one was used, and nothing where it was removed', () => {
    const s = addYear(study(), { name: '', year: '2040', after: null });
    const [old] = s.networks;
    const next = replaceNetwork(s, old!.id, { ...networkFile(), id: 'new', name: 'new.csv' });
    expect([next.existingNetwork, next.futureYears[0]!.network]).toEqual(['new', 'new']);
    const none = removeNetwork(next, 'new');
    expect([none.existingNetwork, none.futureYears[0]!.network, none.networks]).toEqual([null, null, []]);
  });
});

describe('to-do list', () => {
  it('says what to confirm once, and a fix there changes the study', () => {
    const s = study({ futureYears: [{ id: 'y', name: '', after: null, year: '2040', rate: '', method: 'compounded', source: '', network: 'n1', confirmed: '' }] } as Partial<Study>);
    s.futureYears[0]!.network = s.networks[0]!.id;
    const rate = run(s).toDo.find((t) => t.title === 'Growth rate missing')!;
    expect(run(s).toDo.some((t) => t.title === 'Growth rate not confirmed')).toBe(false);
    if (rate.fix?.kind !== 'number') throw new Error('No box for the growth rate');
    const typedRate = rate.fix.set(s, '2');
    expect(typedRate.futureYears[0]!.rate).toBe('2');
    const confirm = run(typedRate).toDo.find((t) => t.title === 'Growth rate not confirmed')!;
    if (confirm.fix?.kind !== 'confirm') throw new Error('No button to confirm');
    expect(run(confirm.fix.set(typedRate)).toDo.some((t) => /^Growth rate/.test(t.title))).toBe(false);
  });

  it('lists every problem that stops a file', () => {
    const { results, plan, scope } = run(study());
    const s = study();
    const scenarios = findScenarios(s, results, plan);
    const stopped = new Set(findToDo(s, results, plan, scope, scenarios).flatMap((t) => t.blocks));
    expect(scenarios.filter((x) => x.errors.length > 0 && !stopped.has(x.key))).toEqual([]);
  });
});
