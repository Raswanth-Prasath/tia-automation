import type { Movement } from '../model/movement.ts';
import { round } from '../volumes/rounding.ts';

/** A value that was not counted or could not be read is null. It is never 0. */
export type Counted = number | null;

/** One 15-minute row. `start` is in minutes after midnight. */
export interface Interval {
  start: number;
  /** All vehicles, trucks included, by movement id. */
  vehicles: Record<string, Counted>;
  /** Trucks by movement id. Null when the file has no truck count. */
  trucks: Record<string, Counted> | null;
  /** Pedestrians crossing each leg, both directions added. Null when not counted. */
  pedestrians: Record<string, Counted> | null;
}

/** The counts of one intersection on one day. */
export interface IntersectionCount {
  intersection: string;
  movements: Movement[];
  intervals: Interval[];
}

export interface Problem {
  intersection: string;
  message: string;
}

export const clock = (minutes: number): string =>
  `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;

/** Which vehicle classes in a count file are trucks, and whether one class already holds all vehicles. */
export interface ClassRules {
  /** Null when the file has no truck count. */
  truckClasses: string[] | null;
  /** Set only when this column already includes trucks. */
  allVehiclesClass?: string;
}

/** Step 0. Adds the vehicle classes of one count. A missing class gives null. */
export function allVehicles(
  classes: Record<string, Counted>,
  rules: ClassRules,
): { vehicles: Counted; trucks: Counted } {
  const add = (names: string[]): Counted => {
    let sum = 0;
    for (const name of names) {
      const value = classes[name];
      if (value === undefined) throw new Error(`The count has no class named "${name}"`);
      if (value === null) return null;
      sum += value;
    }
    return sum;
  };
  return {
    vehicles: add(rules.allVehiclesClass === undefined ? Object.keys(classes) : [rules.allVehiclesClass]),
    trucks: rules.truckClasses === null ? null : add(rules.truckClasses),
  };
}

const QUARTERS = [0, 15, 30, 45] as const;

/** The four 15-minute rows of an hour, or the reason the hour can't be used. */
export function hourIntervals(count: IntersectionCount, start: number): Interval[] | Problem {
  const rows: Interval[] = [];
  const problem = (message: string): Problem => ({ intersection: count.intersection, message });
  for (const offset of QUARTERS) {
    const found = count.intervals.filter((row) => row.start === start + offset);
    if (found.length === 0) return problem(`no count at ${clock(start + offset)}`);
    if (found.length > 1) return problem(`${found.length} counts at ${clock(start + offset)}`);
    const row = found[0]!;
    for (const { id } of count.movements) {
      const value = row.vehicles[id];
      if (value === null || value === undefined) return problem(`${id} is missing at ${clock(row.start)}`);
      if (!Number.isInteger(value) || value < 0) return problem(`${id} is ${value} at ${clock(row.start)}`);
    }
    rows.push(row);
  }
  return rows;
}

export function requireHour(count: IntersectionCount, start: number): Interval[] {
  const rows = hourIntervals(count, start);
  if (!Array.isArray(rows)) throw new Error(`${rows.intersection}: ${rows.message}`);
  return rows;
}

/** Vehicles of the chosen movements in each of the four quarters. */
export function quarterTotals(rows: Interval[], movementIds: string[]): number[] {
  return rows.map((row) => movementIds.reduce((sum, id) => sum + row.vehicles[id]!, 0));
}

export interface PeakHour {
  start: number;
  total: number;
  /** Hours that could not be compared because a count is missing. The engineer must see these. */
  skipped: { start: number; problems: Problem[] }[];
}

/**
 * Step 1. The hour with the highest total inside the search window. A tie takes the earlier hour.
 * Pass every intersection for a common peak hour, or one intersection for its own.
 */
export function findPeakHour(
  counts: IntersectionCount[],
  window: { start: number; end: number },
): PeakHour {
  if (counts.length === 0) throw new Error('There are no counts to search');
  if (window.start % 15 !== 0) throw new Error('The search window must start on a quarter hour');
  let best: { start: number; total: number } | null = null;
  const skipped: PeakHour['skipped'] = [];
  for (let start = window.start; start + 60 <= window.end; start += 15) {
    const problems: Problem[] = [];
    let total = 0;
    for (const count of counts) {
      const rows = hourIntervals(count, start);
      if (!Array.isArray(rows)) problems.push(rows);
      else total += quarterTotals(rows, count.movements.map((m) => m.id)).reduce((a, b) => a + b, 0);
    }
    if (problems.length > 0) skipped.push({ start, problems });
    else if (best === null || total > best.total) best = { start, total };
  }
  if (best === null) {
    throw new Error(`No complete hour between ${clock(window.start)} and ${clock(window.end)}`);
  }
  return { ...best, skipped };
}

/** Step 2. The hour's volume for each movement. */
export function hourVolumes(count: IntersectionCount, start: number): Record<string, number> {
  const rows = requireHour(count, start);
  return Object.fromEntries(
    count.movements.map(({ id }) => [id, quarterTotals(rows, [id]).reduce((a, b) => a + b, 0)]),
  );
}

/** Step 3. Hour volume ÷ (4 × highest 15 minutes). Null when no vehicle was counted. */
export function peakHourFactor(quarters: number[]): number | null {
  if (quarters.length !== 4) throw new Error('A PHF needs four 15-minute counts');
  const highest = Math.max(...quarters);
  if (highest === 0) return null;
  return round(quarters.reduce((a, b) => a + b, 0) / (4 * highest), 2);
}
