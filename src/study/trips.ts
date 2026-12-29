import type { Development } from '../volumes/developments.ts';
import { reduceTrips, type ReducedTrips } from '../volumes/trips.ts';
import { number, percent, unread, yearOf } from './future.ts';
import type { Results } from './results.ts';
import type { DevelopmentEntry, LandUseEntry, Period, TripEntry } from './study.ts';

export const NO_TRIPS: TripEntry = { in: '', out: '', passBy: '0', captureIn: '', captureOut: '' };

export interface LandUseResult {
  entry: LandUseEntry;
  /** After internal capture and pass-by, by period id. Null when something is missing. */
  reduced: Record<string, ReducedTrips | null>;
  errors: string[];
  /** Opens outside the study years, so no scenario has its trips. */
  outside: { text: string; signature: string; confirmed: boolean } | null;
}

export interface DevelopmentResult {
  entry: DevelopmentEntry;
  landUses: LandUseResult[];
  /** Null while there are errors. */
  development: Development | null;
  hasPassBy: boolean;
  errors: string[];
}

/** A land use that opens before the counts is taken as counted, and one after the last year never opens. */
function outsideYears(development: DevelopmentEntry, entry: LandUseEntry, countYear: number | null, years: number[]): LandUseResult['outside'] {
  const [opens, last] = [yearOf(entry.openingYear), Math.max(...years)];
  if (opens === null || countYear === null || years.length === 0 || (opens >= countYear && opens <= last)) return null;
  const signature = JSON.stringify([opens, countYear, last]);
  const missing = development.kind === 'site' ? 'Not added to Build' : 'Not added to No Build or Build';
  return {
    text: `opens in ${opens}, ${opens < countYear ? `before the count year ${countYear}` : `after the last study year ${last}`}. ${missing}`,
    signature, confirmed: entry.outsideConfirmed === signature,
  };
}

const share = (text: string): number => (percent(text) ?? NaN) / 100;

/** What a land use in one period is as input for the calculation, or the reason it can't be used. */
function readTrips(development: DevelopmentEntry, landUse: LandUseEntry, typed: TripEntry) {
  const [enter, exit] = [number(typed.in), number(typed.out)];
  if (typed.in.trim() === '' || typed.out.trim() === '') return 'entering or exiting trips missing';
  if (enter === null) return unread('entering trips', typed.in);
  if (exit === null) return unread('exiting trips', typed.out);
  if (enter < 0 || exit < 0) return 'trips below 0';
  if (typed.passBy.trim() === '') return 'pass-by missing. Enter 0 for none';
  const passBy = (landUse.passByInput === 'percent' ? percent : number)(typed.passBy);
  if (passBy === null) return unread('pass-by', typed.passBy);
  if (passBy < 0) return 'pass-by below 0';
  const internal = development.capture && !landUse.net ? { in: share(typed.captureIn), out: share(typed.captureOut) } : { in: 0, out: 0 };
  if (![internal.in, internal.out].every((s) => s >= 0 && s < 1)) return 'internal capture % missing';
  return {
    in: enter, out: exit, internal, passBy: landUse.passByInput === 'trips' ? { cars: passBy } : passBy / 100, order: 'internal first' as const,
    alreadyRemoved: { internal: landUse.net, passBy: landUse.net },
  };
}

function readLandUse(development: DevelopmentEntry, entry: LandUseEntry, periods: Period[], countYear: number | null, years: number[]): LandUseResult & { phase: Development['phases'][number] | null } {
  const errors: string[] = [];
  const openingYear = yearOf(entry.openingYear);
  if (openingYear === null) errors.push(entry.openingYear.trim() === '' ? 'opening year missing' : `opening year: "${entry.openingYear.trim()}" is not a year`);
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
    entry, reduced, errors, outside: outsideYears(development, entry, countYear, years),
    phase: errors.length > 0 ? null : {
      id, openingYear: openingYear!, ...(inCountYear ? { alreadyCounted: counted } : {}),
      landUses: [{ id, trips, distribution: development.id }],
    },
  };
}

export function readDevelopment(entry: DevelopmentEntry, { periods, future }: Results): DevelopmentResult {
  const years = future.years.flatMap((y) => (y.year === null ? [] : [y.year]));
  const read = entry.landUses.map((u) => readLandUse(entry, u, periods, future.countYear, years));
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
