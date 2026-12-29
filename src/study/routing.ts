import type { Network } from '../synchro/network.ts';
import { findPaths, type MatchedIntersection, type NetworkPath, studyMovements } from '../synchro/routes.ts';
import { type Distribution, movementShares, type MovementShares, type Route } from '../volumes/distribution.ts';
import type { Road } from '../volumes/uncounted.ts';
import type { MovementRef } from '../volumes/volumes.ts';
import type { Area, AreaNetwork } from './area.ts';
import { percent, unread, yearOf } from './future.ts';
import type { DevelopmentEntry, RestrictionEntry, RouteEntry, Study } from './study.ts';
import type { Results } from './results.ts';

/** A node where cars enter or leave the network, such as the end of a road or a driveway. */
export interface EndNode {
  node: number;
  /** The intersection it leads to. */
  inside: number;
  name: string;
}

export interface RouteResult {
  /** Null for a route from the percentages. */
  entry: RouteEntry | null;
  kind: 'in' | 'out';
  nodes: number[];
  share: number;
  movements: MovementRef[];
}

export interface DevelopmentRoutes {
  development: DevelopmentEntry;
  routes: RouteResult[];
  /** Directions that pass a site driveway, for the pass-by percentages. */
  passByDirections: string[];
  distribution: Distribution;
  /** Null while there are errors. */
  shares: MovementShares | null;
  errors: string[];
  /** Drawn routes that start or end at an intersection. Right for an access on the road there, but a forgotten last pick looks the same. */
  roadEnds: { nodes: number[]; signature: string; confirmed: boolean };
}

const COMPASS = ['east', 'northeast', 'north', 'northwest', 'west', 'southwest', 'south', 'southeast'];

export function endNodes(network: Network): EndNode[] {
  const at = new Map(network.nodes.map((n) => [n.id, n]));
  const inner = new Set(network.movements.map((m) => m.node));
  return network.nodes.flatMap((node): EndNode[] => {
    const legs = network.legs.filter((l) => l.node === node.id);
    if (inner.has(node.id) || legs.length !== 1) return [];
    // Bends on the way to the end have no turns, so the first intersection is behind them.
    let [last, inside] = [node.id, legs[0]!.neighbor];
    for (let i = 0; i < network.nodes.length && !inner.has(inside); i++) {
      const next = network.legs.find((l) => l.node === inside && l.neighbor !== last);
      if (!next) break;
      [last, inside] = [inside, next.neighbor];
    }
    const near = at.get(inside);
    const side = near && near.x !== null && near.y !== null && node.x !== null && node.y !== null
      ? COMPASS[Math.round(Math.atan2(node.y - near.y, node.x - near.x) / (Math.PI / 4) + 8) % 8]! : '';
    const street = legs[0]!.street.trim() || network.legs.find((l) => l.neighbor === node.id)?.street.trim() || node.description.trim();
    return [{ node: node.id, inside, name: `${street || `Node ${node.id}`} ${side}`.trim() }];
  }).sort((a, b) => a.inside - b.inside || a.node - b.node);
}

const pathCache = new WeakMap<Network, Map<string, NetworkPath[]>>();
/** The ways from the first pick to the last, shortest first. Empty when there is none. */
export function pathsBetween(network: Network, picks: number[]): NetworkPath[] {
  let cache = pathCache.get(network);
  if (!cache) pathCache.set(network, (cache = new Map()));
  const key = picks.join('>');
  let found = cache.get(key);
  if (!found) {
    try {
      found = findPaths(network, picks);
    } catch {
      found = [];
    }
    cache.set(key, found);
  }
  return found;
}

/** The network that routes are drawn on. */
export function routeNetworkId(study: Study, results: Results): string | null {
  if (study.routeNetwork && results.networks.has(study.routeNetwork)) return study.routeNetwork;
  const last = results.future.years.filter((y) => yearOf(y.entry.year) !== null && results.networks.has(y.entry.network ?? '')).sort((a, b) => yearOf(b.entry.year)! - yearOf(a.entry.year)!)[0];
  return last?.entry.network ?? study.existingNetwork;
}

const matched = ({ intersections, matches }: AreaNetwork): MatchedIntersection[] =>
  intersections.map((i) => ({ id: i.id, movements: i.movements, ...matches[i.id]! }));

