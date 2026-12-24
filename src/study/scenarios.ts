import { uncountedFactors } from '../counts/factors.ts';
import type { MovementFactors } from '../counts/factors.ts';
import { encodeText } from '../synchro/encoding.ts';
import { MERGE_RECORDS, type MergeFile, writeMergeFiles } from '../synchro/merge.ts';
import { readUtdf, type UtdfFile } from '../synchro/utdf.ts';
import { developmentVolumes } from '../volumes/developments.ts';
import { grownVolumes } from '../volumes/growth.ts';
import { applyAccessChange, type Reroute, roundUpTo5 } from '../volumes/scenarios.ts';
import { fillUncounted } from '../volumes/uncounted.ts';
import { addVolumes, mapVolumes, negativeVolumes, type Volumes } from '../volumes/volumes.ts';
import { type Area, type AreaNetwork, findArea } from './area.ts';
import { isWholePercent, number, type Scenario, yearOf, type YearResult } from './future.ts';
import { movementName, type Results } from './results.ts';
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
  tripErrors: string[];
  routeErrors: string[];
}

export function findPlan(study: Study, results: Results): Plan {
  const area = findArea(study, results);
  const routes = routeArea(study, results, area);
  const developments = study.developments.map((d) => readDevelopment(d, results));
  const routing = routes ? developments.map((d) => developmentRoutes(d.entry, routes, d.hasPassBy)) : [];
  const restrictions = routes ? study.restrictions.map((entry) => ({ entry, path: reroute(entry, routes) })) : [];
  const twice = (r: RestrictionEntry) => study.restrictions.some((o) => o !== r && o.node === r.node && o.movement === r.movement);
  return {
    area, routes, developments, routing, restrictions,
    tripErrors: [...developments.flatMap((d) => d.errors), ...(developments.length === 0 ? ['No development'] : [])],
    routeErrors: [
      ...area.problems,
      ...routing.flatMap((r) => r.errors.map((e) => `${r.development.name.trim() || 'Development'}: ${e}`)),
      ...restrictions.flatMap(({ entry, path }) => {
        const name = `Blocked turn at intersection ${entry.node || '–'}`;
        return [...(typeof path === 'string' ? [`${name}: ${path}`] : []), ...(twice(entry) ? [`${name}: entered twice`] : [])];
      }),
    ],
  };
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
  /** What blocked turns moved. */
  rerouted: Volumes;
  /** The part that comes from counts, with growth and rounding. */
  counted: Volumes;
  /** The finished volumes, including through volumes where there is no count. */
  volumes: Volumes;
  factors: Record<string, MovementFactors[]>;
  errors: string[];
}

export const scenarioKey = (scenario: Scenario, period: Period): string => `${scenario.year} ${scenario.kind}|${period.id}`;
const minus = (a: Volumes, b: Volumes): Volumes => addVolumes(a, mapVolumes(b, (v) => -v));

export function findScenarios(study: Study, results: Results, plan: Plan): ScenarioResult[] {
  return results.future.scenarios.flatMap((scenario) => results.periods.map((period) => findScenario(study, results, plan, scenario, period)));
}

