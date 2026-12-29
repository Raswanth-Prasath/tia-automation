import { assignTrips, type Distribution, distributionProblems, movementShares } from './distribution.ts';
import { round } from './rounding.ts';
import type { InOut } from './trips.ts';
import { addTo, addVolumes, mapVolumes, type MovementRef, roundVolumes, type Volumes } from './volumes.ts';

/** Step 12, optional: rounds each volume up to the next 5. */
export const roundUpTo5 = (volumes: Volumes): Volumes =>
  mapVolumes(volumes, (v) => Math.ceil(v / 5) * 5);

export interface ConstructionTraffic {
  workers: InOut;
  trucks: InOut;
  workerRoutes: Distribution;
  truckRoutes: Distribution;
}

/** Step 13b. Worker vehicles and trucks on each movement. A truck counts as one vehicle. */
export function constructionVolumes(traffic: ConstructionTraffic): { workers: Volumes; trucks: Volumes } {
  const assign = (trips: InOut, routes: Distribution): Volumes => {
    const problems = distributionProblems(routes);
    if (problems.length > 0) throw new Error(`Distribution ${routes.id}: ${problems.join('. ')}`);
    const parts = assignTrips({ newTrips: trips, passByCars: 0 }, movementShares(routes));
    return roundVolumes(addVolumes(parts.in, parts.out));
  };
  return {
    workers: assign(traffic.workers, traffic.workerRoutes),
    trucks: assign(traffic.trucks, traffic.truckRoutes),
  };
}

/**
 * Step 13c. The truck % after trucks are added, for construction or a land use with many trucks.
 * `added` holds every added vehicle, and `addedTrucks` the trucks among them.
 */
export function truckPercentWithAdded(
  before: { volume: number; truckPercent: number },
  added: number,
  addedTrucks: number,
): number {
  if (addedTrucks > added) throw new Error('There are more added trucks than added vehicles');
  const volume = before.volume + added;
  if (volume === 0) return before.truckPercent;
  return round((before.volume * before.truckPercent + 100 * addedTrucks) / volume);
}

/** A turn that an access change blocks, and the movements its drivers use instead. */
export interface Reroute {
  blocked: MovementRef;
  path: MovementRef[];
}

/** Step 14. Moves every blocked turn's volume to its new path. */
export function applyAccessChange(volumes: Volumes, reroutes: Reroute[]): Volumes {
  const name = (at: MovementRef): string => `${at.movement} at ${at.intersection}`;
  const blocked = new Set(reroutes.map((r) => name(r.blocked)));
  if (blocked.size < reroutes.length) throw new Error('A turn is blocked twice');
  const change: Volumes = {};
  for (const { blocked: turn, path } of reroutes) {
    const volume = volumes[turn.intersection]?.[turn.movement];
    if (volume === undefined) throw new Error(`There is no volume for ${name(turn)}`);
    if (path.length === 0 && volume > 0) throw new Error(`${name(turn)} is blocked but has no new path`);
    const reused = path.find((at) => blocked.has(name(at)));
    if (reused) throw new Error(`The new path for ${name(turn)} uses ${name(reused)}, which is also blocked`);
    addTo(change, turn, -volume);
    for (const at of path) addTo(change, at, volume);
  }
  return addVolumes(volumes, change);
}
