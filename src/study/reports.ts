import { combineReports, type IntersectionReport, type ScenarioIntersection } from '../reports/combine.ts';
import { type ReportKind, readReports, type ReportPage } from '../reports/report.ts';
import { readApproaches } from '../synchro/lanes.ts';
import { findRecord, findSection, readUtdf } from '../synchro/utdf.ts';
import { nodeName, type Results } from './results.ts';
import { type ExportFile, type Plan, type ScenarioResult, utdfOf } from './scenarios.ts';
import type { ReportFile, Study } from './study.ts';

/** One report type for one scenario and period. Null when no intersection there needs it. */
export type ReportStatus = { read: number; needed: number } | null;

/** A turn lane with a limited length, or any lane at a stop. */
export interface TurnLane {
  key: string;
  node: number;
  name: string;
  /** Of a lane with a limited length, by scenario key: from the report, or from the network file where the report has none. Null when neither has one. */
  storage: Record<string, number | null>;
  /** 95% queue by scenario key. */
  queues: Record<string, number | null>;
}

export interface ReportProblem {
  text: string;
  where: string;
  /** Set when Synchro's scenario title doesn't say which scenario it is. */
  title?: string;
}

export interface Reports {
  status: Map<string, Record<ReportKind, ReportStatus>>;
  /** Intersections where the report has other volumes than the file for Synchro. Null when there is nothing to compare. */
  differ: Map<string, { node: number; name: string; report: number; file: number }[] | null>;
  nodes: IntersectionReport[];
  lanes: TurnLane[];
  problems: ReportProblem[];
  /** Worth a look in Synchro. These stop nothing. */
  notes: ReportProblem[];
}

const pageCache = new WeakMap<ReportFile, ReportPage[]>();
/** The pages of a report file. Throws when it isn't a report that this tool knows. */
export function pagesOf(file: ReportFile): ReportPage[] {
  let pages = pageCache.get(file);
  if (!pages) pageCache.set(file, (pages = readReports(file.text)));
  return pages;
}

const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The scenario that a title in Synchro stands for: picked by the engineer, or with the same name. */
export function scenarioOf(title: string, study: Study, scenarios: ScenarioResult[]): ScenarioResult | null {
  const picked = scenarios.find((s) => s.key === study.reportTitles[title]);
  return picked ?? scenarios.find((s) => words(title) === words(`${s.scenario.name} ${s.period.name}`)) ?? null;
}

const KINDS: Record<ReportKind, string> = { 'hcm signal': '0', synchro: '0', 'hcm twsc': '3', 'hcm awsc': '3' };

export function findReports(study: Study, results: Results, plan: Plan, scenarios: ScenarioResult[], files: ExportFile[]): Reports {
  const problems: ReportProblem[] = [];
  const notes: ReportProblem[] = [];
  const used = new Map<string, { scenario: string; page: ReportPage; file: ReportFile }>();
  const unknown = new Set<string>();
  for (const file of study.reports) {
    for (const page of pagesOf(file)) {
      const where = `${file.name}, line ${page.line}`;
      const s = scenarioOf(page.scenario, study, scenarios);
      if (!s) {
        if (!unknown.has(page.scenario)) problems.push({ text: `No scenario named "${page.scenario}"`, where: file.name, title: page.scenario });
        unknown.add(page.scenario);
        continue;
      }
      const at = `${s.scenario.name}, ${s.period.name}, intersection ${page.node} (${where})`;
      notes.push(...page.notes.map((text) => ({ text, where: at })));
      problems.push(...page.problems.map((text) => ({ text, where: at })));
      const key = `${s.key} ${page.kind} ${page.node}`;
      const other = used.get(key);
      if (other) { problems.push({ text: `Intersection ${page.node} has two reports. Remove one of the files`, where: `${s.scenario.name}, ${s.period.name} (${other.file.name}, ${file.name})` }); continue; }
      used.set(key, { scenario: s.key, page, file });
    }
  }
  const pages = [...used.values()];

  const status: Reports['status'] = new Map();
  const differ: Reports['differ'] = new Map();
  for (const s of scenarios) {
    const network = results.networks.get(s.networkId);
    const types = new Map(network?.nodes.map((n) => [n.id, n.type]));
    const nodes = plan.area.networks.get(s.networkId)?.intersections.map((i) => Number(i.id)) ?? [];
    const mine = pages.filter((p) => p.scenario === s.key);
    status.set(s.key, Object.fromEntries((Object.keys(KINDS) as ReportKind[]).map((kind): [ReportKind, ReportStatus] => {
      const read = mine.filter((p) => p.page.kind === kind).length;
      // A stop-controlled intersection has one report or the other, two-way or all-way.
      const other = kind === 'hcm twsc' ? 'hcm awsc' : 'hcm twsc';
      const elsewhere = new Set(KINDS[kind] === '3' ? mine.filter((p) => p.page.kind === other).map((p) => p.page.node) : []);
      const needed = nodes.filter((n) => types.get(n) === KINDS[kind] && !elsewhere.has(n)).length;
      return [kind, needed === 0 && read === 0 ? null : { read, needed: Math.max(needed, read) }];
    })) as Record<ReportKind, ReportStatus>);
    differ.set(s.key, mine.length === 0 ? null : compare(mine.map((p) => p.page), files.find((f) => f.result.key === s.key)));
  }

  // Only the scenarios with a report so far, so results can come in one scenario at a time.
  const needed = Object.fromEntries(scenarios.filter((s) => pages.some((p) => p.scenario === s.key)).map((s) => {
    const types = new Map(results.networks.get(s.networkId)?.nodes.map((n) => [n.id, n.type]));
    // Where Synchro has neither a signal nor a stop, there is nothing to report.
    return [s.key, (plan.area.networks.get(s.networkId)?.intersections ?? []).map((i) => Number(i.id)).filter((n) => types.get(n) === '0' || types.get(n) === '3')];
  }));
  const names = scenarios.map((s) => [`${s.key}: `, `${s.scenario.name}, ${s.period.name}: `] as const);
  const readable = (text: string) => names.reduce((t, [key, name]) => t.split(key).join(name), text);
  // Without any report of an intersection, Synchro's network says which one it needs.
  const named = (node: number, text: string) => text.replace(/^(.*): no report$/, (_, key: string) => {
    const s = scenarios.find((x) => x.key === key);
    const type = results.networks.get(s?.networkId ?? '')?.nodes.find((n) => n.id === node)?.type;
    return `${key}: ${type === '0' ? 'HCM 7th Signalized and Lanes, Volumes, Timings' : 'HCM 7th TWSC or AWSC'}`;
  });
  const nodes = combineReports(pages, needed).map((n) => ({ ...n, why: readable(n.why), missing: n.missing.map((m) => readable(named(n.node, m))), problems: n.problems.map(readable) }));
  // Those of one page are listed already, with the line in the file.
  const listed = new Set(problems.map((p) => p.text));
  for (const n of nodes) {
    for (const text of n.problems) {
      if (![...listed].some((t) => text.endsWith(`: ${t}`))) problems.push({ text, where: `Intersection ${n.node}` });
    }
  }
  return { status, differ, nodes, lanes: turnLanes(study, results, scenarios, nodes, notes), problems, notes };
}

