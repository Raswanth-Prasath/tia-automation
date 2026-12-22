import { assignTrips, type Distribution, distributionProblems, movementShares } from './distribution.ts';
import { reduceTrips, type TripInput } from './trips.ts';
import { addVolumes, roundVolumes, type Volumes } from './volumes.ts';

/** What changes for a land use from one study year on, such as when a later phase opens a driveway. */
export interface LandUseChange {
  fromYear: number;
  /** Only for this period. Leave out for every period. */
  period?: string;
  distribution?: string;
  internal?: TripInput['internal'];
}

export interface LandUse {
  id: string;
  /** Trips by period id. */
  trips: Record<string, TripInput>;
  distribution: string;
  changes?: LandUseChange[];
}

export interface Phase {
  id: string;
  openingYear: number;
  /**
   * Share of the phase's trips that were already on the road when traffic was counted.
   * Needed only when it opened in the count year. An earlier phase counts as 1 and a later one as 0.
   */
  alreadyCounted?: number;
  landUses: LandUse[];
}

export interface Development {
  id: string;
  phases: Phase[];
}

export interface PhaseChoice {
  studyYear: number;
  countYear: number;
  /** Phase ids to add early or leave out, whatever their opening year. */
  include?: string[];
  leaveOut?: string[];
}

/** The share of a phase's trips to add in a study year. */
export function shareToAdd(phase: Phase, choice: PhaseChoice): number {
  if (choice.leaveOut?.includes(phase.id)) return 0;
  const open = phase.openingYear <= choice.studyYear || choice.include?.includes(phase.id);
  if (!open) return 0;
  const counted = phase.alreadyCounted;
  if (counted !== undefined) {
    if (!(counted >= 0 && counted <= 1)) throw new Error(`Phase ${phase.id} has a counted share of ${counted}`);
    return 1 - counted;
  }
  if (phase.openingYear === choice.countYear) {
    throw new Error(
      `Phase ${phase.id} opened in ${choice.countYear}, the year of the counts. Say how much of it was already open`,
    );
  }
  return phase.openingYear < choice.countYear ? 0 : 1;
}

/** Steps 8 to 11 for a group of developments: every land use in every open phase, rounded once. */
export function developmentVolumes(
  developments: Development[],
  distributions: Distribution[],
  period: string,
  choice: PhaseChoice,
): Volumes {
  const parts: Volumes[] = [];
  for (const development of developments) {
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

        const trips = reduceTrips({ ...typed, internal });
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
  return roundVolumes(addVolumes(...parts));
}
