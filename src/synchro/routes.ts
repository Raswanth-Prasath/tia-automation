import type { Movement } from "../model/movement.ts";
import type { MovementRef } from "../volumes/volumes.ts";
import { findMovement, type Network, type NetworkMovement } from "./network.ts";

/** One way through a network, from the first node to the last. */
export interface NetworkPath {
  nodes: number[];
  /** Null when the file has no distance for one of its roads. */
  distance: number | null;
}

/** A study intersection and where it is in one network. */
export interface MatchedIntersection {
  id: string;
  movements: Movement[];
  node: number;
  /** The neighboring node on each leg, by leg id. */
  legs: Record<string, number>;
}

export interface PathMovements {
  /** In the order they are used, ready for a route. */
  movements: MovementRef[];
  /** Intersections on the path that are not in the study, so the route adds no volume there. */
  outside: number[];
  problems: string[];
}

/** A road with 0 lanes is the closed end of a one-way road, or is not open in this network. */
const isOpen = (lanes: number | null): boolean => lanes !== 0;

/** A bend joins two roads and has no movements, so a route goes straight past it. */
const isBend = (network: Network, node: number): boolean =>
  !network.movements.some((m) => m.node === node) && network.legs.filter((leg) => leg.node === node).length === 2;

/** Whether a car can go from one neighbor of a node to the other. */
const canPass = (network: Network, node: number, from: number, to: number): boolean =>
  findMovement(network, node, from, to) !== undefined || (from !== to && isBend(network, node));

/**
 * The ways to go through the picked nodes in order, shortest first and at most `limit`.
 * Two picks are enough. More picks steer the route, and the nodes between two picks are filled in.
 * No node repeats between two picks, so a U-turn has to be picked, as in A, B, A. No road is used
 * twice in the same direction.
 * If a road has no distance, every way is ordered by its number of roads instead.
 * Only movements that Synchro has are used. One with 0 lanes can share a lane or be blocked, which
 * this cannot tell apart, so the engineer still checks the path.
 */
