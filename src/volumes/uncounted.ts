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

/**
 * Step 14b. Fills in the through volumes where there is no count, from the next intersection on the road.
 * Each direction starts at the intersection its cars come from:
 * through = cars arriving from there - cars that turn off here.
 * Uncounted intersections in a row pass the cars along, including those that turn out on the way.
 *
 * Run it on the finished volumes of one scenario, so growth and trips are not added twice.
 * The turns come from the routes, and a turn that no route uses has 0 cars. Any through volume that
 * the routes gave on such a road is replaced, because the next intersection already has those trips.
 * A result below 0 means more cars turn off than arrive. Find it with `negativeVolumes`.
 */
export function fillUncounted(volumes: Volumes, intersections: StudyIntersection[], roads: Road[]): Volumes {
  const byId = new Map(intersections.map((i) => [i.id, i]));
  const get = (id: string): StudyIntersection => {
    const found = byId.get(id);
    if (!found) throw new Error(`There is no intersection "${id}"`);
    return found;
  };
  /** The other end of the road on this leg. Undefined at a driveway or where the study area ends. */
  const nextOn = (intersection: string, leg: string): Road['a'] | undefined => {
    const ends = roads.flatMap(({ a, b }) => [[a, b] as const, [b, a] as const]);
    const found = ends.filter(([near]) => near.intersection === intersection && near.leg === leg);
    if (found.length > 1) throw new Error(`Leg ${leg} of ${intersection} has more than one road`);
    return found[0]?.[1];
  };

  const filled: Volumes = Object.fromEntries(Object.entries(volumes).map(([id, row]) => [id, { ...row }]));
  const throughs = new Map<Movement, { at: string; turns: Movement[]; from: Road['a'] }>();
  for (const { id, movements, counted } of intersections) {
    if (counted) continue;
    const row = (filled[id] ??= {});
    for (const { id: movement } of movements) row[movement] ??= 0;
    for (const leg of new Set(movements.map((m) => m.from))) {
      const from = nextOn(id, leg);
      if (!from) continue;
      const approach = movements.filter((m) => m.from === leg);
      const [through, ...others] = approach.filter((m) => m.turn === 'through');
      if (!through || others.length > 0) {
        throw new Error(`${id} has ${through ? 'more than one' : 'no'} through movement from leg ${leg}, so it needs a count`);
      }
      throughs.set(through, { at: id, turns: approach.filter((m) => m !== through), from });
    }
  }

  const done = new Set<Movement>();
  const open = new Set<Movement>();
  const volumeOf = (at: string, movement: Movement): number => {
    const rule = throughs.get(movement);
    if (rule && !done.has(movement)) {
      if (open.has(movement)) throw new Error(`No counted intersection leads to ${movement.id} at ${at}`);
      open.add(movement);
      const arriving = get(rule.from.intersection)
        .movements.filter((m) => m.to === rule.from.leg)
        .reduce((sum, m) => sum + volumeOf(rule.from.intersection, m), 0);
      filled[at]![movement.id] = rule.turns.reduce((left, m) => left - volumeOf(at, m), arriving);
      done.add(movement);
    }
    const volume = filled[at]?.[movement.id];
    if (volume === undefined) throw new Error(`There is no volume for ${movement.id} at ${at}`);
    return volume;
  };
  for (const [movement, { at }] of throughs) volumeOf(at, movement);
  return filled;
}
