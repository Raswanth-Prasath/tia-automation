import { describe, expect, it } from 'vitest';
import { findAssumptions } from '../../src/study/assumptions.ts';
import { findChecks } from '../../src/study/checks.ts';
import { calculate } from '../../src/study/results.ts';
import { findPlan } from '../../src/study/scenarios.ts';
import { newStudy, openStudy, type Study } from '../../src/study/study.ts';
import { landUse, run, site, withDriveway, year } from './build.ts';
import { networkFile } from './fixture.ts';

const texts = (r: ReturnType<typeof run>) => [...new Set(r.scenarios.flatMap((s) => s.errors.map((e) => e.text)))];

describe('an intersection of the existing network without a count', () => {
  it('stops the files until the engineer confirms that it is new', () => {
    const change = { networks: [withDriveway()], existingNetwork: 'n2' };
    const r = run(change);
    expect(texts(r)).toEqual(['Intersection 3: no count, but in the Existing network']);
    expect(r.files.every((f) => f.signature === '')).toBe(true);
    const confirmed = run({ ...change, uncountedConfirmed: r.plan.uncounted.signature });
    expect(texts(confirmed)).toEqual([]);
    expect(confirmed.files.every((f) => f.signature !== '')).toBe(true);
  });
  it('needs nothing when it is only in a later network', () => {
    expect(run().plan.uncounted).toMatchObject({ nodes: [], confirmed: true });
  });
});

describe('a turn that is closed from a year', () => {
  const closed = (id: string) => ({ id: 'r1', node: '1', movement: '101>2', uturn: '2', year: id });
  const applied = (r: ReturnType<typeof run>, y: number) => r.at('build', y).errors.some((e) => e.text.startsWith('Closed turn'));
  // There is no left turn lane for this U-turn, so the message shows where the closed turn is used.
  it('follows the year when it changes', () => {
    const years = (last: string) => [year(), year({ id: 'y2', year: last })];
    for (const last of ['2050', '2049']) {
      const r = run({ futureYears: years(last), restrictions: [closed('y2')] });
      expect(applied(r, 2040)).toBe(false);
      expect(applied(r, Number(last)) || Object.keys(r.at('build', Number(last)).rerouted).length > 0).toBe(true);
    }
  });
  it('stops the files when its year is removed', () => {
    const r = run({ restrictions: [closed('y2')] });
    expect(r.plan.routeErrors).toContain('Closed turn at intersection 1: its first year is no longer a study year. Select the year');
    expect(applied(r, 2040)).toBe(true);
  });
  it('keeps its year from a study saved by version 4', () => {
    const old = { ...newStudy(), version: 4, futureYears: [year()], restrictions: [closed('2040'), closed(''), closed('2045')] };
    expect(openStudy(JSON.stringify(old)).restrictions.map((r) => r.year)).toEqual(['y1', '', '2045']);
  });
});

describe('pass-by at a road with two driveways', () => {
  /** The network without some turns of driveway 3. */
  const without = (names: string[]) => {
    const file = withDriveway();
    let headers: string[] = [];
    const text = file.text.split(/\r?\n/).map((line) => {
      const cells = line.split(',');
      if (cells[0] === 'RECORDNAME') headers = cells;
      if (headers.includes('NBL') && cells[1] === '3') for (const n of names) cells[headers.indexOf(n)] = '';
      return cells.join(',');
    }).join('\r\n');
    return { ...file, text };
  };
  // Only right turns at driveway 107. Driveway 103 has every turn.
  const plan = (driveways: number[]) => {
    const routes = driveways.flatMap((d) => [
      { id: `in ${d}`, kind: 'in' as const, nodes: d === 107 ? [101, 1, 3, 107] : [101, 1, 103], share: String(100 / driveways.length) },
      { id: `out ${d}`, kind: 'out' as const, nodes: d === 107 ? [107, 3, 2, 102] : [103, 1, 101], share: String(100 / driveways.length) },
    ]);
    return run({ networks: [networkFile(), without(['WBL', 'NBL'])], developments: [site({ routing: 'routes', routes })] }).plan.routing[0]!;
  };
  it('uses the driveway that has the turns', () => {
    const { errors, distribution } = plan([107, 103]);
    expect(errors).toEqual([]);
    const passBy = distribution.routes.filter((r) => r.kind === 'passBy');
    expect(passBy.map((r) => [r.id, r.share])).toEqual(expect.arrayContaining([['pass-by 107 EB', 0.25], ['pass-by 103 EB', 0.25], ['pass-by 103 WB', 0.5]]));
    expect(passBy).toHaveLength(3);
  });
  it('stops when no driveway has them', () => {
    expect(plan([107]).errors).toEqual(['Pass-by WB at Driveway south: Synchro has no turn in or out there']);
  });
});

