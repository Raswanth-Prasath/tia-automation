import { balance, type BalanceIntersection, type BalanceResult, findGaps, type Gap, type Link } from '../volumes/balance.ts';
import { fallingGrowth, type Growth, growthFactor, grownVolumes } from '../volumes/growth.ts';
import type { Network } from '../synchro/network.ts';
import type { Results } from './results.ts';
import { type FutureYear, type Period, slotKey, type Study } from './study.ts';

/** Two counted intersections with no other count between them. */
export interface CountedLink extends Link {
  /** Uncounted intersections and driveways on the way, from a to b. */
  between: number[];
}

export interface GapLine extends Gap {
  period: Period;
  between: number[];
  over: boolean;
}

/** One future year with its results. */
export interface YearResult {
  entry: FutureYear;
  /** Null when the year or rate can't be used. */
  year: number | null;
  /** The factor by each method, so the engineer can compare them. */
  factors: Record<Growth['method'], number | null>;
  factor: number | null;
  /** Total of all counted intersections by period id, before and after growth. */
  totals: { period: Period; before: number; after: number }[];
  errors: string[];
  confirmed: boolean;
  signature: string;
}

export interface Scenario {
  name: string;
  year: number;
  kind: 'existing' | 'no build' | 'build' | 'improved';
  /** The network of an improvement scenario. The other ones use the network of their year. */
  network?: string | null;
  /** Which improvement scenario it is. */
  improvement?: string;
}

export interface Future {
  countYear: number | null;
  years: YearResult[];
  scenarios: Scenario[];
  /** Existing volumes by slotKey, after balancing when it is on. */
  existing: Map<string, Record<string, number>>;
  gaps: GapLine[];
  /** The result of balancing by period id. Empty when it is off. */
  balanced: Map<string, BalanceResult>;
  settingsConfirmed: boolean;
  settingsSignature: string;
  errors: string[];
}

/** A difference is shown for a check when it is over both limits. */
export const GAP_LIMIT = { percent: 10, vehicles: 50 } as const;

export function number(text: string): number | null {
  const plain = text.trim().replace(/^-?\d{1,3}(,\d{3})+(?=\.|$)/, (n) => n.replaceAll(',', ''));
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(plain) ? Number(plain) : null;
}
/** A percent as typed, with or without its sign. */
export const percent = (text: string): number | null => number(text.replace(/\s*%\s*$/, ''));
/** What to say about a box that has no number in it. */
export const unread = (what: string, text: string): string => (text.trim() === '' ? `${what} missing` : `${what}: "${text.trim()}" is not a number`);
export const yearOf = (text: string): number | null => (/^\s*[12]\d{3}\s*$/.test(text) ? Number(text) : null);

/** The settings for PHF and heavy vehicles, or null when one can't be read. */
/** Synchro takes heavy vehicles as a whole percent. */
export const isWholePercent = (value: number): boolean => Number.isInteger(value) && value >= 0 && value <= 100;

export function readSettings(study: Study) {
  const [cutoff, defaultTruckPercent] = [number(study.cutoff), percent(study.defaultTruckPercent)];
  if (cutoff === null || cutoff < 0 || defaultTruckPercent === null || !isWholePercent(defaultTruckPercent)) return null;
  return { cutoff, defaultTruckPercent, phfMethod: study.phfMethod };
}

/** The years of the count dates in use, in order. */
export const datedYears = ({ files }: Pick<Results, 'files'>): number[] =>
  [...new Set(files.flatMap((f) => f.counts.map((c) => Number(c.date.slice(0, 4)))))].sort((a, b) => a - b);

/**
 * The roads between counted intersections. A road goes straight on through bends, and through
 * driveways and other intersections without a count, which are listed.
 */
