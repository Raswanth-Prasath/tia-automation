import type { Movement } from '../model/movement.ts';
import { roundToTotal } from './rounding.ts';

export interface BalanceIntersection {
  id: string;
  movements: Movement[];
  /** Whole existing volumes by movement id. */
  volumes: Record<string, number>;
}

/** The road between two neighboring intersections, named by the leg it uses at each one. */
export interface Link {
  a: { intersection: string; leg: string };
  b: { intersection: string; leg: string };
  /**
   * Net vehicles that join between the two, for example from a driveway. Negative when more leave.
   * Leave out when nothing joins or leaves.
   */
  joinsAtoB?: number;
  joinsBtoA?: number;
}

export interface Gap {
  from: string;
  to: string;
  /** Vehicles sent, plus those that join on the way. */
  sent: number;
  arriving: number;
}

export interface BalanceResult {
  volumes: Record<string, Record<string, number>>;
  /** Movements that went down, which the engineer must see. */
  lowered: { intersection: string; movement: string; before: number; after: number }[];
  /** Links that still don't agree, and why. */
  remaining: (Gap & { reason: string })[];
}

type Volumes = Record<string, number>;

const total = (movements: Movement[], volumes: Volumes): number =>
  movements.reduce((sum, m) => {
    const value = volumes[m.id];
    if (value === undefined || !Number.isInteger(value) || value < 0) {
      throw new Error(`${m.id} needs a whole volume, not ${value}`);
    }
    return sum + value;
  }, 0);

/** Compares both directions of every link. Changes nothing. */
export function findGaps(intersections: BalanceIntersection[], links: Link[]): Gap[] {
  const byId = new Map(intersections.map((i) => [i.id, i]));
  const get = (id: string): BalanceIntersection => {
    const found = byId.get(id);
    if (!found) throw new Error(`There is no intersection "${id}"`);
    return found;
  };
  const oneWay = (from: Link['a'], to: Link['a'], joins: number): Gap => {
    const sender = get(from.intersection);
    const receiver = get(to.intersection);
    return {
      from: from.intersection,
      to: to.intersection,
      sent: total(sender.movements.filter((m) => m.to === from.leg), sender.volumes) + joins,
      arriving: total(receiver.movements.filter((m) => m.from === to.leg), receiver.volumes),
    };
  };
  return links.flatMap((link) => [
    oneWay(link.a, link.b, link.joinsAtoB ?? 0),
    oneWay(link.b, link.a, link.joinsBtoA ?? 0),
  ]);
}

/**
 * Scales the movements in proportion so that they add up to `target`.
 * Returns null when that is impossible, for example when every volume is 0.
 */
function scaleTo(movements: Movement[], volumes: Volumes, target: number): Volumes | null {
  // A U-turn both arrives from the link and goes back to it, so it stays as counted.
  const fixed = total(movements.filter((m) => m.turn === 'uturn'), volumes);
  const scaled = movements.filter((m) => m.turn !== 'uturn');
  const current = total(scaled, volumes);
  const wanted = target - fixed;
  if (wanted === current) return {};
  if (wanted < 0 || current === 0) return null;
  const rounded = roundToTotal(scaled.map((m) => (volumes[m.id]! * wanted) / current), wanted);
  return Object.fromEntries(scaled.map((m, i) => [m.id, rounded[i]!]));
}

/**
 * Step 2b. Holds one intersection as counted and balances outward from it, one link at a time.
 * Each link changes only the intersection farther from the held one. Where roads form a loop,
 * the link that closes the loop is reported instead of forced.
 */
export function balance(
  intersections: BalanceIntersection[],
  links: Link[],
  held: string,
): BalanceResult {
  const state = new Map(intersections.map((i) => [i.id, { ...i, volumes: { ...i.volumes } }]));
  if (!state.has(held)) throw new Error(`There is no intersection "${held}"`);
  const reasons = new Map<string, string>();
  const key = (from: string, to: string): string => JSON.stringify([from, to]);
  const done = new Set([held]);
  const queue = [held];

  while (queue.length > 0) {
    const near = queue.shift()!;
    for (const link of links) {
      const flipped = link.b.intersection === near;
      if (!flipped && link.a.intersection !== near) continue;
      const [nearEnd, farEnd] = flipped ? [link.b, link.a] : [link.a, link.b];
      const far = state.get(farEnd.intersection);
      if (!far) throw new Error(`There is no intersection "${farEnd.intersection}"`);
      if (done.has(far.id)) continue;
      done.add(far.id);
      queue.push(far.id);

      const { movements, volumes } = state.get(near)!;
      const joinsOut = (flipped ? link.joinsBtoA : link.joinsAtoB) ?? 0;
      const joinsBack = (flipped ? link.joinsAtoB : link.joinsBtoA) ?? 0;
      const sent = total(movements.filter((m) => m.to === nearEnd.leg), volumes) + joinsOut;
      const received = total(movements.filter((m) => m.from === nearEnd.leg), volumes) - joinsBack;

      const arriving = scaleTo(far.movements.filter((m) => m.from === farEnd.leg), far.volumes, sent);
      const leaving = scaleTo(far.movements.filter((m) => m.to === farEnd.leg), far.volumes, received);
      const reason = 'the volumes there are 0 or too small to scale';
      if (arriving === null) reasons.set(key(near, far.id), reason);
      if (leaving === null) reasons.set(key(far.id, near), reason);
      Object.assign(far.volumes, arriving, leaving);
    }
  }

  const after = [...state.values()];
  return {
    volumes: Object.fromEntries(after.map((i) => [i.id, i.volumes])),
    lowered: intersections.flatMap((i) =>
      i.movements.flatMap((m) => {
        const before = i.volumes[m.id]!;
        const now = state.get(i.id)!.volumes[m.id]!;
        return now < before ? [{ intersection: i.id, movement: m.id, before, after: now }] : [];
      }),
    ),
    remaining: findGaps(after, links)
      .filter((gap) => gap.sent !== gap.arriving)
      .map((gap) => ({
        ...gap,
        reason:
          reasons.get(key(gap.from, gap.to)) ??
          (done.has(gap.from) ? 'this link closes a loop' : 'not connected to the held intersection'),
      })),
  };
}
