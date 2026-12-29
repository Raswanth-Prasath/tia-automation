import type { Development } from '../volumes/developments.ts';
import { reduceTrips, type ReducedTrips } from '../volumes/trips.ts';
import { number, yearOf } from './future.ts';
import type { Results } from './results.ts';
import type { DevelopmentEntry, LandUseEntry, Period, TripEntry } from './study.ts';

export const NO_TRIPS: TripEntry = { in: '', out: '', passBy: '', captureIn: '', captureOut: '' };

export interface LandUseResult {
  entry: LandUseEntry;
  /** After internal capture and pass-by, by period id. Null when something is missing. */
  reduced: Record<string, ReducedTrips | null>;
  errors: string[];
}

export interface DevelopmentResult {
  entry: DevelopmentEntry;
  landUses: LandUseResult[];
  /** Null while there are errors. */
  development: Development | null;
  hasPassBy: boolean;
  errors: string[];
  /** What the engineer should look at. The files are still written. */
  warnings: string[];
}

const share = (text: string): number => (number(text) ?? NaN) / 100;

/** What a land use in one period is as input for the calculation, or the reason it can't be used. */
function readTrips(development: DevelopmentEntry, landUse: LandUseEntry, typed: TripEntry) {
  const [enter, exit] = [number(typed.in), number(typed.out)];
  if (enter === null || exit === null || enter < 0 || exit < 0) return 'entering or exiting trips missing';
  const passBy = number(typed.passBy);
  if (passBy === null || passBy < 0) return 'pass-by missing. Enter 0 for none';
  const internal = development.capture && !landUse.net ? { in: share(typed.captureIn), out: share(typed.captureOut) } : { in: 0, out: 0 };
  if (![internal.in, internal.out].every((s) => s >= 0 && s < 1)) return 'internal capture % missing';
  return {
    in: enter, out: exit, internal, passBy: landUse.passByInput === 'trips' ? { cars: passBy } : passBy / 100, order: 'internal first' as const,
    alreadyRemoved: { internal: landUse.net, passBy: landUse.net },
  };
}

function readLandUse(development: DevelopmentEntry, entry: LandUseEntry, periods: Period[], countYear: number | null): LandUseResult & { phase: Development['phases'][number] | null } {
  const errors: string[] = [];
  const openingYear = yearOf(entry.openingYear);
  if (openingYear === null) errors.push('opening year missing');
  const inCountYear = openingYear !== null && openingYear === countYear;
  const counted = share(entry.alreadyCounted);
  if (inCountYear && !(counted >= 0 && counted <= 1)) errors.push('percent already open when counted missing');
  if (entry.ite && (entry.ite.code !== entry.code || entry.ite.size !== entry.size || entry.ite.unit !== entry.unit)) {
    errors.push('code, size or unit changed after the trips were filled in');
  }
  const reduced: LandUseResult['reduced'] = {};
  const trips: Development['phases'][number]['landUses'][number]['trips'] = {};
  for (const period of periods) {
    reduced[period.id] = null;
    const input = readTrips(development, entry, entry.trips[period.id] ?? NO_TRIPS);
    if (typeof input === 'string') { errors.push(`${period.name} ${input}`); continue; }
    try {
      reduced[period.id] = reduceTrips(input);
      trips[period.id] = input;
    } catch (error) {
      errors.push(`${period.name} ${(error as Error).message}`);
    }
  }
  const id = entry.name.trim() || 'Land use';
  return {
    entry, reduced, errors,
    phase: errors.length > 0 ? null : {
      id, openingYear: openingYear!, ...(inCountYear ? { alreadyCounted: counted } : {}),
      landUses: [{ id, trips, distribution: development.id }],
    },
  };
}

/** Entries that are possible, but often a mistake that changes the volumes without a sign. */
function findWarnings(entry: DevelopmentEntry, name: string, read: LandUseResult[], { periods, future }: Results): string[] {
  const { countYear } = future;
  const years = future.years.flatMap((y) => (y.year === null ? [] : [y.year]));
  const last = Math.max(...years);
  const uses = entry.landUses.map((u) => ({ u, name: u.name.trim() || 'land use', opens: yearOf(u.openingYear) }));
  const warnings: string[] = [];
  for (const { name: use, opens } of uses) {
    if (opens === null) continue;
    if (years.length > 0 && opens > last) warnings.push(`${name}, ${use}: opens in ${opens}, after the last study year, so it adds no trips`);
    if (entry.kind === 'site' && countYear !== null && opens < countYear) warnings.push(`${name}, ${use}: opened before the counts in ${countYear}, so it adds no trips`);
  }
  if (!entry.capture) return warnings;
  const captured = read.filter((r) => !r.entry.net && periods.some((p) => ['captureIn', 'captureOut'].some((k) => (number(r.entry.trips[p.id]?.[k as 'captureIn'] ?? '') ?? 0) > 0)));
  if (captured.length === 0) return warnings;
  if (uses.length === 1) warnings.push(`${name}: internal capture with only one land use`);
  for (const year of years) {
    const closed = uses.filter((x) => x.opens !== null && x.opens > year);
    if (closed.length > 0 && captured.some((r) => (yearOf(r.entry.openingYear) ?? Infinity) <= year)) {
      warnings.push(`${name}: internal capture is taken off in full in ${year}, before ${closed.map((x) => x.name).join(', ')} opens`);
    }
  }
  if (uses.length > 1 && read.every((r) => !r.entry.net)) {
    for (const period of periods) {
      // A trip from one land use to another leaves the first and enters the second.
      const sum = (side: 'in' | 'out') => entry.landUses.reduce((total, u) => {
        const t = u.trips[period.id] ?? NO_TRIPS;
        return total + ((number(t[side]) ?? 0) * (number(side === 'in' ? t.captureIn : t.captureOut) ?? 0)) / 100;
      }, 0);
      const [into, out] = [sum('in'), sum('out')];
      if (Math.abs(into - out) > Math.max(CAPTURE_GAP.vehicles, (CAPTURE_GAP.percent / 100) * Math.max(into, out))) {
        warnings.push(`${name}: ${period.name} internal capture is ${Math.round(into)} trips in and ${Math.round(out)} out. Both should be about the same`);
      }
    }
  }
  return warnings;
}

/** Captured trips in and out are shown for a check when they differ by more than both. */
const CAPTURE_GAP = { percent: 10, vehicles: 5 };

export function readDevelopment(entry: DevelopmentEntry, results: Results): DevelopmentResult {
  const { periods, future } = results;
  const read = entry.landUses.map((u) => readLandUse(entry, u, periods, future.countYear));
  const name = entry.name.trim() || 'Development';
  const errors = read.flatMap((u) => u.errors.map((e) => `${name}, ${u.entry.name.trim() || 'land use'}: ${e}`));
  if (entry.name.trim() === '') errors.push('Development name missing');
  if (entry.landUses.length === 0) errors.push(`${name}: no land use`);
  return {
    entry, landUses: read, errors, warnings: findWarnings(entry, name, read, results),
    hasPassBy: read.some((u) => Object.values(u.reduced).some((r) => r !== null && r.passByCars > 0)),
    development: errors.length > 0 ? null : { id: name, phases: read.map((u) => u.phase!) },
  };
}
