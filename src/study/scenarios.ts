import { uncountedFactors } from '../counts/factors.ts';
import type { MovementFactors } from '../counts/factors.ts';
import { encodeText } from '../synchro/encoding.ts';
import { MERGE_RECORDS, type MergeFile, writeMergeFiles } from '../synchro/merge.ts';
import { readUtdf, type UtdfFile } from '../synchro/utdf.ts';
import { developmentParts, type DevelopmentVolumes } from '../volumes/developments.ts';
import { grownVolumes } from '../volumes/growth.ts';
import { applyAccessChange, type Reroute, roundUpTo5 } from '../volumes/scenarios.ts';
import { fillUncounted } from '../volumes/uncounted.ts';
import { addVolumes, mapVolumes, negativeVolumes, type Volumes } from '../volumes/volumes.ts';
import { type Area, type AreaNetwork, findArea } from './area.ts';
import { isWholePercent, number, percent, type Scenario, yearOf, type YearResult } from './future.ts';
import { laterFactors, movementName, type Results } from './results.ts';
import { developmentRoutes, type DevelopmentRoutes, reroute, routeArea } from './routing.ts';
import { type NetworkFile, type Period, type RestrictionEntry, slotKey, type Study } from './study.ts';
import { type DevelopmentResult, readDevelopment } from './trips.ts';

/** Everything the Trip generation and Trip distribution screens show. */
export interface Plan {
  area: Area;
  /** Where the routes are drawn. Null without a network. */
  routes: AreaNetwork | null;
  developments: DevelopmentResult[];
  routing: DevelopmentRoutes[];
  restrictions: { entry: RestrictionEntry; path: Reroute['path'] | string }[];
  /** Intersections of the existing network without a count, which get 0 turns. Right only where a driveway or street is new. */
  uncounted: { nodes: number[]; text: string; signature: string; confirmed: boolean };
  tripErrors: string[];
  routeErrors: string[];
}

export function findPlan(study: Study, results: Results): Plan {
  const area = findArea(study, results);
  const routes = routeArea(study, results, area);
  const developments = study.developments.map((d) => readDevelopment(d, results));
  const routing = routes ? developments.map((d) => developmentRoutes(d.entry, routes, d.hasPassBy)) : [];
  const restrictions = routes ? study.restrictions.map((entry) => ({ entry, path: reroute(entry, routes) })) : [];
  const noYear = (r: RestrictionEntry) => r.year !== '' && !study.futureYears.some((y) => y.id === r.year);
  const twice = (r: RestrictionEntry) => study.restrictions.some((o) => o !== r && o.node === r.node && o.movement === r.movement);
  const open = results.files.length > 0 ? results.uncounted.filter((n) => !area.leftOut.includes(n)) : [];
  const signature = JSON.stringify(open);
  return {
    uncounted: {
      nodes: open, signature, confirmed: open.length === 0 || study.uncountedConfirmed === signature,
      text: `Intersection ${open.join(', ')}: no count, but in the Existing network`,
    },
    area, routes, developments, routing, restrictions,
    tripErrors: [...developments.flatMap((d) => d.errors), ...(developments.length === 0 ? ['No development'] : [])],
    routeErrors: [
      ...area.problems,
      ...routing.flatMap((r) => r.errors.map((e) => `${r.development.name.trim() || 'Development'}: ${e}`)),
      ...restrictions.flatMap(({ entry, path }) => {
        const name = `Closed turn at intersection ${entry.node || '–'}`;
        return [...(typeof path === 'string' ? [`${name}: ${path}`] : []), ...(noYear(entry) ? [`${name}: its first year is no longer a study year. Select the year`] : []), ...(twice(entry) ? [`${name}: entered twice`] : [])];
      }),
    ],
  };
}

/** The steps of a study, in order. */
export const STEPS = {
  trips: 'Trip generation', scope: 'Scope', setup: 'Setup', counts: 'Counts', growth: 'Growth and PHF', distribution: 'Trip distribution',
  volumes: 'Volumes', export: 'Export', results: 'Results',
} as const;
export type Step = keyof typeof STEPS;

/** Something that stops a file, and the step where it is corrected. */
export interface Issue {
  step: Step;
  text: string;
  node?: number;
}

