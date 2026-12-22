import type { Sheet, TimePeriod } from './passByTable.ts';
import { round } from './rounding.ts';
import type { InOut } from './trips.ts';

/** The land uses of the NCHRP 684 estimator, in its order. */
export const CAPTURE_USES = [
  'Office',
  'Retail',
  'Restaurant',
  'Cinema/Entertainment',
  'Residential',
  'Hotel',
] as const;
export type CaptureUse = (typeof CAPTURE_USES)[number];
/** 'Other' trips are added to the site but never captured. */
export type CaptureGroup = CaptureUse | 'Other';

type Pairs = Record<CaptureUse, Record<CaptureUse, number>>;
export interface CaptureRates {
  /** Share of the trips leaving the first use that go to the second. */
  origin: Pairs;
  /** Share of the trips arriving at the first use that come from the second. */
  destination: Pairs;
}
export type CapturePeriod = Extract<TimePeriod, 'Weekday AM Peak Period' | 'Weekday PM Peak Period'>;
export type CaptureTables = Record<CapturePeriod, CaptureRates>;

/**
 * Suggests a group from an ITE land use code, only where the code clearly fits one.
 * Returns undefined for every other code, and the engineer picks the group.
 */
export function suggestCaptureGroup(code: number): CaptureUse | undefined {
  const within = (from: number, to: number): boolean => code >= from && code <= to;
  if (within(200, 252)) return 'Residential';
  if (within(310, 330)) return 'Hotel';
  if (within(444, 445)) return 'Cinema/Entertainment';
  if (within(710, 715) || within(750, 770)) return 'Office';
  if (within(810, 899)) return 'Retail';
  if (within(930, 938)) return 'Restaurant';
  return undefined;
}

/** Reads Tables 7.1 and 7.2 from the user's copy of the estimator. */
export function readCaptureTables(sheets: readonly Sheet[]): CaptureTables {
  const readSheet = (name: string, first: 'From' | 'To', second: 'From' | 'To'): [Pairs, Pairs] => {
    const sheet = sheets.find((s) => s.name === name);
    if (!sheet) throw new Error(`The estimator has no sheet called ${name}`);
    const am = {} as Pairs;
    const pm = {} as Pairs;
    const find = (label: unknown, start: string): CaptureUse | undefined =>
      CAPTURE_USES.find((use) => String(label ?? '').trim().toLowerCase() === `${start} ${use}`.toLowerCase());
    let use: CaptureUse | undefined;
    for (const row of sheet.rows) {
      const start = row.findIndex((cell) => find(cell, second) !== undefined);
      if (start === -1) continue;
      use = find(row[start - 1], first) ?? use;
      const other = find(row[start], second)!;
      const [amRate, pmRate] = [row[start + 1], row[start + 2]];
      if (!use) throw new Error(`${name}: ${String(row[start])} has no land use beside it`);
      for (const rate of [amRate, pmRate]) {
        if (typeof rate !== 'number' || rate < 0 || rate > 1) {
          throw new Error(`${name}: the rate ${first} ${use} ${second} ${other} could not be read`);
        }
      }
      (am[use] ??= {} as Pairs[CaptureUse])[other] = amRate as number;
      (pm[use] ??= {} as Pairs[CaptureUse])[other] = pmRate as number;
    }
    for (const a of CAPTURE_USES) {
      for (const b of CAPTURE_USES) {
        if (am[a]?.[b] === undefined) throw new Error(`${name}: there is no rate ${first} ${a} ${second} ${b}`);
      }
    }
    return [am, pm];
  };
  const [originAm, originPm] = readSheet('Table 7.1', 'From', 'To');
  const [destinationAm, destinationPm] = readSheet('Table 7.2', 'To', 'From');
  return {
    'Weekday AM Peak Period': { origin: originAm, destination: destinationAm },
    'Weekday PM Peak Period': { origin: originPm, destination: destinationPm },
  };
}

/** Pairs whose capture falls with walking distance, in the PM only. Every other pair ignores distance. */
const SHOPPING_WALKS: readonly (readonly [CaptureUse, CaptureUse])[] = [
  ['Office', 'Retail'],
  ['Office', 'Restaurant'],
  ['Residential', 'Retail'],
  ['Residential', 'Restaurant'],
];
const WALKS_HOME: readonly CaptureUse[] = ['Office', 'Retail', 'Restaurant', 'Cinema/Entertainment', 'Hotel'];

