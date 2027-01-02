import type { ReducedTrips } from './trips.ts';
import { addTo, addVolumes, type MovementRef, mapVolumes, type Volumes } from './volumes.ts';

export type RouteKind = 'in' | 'out' | 'passBy';

export interface Route {
  id: string;
  kind: RouteKind;
  /** Share of the in trips, out trips or pass-by cars that use this route. */
  share: number;
  /** Movements in the order they are used. Empty when the route misses every study intersection. */
  movements: MovementRef[];
  /** Pass-by only: the through movements these cars no longer make. */
  leaves?: MovementRef[];
}

/** A named set of routes that any number of land uses can share. */
export interface Distribution {
  id: string;
  routes: Route[];
}

export type MovementShares = Record<RouteKind, Volumes>;

/** Step 10. The share of in trips, out trips and pass-by cars on each movement. */
export function movementShares(distribution: Distribution): MovementShares {
  const shares: MovementShares = { in: {}, out: {}, passBy: {} };
  for (const route of distribution.routes) {
    if (route.leaves?.length && route.kind !== 'passBy') {
      throw new Error(`Route ${route.id} is not pass-by, so it cannot take cars off a movement`);
    }
    for (const at of route.movements) addTo(shares[route.kind], at, route.share);
    for (const at of route.leaves ?? []) addTo(shares[route.kind], at, -route.share);
  }
  return shares;
}

/** Problems with the shares of a distribution. An empty list means it is ready to use. */
export function distributionProblems(distribution: Distribution): string[] {
  const problems: string[] = [];
  const ids = distribution.routes.map((r) => r.id);
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) {
    problems.push(`Two routes are named ${id}`);
  }
  for (const route of distribution.routes) {
    if (!(route.share >= 0 && route.share <= 1)) problems.push(`Route ${route.id} has a share of ${route.share}`);
    if (route.kind === 'passBy' && route.movements.length > 0 && !route.leaves?.length) {
      problems.push(`Route ${route.id} needs the through movement that its pass-by cars no longer make`);
    }
  }
  for (const kind of ['in', 'out', 'passBy'] as const) {
    const routes = distribution.routes.filter((r) => r.kind === kind);
    if (routes.length === 0 && kind === 'passBy') continue;
    const total = routes.reduce((sum, r) => sum + r.share, 0);
    if (Math.abs(total - 1) > 1e-6) {
      const name = kind === 'passBy' ? 'pass-by' : kind;
      problems.push(`The ${name} routes add up to ${+(100 * total).toFixed(4)}%, not 100%`);
    }
  }
  return problems;
}

/** Step 11 for one land use, before rounding, with trips in, trips out and pass-by cars apart. */
export function assignTrips(trips: ReducedTrips, shares: MovementShares): Record<RouteKind, Volumes> {
  return {
    in: mapVolumes(shares.in, (s) => s * trips.newTrips.in),
    out: mapVolumes(shares.out, (s) => s * trips.newTrips.out),
    passBy: mapVolumes(shares.passBy, (s) => s * trips.passByCars),
  };
}
