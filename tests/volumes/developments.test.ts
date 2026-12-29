import { describe, expect, it } from 'vitest';
import {
  type AutomaticShares,
  type Development,
  developmentVolumes,
  type LandUse,
  type LandUseTrips,
  type Phase,
  shareToAdd,
  type TripShares,
} from '../../src/volumes/developments.ts';
import {
  type Distribution,
  distributionProblems,
  movementShares,
  type Route,
  type RouteKind,
} from '../../src/volumes/distribution.ts';
import { readCaptureTables } from '../../src/volumes/internalCapture.ts';
import { captureSheets } from './captureSheets.ts';

const at = (text: string) => {
  const [intersection, movement] = text.split(' ') as [string, string];
  return { intersection, movement };
};
const route = (kind: RouteKind, share: number, movements: string, leaves = ''): Route => ({
  id: `${kind} ${movements}`,
  kind,
  share,
  movements: movements ? movements.split(', ').map(at) : [],
  ...(leaves ? { leaves: leaves.split(', ').map(at) } : {}),
});
const typed = (inbound: number, out: number, changes: Partial<TripShares> = {}): LandUseTrips => ({
  in: inbound,
  out,
  internal: { in: 0, out: 0 },
  passBy: 0,
  order: 'internal first',
  alreadyRemoved: { internal: false, passBy: false },
  ...changes,
});

/** Driveway D is east of a road, and intersection 1 is south of it. */
const homes: Distribution = {
  id: 'homes',
  routes: [
    route('in', 0.3, '1 NBT, D NBR'),
    route('in', 0.7, 'D SBL'),
    route('out', 0.4, 'D WBL, 1 SBT'),
    route('out', 0.6, 'D WBR'),
  ],
};
const hotel: Distribution = {
  id: 'hotel',
  routes: [
    route('in', 0.1, '1 NBT, D NBR'),
    route('in', 0.9, 'D SBL'),
    route('out', 1, 'D WBR'),
    route('passBy', 0.5, 'D NBR, D WBR', 'D NBT'),
    route('passBy', 0.5, 'D SBL, D WBL', 'D SBT'),
  ],
};
const use = (id: string, distribution: string, trips: LandUseTrips, changes?: LandUse['changes']): LandUse => ({
  id,
  distribution,
  trips: { AM: trips },
  ...(changes ? { changes } : {}),
});
const phase = (openingYear: number, landUses: LandUse[] = [], changes: Partial<Phase> = {}): Phase => ({
  id: `opens ${openingYear}`,
  openingYear,
  landUses,
  ...changes,
});
const run = (phases: Phase[], studyYear: number) => {
  const site: Development = { id: 'site', phases };
  return developmentVolumes([site], [homes, hotel], 'AM', { studyYear, countYear: 2026 });
};

describe('distributions', () => {
  it('adds the share of every route that uses a movement', () => {
    const shares = movementShares({
      id: 'x',
      routes: [route('in', 0.15, '1 EBR'), route('in', 0.05, '1 EBR'), route('in', 0.02, '1 EBR')],
    });
    expect(shares.in['1']!.EBR).toBeCloseTo(0.22, 12);
  });

  it('checks that in, out and pass-by each add up to 100%', () => {
    expect(distributionProblems(homes)).toEqual([]);
    expect(distributionProblems(hotel)).toEqual([]);
    expect(distributionProblems({ id: 'x', routes: [route('in', 0.35, '1 EBR'), route('in', 0.3, '')] })).toEqual([
      'The in routes add up to 65%, not 100%',
      'The out routes add up to 0%, not 100%',
    ]);
  });
});

describe('pass-by routes', () => {
  it('asks which through movement the cars come off', () => {
    const routes = [...homes.routes, route('passBy', 1, 'D NBR, D WBR')];
    expect(distributionProblems({ id: 'x', routes })).toEqual([
      'Route passBy D NBR, D WBR needs the through movement that its pass-by cars no longer make',
    ]);
  });
});