/**
 * The estimator's proximity adjustment for the trips from one use to another.
 * It adjusts walks to Residential only where they start, so `side` says which rate is adjusted.
 */
export function distanceFactor(from: CaptureUse, to: CaptureUse, feet: number, side: 'origin' | 'destination'): number {
  if (!(feet >= 0)) throw new Error(`${feet} is not a walking distance`);
  if (SHOPPING_WALKS.some(([a, b]) => a === from && b === to)) {
    if (feet < 190) return 1;
    if (feet < 1524) return 1.06 - 0.0003 * feet;
    if (feet < 2360) return 1.52 - 0.0006 * feet;
    return 0.1;
  }
  if (side === 'origin' && to === 'Residential' && WALKS_HOME.includes(from)) {
    if (feet < 770) return 1;
    return feet < 3760 ? 1.23 - 0.0003 * feet : 0.1;
  }
  return 1;
}

export interface CaptureSite {
  /** Vehicle trips of each use before anything is taken off. */
  trips: Partial<Record<CaptureUse, InOut>>;
  /** People in each vehicle, for every use with trips. */
  occupancy: Partial<Record<CaptureUse, InOut>>;
  /** Walking distance in feet from the first use to the second. A pair left out has no adjustment. */
  walkingFeet?: Partial<Record<CaptureUse, Partial<Record<CaptureUse, number>>>>;
}

/**
 * Internal capture share of each use, as in Table 6 of the NCHRP 684 estimator.
 * A share is 0 when the use has no trips that way.
 */
export function internalCapture(site: CaptureSite, period: CapturePeriod, tables: CaptureTables): Record<CaptureUse, InOut> {
  const rates = tables[period];
  const persons = CAPTURE_USES.map((use) => {
    const trips = site.trips[use] ?? { in: 0, out: 0 };
    if (![trips.in, trips.out].every((v) => Number.isFinite(v) && v >= 0)) throw new Error(`${use} has unreadable trips`);
    if (trips.in + trips.out === 0) return { in: 0, out: 0 };
    const people = site.occupancy[use];
    if (!people) throw new Error(`Enter the vehicle occupancy for ${use}`);
    if (!(people.in >= 1 && people.out >= 1)) throw new Error(`The vehicle occupancy for ${use} must be 1 or more`);
    return { in: round(trips.in * people.in), out: round(trips.out * people.out) };
  });

  // A pair of uses exchanges the smaller of what the first sends and what the second attracts.
  let flows = CAPTURE_USES.map((from, i) =>
    CAPTURE_USES.map((to, j) => {
      const feet = site.walkingFeet?.[from]?.[to];
      const near = (side: 'origin' | 'destination'): number =>
        period === 'Weekday PM Peak Period' && feet !== undefined ? distanceFactor(from, to, feet, side) : 1;
      return Math.min(
        persons[i]!.out * rates.origin[from][to] * near('origin'),
        persons[j]!.in * rates.destination[to][from] * near('destination'),
      );
    }),
  );

  // A use cannot exchange more trips than it has less one. The estimator scales down the
  // use that is furthest over, and does this five times.
  const limit = (trips: number): number => Math.max(trips - 1, 0);
  for (let pass = 0; pass < 5; pass++) {
    const lines = [
      ...persons.map((p, i) => ({ row: i, column: -1, sum: flows[i]!.reduce((a, b) => a + b, 0), limit: limit(p.out) })),
      ...persons.map((p, j) => ({ row: -1, column: j, sum: flows.reduce((a, f) => a + f[j]!, 0), limit: limit(p.in) })),
    ];
    const worst = lines.reduce((a, b) => (b.sum - b.limit > a.sum - a.limit ? b : a));
    if (worst.sum <= worst.limit) break;
    const scale = worst.limit / worst.sum;
    flows = flows.map((f, i) => f.map((v, j) => (i === worst.row || j === worst.column ? v * scale : v)));
  }

  const whole = flows.map((f) => f.map((v) => round(v)));
  const share = (captured: number, total: number): number => (total > 0 ? captured / total : 0);
  return Object.fromEntries(
    CAPTURE_USES.map((use, i) => [
      use,
      {
        in: share(whole.reduce((a, f) => a + f[i]!, 0), persons[i]!.in),
        out: share(whole[i]!.reduce((a, b) => a + b, 0), persons[i]!.out),
      },
    ]),
  ) as Record<CaptureUse, InOut>;
}