/** The volumes of one scenario in one period, with the parts they come from. */
export interface ScenarioResult {
  key: string;
  scenario: Scenario;
  period: Period;
  networkId: string;
  existing: Volumes;
  growth: Volumes;
  others: Volumes;
  /** What rounding up to the next 5 added. */
  rounding: Volumes;
  site: Volumes;
  /** The parts of `site`. */
  siteParts: DevelopmentVolumes['parts'];
  /** What blocked turns moved. */
  rerouted: Volumes;
  /** The part that comes from counts, with growth and rounding. */
  counted: Volumes;
  /** The finished volumes, including through volumes where there is no count. Empty while a part of them is missing. */
  volumes: Volumes;
  factors: Record<string, MovementFactors[]>;
  errors: Issue[];
}

const UNCOUNTED_SETTINGS = 'Intersections without a count: enter PHF from 0.25 to 1 and a whole heavy vehicle %';
export const scenarioKey = (scenario: Scenario, period: Period): string => `${scenario.year} ${scenario.kind}${scenario.improvement ? ` ${scenario.improvement}` : ''}|${period.id}`;
const minus = (a: Volumes, b: Volumes): Volumes => addVolumes(a, mapVolumes(b, (v) => -v));

export function findScenarios(study: Study, results: Results, plan: Plan): ScenarioResult[] {
  return results.future.scenarios.flatMap((scenario) => results.periods.map((period) => findScenario(study, results, plan, scenario, period)));
}

