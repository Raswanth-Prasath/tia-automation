/** Shares are written as 0.25 for 25%. */
export interface InOut {
  in: number;
  out: number;
}

/** The trips of one land use in one period, as typed from the source. */
export interface TripInput extends InOut {
  /** Internal capture share, which can differ for in and out. */
  internal: InOut;
  /** A share of the external trips, or the number of cars turning in, which also turn back out. */
  passBy: number | { cars: number };
  /**
   * 'internal first' applies pass-by to the trips left after internal capture.
   * 'both off total' takes both shares off the total trips.
   */
  order: 'internal first' | 'both off total';
  /** What the source already took off, so it is not taken off twice. */
  alreadyRemoved: { internal: boolean; passBy: boolean };
}

export interface ReducedTrips {
  /** Trips that are new to the road, not rounded. */
  newTrips: InOut;
  /** Cars already on the road that turn in, and turn back out. Not rounded. */
  passByCars: number;
}

/**
 * Steps 8 and 9: internal capture and pass-by. Every pass-by car turns in and back out, so the same number
 * comes off each direction. Typed as a share, that is half of the share of the trips in and out together.
 */
export function reduceTrips(trips: TripInput): ReducedTrips {
  const { internal, passBy, order, alreadyRemoved } = trips;
  for (const value of [trips.in, trips.out]) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${value} is not a number of trips`);
  }
  if (typeof passBy === 'object') return takeCarsOff(trips, passBy.cars);
  for (const share of [internal.in, internal.out, passBy]) {
    if (!(share >= 0 && share < 1)) throw new Error(`${share} is not a share between 0 and 1`);
  }
  const kept = { in: 1 - internal.in, out: 1 - internal.out };
  const half = passBy / 2;
  /** The cars that a source took off, from the trips it left. */
  const takenOff = (left: InOut) => (half * (left.in + left.out)) / (1 - passBy);
  const typed: InOut = { in: trips.in, out: trips.out };

  if (order === 'both off total') {
    if (Math.min(kept.in, kept.out) - passBy <= 0) throw new Error('Internal capture and pass-by take away every trip');
    if (alreadyRemoved.internal && alreadyRemoved.passBy) {
      // The totals are (typed + cars) / kept, and the cars are a share of those totals.
      return { newTrips: typed, passByCars: (half * (typed.in / kept.in + typed.out / kept.out)) / (1 - half * (1 / kept.in + 1 / kept.out)) };
    }
    const back = alreadyRemoved.passBy ? takenOff(typed) : 0;
    const total = alreadyRemoved.internal ? { in: typed.in / kept.in, out: typed.out / kept.out } : { in: typed.in + back, out: typed.out + back };
    return takeCarsOff({ ...trips, ...total, alreadyRemoved: { internal: false, passBy: false } }, half * (total.in + total.out));
  }
  if (alreadyRemoved.internal && alreadyRemoved.passBy) return { newTrips: typed, passByCars: takenOff(typed) };
  const back = alreadyRemoved.passBy ? takenOff(typed) : 0;
  const external = alreadyRemoved.internal ? typed : { in: (typed.in + back) * kept.in, out: (typed.out + back) * kept.out };
  return takeCarsOff({ ...trips, ...external, alreadyRemoved: { internal: true, passBy: false } }, half * (external.in + external.out));
}

/** Internal capture first, then a number of pass-by cars off each direction. */
function takeCarsOff({ internal, alreadyRemoved, ...typed }: TripInput, cars: number): ReducedTrips {
  if (!Number.isFinite(cars) || cars < 0) throw new Error(`${cars} is not a number of pass-by cars`);
  for (const share of [internal.in, internal.out]) {
    if (!(share >= 0 && share < 1)) throw new Error(`${share} is not a share between 0 and 1`);
  }
  const oneWay = (trips: number, internalShare: number): number => {
    if (alreadyRemoved.internal && alreadyRemoved.passBy) return trips;
    const external = alreadyRemoved.internal
      ? trips
      : (alreadyRemoved.passBy ? trips + cars : trips) * (1 - internalShare);
    if (cars > external) throw new Error(`There are ${+cars.toFixed(2)} pass-by cars but only ${+external.toFixed(2)} external trips one way`);
    return external - cars;
  };
  return { newTrips: { in: oneWay(typed.in, internal.in), out: oneWay(typed.out, internal.out) }, passByCars: cars };
}