export function countedLinks(network: Network, counted: readonly number[]): CountedLink[] {
  const links = new Map<string, CountedLink>();
  for (const start of counted) {
    for (const leg of network.legs.filter((l) => l.node === start)) {
      const between: number[] = [];
      const seen = new Set([start]);
      let [last, at]: [number, number | undefined] = [start, leg.neighbor];
      // Two places with the same node number give a road that only one of its ends knows.
      const joined = (from: number, to: number) => network.legs.some((l) => l.node === to && l.neighbor === from);
      while (at !== undefined && !counted.includes(at) && !seen.has(at)) {
        seen.add(at);
        const here: number = at;
        const movements = network.movements.filter((m) => m.node === here);
        const others = network.legs.filter((l) => l.node === here && l.neighbor !== last).map((l) => l.neighbor);
        const ahead = movements.length > 0
          ? movements.filter((m) => m.from === last && m.turn === 'through').map((m) => m.to)
          : others;
        if (movements.length > 0) between.push(here);
        [last, at] = [here, joined(last, here) && ahead.length === 1 ? ahead[0] : undefined];
      }
      if (at === undefined || at === start || !counted.includes(at) || !joined(last, at)) continue;
      const ends = [{ intersection: String(start), leg: String(leg.neighbor) }, { intersection: String(at), leg: String(last) }] as const;
      const key = ends.map((e) => `${e.intersection}|${e.leg}`).sort().join(' ');
      if (!links.has(key)) links.set(key, { a: ends[0], b: ends[1], between });
    }
  }
  return [...links.values()];
}

const sum = (volumes: Record<string, number>): number => Object.values(volumes).reduce((a, b) => a + b, 0);

/** Everything the Growth and PHF screen shows. */
export function findFuture(study: Study, results: Omit<Results, 'future'>): Future {
  const errors: string[] = [];
  const settingsSignature = JSON.stringify([study.phfMethod, study.cutoff.trim(), study.defaultTruckPercent.trim(), study.uncountedPhf.trim(), study.uncountedTrucks.trim()]);
  const settingsConfirmed = readSettings(study) !== null && study.settingsConfirmed === settingsSignature;

  const dated = datedYears(results);
  const countYear = study.countYear === null ? (dated.length === 1 ? dated[0]! : null) : yearOf(study.countYear);
  if (countYear === null) {
    errors.push(study.countYear === null && dated.length > 1 ? `Counts are from ${dated.join(' and ')}. Enter count year` : 'Count year missing');
  }

  const { existing, gaps, balanced } = existingVolumes(study, results, errors);
  const years = study.futureYears.map((entry) => findYear(study, results, existing, countYear, entry));
  if (years.length === 0) errors.push('No future year');
  for (const { entry, errors: own, confirmed } of years) {
    const name = entry.year.trim() || 'New year';
    errors.push(...own.map((e) => `${name}: ${e}`));
    if (own.length === 0 && !confirmed) errors.push(`${name}: growth rate not confirmed`);
  }
  const plans = years.flatMap((y) => (y.year !== null && y.factor !== null ? [{ year: y.year, factor: y.factor }] : []));
  for (const [early, late] of fallingGrowth(plans)) {
    // The engineer can want this, so confirming the later year settles it.
    if (!years.find((y) => y.year === late)!.confirmed) errors.push(`${late}: growth is lower than ${early}`);
  }

  if (readSettings(study) === null) errors.push('PHF and heavy vehicle settings: enter vph of 0 or more and a whole percent from 0 to 100');
  else if (!settingsConfirmed) errors.push('PHF and heavy vehicle settings not confirmed');

  const future = years.flatMap((y) => (y.year === null ? [] : [y.year])).sort((a, b) => a - b);
  const scenarios: Scenario[] = [
    ...(countYear === null ? [] : [{ name: `${countYear} Existing`, year: countYear, kind: 'existing' as const }]),
    ...future.flatMap((year): Scenario[] => [
      { name: `${year} No Build`, year, kind: 'no build' },
      { name: `${year} Build`, year, kind: 'build' },
      ...study.improvements.filter((m) => m.year === years.find((y) => y.year === year)!.entry.id).map((m, i): Scenario => (
        { name: `${year} Build with improvements${i === 0 ? '' : ` ${i + 1}`}`, year, kind: 'improved', network: m.network, improvement: m.id })),
    ]),
  ];
  return { countYear, years, scenarios, existing, gaps, balanced, settingsConfirmed, settingsSignature, errors };
}

