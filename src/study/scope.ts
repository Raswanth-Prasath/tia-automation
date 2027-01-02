import type { Network } from '../synchro/network.ts';
import { datedYears, number, yearOf } from './future.ts';
import { nodeName, type Results } from './results.ts';
import type { Agency, FutureYear, Study } from './study.ts';
import type { DevelopmentResult } from './trips.ts';

/** Trips of the proposed development, all phases together. Null while a part is missing. */
export interface SiteTrips {
  peaks: { name: string; gross: number | null; fresh: number | null }[];
  daily: number | null;
}

export interface Scope {
  trips: SiteTrips;
  /** The largest number of trips on the agency's basis. */
  largest: { name: string; trips: number } | null;
  /** The limit that the largest number reaches. */
  reached: Agency['limits'][number] | null;
  limitsIncomplete: boolean;
  /** The study type in use, or empty. */
  type: string;
  /** Every intersection of the study. */
  intersections: { key: string; node: string | null; name: string; counted: boolean }[];
  agreed: boolean;
  signature: string;
  errors: string[];
  /** Counted intersections that are not in the study. */
  notInScope: number[];
  /** By id of a new intersection: its node in one of the Synchro files, or null. */
  newNodes: Map<string, number | null>;
  /** The nodes that only the future networks have. */
  added: { node: number; name: string }[];
  /** The years of the count dates, when the count year is another one. */
  otherDates: number[];
}

export const intersectionsOf = (network: Network | null): number[] => [...new Set(network?.movements.map((m) => m.node))].sort((a, b) => a - b);

const add = (values: (number | null)[]): number | null => (values.includes(null) ? null : values.reduce<number>((a, b) => a + b!, 0));

function siteTrips(results: Results, developments: DevelopmentResult[]): SiteTrips {
  const uses = developments.filter((d) => d.entry.kind === 'site').flatMap((d) => d.landUses);
  const none = uses.length === 0 ? [null] : [];
  return {
    peaks: results.periods.map((p) => ({
      name: p.name,
      // Trips typed after reductions don't say how many there were before.
      gross: add([...none, ...uses.map(({ entry }) => (entry.net ? null : add([number(entry.trips[p.id]?.in ?? ''), number(entry.trips[p.id]?.out ?? '')])))]),
      fresh: add([...none, ...uses.map(({ reduced }) => { const r = reduced[p.id]; return r ? r.newTrips.in + r.newTrips.out : null; })]),
    })),
    daily: add([...none, ...uses.map(({ entry }) => number(entry.daily))]),
  };
}