describe('developmentVolumes', () => {
  it('adds land uses that have different distributions', () => {
    const volumes = run([phase(2028, [use('homes', 'homes', typed(60, 0)), use('hotel', 'hotel', typed(40, 0))])], 2028);
    expect(volumes['1']!.NBT).toBe(22);
    expect(volumes.D).toMatchObject({ NBR: 22, SBL: 78 });
  });

  it('rounds once, after adding every land use', () => {
    // 1.4 + 1.4 = 2.8, not 1 + 1
    const small = typed(14, 0);
    const volumes = run([phase(2028, [use('a', 'hotel', small), use('b', 'hotel', small)])], 2028);
    expect(volumes['1']!.NBT).toBe(3);
  });

  it('adds pass-by turns and takes the cars off the through movement', () => {
    const volumes = run([phase(2028, [use('hotel', 'hotel', typed(100, 100, { passBy: 0.2 }))])], 2028);
    // 20 pass-by cars, 10 from each direction. New trips are 80 in and 80 out.
    expect(volumes.D).toEqual({ NBR: 18, SBL: 82, WBR: 90, WBL: 10, NBT: -10, SBT: -10 });
  });

  it('adds phases as they open', () => {
    const phases = [
      phase(2028, [use('homes', 'homes', typed(120, 0))]),
      phase(2032, [use('shops', 'homes', typed(50, 0)), use('offices', 'homes', typed(30, 0))]),
    ];
    const totalIn = (year: number) => {
      const d = run(phases, year).D;
      return (d?.NBR ?? 0) + (d?.SBL ?? 0);
    };
    expect([2027, 2028, 2031, 2032, 2048].map(totalIn)).toEqual([0, 120, 120, 200, 200]);
  });

  it('can change routes and internal capture from a later year', () => {
    const changing = use('homes', 'homes', typed(100, 0), [
      { fromYear: 2032, distribution: 'hotel', internal: { in: 0.1, out: 0.1 } },
      { fromYear: 2032, period: 'PM', distribution: 'homes' },
    ]);
    expect(run([phase(2028, [changing])], 2031)['1']!.NBT).toBe(30);
    expect(run([phase(2028, [changing])], 2032)['1']!.NBT).toBe(9);
  });

  it('stops on missing trips, an unfinished distribution, or pass-by without routes', () => {
    const bad = { ...use('homes', 'homes', typed(1, 1)), trips: {} };
    expect(() => run([phase(2028, [bad])], 2028)).toThrow('no trips for AM');
    expect(() => run([phase(2028, [use('a', 'other', typed(1, 1))])], 2028)).toThrow('does not exist: other');
    expect(() => run([phase(2028, [use('a', 'homes', typed(9, 9, { passBy: 0.2 }))])], 2028)).toThrow(
      'no pass-by routes',
    );
  });
});