function existingVolumes(study: Study, results: Omit<Results, 'future'>, errors: string[]): Pick<Future, 'existing' | 'gaps' | 'balanced'> {
  const { network, nodes, periods, slots } = results;
  const existing: Future['existing'] = new Map();
  const balanced: Future['balanced'] = new Map();
  const gaps: GapLine[] = [];
  if (study.heldNode !== null && !nodes.includes(Number(study.heldNode))) {
    errors.push(`Volume balancing: intersection ${study.heldNode} has no count`);
  }
  for (const period of periods) {
    const ready = nodes.flatMap((node): BalanceIntersection[] => {
      const slot = slots.get(slotKey(node, period.id));
      return slot?.volumes ? [{ id: String(node), movements: slot.movements, volumes: slot.volumes }] : [];
    });
    for (const { id, volumes } of ready) existing.set(slotKey(Number(id), period.id), volumes);
    if (!network || ready.length === 0) continue;
    // A missing count must not join its two neighbors as if nothing was between them, so links use every count.
    const has = (id: string) => ready.some((i) => i.id === id);
    const links = countedLinks(network, nodes).filter((l) => has(l.a.intersection) && has(l.b.intersection));
    const found = findGaps(ready, links);
    found.forEach((gap, i) => {
      const { between } = links[Math.floor(i / 2)]!;
      const difference = Math.abs(gap.sent - gap.arriving);
      const over = difference > GAP_LIMIT.vehicles && difference > (GAP_LIMIT.percent / 100) * gap.sent;
      gaps.push({ ...gap, period, between: i % 2 === 0 ? between : [...between].reverse(), over });
    });
    if (study.heldNode === null || !nodes.includes(Number(study.heldNode))) continue;
    if (ready.length < nodes.length) {
      errors.push(`Volume balancing: ${period.name} needs the volumes of every counted intersection`);
      continue;
    }
    const result = balance(ready, links, study.heldNode);
    balanced.set(period.id, result);
    for (const { id } of ready) existing.set(slotKey(Number(id), period.id), result.volumes[id]!);
  }
  return { existing, gaps, balanced };
}

function findYear(
  study: Study, results: Omit<Results, 'future'>, existing: Future['existing'], countYear: number | null, entry: FutureYear,
): YearResult {
  const errors: string[] = [];
  const typed = yearOf(entry.year);
  const twice = typed !== null && study.futureYears.some((y) => y !== entry && yearOf(y.year) === typed);
  const year = typed !== null && !twice && countYear !== null && typed >= countYear ? typed : null;
  if (typed === null) errors.push('year missing');
  else if (twice) errors.push('year entered twice');
  else if (countYear !== null && typed < countYear) errors.push(`year must not be before ${countYear}`);

  const rate = percent(entry.rate);
  if (rate === null) errors.push(unread('growth rate', entry.rate));
  const factorBy = (method: Growth['method']): number | null => {
    if (year === null || countYear === null || rate === null) return null;
    try {
      return growthFactor({ from: countYear, to: year, rate: rate / 100, method });
    } catch (error) {
      if (method === entry.method) errors.push(Math.abs(rate) >= 100 ? 'growth rate must be under 100%' : (error as Error).message);
      return null;
    }
  };
  const factors = { compounded: factorBy('compounded'), linear: factorBy('linear') };
  const factor = factors[entry.method];

  const network = results.networks.get(entry.network ?? '');
  if (!network) errors.push('Synchro network not assigned');
  else {
    const missing = results.nodes.filter((n) => !network.movements.some((m) => m.node === n));
    if (missing.length > 0) errors.push(`intersection ${missing.join(', ')} not in the Synchro network`);
  }

  const totals = factor === null ? [] : results.periods.flatMap((period) => {
    const rows = results.nodes.map((n) => existing.get(slotKey(n, period.id)));
    // A total without one of the counts would look like a drop in traffic.
    if (rows.length === 0 || rows.some((r) => r === undefined)) return [];
    return [{
      period,
      before: rows.reduce((total, r) => total + sum(r!), 0),
      after: rows.reduce((total, r) => total + sum(grownVolumes(r!, factor)), 0),
    }];
  });
  // The years come from Scope, and changing one there doesn't change the rate that was confirmed.
  const signature = JSON.stringify([rate, entry.method]);
  return { entry, year, factors, factor, totals, errors, signature, confirmed: factor !== null && entry.confirmed === signature };
}
