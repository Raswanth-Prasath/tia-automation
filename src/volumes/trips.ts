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

/** Steps 8 and 9: internal capture and pass-by. */
export function reduceTrips(trips: TripInput): ReducedTrips {
  const { internal, passBy, order, alreadyRemoved } = trips;
  for (const value of [trips.in, trips.out]) {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${value} is not a number of trips`);
  }
  const typedCars = typeof passBy === 'object';
  for (const share of [internal.in, internal.out, ...(typedCars ? [] : [passBy])]) {
    if (!(share >= 0 && share < 1)) throw new Error(`${share} is not a share between 0 and 1`);
  }
  if (typedCars) return takeCarsOff(trips, passBy.cars);

  const oneWay = (typed: number, internalShare: number): { fresh: number; passing: number } => {
    if (order === 'internal first') {
      const beforePassBy = alreadyRemoved.passBy ? typed / (1 - passBy) : typed;
      const external = alreadyRemoved.internal ? beforePassBy : beforePassBy * (1 - internalShare);
      return { fresh: external * (1 - passBy), passing: external * passBy };
    }
    const kept = 1 - internalShare - passBy;
    if (kept <= 0) throw new Error('Internal capture and pass-by take away every trip');
    const removed = (alreadyRemoved.internal ? internalShare : 0) + (alreadyRemoved.passBy ? passBy : 0);
    const total = typed / (1 - removed);
    return { fresh: total * kept, passing: total * passBy };
  };

  const inbound = oneWay(trips.in, internal.in);
  const outbound = oneWay(trips.out, internal.out);
  return {
    newTrips: { in: inbound.fresh, out: outbound.fresh },
    passByCars: (inbound.passing + outbound.passing) / 2,
  };
}

/** Internal capture first, then a typed number of pass-by cars off each direction. */
function takeCarsOff({ internal, alreadyRemoved, ...typed }: TripInput, cars: number): ReducedTrips {
  if (!Number.isFinite(cars) || cars < 0) throw new Error(`${cars} is not a number of pass-by cars`);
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
