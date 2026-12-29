import { assignTrips, type Distribution, distributionProblems, movementShares, type RouteKind } from './distribution.ts';
import {
  type CaptureGroup,
  type CaptureSite,
  type CaptureTables,
  type CaptureUse,
  internalCapture,
} from './internalCapture.ts';
import { findPassBy, type PassByTable, type TimePeriod } from './passByTable.ts';
import { generateTrips, type TripDataChoice, type TripMethod, type TripTable } from './tripGeneration.ts';
import { type InOut, reduceTrips, type TripInput } from './trips.ts';
import { addTo, addVolumes, roundVolumes, type Volumes } from './volumes.ts';

/** What changes for a land use from one study year on, such as when a later phase opens a driveway. */
export interface LandUseChange {
  fromYear: number;
  /** Only for this period. Leave out for every period. */
  period?: string;
  distribution?: string;
  internal?: LandUseTrips['internal'];
}

/** A share is a typed value, or 'automatic' to take it from the tables. */
export interface TripShares extends Omit<TripInput, 'in' | 'out' | 'internal' | 'passBy'> {
  internal: InOut | 'automatic';
  passBy: TripInput['passBy'] | 'automatic';
}

/** Takes the trips from ITE data, using the land use's code and size. */
export interface GeneratedFrom {
  generate: Pick<TripDataChoice, 'setting' | 'subcategory' | 'periodCode'> & TripMethod;
}

/** Trips are typed as in and out, or generated. */
export type LandUseTrips = TripShares & (InOut | GeneratedFrom);

export interface LandUse {
  id: string;
  /** ITE land use code. Needed for generated trips and an automatic pass-by share. */
  code?: number;
  /** Needed for generated trips, and when the pass-by table has a rate for each range of sizes. */
  size?: { amount: number; unit: string };
  /** Needed on every land use of a site with automatic internal capture. */
  captureGroup?: CaptureGroup;
  /** Trips by period id. */
  trips: Record<string, LandUseTrips>;
  distribution: string;
  changes?: LandUseChange[];
}

export interface Phase {
  id: string;
  openingYear: number;
  /**
   * Share of the phase's trips that were already on the road when traffic was counted.
   * Needed only when it opened in the count year. An earlier phase counts as 1 and a later one as 0,
   * and a later one cannot have any other share.
   */
  alreadyCounted?: number;
  landUses: LandUse[];
}

export interface Development {
  id: string;
  /** Vehicle occupancy and walking distances by period id, for automatic internal capture. */
  capture?: Record<string, Pick<CaptureSite, 'occupancy' | 'walkingFeet'>>;
  phases: Phase[];
}

export interface PhaseChoice {
  studyYear: number;
  countYear: number;
  /** Phase ids to add early or leave out, whatever their opening year. */
  include?: string[];
  leaveOut?: string[];
}

/** The tables behind automatic shares and generated trips. */
export interface AutomaticShares {
  /**
   * The table period that this study period matches. Leave out when none does, such as a Sunday
   * or school peak. Automatic shares then stop and ask, and generated trips still work.
   */
  timePeriod?: TimePeriod;
  trips?: TripTable;
  passBy?: PassByTable;
  capture?: CaptureTables;
}

function isOpen(phase: Phase, choice: PhaseChoice): boolean {
  if (choice.leaveOut?.includes(phase.id)) return false;
  return phase.openingYear <= choice.studyYear || (choice.include?.includes(phase.id) ?? false);
}

/** The share of a phase's trips to add in a study year. */
export function shareToAdd(phase: Phase, choice: PhaseChoice): number {
  if (!isOpen(phase, choice)) return 0;
  const counted = phase.alreadyCounted;
  if (counted !== undefined) {
    if (!(counted >= 0 && counted <= 1)) throw new Error(`Phase ${phase.id} has a counted share of ${counted}`);
    if (counted > 0 && phase.openingYear > choice.countYear) {
      throw new Error(
        `Phase ${phase.id} opens in ${phase.openingYear}, after the counts in ${choice.countYear}, so its counted share cannot be ${+(100 * counted).toFixed(4)}%. Clear the share or correct the year`,
      );
    }
    return 1 - counted;
  }
  if (phase.openingYear === choice.countYear) {
    throw new Error(
      `Phase ${phase.id} opened in ${choice.countYear}, the year of the counts. Say how much of it was already open`,
    );
  }
  return phase.openingYear < choice.countYear ? 0 : 1;
}

