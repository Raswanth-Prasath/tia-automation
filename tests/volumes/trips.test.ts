import { describe, expect, it } from 'vitest';
import { reduceTrips, type TripInput } from '../../src/volumes/trips.ts';

const trips: TripInput = {
  in: 200,
  out: 160,
  internal: { in: 0.25, out: 0.25 },
  passBy: 0.2,
  order: 'internal first',
  alreadyRemoved: { internal: false, passBy: false },
};

const check = (changes: Partial<TripInput>, inbound: number, outbound: number, cars: number): void => {
  const result = reduceTrips({ ...trips, ...changes });
  expect(result.newTrips.in).toBeCloseTo(inbound, 9);
  expect(result.newTrips.out).toBeCloseTo(outbound, 9);
  expect(result.passByCars).toBeCloseTo(cars, 9);
};

describe('reduceTrips', () => {
  it('takes internal capture first, then pass-by', () => check({}, 123, 93, 27));

  it('can take both off the total', () => check({ order: 'both off total' }, 114, 84, 36));

  it('gives the same answer whatever the source already took off', () => {
    const removed = (internal: boolean, passBy: boolean) => ({ alreadyRemoved: { internal, passBy } });
    check({ in: 150, out: 120, ...removed(true, false) }, 123, 93, 27);
    check({ in: 164, out: 124, ...removed(false, true) }, 123, 93, 27);
    check({ in: 123, out: 93, ...removed(true, true) }, 123, 93, 27);
    const both = { order: 'both off total' as const };
    check({ in: 150, out: 120, ...both, ...removed(true, false) }, 114, 84, 36);
    check({ in: 164, out: 124, ...both, ...removed(false, true) }, 114, 84, 36);
    check({ in: 114, out: 84, ...both, ...removed(true, true) }, 114, 84, 36);
  });

  it('takes the same number of pass-by cars off each direction, so the driveway keeps its trips', () => {
    check({ in: 200, out: 100, internal: { in: 0, out: 0 }, passBy: 0.4 }, 140, 40, 60);
    check({ in: 100, out: 200, internal: { in: 0.2, out: 0.1 }, passBy: 0.5 }, 15, 115, 65);
    expect(() => reduceTrips({ ...trips, in: 200, out: 20, internal: { in: 0, out: 0 }, passBy: 0.4 })).toThrow('There are 44 pass-by cars but only 20 external trips one way');
  });

  it('allows a different internal capture for in and out', () =>
    check({ internal: { in: 0.1, out: 0.2 }, passBy: 0 }, 180, 128, 0));

  it('takes a typed number of pass-by cars off each direction', () => {
    const cars = { passBy: { cars: 30 } };
    check({ ...cars, internal: { in: 0, out: 0 } }, 170, 130, 30);
    check(cars, 120, 90, 30);
    check({ ...cars, in: 150, out: 120, alreadyRemoved: { internal: true, passBy: false } }, 120, 90, 30);
    check({ ...cars, in: 170, out: 130, alreadyRemoved: { internal: false, passBy: true } }, 120, 90, 30);
    check({ ...cars, in: 120, out: 90, alreadyRemoved: { internal: true, passBy: true } }, 120, 90, 30);
    expect(() => reduceTrips({ ...trips, passBy: { cars: 121 } })).toThrow('only 120 external trips');
    expect(() => reduceTrips({ ...trips, passBy: { cars: -1 } })).toThrow('not a number of pass-by cars');
  });

  it('refuses shares typed as whole percentages, and shares that leave no trips', () => {
    expect(() => reduceTrips({ ...trips, passBy: 20 })).toThrow('not a share');
    expect(() =>
      reduceTrips({ ...trips, order: 'both off total', internal: { in: 0.8, out: 0.8 } }),
    ).toThrow('take away every trip');
  });
});
