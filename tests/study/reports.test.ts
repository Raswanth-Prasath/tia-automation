import { describe, expect, it } from 'vitest';
import { findReports, headline } from '../../src/study/reports.ts';
import { findToDo } from '../../src/study/todo.ts';
import { findScope } from '../../src/study/scope.ts';
import type { ReportFile, Study } from '../../src/study/study.ts';
import { reportsFor } from './reportText.ts';
import { run } from './build.ts';

const base = run();
type Options = Parameters<typeof reportsFor>[3];
/** The three reports of each scenario, titled as the tool names the scenarios unless told otherwise. */
function reports(options: (kind: string) => Options = () => ({}), title = (name: string) => name): ReportFile[] {
  return base.files.flatMap((f) => {
    const network = base.s.networks.find((n) => n.id === f.result.networkId)!;
    const made = reportsFor(f, network, title(`${f.result.scenario.name} ${f.result.period.name}`), options(f.result.scenario.kind));
    return Object.entries(made).flatMap(([part, text]) => (text === null ? [] : [{ id: `${f.result.key} ${part}`, name: `${f.result.scenario.name} ${part}.txt`, text }]));
  });
}
function read(files: ReportFile[], change: Partial<Study> = {}) {
  const s = { ...base.s, reports: files, ...change };
  const found = findReports(s, base.results, base.plan, base.scenarios, base.files);
  return { s, ...found, toDo: findToDo(s, base.results, base.plan, findScope(s, base.results, base.plan.developments), base.scenarios, base.files, found).filter((t) => t.step === 'results') };
}
const keyOf = (kind: string) => base.at(kind, kind === 'existing' ? 2030 : 2040).key;

describe('results from Synchro', () => {
  it('stand under the scenario with the same name, with nothing left to do', () => {
    const { status, differ, nodes, problems, toDo } = read(reports());
    expect(problems).toEqual([]);
    expect(toDo).toEqual([]);
    expect(status.get(keyOf('build'))).toEqual({ 'hcm signal': { read: 2, needed: 2 }, synchro: { read: 2, needed: 2 }, 'hcm twsc': { read: 1, needed: 1 }, 'hcm awsc': null });
    expect([...differ.values()]).toEqual([[], [], []]);
    expect(nodes.map((n) => [n.node, n.method, n.missing.length])).toEqual([[1, 'hcm', 0], [2, 'hcm', 0], [3, 'hcm', 0]]);
  });

  it('come in one scenario at a time', () => {
    const only = reports().filter((r) => r.name.startsWith(base.at('no build').scenario.name));
    expect(read(only).nodes.find((n) => n.node === 1)).toMatchObject({ method: 'hcm', missing: [] });
  });

  it('say what is still missing, in the names of the study', () => {
    const { nodes, toDo } = read(reports().filter((r) => !(r.name.includes('2040 Build') && r.name.includes('lvt'))));
    expect(nodes[0]).toMatchObject({ method: null, scenarios: [], missing: ['2040 Build, AM: Lanes, Volumes, Timings'] });
    expect(toDo).toEqual([]);
  });

  it('name the report of a stop that is missing', () => {
    const { nodes } = read(reports().filter((r) => !r.name.includes('stops')));
    expect(nodes.find((n) => n.node === 3)!.missing).toEqual(['2040 No Build, AM: HCM 7th TWSC or AWSC', '2040 Build, AM: HCM 7th TWSC or AWSC']);
  });

  it('use Synchro in every scenario where one has no HCM 7th result', () => {
    const { nodes } = read(reports((kind) => (kind === 'build' ? { noHcm: [2] } : {})));
    expect(nodes.map((n) => n.method)).toEqual(['hcm', 'synchro', 'hcm']);
    expect(nodes[1]!.why).toMatch(/^2040 Build, AM: HCM 7th Edition/);
  });

  it('flag volumes that differ from the exported file', () => {
    const { differ, toDo } = read(reports((kind) => (kind === 'build' ? { volume: (node, name, v) => (node === 1 && name === 'EBT' ? v + 5 : v) } : {})));
    const list = differ.get(keyOf('build'))!;
    expect(list).toEqual([{ node: 1, name: 'EBT', report: list[0]!.file + 5, file: list[0]!.file }]);
    expect(differ.get(keyOf('no build'))).toEqual([]);
    expect(toDo.map((t) => [t.title, t.where])).toEqual([['1 volume differs between the report and the exported file', '2040 Build, AM']]);
  });

  it('ask for the scenario where the title in Synchro is another one', () => {
    const files = reports(() => ({}), (name) => name.replace('2040 Build', 'With project'));
    const { problems, toDo, s } = read(files);
    expect(problems.map((p) => p.title)).toEqual(['With project AM']);
    const { fix } = toDo[0]!;
    if (fix?.kind !== 'pick') throw new Error('No list to pick from');
    const named = fix.set(s, keyOf('build'));
    expect(read(files, { reportTitles: named.reportTitles })).toMatchObject({ problems: [], toDo: [] });
  });

  it('do not use an intersection twice', () => {
    const [first] = reports();
    expect(read([first!, { ...first!, id: 'x', name: 'again.txt' }]).problems.map((p) => p.text)).toEqual([1, 2].map((n) => `Intersection ${n} has two reports. Remove one of the files`));
  });

  it('list the turn lanes with their queue and storage', () => {
    const { lanes } = read(reports());
    expect(lanes.filter((l) => l.node === 1).map((l) => [l.name, l.storage[keyOf('no build')]]).sort()).toEqual([['EBL', 150], ['NBL', 150], ['SBL', 150], ['WBL', 150]]);
    const volume = 1.2 * 116;
    expect(lanes.find((l) => l.key === '1 EBL')!.queues[keyOf('no build')]).toBe(Math.round(volume));
  });

  it('use the storage of the report where a bay got longer since the network was saved', () => {
    const longer = reports().map((r) => (r.name.startsWith('2040 Build') ? { ...r, text: r.text.replace(/^(Turn Bay Length \(ft\).*)$/gm, (row) => row.replace(/150/g, '200')) } : r));
    const { lanes, notes } = read(longer);
    const lane = lanes.find((l) => l.key === '1 EBL')!;
    expect([lane.storage[keyOf('no build')], lane.storage[keyOf('build')]]).toEqual([150, 200]);
    expect(notes).toContainEqual({ text: 'EBL storage is 200 ft in the report and 150 ft in the network file. The report is used', where: '2040 Build, AM, intersection 1' });
  });

  it('list the queue of every lane at a stop, also without a storage length', () => {
    const { lanes, nodes } = read(reports());
    const stop = nodes[2]!;
    const side = lanes.filter((l) => l.node === stop.node && l.name.startsWith('NB'));
    expect(side.length).toBeGreaterThan(0);
    for (const lane of side) {
      expect(lane).toMatchObject({ storage: {} });
      for (const s of stop.scenarios) expect(lane.queues[s.scenario]).toBe(s.movements.find((m) => m.name === lane.name)!.queue95);
    }
  });

  it('take the worst approach of a two-way stop', () => {
    const { nodes } = read(reports());
    const stop = nodes[2]!.scenarios[0]!;
    expect(stop.los).toBe(null);
    expect(headline(stop)).toMatchObject({ approach: 'NB' });
  });
});