/** The trips of a land use before anything is taken off, typed or generated. */
export function landUseTrips(use: LandUse, trips: LandUseTrips, automatic?: AutomaticShares): InOut {
  if (!('generate' in trips)) return { in: trips.in, out: trips.out };
  if (trips.alreadyRemoved.internal || trips.alreadyRemoved.passBy) {
    throw new Error('Generated trips have nothing taken off yet');
  }
  if (use.code === undefined || !use.size) throw new Error('Generated trips need a land use code and a size');
  if (!automatic?.trips) throw new Error('Generated trips need the trip generation data');
  const { setting, subcategory, periodCode, ...method } = trips.generate;
  const choice = { code: use.code, setting, subcategory, periodCode, unit: use.size.unit };
  const result = generateTrips(automatic.trips, choice, use.size.amount, method);
  if (!result.found) throw new Error(result.reason);
  return { in: result.trips.in, out: result.trips.out };
}

/** The pass-by table shortens these units of the trip generation data. */
const PASS_BY_UNITS: Record<string, string> = { '1000 Sq. Ft. GLA': 'k GLA', 'Vehicle Fueling Positions': 'VFP' };

/** The pass-by of a land use, typed or from the table. */
export function passByShare(use: LandUse, trips: LandUseTrips, automatic?: AutomaticShares): TripInput['passBy'] {
  if (trips.passBy !== 'automatic') return trips.passBy;
  if (trips.alreadyRemoved.passBy) throw new Error('The source already removed pass-by, so type the % that it used');
  if (use.code === undefined) throw new Error('Automatic pass-by needs a land use code');
  if (!automatic?.passBy) throw new Error('Automatic pass-by needs the pass-by table');
  if (!automatic.timePeriod) throw new Error('The pass-by table has no matching period. Type a pass-by %');
  const size = use.size && { ...use.size, unit: PASS_BY_UNITS[use.size.unit] ?? use.size.unit };
  const result = findPassBy(automatic.passBy, use.code, automatic.timePeriod, size);
  if (!result.found) throw new Error(`${result.reason}. Type a pass-by %`);
  return result.rate.share;
}

/**
 * Internal capture shares for a site in one study year, from every land use that is open by then.
 * Phases that are already in the counts take part too, because people walk between old and new buildings.
 */
export function siteCapture(
  development: Development,
  period: string,
  choice: PhaseChoice,
  automatic?: AutomaticShares,
): Record<CaptureGroup, InOut> {
  if (!automatic?.capture) throw new Error('Automatic internal capture needs the NCHRP 684 tables');
  const { timePeriod } = automatic;
  if (timePeriod !== 'Weekday AM Peak Period' && timePeriod !== 'Weekday PM Peak Period') {
    throw new Error(`The NCHRP 684 tables have no rates for ${timePeriod ?? 'this period'}. Type an internal capture %`);
  }
  const trips: Partial<Record<CaptureUse, InOut>> = {};
  for (const phase of development.phases.filter((p) => isOpen(p, choice))) {
    for (const use of phase.landUses) {
      const typed = use.trips[period];
      if (!typed) throw new Error(`${use.id} has no trips for ${period}`);
      const group = use.captureGroup;
      if (!group) throw new Error(`Pick an internal capture group for ${use.id}`);
      if (group === 'Other') continue;
      if (typed.alreadyRemoved.internal || typed.alreadyRemoved.passBy) {
        throw new Error(`Automatic internal capture needs the trips of ${use.id} before anything was taken off`);
      }
      const gross = landUseTrips(use, typed, automatic);
      const sum = trips[group] ?? { in: 0, out: 0 };
      trips[group] = { in: sum.in + gross.in, out: sum.out + gross.out };
    }
  }
  const settings = development.capture?.[period] ?? { occupancy: {} };
  return { ...internalCapture({ ...settings, trips }, timePeriod, automatic.capture), Other: { in: 0, out: 0 } };
}