describe('automatic shares', () => {
  const automatic: AutomaticShares = {
    timePeriod: 'Weekday AM Peak Period',
    passBy: {
      problems: [],
      rates: [{ code: 901, landUse: 'Made-up Shop', period: 'Weekday AM Peak Period', share: 0.2, sites: 3 }],
    },
    capture: readCaptureTables(captureSheets({ 'Residential Retail': [0.5, 0.25] })),
  };
  const one = { in: 1, out: 1 };
  const both = { internal: 'automatic', passBy: 'automatic' } as const;
  const shop = (trips: LandUseTrips): LandUse => ({ ...use('shop', 'hotel', trips), code: 901, captureGroup: 'Retail' });
  const flats: LandUse = {
    ...use('flats', 'homes', typed(0, 100, { internal: 'automatic' })),
    captureGroup: 'Residential',
  };
  const site = (phases: Phase[]): Development => ({
    id: 'site',
    phases,
    capture: { AM: { occupancy: { Retail: one, Residential: one } } },
  });
  const volumes = (development: Development, studyYear: number, tables = automatic) =>
    developmentVolumes([development], [homes, hotel], 'AM', { studyYear, countYear: 2026 }, tables);

  it('takes both shares from the tables, internal capture first', () => {
    // 25 of the shop's 100 trips in come from the flats. Pass-by is 20% of the 75 + 25 left, in and out together.
    const d = volumes(site([phase(2028, [shop(typed(100, 25, both)), flats])]), 2028).D!;
    expect(d.NBT).toBe(-5); // 100 x 0.2 / 2 = 10 cars, half from each direction
    expect([d.NBR, d.SBL]).toEqual([12, 64]); // 65 new trips in x 0.1 and x 0.9, and 5 cars each: 11.5 and 63.5
  });

  it('captures more when a later phase opens', () => {
    const phases = [phase(2028, [shop(typed(100, 0, { internal: 'automatic' }))]), phase(2032, [flats])];
    expect(volumes(site(phases), 2028)['1']!.NBT).toBe(10);
    expect(volumes(site(phases), 2032)['1']!.NBT).toBe(8); // 7.5
  });

  it('uses a typed value instead of the table', () => {
    const d = volumes(site([phase(2028, [shop(typed(100, 100, { passBy: 0.4 }))])]), 2028).D!;
    expect(d.NBT).toBe(-20);
  });

  it('generates trips from the code and size', () => {
    const trips = {
      problems: [],
      dataSets: [
        {
          code: 901,
          landUse: 'Made-up Shop',
          setting: 'Rural',
          subcategory: 'All Sites',
          unit: '1000 Sq. Ft. GLA',
          periodCode: 'TASIDE',
          period: 'AM',
          studies: 9,
          averageRate: 4,
          entering: 0.5,
          sizes: { from: 1, to: 99 },
        },
      ],
    };
    const { in: _in, out: _out, ...shares } = typed(0, 0, { internal: 'automatic' }) as TripShares & { in: number; out: number };
    const generate = { setting: 'Rural', subcategory: 'All Sites', periodCode: 'TASIDE', lowestR2: 0.75, enoughStudies: 20 };
    const generated = { ...shop({ ...shares, generate }), size: { amount: 52, unit: '1000 Sq. Ft. GLA' } };
    // 208 trips, so 104 in. A quarter of those, 26, come from the flats.
    const d = volumes(site([phase(2028, [generated, flats])]), 2028, { ...automatic, trips }).D!;
    expect(d.NBR! + d.SBL!).toBe(78);
    const { size: _size, ...noSize } = generated;
    expect(() => volumes(site([phase(2028, [noSize])]), 2028, { ...automatic, trips })).toThrow('code and a size');
  });

  it('works for any period name, and asks for shares when no table period matches', () => {
    const { timePeriod: _, ...unmatched } = automatic;
    const school = (trips: LandUseTrips) =>
      developmentVolumes(
        [site([phase(2028, [{ ...shop(trips), trips: { 'School PM': trips } }])])],
        [homes, hotel],
        'School PM',
        { studyYear: 2028, countYear: 2026 },
        unmatched,
      );
    expect(school(typed(100, 0)).D!.SBL).toBe(90);
    expect(() => school(typed(9, 9, { passBy: 'automatic' }))).toThrow('Type a pass-by %');
    expect(() => school(typed(9, 9, { internal: 'automatic' }))).toThrow('no rates for this period. Type an internal');
  });

  it('stops and says what to type when the tables cannot give a share', () => {
    const noCode = { ...shop(typed(9, 9, both)), code: 902 };
    expect(() => volumes(site([phase(2028, [noCode])]), 2028)).toThrow('no pass-by rate for land use 902. Type');
    const midday: AutomaticShares = { ...automatic, timePeriod: 'Weekday Midday' };
    const shopOnly = site([phase(2028, [shop(typed(9, 9, { internal: 'automatic' }))])]);
    expect(() => volumes(shopOnly, 2028, midday)).toThrow('no rates for Weekday Midday');
    const removed = typed(9, 9, { internal: 'automatic', alreadyRemoved: { internal: true, passBy: false } });
    expect(() => volumes(site([phase(2028, [shop(removed)])]), 2028)).toThrow('before anything was taken off');
    const { captureGroup: _, ...noGroup } = flats;
    expect(() => volumes(site([phase(2028, [noGroup])]), 2028)).toThrow('Pick an internal capture group');
  });
});

describe('shareToAdd', () => {
  const choice = { studyYear: 2030, countYear: 2026 };

  it('leaves out a phase that is already in the counts', () => {
    expect(shareToAdd(phase(2025), choice)).toBe(0);
    expect(shareToAdd(phase(2025, [], { alreadyCounted: 0.5 }), choice)).toBe(0.5);
  });

  it('asks when a phase opened in the count year', () => {
    expect(() => shareToAdd(phase(2026), choice)).toThrow('Say how much of it was already open');
    expect(shareToAdd(phase(2026, [], { alreadyCounted: 0 }), choice)).toBe(1);
  });

  it('stops for a counted share on a phase that opens after the counts', () => {
    expect(shareToAdd(phase(2028, [], { alreadyCounted: 0 }), choice)).toBe(1);
    expect(() => shareToAdd(phase(2028, [], { alreadyCounted: 0.5 }), choice)).toThrow(
      'opens in 2028, after the counts in 2026, so its counted share cannot be 50%',
    );
  });

  it('lets the engineer add a phase early or leave it out', () => {
    expect(shareToAdd(phase(2035), { ...choice, include: ['opens 2035'] })).toBe(1);
    expect(shareToAdd(phase(2028), { ...choice, leaveOut: ['opens 2028'] })).toBe(0);
  });
});
