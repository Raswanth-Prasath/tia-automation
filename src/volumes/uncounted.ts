import type { Movement } from '../model/movement.ts';
import type { Link } from './balance.ts';
import type { Volumes } from './volumes.ts';

export interface StudyIntersection {
  id: string;
  movements: Movement[];
  /** False for a new driveway or street that has no count. */
  counted: boolean;
}

/** The road between two neighboring intersections, named by the leg it uses at each one. */
export type Road = Pick<Link, 'a' | 'b'>;

/** Follows the roads from an uncounted intersection to the counted ones. */
export function traceRoads(intersections: StudyIntersection[], roads: Road[]) {
  const byId = new Map(intersections.map((i) => [i.id, i]));
  const get = (id: string): StudyIntersection => {
    const found = byId.get(id);
    if (!found) throw new Error(`There is no intersection "${id}"`);
    return found;
  };
  const ends = roads.flatMap(({ a, b }) => [[a, b] as const, [b, a] as const]);
  /** The other end of the road on this leg. Undefined at a driveway or where the study area ends. */
  const nextOn = (intersection: string, leg: string): Road['a'] | undefined => {
    const found = ends.filter(([near]) => near.intersection === intersection && near.leg === leg);
    if (found.length > 1) throw new Error(`Leg ${leg} of ${intersection} has more than one road`);
    return found[0]?.[1];
  };
  /** Whether the cars of a through movement come from, or go to, a counted intersection further along the road. */
  const reaches = (id: string, through: Movement, side: 'from' | 'to', seen: ReadonlySet<Movement> = new Set()): boolean => {
    const next = nextOn(id, through[side]);
    if (!next || seen.has(through)) return false;
    const at = get(next.intersection);
    if (at.counted) return true;
    const on = at.movements.filter((m) => m.turn === 'through' && m[side === 'from' ? 'to' : 'from'] === next.leg);
    return on.length === 1 && reaches(at.id, on[0]!, side, new Set([...seen, through]));
  };
  /** The side of a through movement where its cars were counted. Where they come from goes first. */
  const source = (id: string, through: Movement): 'from' | 'to' | null =>
    reaches(id, through, 'from') ? 'from' : reaches(id, through, 'to') ? 'to' : null;
  return { get, nextOn, source };
}

/**
 * Step 14b. Fills in the through volumes where there is no count, from the next intersection on the road.
 * Each direction starts at the intersection its cars come from:
 * through = cars arriving from there - cars that turn off here.
 * Where the road ends behind this intersection, nobody counted the cars that arrive. Then it starts at the
 * intersection they go to: through = cars arriving there from this road - cars that turn onto it here.
 * Uncounted intersections in a row pass the cars along, including those that turn out on the way.
 *
 * Run it on the finished volumes of one scenario, so growth and trips are not added twice.
 * The turns come from the routes, and a turn that no route uses has 0 cars. Any through volume that
 * the routes gave on such a road is replaced, because the next intersection already has those trips.
 * A result below 0 means more cars turn off than arrive. Find it with `negativeVolumes`.
 */
export function fillUncounted(volumes: Volumes, intersections: StudyIntersection[], roads: Road[]): Volumes {
  const { get, nextOn, source } = traceRoads(intersections, roads);
  const filled: Volumes = Object.fromEntries(Object.entries(volumes).map(([id, row]) => [id, { ...row }]));
  /** The approach or exit at the next intersection that has the same cars, and the turns here that they don't include or do. */
  const throughs = new Map<Movement, { at: string; turns: Movement[]; next: Road['a']; side: 'from' | 'to' }>();
  for (const { id, movements, counted } of intersections) {
    if (counted) continue;
    const row = (filled[id] ??= {});
    for (const { id: movement } of movements) row[movement] ??= 0;
    for (const leg of new Set(movements.map((m) => m.from))) {
      if (!nextOn(id, leg)) continue;
      const count = movements.filter((m) => m.from === leg && m.turn === 'through').length;
      if (count !== 1) throw new Error(`${id} has ${count > 1 ? 'more than one' : 'no'} through movement from leg ${leg}, so it needs a count`);
    }
    for (const through of movements.filter((m) => m.turn === 'through')) {
      const [behind, ahead] = [nextOn(id, through.from), nextOn(id, through.to)];
      // A crossing between two driveways gets its cars from the routes.
      if (!behind && !ahead) continue;
      const side = source(id, through);
      if (!side) throw new Error(`No counted intersection leads to ${through.id} at ${id}`);
      const same = side === 'from' ? through.from : through.to;
      throughs.set(through, { at: id, side, next: side === 'from' ? behind! : ahead!, turns: movements.filter((m) => m !== through && m[side] === same) });
    }
  }

  const done = new Set<Movement>();
  const open = new Set<Movement>();
  const volumeOf = (at: string, movement: Movement): number => {
    const rule = throughs.get(movement);
    if (rule && !done.has(movement)) {
      if (open.has(movement)) throw new Error(`No counted intersection leads to ${movement.id} at ${at}`);
      open.add(movement);
      const { next } = rule;
      const passing = get(next.intersection)
        .movements.filter((m) => (rule.side === 'from' ? m.to : m.from) === next.leg)
        .reduce((sum, m) => sum + volumeOf(next.intersection, m), 0);
      filled[at]![movement.id] = rule.turns.reduce((left, m) => left - volumeOf(at, m), passing);
      done.add(movement);
    }
    const volume = filled[at]?.[movement.id];
    if (volume === undefined) throw new Error(`There is no volume for ${movement.id} at ${at}`);
    return volume;
  };
  for (const [movement, { at }] of throughs) volumeOf(at, movement);
  return filled;
}