export interface DevelopmentVolumes {
  total: Volumes;
  /** Whole vehicles that add up to the total on every movement. */
  parts: Record<RouteKind, Volumes>;
}

/** Steps 8 to 11 for a group of developments: every land use in every open phase, rounded once. */
export function developmentVolumes(...input: Parameters<typeof developmentParts>): Volumes {
  return developmentParts(...input).total;
}

/** The same volumes, with trips in, trips out and pass-by cars apart. */
export function developmentParts(
  developments: Development[],
  distributions: Distribution[],
  period: string,
  choice: PhaseChoice,
  automatic?: AutomaticShares,
): DevelopmentVolumes {
  const parts: Record<RouteKind, Volumes>[] = [];
  for (const development of developments) {
    let capture: Record<CaptureGroup, InOut> | undefined;
    for (const phase of development.phases) {
      const share = shareToAdd(phase, choice);
      if (share === 0) continue;
      for (const use of phase.landUses) {
        const name = `${development.id}, ${phase.id}, ${use.id}`;
        const typed = use.trips[period];
        if (!typed) throw new Error(`${name} has no trips for ${period}`);
        const changes = (use.changes ?? [])
          .filter((c) => c.fromYear <= choice.studyYear && (c.period ?? period) === period)
          .sort((a, b) => a.fromYear - b.fromYear);
        const internal = changes.findLast((c) => c.internal)?.internal ?? typed.internal;
        const distributionId = changes.findLast((c) => c.distribution)?.distribution ?? use.distribution;
        const distribution = distributions.find((d) => d.id === distributionId);
        if (!distribution) throw new Error(`${name} uses a distribution that does not exist: ${distributionId}`);

        const inUse = <T>(work: () => T): T => {
          try {
            return work();
          } catch (error) {
            throw new Error(`${name}: ${(error as Error).message}`, { cause: error });
          }
        };
        const gross = inUse(() => landUseTrips(use, typed, automatic));
        const passBy = inUse(() => passByShare(use, typed, automatic));
        const internalShares = inUse(() => {
          if (internal !== 'automatic') return internal;
          capture ??= siteCapture(development, period, choice, automatic);
          return capture[use.captureGroup!];
        });
        const trips = reduceTrips({
          ...gross,
          internal: internalShares,
          passBy,
          order: typed.order,
          alreadyRemoved: typed.alreadyRemoved,
        });
        const problems = distributionProblems(distribution);
        if (trips.passByCars > 0 && !distribution.routes.some((r) => r.kind === 'passBy')) {
          problems.push('There are pass-by cars but no pass-by routes');
        }
        if (problems.length > 0) throw new Error(`${name}, distribution ${distribution.id}: ${problems.join('. ')}`);

        parts.push(
          assignTrips(
            {
              newTrips: { in: trips.newTrips.in * share, out: trips.newTrips.out * share },
              passByCars: trips.passByCars * share,
            },
            movementShares(distribution),
          ),
        );
      }
    }
  }
  const exact = { in: addVolumes(...parts.map((p) => p.in)), out: addVolumes(...parts.map((p) => p.out)), passBy: addVolumes(...parts.map((p) => p.passBy)) };
  const total = roundVolumes(addVolumes(exact.in, exact.out, exact.passBy));
  const rounded = { in: roundVolumes(exact.in), out: roundVolumes(exact.out), passBy: roundVolumes(exact.passBy) };
  // Rounding each part can be a vehicle off the rounded total. The largest part takes it.
  for (const [intersection, row] of Object.entries(total)) {
    for (const [movement, volume] of Object.entries(row)) {
      const of = (kind: RouteKind, from: Record<RouteKind, Volumes>) => from[kind][intersection]?.[movement] ?? 0;
      const difference = volume - of('in', rounded) - of('out', rounded) - of('passBy', rounded);
      if (difference === 0) continue;
      const largest = (['in', 'out', 'passBy'] as const).reduce((a, b) => (Math.abs(of(b, exact)) > Math.abs(of(a, exact)) ? b : a));
      addTo(rounded[largest], { intersection, movement }, difference);
    }
  }
  return { total, parts: rounded };
}
