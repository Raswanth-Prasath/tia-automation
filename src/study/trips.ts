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
}

const share = (text: string): number => (number(text) ?? NaN) / 100;

/** What a land use in one period is as input for the calculation, or the reason it can't be used. */
function readTrips(development: DevelopmentEntry, typed: TripEntry) {
  const [enter, exit] = [number(typed.in), number(typed.out)];
  if (enter === null || exit === null || enter < 0 || exit < 0) return 'entering or exiting trips missing';
  const passBy = typed.passBy.trim() === '' ? 0 : number(typed.passBy);
  if (passBy === null || passBy < 0) return 'pass-by is not a number';
  const internal = development.capture && !development.net ? { in: share(typed.captureIn), out: share(typed.captureOut) } : { in: 0, out: 0 };
  if (![internal.in, internal.out].every((s) => s >= 0 && s < 1)) return 'internal capture % missing';
  return {
    in: enter, out: exit, internal, passBy: development.passByInput === 'trips' ? { cars: passBy } : passBy / 100, order: 'internal first' as const,
    alreadyRemoved: { internal: development.net, passBy: development.net },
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
    const input = readTrips(development, entry.trips[period.id] ?? NO_TRIPS);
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

export function readDevelopment(entry: DevelopmentEntry, { periods, future }: Results): DevelopmentResult {
  const read = entry.landUses.map((u) => readLandUse(entry, u, periods, future.countYear));
  const name = entry.name.trim() || 'Development';
  const errors = read.flatMap((u) => u.errors.map((e) => `${name}, ${u.entry.name.trim() || 'land use'}: ${e}`));
  if (entry.name.trim() === '') errors.push('Development name missing');
  if (entry.landUses.length === 0) errors.push(`${name}: no land use`);
  return {
    entry, landUses: read, errors,
    hasPassBy: read.some((u) => Object.values(u.reduced).some((r) => r !== null && r.passByCars > 0)),
    development: errors.length > 0 ? null : { id: name, phases: read.map((u) => u.phase!) },
  };
}