function findScenario(study: Study, results: Results, plan: Plan, scenario: Scenario, period: Period): ScenarioResult {
  const { area } = plan;
  const { countYear } = results.future;
  const errors: Issue[] = [];
  const add = (step: Step, texts: string[], node?: number) => errors.push(...texts.map((text) => ({ step, text, ...(node === undefined ? {} : { node }) })));
  const isExisting = scenario.kind === 'existing';
  const isBuild = scenario.kind === 'build' || scenario.kind === 'improved';
  const year: YearResult | undefined = isExisting ? undefined : results.future.years.find((y) => y.year === scenario.year);
  const networkId = (isExisting ? study.existingNetwork : scenario.kind === 'improved' ? scenario.network : year?.entry.network) ?? '';
  const here = area.networks.get(networkId);
  const empty: ScenarioResult = {
    key: scenarioKey(scenario, period), scenario, period, networkId, errors, factors: {},
    existing: {}, growth: {}, others: {}, rounding: {}, site: {}, siteParts: { in: {}, out: {}, passBy: {} }, rerouted: {}, counted: {}, volumes: {},
  };
  add('setup', [...results.setupErrors, ...area.problems]);
  if (year) add('growth', [...year.errors, ...(year.confirmed ? [] : ['growth rate not confirmed'])].map((e) => `${year.entry.year.trim()}: ${e}`));
  if (scenario.kind === 'improved' && !results.networks.has(networkId)) add('export', [`${scenario.name}: improved network missing`]);
  if (!results.future.settingsConfirmed) add('growth', ['PHF and heavy vehicle settings not confirmed']);
  if (!here) return empty;

  if (!plan.uncounted.confirmed && plan.uncounted.nodes.some((n) => here.intersections.some((i) => i.id === String(n)))) add('setup', [plan.uncounted.text]);

  const existing: Volumes = {};
  const factors: ScenarioResult['factors'] = {};
  const phf = number(study.uncountedPhf);
  const truckPercent = percent(study.uncountedTrucks);
  const settings = phf !== null && phf >= 0.25 && phf <= 1 && truckPercent !== null && isWholePercent(truckPercent)
    ? { phf, truckPercent } : null;
  if (!settings && here.intersections.some((i) => !i.counted)) add('growth', [UNCOUNTED_SETTINGS]);
  for (const { id, movements, counted } of here.intersections) {
    if (!counted) {
      if (settings) factors[id] = uncountedFactors(movements.filter((m) => m.turn !== 'uturn'), settings);
      continue;
    }
    const key = slotKey(Number(id), period.id);
    const slot = results.slots.get(key);
    const volumes = results.future.existing.get(key);
    add('counts', (slot?.errors ?? ['no count']).map((e) => `Intersection ${id}, ${period.name}: ${e}`), Number(id));
    if (slot && !slot.checked) add('counts', [`Intersection ${id}, ${period.name}: counts not checked`], Number(id));
    if (!volumes || !slot) continue;
    factors[id] = [...(slot.factors ?? [])];
    const later = movements.filter((m) => m.turn !== 'uturn' && area.opensLater.has(`${id} ${m.id}`));
    // An approach that opens later has no count at all, like a new driveway.
    const isCounted = (m: (typeof later)[number]) => slot.movements.some((x) => x.from === m.from);
    const onNew = later.filter((m) => !isCounted(m));
    factors[id].push(...laterFactors(study, slot, later.filter(isCounted)));
    if (settings) factors[id].push(...uncountedFactors(onNew, settings));
    else if (onNew.length > 0) add('growth', [UNCOUNTED_SETTINGS]);
    existing[id] = { ...volumes };
    for (const m of movements) {
      if (existing[id][m.id] !== undefined) continue;
      if (m.turn === 'uturn' || area.opensLater.has(`${id} ${m.id}`)) existing[id][m.id] = 0;
      else add('counts', [`Intersection ${id}, ${period.name}: ${movementName(results.network, Number(id), Number(m.from), Number(m.to)) ?? m.id} has no count`], Number(id));
    }
  }
  const result: ScenarioResult = { ...empty, existing, factors };
  if (year && !year.factor) return result;
  // A total without one of its parts would look finished.
  let isComplete = true;
  if (here.intersections.some((i) => i.counted && !existing[i.id])) return result;

  /** Trips at intersections of this network. A later network can have more driveways on the same road. */
  const inNetwork = (volumes: Volumes): Volumes => Object.fromEntries(Object.entries(volumes).flatMap(([id, row]) => {
    const at = here.intersections.find((i) => i.id === id);
    const all = area.intersections.find((i) => i.id === id)!.movements;
    const lost = Object.entries(row).filter(([m, v]) => v !== 0 && !at?.movements.some((x) => x.id === m) && (at || all.find((x) => x.id === m)?.turn !== 'through'));
    if (lost.length > 0) {
      isComplete = false;
      add('distribution', [`Intersection ${id} has development trips on a turn that is not in the Synchro network of ${scenario.year}`]);
    }
    return at ? [[id, row]] : [];
  }));
  const none: DevelopmentVolumes = { total: {}, parts: { in: {}, out: {}, passBy: {} } };
  const trips = (kind: 'site' | 'other'): DevelopmentVolumes => {
    const list = plan.developments.map((d, i) => ({ d, routing: plan.routing[i] })).filter(({ d }) => d.entry.kind === kind);
    add('trips', list.flatMap(({ d }) => d.errors));
    add('distribution', list.flatMap(({ d, routing }) => (routing?.errors ?? []).map((e) => `${d.entry.name}: ${e}`)));
    if (list.some(({ d, routing }) => !d.development || !routing?.shares)) {
      isComplete = false;
      return none;
    }
    try {
      const all = developmentParts(
        list.map(({ d }) => d.development!), list.map(({ routing }) => routing!.distribution), period.id,
        { studyYear: scenario.year, countYear: countYear! },
      );
      return { total: inNetwork(all.total), parts: all.parts };
    } catch (error) {
      isComplete = false;
      add('trips', [(error as Error).message]);
      return none;
    }
  };

  const grown: Volumes = year?.factor ? Object.fromEntries(Object.entries(existing).map(([id, row]) => [id, grownVolumes(row, year.factor!)])) : existing;
  result.growth = minus(grown, existing);
  const round = (volumes: Volumes) => (study.roundUp && !isExisting ? roundUpTo5(volumes) : volumes);
  if (!isExisting) result.others = trips('other').total;
  const exact = addVolumes(grown, result.others);
  const noBuild = round(exact);
  result.rounding = minus(noBuild, exact);
  result.counted = round(grown);
  if (isBuild) ({ total: result.site, parts: result.siteParts } = trips('site'));
  let volumes = addVolumes(noBuild, result.site);

  try {
    // Turns at an intersection without a count need a volume before they can be blocked.
    for (const { id, movements } of here.intersections) {
      volumes[id] ??= {};
      for (const m of movements) volumes[id][m.id] ??= 0;
    }
    if (isBuild) {
      const blocked = plan.restrictions.filter(({ entry }) => {
        const from = study.futureYears.find((y) => y.id === entry.year);
        if (entry.year !== '' && !from) {
          isComplete = false;
          add('distribution', [`Closed turn at intersection ${entry.node || '–'}: its first year is no longer a study year. Select the year`]);
        }
        return !from || (yearOf(from.year) ?? Infinity) <= scenario.year;
      });
      const reroutes = blocked.flatMap(({ entry }): Reroute[] => {
        const path = reroute(entry, here);
        if (typeof path === 'string') {
          isComplete = false;
          add('distribution', [`Closed turn at intersection ${entry.node || '–'}: ${path}`]);
          return [];
        }
        return [{ blocked: { intersection: entry.node, movement: entry.movement }, path }];
      });
      const after = applyAccessChange(volumes, reroutes);
      result.rerouted = minus(after, volumes);
      volumes = after;
    }
    if (!isComplete) return result;
    result.volumes = fillUncounted(volumes, here.intersections, here.roads);
    for (const { intersection, movement, volume } of negativeVolumes(result.volumes)) {
      const [from, to] = movement.split('>').map((leg) => here.matches[intersection]!.legs[leg]!);
      add('distribution', [`Intersection ${intersection}, ${period.name}: ${movementName(here.network, Number(intersection), from!, to!) ?? movement} is ${volume}. More cars turn off than arrive`]);
    }
  } catch (error) {
    add('distribution', [(error as Error).message]);
  }
  return result;
}

