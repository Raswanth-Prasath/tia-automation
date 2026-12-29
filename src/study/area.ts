import type { Movement } from '../model/movement.ts';
import type { NodeMatch } from '../synchro/merge.ts';
import type { Network } from '../synchro/network.ts';
import { type Road, type StudyIntersection, traceRoads } from '../volumes/uncounted.ts';
import { type CountedLink, countedLinks, yearOf } from './future.ts';
import type { Results } from './results.ts';
import type { Study } from './study.ts';

/** Where the study's intersections are in one Synchro network. */
export interface AreaNetwork {
  network: Network;
  /** By intersection id. */
  matches: Record<string, NodeMatch>;
  /** The intersections that this network has. */
  intersections: StudyIntersection[];
  /** With the intersections on the way that are left out. */
  roads: (Road & Pick<CountedLink, 'between'>)[];
}

/**
 * Every intersection of the study over all its networks. An intersection keeps its node number in every
 * network, and a leg is named by its neighbor in the first network that has it.
 */
export interface Area {
  intersections: StudyIntersection[];
  networks: Map<string, AreaNetwork>;
  /** Movements at counted intersections that open later, so they had no traffic to count. */
  opensLater: Set<string>;
  /** Intersections without a count whose through volumes can't be found from their neighbors. */
  leftOut: number[];
  problems: string[];
}

const uturn = (leg: string): Movement => ({ id: `${leg}>${leg}`, from: leg, to: leg, turn: 'uturn' });

/** The nodes of earlier networks that a road reaches first, straight through nodes that are new in this one. */
function neighborsBehind(network: Network, { node, neighbor }: Network['legs'][number], before: ReadonlySet<number>): number[] {
  const found = new Set<number>();
  const seen = new Set([node]);
  const open = [neighbor];
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    if (seen.has(at)) continue;
    seen.add(at);
    if (before.has(at)) found.add(at);
    else open.push(...network.legs.filter((l) => l.node === at).map((l) => l.neighbor));
  }
  return [...found];
}

/** The leg of the study that each neighbor of a node is, or a reason why it can't be told. */
function matchLegs(known: Map<string, string>, legs: Network['legs'], network: Network, before: ReadonlySet<number>): Record<string, number> | string {
  const matched: Record<string, number> = {};
  const free = new Map(known);
  let open = legs.filter((leg) => {
    const id = String(leg.neighbor);
    if (!free.has(id)) return true;
    matched[id] = leg.neighbor;
    free.delete(id);
    return false;
  });
  // A driveway drawn on a road later changes the neighbor. Behind the new nodes, the road still leads to the old one.
  const behind = new Map(open.map((leg) => [leg, neighborsBehind(network, leg, before).filter((n) => free.has(String(n)))]));
  open = open.filter((leg) => {
    const [old, ...others] = behind.get(leg)!;
    if (old === undefined || others.length > 0 || [...behind].some(([l, found]) => l !== leg && found.includes(old))) return true;
    matched[String(old)] = leg.neighbor;
    free.delete(String(old));
    return false;
  });
  // Where the old neighbor is gone too, the approach can still have its name.
  open = open.filter((leg) => {
    const same = [...free].find(([, direction]) => direction === leg.direction);
    if (!same) return true;
    matched[same[0]] = leg.neighbor;
    free.delete(same[0]);
    return false;
  });
  if (open.length > 0 && free.size > 0) {
    const old = [...free].map(([neighbor, direction]) => `${direction} (node ${neighbor})`).join(', ');
    return `${open.map((l) => `${l.direction} (node ${l.neighbor})`).join(', ')} can't be matched to ${old} of the earlier networks. Keep the same node number at the end of the road`;
  }
  for (const leg of open) matched[String(leg.neighbor)] = leg.neighbor;
  return matched;
}