/** Volumes in the reports against the file that was made for the scenario. */
function compare(pages: ReportPage[], file: ExportFile | undefined): { node: number; name: string; report: number; file: number }[] | null {
  if (!file?.file.bytes || file.signature === '') return null;
  const lanes = findSection(readUtdf(file.file.bytes), 'Lanes');
  const found = new Map<string, { node: number; name: string; report: number; file: number }>();
  for (const page of pages) {
    const ours = findRecord(lanes, 'Volume', page.node)?.values;
    if (!ours) continue;
    for (const [name, report] of Object.entries(page.volumes)) {
      const text = ours.get(name) ?? '';
      if (text !== '' && Number(text) !== report) found.set(`${page.node} ${name}`, { node: page.node, name, report, file: Number(text) });
    }
  }
  return [...found.values()];
}

/** Every turn lane with a limited length, and every lane with a queue at stops, because traffic waits in them. */
function turnLanes(study: Study, results: Results, scenarios: ScenarioResult[], nodes: IntersectionReport[], notes: ReportProblem[]): TurnLane[] {
  const lanes = new Map<string, TurnLane>();
  for (const { node, scenarios: list } of nodes) {
    for (const result of list) {
      const s = scenarios.find((x) => x.key === result.scenario);
      const file = study.networks.find((n) => n.id === s?.networkId);
      const network = file && results.networks.get(file.id);
      const bays = new Map<string, number | null>();
      if (file && network) {
        for (const a of readApproaches(utdfOf(file), network, node)) {
          for (const lane of a.lanes) {
            const turn = { left: 'L', right: 'R', uturn: 'U', through: 'T' }[lane.turns.find((t) => t !== 'uturn') ?? 'uturn'];
            if (lane.bay) bays.set(`${a.direction}${turn}`, lane.storage);
          }
        }
      }
      for (const m of result.movements) {
        // Where movements share a lane, the queue is listed once.
        const bay = bays.has(m.name) || !!m.storage;
        if ((!bay && (result.control === 'signal' || m.queue95 === null)) || (m.queueOf !== null && m.queueOf !== m.name)) continue;
        const key = `${node} ${m.name}`;
        const lane = lanes.get(key) ?? { key, node, name: m.name, storage: {}, queues: {} };
        const drawn = bays.get(m.name) ?? null;
        // The report was printed last, so a bay lengthened in Synchro since then has its new length there.
        if (bay) lane.storage[result.scenario] = m.storage || drawn;
        if (s && m.storage && drawn !== null && m.storage !== drawn) {
          notes.push({ text: `${m.name} storage is ${m.storage} ft in the report and ${drawn} ft in the network file. The report is used`, where: `${s.scenario.name}, ${s.period.name}, intersection ${node}` });
        }
        lane.queues[result.scenario] = m.queue95;
        lanes.set(key, lane);
      }
    }
  }
  return [...lanes.values()];
}

/** The part of an intersection's result that goes in the LOS table. A two-way stop has no LOS of its own, so its worst approach counts. */
export function headline(result: ScenarioIntersection): { los: string | null; delay: number | null; approach: string | null } {
  if (result.control !== 'two-way stop') return { los: result.los, delay: result.delay, approach: null };
  const worst = result.approaches.filter((a) => a.los !== null).reduce<{ name: string; delay: number | null; los: string | null } | null>((a, b) => (a === null || (b.delay ?? 0) > (a.delay ?? 0) || (b.delay === null && b.los === 'F') ? b : a), null);
  return { los: worst?.los ?? null, delay: worst?.delay ?? null, approach: worst?.name ?? null };
}

export const nameOfNode = (results: Results, scenarios: ScenarioResult[], node: number): string => {
  for (const s of scenarios) {
    const network = results.networks.get(s.networkId);
    if (network?.nodes.some((n) => n.id === node)) return nodeName(network, node);
  }
  return '';
};