const fileCache = new WeakMap<NetworkFile, UtdfFile>();
export const utdfOf = (file: NetworkFile): UtdfFile => {
  let utdf = fileCache.get(file);
  if (!utdf) fileCache.set(file, (utdf = readUtdf(encodeText(file.text, file.encoding))));
  return utdf;
};

const FILE_NAMES: Record<Scenario['kind'], string> = { existing: '1 Existing', 'no build': '1 No Build', build: '2 Build', improved: '3 Build with improvements' };

export interface ExportFile {
  result: ScenarioResult;
  file: MergeFile;
  /** What stops the file. */
  errors: Issue[];
  /** Changes when the content of the file changes. */
  signature: string;
}

/** Step 15. A file for Synchro's Merge for every scenario and period. */
export function findFiles(study: Study, results: Results, plan: Plan, scenarios: ScenarioResult[]): ExportFile[] {
  const ready = scenarios.flatMap((result) => {
    const here = plan.area.networks.get(result.networkId);
    const network = study.networks.find((n) => n.id === result.networkId);
    return here && network ? [{ result, here, network }] : [];
  });
  const files = writeMergeFiles(ready.map(({ result, here, network }) => ({
    scenario: `${result.scenario.year}_${FILE_NAMES[result.scenario.kind]}${/ improvements( \d+)$/.exec(result.scenario.name)?.[1] ?? ''}`,
    period: result.period.name,
    network: utdfOf(network),
    intersections: here.intersections.map((i) => ({
      id: i.id, movements: i.movements,
      count: !i.counted ? 'none' : results.slots.get(slotKey(Number(i.id), result.period.id))?.checked ? 'checked' : 'not checked',
    })),
    matches: here.matches,
    volumes: result.volumes,
    countedVolumes: result.counted,
    factors: result.factors,
    records: MERGE_RECORDS,
  })));
  return files.map((file, i) => {
    const { result } = ready[i]!;
    // Without volumes the file would repeat every movement as missing.
    const errors = result.errors.length > 0 ? result.errors : [...new Set(file.problems)].map((text): Issue => ({ step: 'distribution', text }));
    return { result, file, errors, signature: file.bytes && errors.length === 0 ? hash(file.bytes) : '' };
  });
}

/** A short fingerprint, to see whether a file changed since it was exported. */
function hash(bytes: Uint8Array): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const byte of bytes) {
    a = Math.imul(a ^ byte, 2654435761);
    b = Math.imul(b ^ byte, 1597334677);
  }
  return `${bytes.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