function findScenario(study: Study, results: Results, plan: Plan, scenario: Scenario, period: Period): ScenarioResult {
  const { area } = plan;
  const { countYear } = results.future;
  const errors: string[] = [];
  const isExisting = scenario.kind === 'existing';
  const year: YearResult | undefined = isExisting ? undefined : results.future.years.find((y) => y.year === scenario.year);
  const networkId = (isExisting ? study.existingNetwork : year?.entry.network) ?? '';
  const here = area.networks.get(networkId);
  const empty: ScenarioResult = {
    key: scenarioKey(scenario, period), scenario, period, networkId, errors, factors: {},
    existing: {}, growth: {}, others: {}, rounding: {}, site: {}, rerouted: {}, counted: {}, volumes: {},
  };
  errors.push(...results.setupErrors, ...area.problems);
  if (year) errors.push(...year.errors, ...(year.confirmed ? [] : ['Growth rate not confirmed']));
  if (!results.future.settingsConfirmed) errors.push('PHF and heavy vehicle settings not confirmed');
  if (!here) return empty;

  const existing: Volumes = {};
  const factors: ScenarioResult['factors'] = {};
  const phf = number(study.uncountedPhf);
  const truckPercent = number(study.uncountedTrucks);
  const settings = phf !== null && phf >= 0.25 && phf <= 1 && truckPercent !== null && isWholePercent(truckPercent)
    ? { phf, truckPercent } : null;
  if (!settings && here.intersections.some((i) => !i.counted)) errors.push('Intersections without a count: enter PHF from 0.25 to 1 and a whole heavy vehicle %');
  for (const { id, movements, counted } of here.intersections) {
    if (!counted) {
      if (settings) factors[id] = uncountedFactors(movements.filter((m) => m.turn !== 'uturn'), settings);
      continue;
    }
    const key = slotKey(Number(id), period.id);
    const slot = results.slots.get(key);
    const volumes = results.future.existing.get(key);
    errors.push(...(slot?.errors ?? []).map((e) => `Intersection ${id}: ${e}`));
    if (!volumes || !slot) continue;
    factors[id] = slot.factors ?? [];
    existing[id] = { ...volumes };
    for (const m of movements) {
      if (existing[id][m.id] !== undefined) continue;
      if (m.turn === 'uturn' || area.opensLater.has(`${id} ${m.id}`)) existing[id][m.id] = 0;
      else errors.push(`Intersection ${id}: ${movementName(results.network, Number(id), Number(m.from), Number(m.to)) ?? m.id} has no count`);
    }
  }
  const result: ScenarioResult = { ...empty, existing, factors };
  if (here.intersections.some((i) => i.counted && !existing[i.id])) return result;

  /** Trips at intersections of this network. A later network can have more driveways on the same road. */
  const inNetwork = (volumes: Volumes): Volumes => Object.fromEntries(Object.entries(volumes).flatMap(([id, row]) => {
    const at = here.intersections.find((i) => i.id === id);
    const all = area.intersections.find((i) => i.id === id)!.movements;
    const lost = Object.entries(row).filter(([m, v]) => v !== 0 && !at?.movements.some((x) => x.id === m) && (at || all.find((x) => x.id === m)?.turn !== 'through'));
    if (lost.length > 0) errors.push(`Intersection ${id} has development trips on a turn that is not in the Synchro network of ${scenario.year}`);
    return at ? [[id, row]] : [];
  }));
  const trips = (kind: 'site' | 'other'): Volumes => {
    const list = plan.developments.map((d, i) => ({ d, routing: plan.routing[i] })).filter(({ d }) => d.entry.kind === kind);
    const wrong = list.flatMap(({ d, routing }) => [...d.errors, ...(routing?.errors ?? []).map((e) => `${d.entry.name}: ${e}`)]);
    if (wrong.length > 0) { errors.push(...wrong); return {}; }
    try {
      return inNetwork(developmentVolumes(
        list.map(({ d }) => d.development!), list.map(({ routing }) => routing!.distribution), period.id,
        { studyYear: scenario.year, countYear: countYear! },
      ));
    } catch (error) {
      errors.push((error as Error).message);
      return {};
    }
  };

  const grown: Volumes = year?.factor ? Object.fromEntries(Object.entries(existing).map(([id, row]) => [id, grownVolumes(row, year.factor!)])) : existing;
  result.growth = minus(grown, existing);
  const round = (volumes: Volumes) => (study.roundUp && !isExisting ? roundUpTo5(volumes) : volumes);
  if (!isExisting) result.others = trips('other');
  const exact = addVolumes(grown, result.others);
  const noBuild = round(exact);
  result.rounding = minus(noBuild, exact);
  result.counted = round(grown);
  if (scenario.kind === 'build') result.site = trips('site');
  let volumes = addVolumes(noBuild, result.site);

  try {
    // Turns at an intersection without a count need a volume before they can be blocked.
    for (const { id, movements } of here.intersections) {
      volumes[id] ??= {};
      for (const m of movements) volumes[id][m.id] ??= 0;
    }
    if (scenario.kind === 'build') {
      const blocked = plan.restrictions.filter(({ entry }) => entry.year === '' || (yearOf(entry.year) ?? Infinity) <= scenario.year);
      const reroutes = blocked.flatMap(({ entry }): Reroute[] => {
        const path = reroute(entry, here);
        if (typeof path === 'string') { errors.push(`Blocked turn at intersection ${entry.node || '–'}: ${path}`); return []; }
        return [{ blocked: { intersection: entry.node, movement: entry.movement }, path }];
      });
      const after = applyAccessChange(volumes, reroutes);
      result.rerouted = minus(after, volumes);
      volumes = after;
    }
    result.volumes = fillUncounted(volumes, here.intersections, here.roads);
    for (const { intersection, movement, volume } of negativeVolumes(result.volumes)) {
      const [from, to] = movement.split('>').map((leg) => here.matches[intersection]!.legs[leg]!);
      errors.push(`Intersection ${intersection}: ${movementName(here.network, Number(intersection), from!, to!) ?? movement} is ${volume}. More cars turn off than arrive`);
    }
  } catch (error) {
    errors.push((error as Error).message);
  }
  return result;
}

const fileCache = new WeakMap<NetworkFile, UtdfFile>();
const utdfOf = (file: NetworkFile): UtdfFile => {
  let utdf = fileCache.get(file);
  if (!utdf) fileCache.set(file, (utdf = readUtdf(encodeText(file.text, file.encoding))));
  return utdf;
};

const FILE_NAMES: Record<Scenario['kind'], string> = { existing: '1 Existing', 'no build': '1 No Build', build: '2 Build' };

export interface ExportFile {
  result: ScenarioResult;
  file: MergeFile;
  /** What stops the file. */
  errors: string[];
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
    scenario: `${result.scenario.year}_${FILE_NAMES[result.scenario.kind]}`,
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
    const errors = [...new Set(result.errors.length > 0 ? result.errors : file.problems)];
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
