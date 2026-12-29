import type { ReportApproach, ReportMovement, ReportPage } from './report.ts';

export type Control = 'signal' | 'two-way stop' | 'all-way stop';
/** HCM 7th, or Synchro's own delay and LOS. */
export type Method = 'hcm' | 'synchro';

export interface CombinedMovement extends ReportMovement {
  /**
   * The lane group that Synchro gives the queue for. It differs from `name` where lanes are shared,
   * such as NBT for the NBR of a shared lane. Null without a queue.
   */
  queueOf: string | null;
}

export interface ScenarioIntersection {
  scenario: string;
  control: Control;
  movements: CombinedMovement[];
  approaches: ReportApproach[];
  delay: number | null;
  los: string | null;
  volumes: Record<string, number>;
  notes: string[];
}

export interface IntersectionReport {
  node: number;
  name: string;
  /** The method of the signals in every scenario. Null while a report is missing or has a problem. */
  method: Method | null;
  /** Why it is not HCM 7th. */
  why: string;
  /** Reports still to export, such as "Build PM: Lanes, Volumes, Timings". */
  missing: string[];
  problems: string[];
  /** Empty while something is missing or has a problem, so nothing incomplete is shown as a result. */
  scenarios: ScenarioIntersection[];
}

export interface PageOfScenario {
  /** The scenario of the study that the page belongs to. */
  scenario: string;
  page: ReportPage;
}

const LVT = 'Lanes, Volumes, Timings';
const STOPS = { 'hcm twsc': 'two-way stop', 'hcm awsc': 'all-way stop' } as const;

/**
 * One result for each intersection and scenario. Signals use HCM 7th if every scenario has it, and otherwise
 * Synchro's own delay and LOS in every scenario, so No Build and Build never mix methods. Stops always use HCM 7th.
 * @param nodes By scenario, the intersections that need a result. Other intersections in the reports are left out.
 */
export function combineReports(pages: PageOfScenario[], nodes: Record<string, readonly number[]>): IntersectionReport[] {
  return [...new Set(Object.values(nodes).flat())].sort((a, b) => a - b).map((node) =>
    combineNode(node, pages.filter((p) => p.page.node === node), Object.keys(nodes).filter((s) => nodes[s]!.includes(node))));
}

interface Found {
  scenario: string;
  /** Either a stop report, or both reports of a signal. */
  stop?: ReportPage;
  hcm?: ReportPage;
  synchro?: ReportPage;
}

function combineNode(node: number, pages: PageOfScenario[], scenarios: string[]): IntersectionReport {
  const missing: string[] = [];
  const problems = pages.filter((p) => scenarios.includes(p.scenario)).flatMap(({ scenario, page }) => page.problems.map((p) => `${scenario}: ${p}`));
  const found = scenarios.flatMap((scenario): Found[] => {
    const here = pages.filter((p) => p.scenario === scenario).map((p) => p.page);
    if (here.length === 0) {
      missing.push(`${scenario}: no report`);
      return [];
    }
    const of = (kind: ReportPage['kind']) => {
      const same = here.filter((p) => p.kind === kind);
      if (same.length > 1) problems.push(`${scenario}: the ${kind === 'synchro' ? LVT : 'HCM 7th'} report is there ${same.length} times`);
      return same[0];
    };
    const [hcm, twsc, awsc, synchro] = [of('hcm signal'), of('hcm twsc'), of('hcm awsc'), of('synchro')];
    const stop = twsc ?? awsc;
    if ([hcm, twsc, awsc].filter(Boolean).length > 1) problems.push(`${scenario}: more than one kind of traffic control in the reports`);
    if (stop) {
      // Lanes, Volumes, Timings has no results at a stop, unless the control was changed between the two exports.
      if (synchro && synchro.noResult === null) problems.push(`${scenario}: a signal in ${LVT}, but a stop in HCM 7th`);
      if (stop.noResult !== null) problems.push(`${scenario}: ${stop.noResult}`);
      return [{ scenario, stop }];
    }
    if (synchro?.noResult != null) {
      missing.push(`${scenario}: HCM 7th`);
      if (hcm) problems.push(`${scenario}: a signal in HCM 7th, but not in ${LVT}`);
      return [];
    }
    if (!hcm) missing.push(`${scenario}: HCM 7th`);
    if (!synchro) missing.push(`${scenario}: ${LVT}`);
    if (!hcm || !synchro) return [];
    // Exported at different times, the delay and the queue would be for different volumes.
    const differ = Object.keys({ ...hcm.volumes, ...synchro.volumes }).filter((m) => (hcm.volumes[m] ?? 0) !== (synchro.volumes[m] ?? 0));
    if (differ.length > 0 && Object.keys(hcm.volumes).length > 0) problems.push(`${scenario}: the two reports have different volumes on ${differ.join(', ')}. Export both again`);
    return [{ scenario, hcm, synchro }];
  });

  const failed = found.filter((f) => f.hcm && f.hcm.noResult !== null);
  const complete = missing.length === 0 && problems.length === 0;
  const method: Method | null = !complete ? null : failed.length > 0 ? 'synchro' : 'hcm';
  return {
    node, name: pages[0]?.page.name ?? '', method, missing, problems,
    why: failed.map((f) => `${f.scenario}: ${f.hcm!.noResult}`).join(' '),
    scenarios: method === null ? [] : found.map(({ scenario, stop, hcm, synchro }): ScenarioIntersection => {
      const page = stop ?? (method === 'hcm' ? hcm! : synchro!);
      const movements = stop || method === 'synchro' ? page.movements.map((m) => ({ ...m, queueOf: m.queue95 === null ? null : m.name })) : withQueues(hcm!, synchro!);
      return {
        scenario, control: stop ? STOPS[stop.kind as keyof typeof STOPS] : 'signal', movements,
        approaches: page.approaches, delay: page.delay, los: page.los, volumes: page.volumes,
        notes: [...new Set([...page.notes, ...(synchro?.notes ?? []), ...movements.filter((m) => m.queue95 === null).map((m) => `${m.name} has no 95% queue`)])],
      };
    }),
  };
}

/** The HCM rows with Synchro's 95% queue and turn bay. The two reports name shared lanes differently. */
function withQueues(hcm: ReportPage, synchro: ReportPage): CombinedMovement[] {
  const queue = (name: string) => synchro.movements.find((m) => m.name === name);
  return hcm.movements.map((m) => {
    let group = queue(m.name);
    // A movement with no lane of its own is in the lane group beside it.
    if (!group && /^0?$/.test(synchro.lanes[m.name] ?? '')) {
      const approach = synchro.movements.filter((g) => g.name.slice(0, 2) === m.name.slice(0, 2));
      group = approach.find((g) => g.name[2] === 'T') ?? (approach.length === 1 ? approach[0] : undefined);
    }
    return { ...m, queue95: group?.queue95 ?? null, queueFlag: group?.queueFlag ?? '', storage: group?.storage ?? null, queueOf: group?.name ?? null };
  });
}