describe('trips between two intersections', () => {
  const drawn = (nodes: number[]) => run({ developments: [site({
    landUses: [landUse({ trips: { am: { in: '100', out: '100', passBy: '0', captureIn: '', captureOut: '' } } })],
    routing: 'routes', routes: [{ id: 'a', kind: 'in', nodes, share: '100' }, { id: 'b', kind: 'out', nodes: [...nodes].reverse(), share: '100' }],
  })] }).plan.routing[0]!;
  it('arrive where they are sent, and can start or end on the road between them', () => {
    expect(drawn([101, 1, 3, 107]).errors).toEqual([]);
    expect(drawn([101, 1, 3]).errors).toEqual([]);
  });
  it('need a confirmation where a route ends on the road, until the route changes', () => {
    expect(drawn([101, 1, 3, 107]).roadEnds).toMatchObject({ nodes: [], confirmed: true });
    const { roadEnds, development } = drawn([101, 1, 3]);
    expect(roadEnds).toMatchObject({ nodes: [3], confirmed: false });
    const again = (nodes: number[]) => run({ developments: [{ ...development, roadEndsConfirmed: roadEnds.signature, routes: development.routes.map((r) => ({ ...r, nodes: r.kind === 'in' ? nodes : [...nodes].reverse() })) }] });
    expect(again([101, 1, 3]).plan.routing[0]!.roadEnds.confirmed).toBe(true);
    expect(again([101, 1]).plan.routing[0]!.roadEnds.confirmed).toBe(false);
  });
});

describe('the checks of a scenario', () => {
  it('use the network of its own year', () => {
    const { s, results, plan, scenarios, files } = run();
    const checks = findChecks(results, plan, scenarios, files, (id) => s.networks.find((n) => n.id === id)!.name);
    expect(checks.map((c) => [c.result.scenario.name, c.network, c.roads.map((r) => `${r.from}-${r.to}`).sort().join(' ')])).toEqual([
      ['2030 Existing', 'grid.csv', '1-2 2-1'],
      ['2040 No Build', 'driveway.csv', '1-3 2-3 3-1 3-2'],
      ['2040 Build', 'driveway.csv', '1-3 2-3 3-1 3-2'],
    ]);
    // Cars reach the driveway from the intersection behind it, and the count at the next one can differ.
    for (const r of checks[2]!.roads.filter((x) => x.to === 3)) expect(r.arriving).toBe(r.sent);
    expect(checks[2]!.lower.map((l) => `${l.movement} ${l.node}`)).toEqual(['EBT 3', 'WBT 3']);
  });
});

describe('assumptions', () => {
  const find = (study: Study) => { const r = calculate(study); return findAssumptions(study, r, findPlan(study, r)); };
  it('are each listed once, and none has a source until it is typed', () => {
    const { s } = run();
    const all = find(s);
    expect(new Set(all.map((a) => a.key)).size).toBe(all.length);
    expect(all.map((a) => a.name)).toEqual([
      'Trips', 'Peak hour', 'Growth rate', 'PHF and heavy vehicle %', 'Heavy vehicle % with no vehicles', 'PHF and heavy vehicle % without a count', 'Trip distribution', 'Pass-by by direction',
    ]);
    expect(all.every((a) => a.source === '')).toBe(true);
  });
  it('keep a source and a confirmation, until the value changes', () => {
    let { s } = run();
    for (const { key } of find(s)) {
      s = find(s).find((a) => a.key === key)!.setSource(s, `source of ${key}`);
      s = find(s).find((a) => a.key === key)!.confirm!(s, true);
    }
    expect(find(s).every((a) => a.confirmed && a.source === `source of ${a.key}`)).toBe(true);
    const changed: Study = { ...s, peakHour: 'own', developments: [{ ...s.developments[0]!, gateways: { 101: '50', 102: '50' } }] };
    expect(find(changed).filter((a) => !a.confirmed).map((a) => a.key)).toEqual(['peakHour', 'distribution|d1']);
    expect(openStudy(JSON.stringify(s)).sources).toEqual(s.sources);
  });
  it('can\'t be confirmed while the value is missing', () => {
    const { s } = run({ developments: [site({ landUses: [landUse({ trips: {} })] })] });
    expect(find(s)[0]).toMatchObject({ value: '', confirmed: false, confirm: null });
  });
});