const percentOf = (text: string | undefined): number | null => {
  const value = percent(text ?? '');
  return value !== null && value >= 0 && value <= 100 ? value : null;
};

/** The tab of Trip distribution where an error is corrected. */
export const tabOf = (error: string): 'roads' | 'passBy' | 'closed' =>
  (/^Closed turn/.test(error) ? 'closed' : /^(.*: )?(Pass-by|A pass-by) (direction|N|S|E|W)/.test(error) ? 'passBy' : 'roads');

/** The percentages by road as they are now, to see later whether the routes made from them are still right. */
export const sharesOf = (d: DevelopmentEntry): string => {
  const typed = (values: Record<string, string>) => Object.entries(values).filter(([, v]) => v.trim() !== '').sort(([a], [b]) => Number(a) - Number(b));
  return JSON.stringify([typed(d.gateways), typed(d.driveways), d.outside.trim()]);
};

/** The typed percentages that are not empty. */
function readPercents(typed: Record<string, string>, name: (key: string) => string, errors: string[]): [string, number][] {
  return Object.entries(typed).flatMap(([key, text]): [string, number][] => {
    if (text.trim() === '') return [];
    const value = percentOf(text);
    if (value === null) errors.push(`${name(key)}: "${text}" is not a percent from 0 to 100`);
    return value === null || value === 0 ? [] : [[key, value]];
  });
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
export const show = (percent: number) => `${+percent.toFixed(2)}%`;
const notAll = (what: string, percent: number) => (Math.abs(percent - 100) > 1e-6 ? [`${what} add up to ${show(percent)}, not 100%`] : []);

/** The routes of one development, on the route network. */
export function developmentRoutes(development: DevelopmentEntry, here: AreaNetwork, needsPassBy: boolean): DevelopmentRoutes {
  const { network } = here;
  const errors: string[] = [];
  const ends = endNodes(network);
  const name = (node: string | number) => ends.find((e) => e.node === Number(node))?.name ?? `Node ${node}`;
  const study = matched(here);
  const routes: RouteResult[] = [];
  const add = (entry: RouteEntry | null, kind: 'in' | 'out', nodes: number[], share: number) => {
    if (nodes.length === 0) return routes.push({ entry, kind, nodes, share, movements: [] });
    try {
      const { movements, problems } = studyMovements(network, nodes, study);
      errors.push(...problems);
      return routes.push({ entry, kind, nodes, share, movements });
    } catch (error) {
      return errors.push(`Route from ${name(nodes[0]!)} to ${name(nodes.at(-1)!)}: ${(error as Error).message}`);
    }
  };

  if (development.routing === 'percent') {
    const gateways = readPercents(development.gateways, name, errors);
    const driveways = readPercents(development.driveways, name, errors);
    const outside = development.outside.trim() === '' ? 0 : percentOf(development.outside);
    if (outside === null) errors.push('Outside the network: not a percent from 0 to 100');
    errors.push(...notAll('Trips by road', sum(gateways.map(([, p]) => p)) + (outside ?? 0)), ...notAll('Site driveways', sum(driveways.map(([, p]) => p))));
    for (const [gateway, trips] of gateways) {
      for (const [driveway, split] of driveways) {
        const share = (trips * split) / 10_000;
        for (const kind of ['in', 'out'] as const) {
          const picks = kind === 'in' ? [Number(gateway), Number(driveway)] : [Number(driveway), Number(gateway)];
          if (picks[0] === picks[1]) { errors.push(`${name(gateway)} is a road and a site driveway`); continue; }
          const path = pathsBetween(network, picks)[0];
          if (path) add(null, kind, path.nodes, share);
          else errors.push(`No route from ${name(picks[0]!)} to ${name(picks[1]!)}`);
        }
      }
    }
    if (outside) for (const kind of ['in', 'out'] as const) add(null, kind, [], outside / 100);
  } else {
    for (const entry of development.routes) {
      const percent = percentOf(entry.share);
      if (percent === null) errors.push(`Route from ${name(entry.nodes[0] ?? '')}: ${unread('share', entry.share)}`);
      else add(entry, entry.kind, entry.nodes, percent / 100);
    }
    for (const kind of ['in', 'out'] as const) {
      errors.push(...notAll(kind === 'in' ? 'Inbound routes' : 'Outbound routes', 100 * sum(routes.filter((r) => r.kind === kind).map((r) => r.share))));
    }
  }

  // Pass-by cars turn in and out at the driveways on their way, in proportion to the trips that enter there.
  const entering = new Map<number, number>();
  for (const r of routes) if (r.kind === 'in' && r.nodes.length > 0) entering.set(r.nodes.at(-1)!, (entering.get(r.nodes.at(-1)!) ?? 0) + r.share);
  const passing = [...entering].flatMap(([driveway, share]) => {
    const end = ends.find((e) => e.node === driveway);
    const at = study.find((i) => i.node === end?.inside);
    if (!at) return [];
    // The neighbor on the way to the driveway, which can be a bend.
    const last = routes.find((r) => r.kind === 'in' && r.nodes.at(-1) === driveway)!.nodes;
    const side = last[last.indexOf(at.node) + 1]!;
    const leg = Object.entries(at.legs).find(([, n]) => n === side)?.[0];
    return at.movements.filter((m) => m.turn === 'through' && m.from !== leg && m.to !== leg).map((through) => ({
      driveway, at, leg, through, share,
      direction: network.legs.find((l) => l.node === at.node && l.neighbor === at.legs[through.from])?.direction as string,
    }));
  });
  const passByDirections = [...new Set(passing.map((p) => p.direction))].sort();
  const passByRoutes: Route[] = [];
  if (needsPassBy) {
    const typed = readPercents(development.passBy, (d) => `Pass-by ${d}`, errors).filter(([d]) => passByDirections.includes(d));
    errors.push(...notAll('Pass-by directions', sum(typed.map(([, p]) => p))));
    const turnsOf = ({ leg, through }: (typeof passing)[number]) => [`${through.from}>${leg}`, `${leg}>${through.to}`];
    // Where a driveway has no turn in or out for a direction, these cars use the others on their way.
    const usable = passing.filter((p) => turnsOf(p).every((t) => p.at.movements.some((m) => m.id === t)));
    for (const [direction, percent] of typed) {
      if (percent > 0 && !usable.some((p) => p.direction === direction)) {
        errors.push(`Pass-by ${direction} at ${passing.filter((p) => p.direction === direction).map((p) => name(p.driveway)).join(', ')}: Synchro has no turn in or out there`);
      }
    }
    for (const p of usable) {
      const { driveway, at, through, share, direction } = p;
      const percent = typed.find(([d]) => d === direction)?.[1] ?? 0;
      if (percent === 0) continue;
      const turns = turnsOf(p);
      const onTheWay = sum(usable.filter((x) => x.direction === direction).map((x) => x.share));
      passByRoutes.push({
        id: `pass-by ${driveway} ${direction}`, kind: 'passBy', share: ((share / onTheWay) * percent) / 100,
        movements: turns.map((movement) => ({ intersection: at.id, movement })),
        leaves: [{ intersection: at.id, movement: through.id }],
      });
    }
  }

  const distribution: Distribution = {
    id: development.id,
    routes: [
      ...routes.map((r, i): Route => ({ id: `${i + 1}`, kind: r.kind, share: r.share, movements: r.movements })),
      ...passByRoutes,
    ],
  };
  const unique = [...new Set(errors)];
  const shares = unique.length === 0 ? movementShares(distribution) : null;
  if (shares) unique.push(...lostTrips(shares, here, routes));
  const isInner = (node: number | undefined): node is number => study.some((i) => i.node === node);
  const open = routes.filter((r) => r.entry !== null).flatMap((r) => [r.nodes[0], r.nodes.at(-1)].filter(isInner));
  const nodes = [...new Set(open)].sort((a, b) => a - b);
  const signature = JSON.stringify(routes.filter((r) => r.entry !== null && [r.nodes[0], r.nodes.at(-1)].some(isInner)).map((r) => [r.kind, r.nodes]));
  return {
    development, routes, passByDirections, distribution, shares: unique.length === 0 ? shares : null, errors: unique,
    roadEnds: { nodes, signature, confirmed: nodes.length === 0 || development.roadEndsConfirmed === signature },
  };
}

/**
 * Trips that leave one intersection have to arrive at the next one on the road. A route that starts or ends at
 * an intersection stands for an access on the road next to it, so those trips join or leave the road there.
 */
function lostTrips(shares: MovementShares, { roads, intersections, matches }: AreaNetwork, routes: RouteResult[]): string[] {
  const total = (kind: 'in' | 'out' | 'passBy', { intersection, leg }: Road['a'], side: 'from' | 'to') =>
    sum(intersections.find((i) => i.id === intersection)!.movements.filter((m) => m[side] === leg).map((m) => shares[kind][intersection]?.[m.id] ?? 0));
  return roads.flatMap(({ a, b, between }) => {
    // Trips can turn at an intersection that is left out, which has a message of its own.
    if (routes.some((r) => r.nodes.some((n) => between.includes(n)))) return [];
    return [[a, b] as const, [b, a] as const].flatMap(([from, to]) => (['in', 'out', 'passBy'] as const).flatMap((kind) => {
      const own = routes.filter((r) => r.kind === kind && r.movements.length > 0);
      const legOf = (movement: string, side: 0 | 1) => movement.split('>')[side];
      const joining = sum(own.filter(({ nodes, movements: [first] }) =>
        nodes[0] === matches[from.intersection]!.node && first!.intersection === to.intersection && legOf(first!.movement, 0) === to.leg).map((r) => r.share));
      const ending = sum(own.filter(({ nodes, movements }) =>
        nodes.at(-1) === matches[to.intersection]!.node && movements.at(-1)!.intersection === from.intersection && legOf(movements.at(-1)!.movement, 1) === from.leg).map((r) => r.share));
      const [sent, arriving] = [total(kind, from, 'to') + joining - ending, total(kind, to, 'from')];
      return Math.abs(sent - arriving) < 1e-9 ? [] : [`Trips from intersection ${from.intersection} to ${to.intersection}: ${show(100 * sent)} leave and ${show(100 * arriving)} arrive`];
    }));
  });
}

/** The way around a blocked turn: on to another intersection, a U-turn there, and back. Or the reason there is none. */
export function reroute({ node, movement, uturn }: RestrictionEntry, here: AreaNetwork): MovementRef[] | string {
  const at = here.matches[node];
  const [from, to] = movement.split('>');
  if (node === '' || movement === '') return 'select the intersection and turn';
  if (!at || !from || !to || at.legs[from] === undefined || at.legs[to] === undefined) return 'turn not in the Synchro network';
  const turnAt = Number(uturn);
  if (uturn === '' || !here.matches[uturn]) return 'select where the U-turn is';
  const out = pathsBetween(here.network, [at.node, turnAt])[0]?.nodes;
  const arriving = out?.at(-2);
  if (!here.network.movements.some((m) => m.node === turnAt && m.from === arriving && m.turn === 'left' && m.lanes)) {
    return `no left turn lane at intersection ${uturn} for the U-turn`;
  }
  const back = pathsBetween(here.network, [turnAt, at.node])[0]?.nodes;
  if (!out || !back) return `no route to intersection ${uturn} and back`;
  const nodes = [at.legs[from]!, ...out, ...back.slice(1), at.legs[to]!];
  const path: MovementRef[] = [];
  for (let i = 1; i < nodes.length - 1; i++) {
    const match = Object.entries(here.matches).find(([, m]) => m.node === nodes[i]);
    if (!match) continue;
    const [id, { legs }] = match;
    const leg = (neighbor: number) => Object.entries(legs).find(([, n]) => n === neighbor)?.[0];
    const turn = `${leg(nodes[i - 1]!)}>${leg(nodes[i + 1]!)}`;
    if (!here.intersections.find((x) => x.id === id)!.movements.some((m) => m.id === turn)) return `no turn for this route at intersection ${id}`;
    path.push({ intersection: id, movement: turn });
  }
  return path.some((p) => p.intersection === node && p.movement === movement) ? 'the new route uses the blocked turn' : path;
}

export const routeArea = (study: Study, results: Results, area: Area): AreaNetwork | null =>
  area.networks.get(routeNetworkId(study, results) ?? '') ?? null;
