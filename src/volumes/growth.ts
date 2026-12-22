import { round } from './rounding.ts';

/** One period of years with its own rate. A rate of 2% is 0.02. */
export interface GrowthPeriod {
  from: number;
  to: number;
  rate: number;
  method: 'compounded' | 'linear';
}

/**
 * Step 6. The growth factor from the first year to the last.
 * One period is the usual case. With more, their factors are multiplied.
 */
export function growthFactor(periods: GrowthPeriod[]): number {
  if (periods.length === 0) throw new Error('Growth needs at least one period');
  let factor = 1;
  periods.forEach((period, i) => {
    const { from, to, rate, method } = period;
    if (!Number.isInteger(from) || !Number.isInteger(to) || to < from) {
      throw new Error(`Growth cannot run from ${from} to ${to}`);
    }
    if (!(rate > -1 && rate < 1)) throw new Error(`A growth rate of ${rate} is not a share such as 0.02`);
    const previous = periods[i - 1];
    if (previous && previous.to !== from) {
      throw new Error(`Growth stops in ${previous.to} but starts again in ${from}`);
    }
    const years = to - from;
    const step = method === 'compounded' ? (1 + rate) ** years : 1 + rate * years;
    if (step < 0) throw new Error(`Growth from ${from} to ${to} makes the volumes negative`);
    factor *= step;
  });
  return factor;
}

/** Step 7. Existing volume × factor, rounded to whole vehicles. */
export function grownVolumes(
  existing: Record<string, number>,
  factor: number,
): Record<string, number> {
  return Object.fromEntries(Object.entries(existing).map(([id, v]) => [id, round(v * factor)]));
}

/** Pairs of years where the later year has the lower factor, so their rates may not fit together. */
export function fallingGrowth(plans: { year: number; factor: number }[]): [number, number][] {
  const sorted = [...plans].sort((a, b) => a.year - b.year);
  return sorted.flatMap((plan, i) => {
    const next = sorted[i + 1];
    return next && next.factor < plan.factor ? [[plan.year, next.year] as [number, number]] : [];
  });
}
