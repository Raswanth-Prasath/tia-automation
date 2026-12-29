import type { Volumes } from '../volumes/volumes.ts';
import type { ScenarioResult } from './scenarios.ts';

/** One row of the volume table of a scenario. */
export interface Part {
  name: string;
  values: Volumes;
  total?: boolean;
}

/** The rows of the table: what each scenario volume is made of. */
export function partsOf(s: ScenarioResult, node: string, counted: boolean): Part[] {
  const { kind } = s.scenario;
  const parts: Part[] = counted ? [{ name: 'Existing', values: s.existing }] : [];
  const row = (name: string, values: Volumes): Part[] => (Object.values(values[node] ?? {}).some((v) => v !== 0) ? [{ name, values }] : []);
  if (kind !== 'existing') {
    if (counted) parts.push({ name: 'Growth', values: s.growth });
    parts.push({ name: 'Other developments', values: s.others }, ...row('Rounding up to 5', s.rounding));
  }
  const build = kind === 'build' || kind === 'improved';
  if (build) parts.push({ name: 'Site in', values: s.siteParts.in }, { name: 'Site out', values: s.siteParts.out }, ...row('Pass-by', s.siteParts.passBy), ...row('Closed turns', s.rerouted));
  const rest = Object.fromEntries(Object.entries(s.volumes[node] ?? {}).map(([m, v]) => [m, v - parts.reduce((n, p) => n + (p.values[node]?.[m] ?? 0), 0)]));
  parts.push(...row('From adjacent intersections', { [node]: rest }));
  if (build && counted) {
    const at = parts.findIndex((p) => p.name === 'Site in');
    const before = parts.slice(0, at);
    const sums = Object.fromEntries(Object.keys(s.volumes[node] ?? {}).map((m) => [m, before.reduce((n, p) => n + (p.values[node]?.[m] ?? 0), 0)]));
    parts.splice(at, 0, { name: 'No Build', values: { [node]: sums }, total: true });
  }
  return [...parts, { name: { existing: 'Existing', 'no build': 'No Build', build: 'Build', improved: 'Build with improvements' }[kind], values: s.volumes, total: true }];
}