export function findPaths(network: Network, picks: number[], limit = 4): NetworkPath[] {
  for (const pick of picks) {
    if (!network.nodes.some((n) => n.id === pick)) throw new Error(`There is no node ${pick} in this network`);
  }
  if (picks.length < 2) throw new Error("A route needs a start and an end");
  if (picks.some((pick, i) => pick === picks[i + 1])) throw new Error("The same node is picked twice in a row");

  const measured = network.legs.every((leg) => leg.distance !== null);
  // Travel goes from the leg's neighbor to its node.
  const roads = network.legs
    .filter((leg) => isOpen(leg.lanes))
    .map((leg) => ({ from: leg.neighbor, to: leg.node, distance: leg.distance, cost: measured ? leg.distance! : 1 }));
  type Road = (typeof roads)[number];
  /** A road, and how many picks have been reached at its end. */
  interface Step {
    road: Road;
    reached: number;
  }
  const picked = new Set(picks);
  const step = (road: Road, reached: number): Step | null => {
    if (road.to === picks[reached]) return { road, reached: reached + 1 };
    return picked.has(road.to) ? null : { road, reached };
  };
  const first = roads.filter((r) => r.from === picks[0]).flatMap((r) => step(r, 1) ?? []);
  const after = new Map<Road, Road[]>(
    roads.map((r) => [r, roads.filter((n) => n.from === r.to && canPass(network, r.to, r.from, n.to))]),
  );
  const next = ({ road, reached }: Step): Step[] => after.get(road)!.flatMap((r) => step(r, reached) ?? []);

  // The shortest way left to the end from every step, so the search never follows a dead end.
  const steps = roads.flatMap((road) => picks.slice(1).map((_, i): Step => ({ road, reached: i + 1 })));
  const key = ({ road, reached }: Step): string => `${road.from}>${road.to}|${reached}`;
  const before = new Map<string, Step[]>();
  for (const s of steps) {
    for (const n of next(s)) before.set(key(n), [...(before.get(key(n)) ?? []), s]);
  }
  const left = new Map<string, number>();
  const queue: Step[] = roads
    .filter((r) => r.to === picks.at(-1))
    .map((road) => ({ road, reached: picks.length }));
  for (const end of queue) left.set(key(end), 0);
  while (queue.length > 0) {
    const s = queue.shift()!;
    const total = left.get(key(s))! + s.road.cost;
    for (const b of before.get(key(s)) ?? []) {
      if (total >= (left.get(key(b)) ?? Infinity)) continue;
      left.set(key(b), total);
      queue.push(b);
    }
  }

  interface Trail {
    last: Step;
    nodes: number[];
    /** Nodes since the last pick, which cannot repeat. */
    recent: number[];
    distance: number | null;
    cost: number;
    /** Cost so far plus the shortest way left. */
    atLeast: number;
  }
  const extend = (trail: Trail | null, s: Step): Trail[] => {
    const rest = left.get(key(s));
    const { from, to, distance } = s.road;
    const used = trail?.nodes.some((node, i) => node === from && trail.nodes[i + 1] === to);
    if (rest === undefined || used || trail?.recent.includes(to)) return [];
    const atPick = s.reached > (trail?.last.reached ?? 1);
    const cost = (trail?.cost ?? 0) + s.road.cost;
    const total = trail ? trail.distance : 0;
    return [
      {
        last: s,
        nodes: [...(trail?.nodes ?? [picks[0]!]), to],
        recent: atPick ? [to] : [...(trail?.recent ?? [picks[0]!]), to],
        distance: total === null || distance === null ? null : total + distance,
        cost,
        atLeast: cost + rest,
      },
    ];
  };
  const open = first.flatMap((s) => extend(null, s));
  const found: NetworkPath[] = [];
  while (open.length > 0 && found.length < limit) {
    let best = 0;
    // In a tie the trail that got farther goes first.
    open.forEach((t, i) => {
      const b = open[best]!;
      if (t.atLeast < b.atLeast || (t.atLeast === b.atLeast && t.cost > b.cost)) best = i;
    });
    const [trail] = open.splice(best, 1);
    if (trail!.last.reached === picks.length) found.push({ nodes: trail!.nodes, distance: trail!.distance });
    else open.push(...next(trail!.last).flatMap((s) => extend(trail!, s)));
  }
  return found;
}

/** Synchro's movement at every intersection along a path. The first and last nodes and bends have none. */
export function pathMovements(network: Network, nodes: number[]): NetworkMovement[] {
  return nodes.slice(1, -1).flatMap((node, i) => {
    const from = nodes[i]!;
    const to = nodes[i + 2]!;
    const movement = findMovement(network, node, from, to);
    if (movement) return [movement];
    if (canPass(network, node, from, to)) return [];
    throw new Error(`Node ${node} has no movement from node ${from} to node ${to}`);
  });
}

/** The study movements along a path. Matches them by the neighboring nodes, never by Synchro's names. */
export function studyMovements(
  network: Network,
  nodes: number[],
  study: MatchedIntersection[],
): PathMovements {
  const result: PathMovements = { movements: [], outside: [], problems: [] };
  for (const { node, name, from, to } of pathMovements(network, nodes)) {
    const at = study.filter((i) => i.node === node);
    if (at.length === 0) {
      result.outside.push(node);
      continue;
    }
    if (at.length > 1) {
      result.problems.push(`${at.map((i) => i.id).join(" and ")} are both matched to node ${node}`);
      continue;
    }
    const { id, movements, legs } = at[0]!;
    const matches = movements.filter((m) => legs[m.from] === from && legs[m.to] === to);
    if (matches.length === 1) result.movements.push({ intersection: id, movement: matches[0]!.id });
    else result.problems.push(`${id} has ${matches.length === 0 ? "no" : "more than one"} movement for ${name} at node ${node}`);
  }
  return result;
}