/** Everything the Scope screen shows. */
export function findScope(study: Study, results: Results, developments: DevelopmentResult[]): Scope {
  const { network } = results;
  const { agency } = study;
  const trips = siteTrips(results, developments);
  const amounts = agency.basis === 'day'
    ? [{ name: 'Daily', trips: trips.daily }]
    : trips.peaks.map((p) => ({ name: p.name, trips: agency.basis === 'gross' ? p.gross : p.fresh }));
  const largest = amounts.length === 0 || amounts.some((a) => a.trips === null)
    ? null : (amounts as { name: string; trips: number }[]).reduce((a, b) => (b.trips > a.trips ? b : a));
  const limits = agency.limits.map((l) => ({ ...l, amount: number(l.from) }));
  const limitsIncomplete = limits.some((l) => l.amount === null || l.amount < 0 || l.type.trim() === '');
  const reached = largest === null || limitsIncomplete ? null
    : limits.filter((l) => largest.trips >= l.amount!).sort((a, b) => b.amount! - a.amount!)[0] ?? null;

  const errors: string[] = [];
  const nodes = intersectionsOf(network);
  const file = study.networks.find((n) => n.id === study.existingNetwork)?.name;
  const picked = study.scopeNodes.map(Number).sort((a, b) => a - b);
  if (network) {
    for (const node of picked) {
      if (!nodes.includes(node)) errors.push(`Intersection ${node} not found in ${file}`);
      else if (results.files.length > 0 && results.uncounted.includes(node)) errors.push(`Intersection ${node} is in the study but has no count`);
    }
  }
  for (const t of study.typedIntersections) {
    if (t.name.trim() === '') errors.push('Intersection name missing');
    else if (network && t.counted) errors.push(`${t.name.trim()} not found in ${file}`);
  }
  const known = new Set(nodes);
  const added = [...results.networks.values()].flatMap((n) => intersectionsOf(n).filter((node) => !known.has(node) && known.add(node)).map((node) => ({ node, name: nodeName(n, node) })));
  const newNodes = new Map(study.typedIntersections.filter((t) => !t.counted).map((t) => {
    const same = added.filter((a) => (t.node ? String(a.node) === t.node : sameName(a.name, t.name)));
    return [t.id, same.length === 1 ? same[0]!.node : null] as const;
  }));
  if (study.networks.length > 0) {
    for (const t of study.typedIntersections) if (!t.counted && t.name.trim() !== '' && newNodes.get(t.id) === null) errors.push(`${t.name.trim()} not found in any Synchro file`);
  }
  // Without any intersection the engineer hasn't used Scope yet.
  const notInScope = network && study.scopeNodes.length + study.typedIntersections.length > 0 ? results.nodes.filter((n) => !picked.includes(n)) : [];
  const dated = datedYears(results);
  if (limitsIncomplete) errors.push('Agency limits incomplete');
  if (agency.basis === 'day' && agency.limits.length > 0 && trips.daily === null) errors.push('Daily trips missing');

  const signature = JSON.stringify([
    study.periods.filter((p) => p.used).map((p) => p.id), picked, study.typedIntersections.map((t) => [t.name.trim(), t.counted]),
    study.futureYears.map((y) => y.year.trim()), agency,
  ]);
  return {
    trips, largest, reached, limitsIncomplete, type: agency.type || (reached?.type.trim() ?? ''),
    intersections: [
      ...picked.map((node) => ({ key: String(node), node: String(node), name: nodeName(network, node), counted: true })),
      ...study.typedIntersections.map((t) => ({ key: t.id, node: null, name: t.name.trim(), counted: t.counted })),
    ],
    agreed: study.scopeAgreed === signature, signature, errors: [...new Set(errors)], notInScope, newNodes, added,
    otherDates: study.countYear !== null && results.future.countYear !== null && dated.some((y) => y !== results.future.countYear) ? dated : [],
  };
}

const sameName = (a: string, b: string): boolean => {
  const words = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');
  // "Main St and 1st Ave" is the same place as "1st Ave and Main St".
  const parts = (text: string) => words(text).split(/ and | & | at | @ |\s*\/\s*/).sort().join('|');
  return parts(a) === parts(b);
};

/** Typed intersections that the Synchro file has under the same name become ticked nodes of it. */
export function linkTyped(study: Study, network: Network): Study {
  const nodes = intersectionsOf(network);
  const found = new Map(study.typedIntersections.filter((t) => t.counted && t.name.trim() !== '').flatMap((t) => {
    const same = nodes.filter((n) => sameName(nodeName(network, n), t.name));
    // Two nodes with one name can't be told apart here, so the engineer picks.
    return same.length === 1 ? [[t.id, String(same[0])] as const] : [];
  }));
  if (found.size === 0) return study;
  return {
    ...study,
    scopeNodes: [...new Set([...study.scopeNodes, ...found.values()])],
    typedIntersections: study.typedIntersections.filter((t) => !found.has(t.id)),
  };
}

/** Changes the opening year. The years set as so many years after it move with it. */
export function setYear(study: Study, id: string, year: string): Study {
  const isOpening = study.futureYears.find((y) => y.id === id)?.after === 0;
  const opening = yearOf(year);
  return {
    ...study,
    futureYears: study.futureYears.map((y): FutureYear => {
      if (y.id === id) return { ...y, year, after: isOpening ? 0 : null };
      return isOpening && y.after !== null && opening !== null ? { ...y, year: String(opening + y.after) } : y;
    }),
  };
}

/** Adds a future year. It takes over the growth settings of the last one, to be confirmed. */
export function addYear(study: Study, year: Pick<FutureYear, 'name' | 'year' | 'after'>): Study {
  const last = study.futureYears.at(-1);
  const only = study.networks.length === 1 ? study.networks[0]!.id : null;
  const added: FutureYear = {
    id: crypto.randomUUID(), rate: last?.rate ?? '', method: last?.method ?? 'compounded', source: last?.source ?? '',
    network: last ? last.network : only, confirmed: '', ...year,
  };
  const at = (y: FutureYear) => yearOf(y.year) ?? Infinity;
  return { ...study, futureYears: [...study.futureYears, added].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b))) };
}