export function findArea(study: Study, results: Results): Area {
  const counted = new Set(results.nodes);
  const later = [...results.future.years].filter((y) => yearOf(y.entry.year) !== null).sort((a, b) => yearOf(a.entry.year)! - yearOf(b.entry.year)!).map((y) => y.entry.network);
  const used = [...new Set([study.existingNetwork, ...later, ...study.improvements.map((m) => m.network)])].filter((id): id is string => id !== null && results.networks.has(id));
  const problems: string[] = [];
  const opensLater = new Set<string>();
  const legs = new Map<number, Map<string, string>>();
  const movements = new Map<number, Map<string, Movement>>();
  const matches = new Map<string, Record<string, NodeMatch>>();
  const before = new Set<number>();

  for (const id of used) {
    const network = results.networks.get(id)!;
    const file = study.networks.find((n) => n.id === id)!.name;
    const here: Record<string, NodeMatch> = {};
    for (const node of new Set(network.movements.map((m) => m.node))) {
      const known = legs.get(node) ?? new Map<string, string>();
      const own = network.legs.filter((l) => l.node === node);
      const matched = matchLegs(known, own, network, before);
      if (typeof matched === 'string') {
        problems.push(`Intersection ${node} in ${file}: ${matched}`);
        continue;
      }
      const list = movements.get(node) ?? new Map<string, Movement>();
      const legOf = new Map(Object.entries(matched).map(([leg, neighbor]) => [neighbor, leg]));
      for (const [leg, neighbor] of Object.entries(matched)) {
        if (!known.has(leg)) {
          known.set(leg, own.find((l) => l.neighbor === neighbor)!.direction);
          list.set(`${leg}>${leg}`, uturn(leg));
        }
      }
      for (const m of network.movements.filter((x) => x.node === node && x.from !== x.to)) {
        const [from, to] = [legOf.get(m.from), legOf.get(m.to)];
        if (from === undefined || to === undefined) continue;
        const movement = `${from}>${to}`;
        if (!list.has(movement)) {
          list.set(movement, { id: movement, from, to, turn: m.turn });
          if (counted.has(node) && id !== study.existingNetwork) opensLater.add(`${node} ${movement}`);
        }
      }
      legs.set(node, known);
      movements.set(node, list);
      here[String(node)] = { node, legs: matched };
    }
    matches.set(id, here);
    for (const n of network.nodes) before.add(n.id);
  }

  const all = [...movements].sort(([a], [b]) => a - b)
    .map(([node, list]): StudyIntersection => ({ id: String(node), movements: [...list.values()], counted: counted.has(node) }));
  const networks = new Map<string, AreaNetwork>();
  const dropped = new Set<string>();
  // Leaving one out can break the road of another, so this repeats until nothing changes.
  for (let changed = true; changed;) {
    changed = false;
    for (const id of used) {
      const network = results.networks.get(id)!;
      const here = matches.get(id)!;
      const inside = all.filter((i) => here[i.id] && !dropped.has(i.id));
      const toLeg = (node: string, neighbor: string) => Object.entries(here[node]!.legs).find(([, n]) => String(n) === neighbor)![0];
      const roads = countedLinks(network, inside.map((i) => Number(i.id))).map(({ a, b, between }) => ({
        between,
        a: { intersection: a.intersection, leg: toLeg(a.intersection, a.leg) },
        b: { intersection: b.intersection, leg: toLeg(b.intersection, b.leg) },
      }));
      const joined = new Set(roads.flatMap(({ a, b }) => [a, b]).map((e) => `${e.intersection} ${e.leg}`));
      const intersections = inside.map((i) => ({ ...i, movements: i.movements.filter((m) => m.from in here[i.id]!.legs && m.to in here[i.id]!.legs) }));
      const { source } = traceRoads(intersections, roads);
      for (const { id: node, counted: hasCount, movements: own } of intersections) {
        if (hasCount) continue;
        const roadLegs = [...new Set(own.map((m) => m.from))].filter((leg) => joined.has(`${node} ${leg}`));
        const throughs = own.filter((m) => m.turn === 'through');
        const works = roadLegs.length > 0
          && roadLegs.every((leg) => throughs.filter((m) => m.from === leg).length === 1)
          && (throughs.every((m) => joined.has(`${node} ${m.from}`) === joined.has(`${node} ${m.to}`))
            // The road can end behind a driveway, but at a crossing street the cars on that street are not known.
            || throughs.every((m) => joined.has(`${node} ${m.from}`) || joined.has(`${node} ${m.to}`)))
          && throughs.every((m) => !(joined.has(`${node} ${m.from}`) || joined.has(`${node} ${m.to}`)) || source(node, m) !== null);
        if (!works) { dropped.add(node); changed = true; }
      }
      networks.set(id, { network, matches: Object.fromEntries(intersections.map((i) => [i.id, here[i.id]!])), intersections, roads });
    }
  }
  return {
    intersections: all.filter((i) => !dropped.has(i.id)),
    networks, opensLater, problems,
    leftOut: [...dropped].map(Number).sort((a, b) => a - b),
  };
}
