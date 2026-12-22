import { round } from './rounding.ts';

/** Volumes by intersection id, then by movement id. */
export type Volumes = Record<string, Record<string, number>>;

export interface MovementRef {
  intersection: string;
  movement: string;
}

export function addTo(volumes: Volumes, at: MovementRef, amount: number): void {
  const row = (volumes[at.intersection] ??= {});
  row[at.movement] = (row[at.movement] ?? 0) + amount;
}

/** Adds volumes movement by movement. Leaves the inputs unchanged. */
export function addVolumes(...parts: Volumes[]): Volumes {
  const sum: Volumes = {};
  for (const part of parts) {
    for (const [intersection, row] of Object.entries(part)) {
      sum[intersection] ??= {};
      for (const [movement, value] of Object.entries(row)) addTo(sum, { intersection, movement }, value);
    }
  }
  return sum;
}

export function mapVolumes(volumes: Volumes, change: (value: number) => number): Volumes {
  return Object.fromEntries(
    Object.entries(volumes).map(([intersection, row]) => [
      intersection,
      Object.fromEntries(Object.entries(row).map(([movement, value]) => [movement, change(value)])),
    ]),
  );
}

export const roundVolumes = (volumes: Volumes): Volumes => mapVolumes(volumes, (v) => round(v));

/** Volumes below 0, which mean that a route or an input is wrong. */
export function negativeVolumes(volumes: Volumes): (MovementRef & { volume: number })[] {
  return Object.entries(volumes).flatMap(([intersection, row]) =>
    Object.entries(row).flatMap(([movement, volume]) => (volume < 0 ? [{ intersection, movement, volume }] : [])),
  );
}

/** Movements in `volumes` that `known` does not have, such as a typing mistake in a route. */
export function unknownMovements(volumes: Volumes, known: Record<string, readonly string[]>): MovementRef[] {
  return Object.entries(volumes).flatMap(([intersection, row]) =>
    Object.keys(row).flatMap((movement) =>
      known[intersection]?.includes(movement) ? [] : [{ intersection, movement }],
    ),
  );
}
