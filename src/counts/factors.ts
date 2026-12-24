import {
  type Counted,
  type IntersectionCount,
  type Interval,
  peakHourFactor,
  quarterTotals,
  requireHour,
} from './counts.ts';
import type { Movement } from '../model/movement.ts';
import { round } from '../volumes/rounding.ts';

export interface FactorSettings {
  /** Below this hourly volume, PHF and truck % come from a larger group. */
  cutoff: number;
  /** Truck % for an approach with no vehicles. */
  defaultTruckPercent: number;
  phfMethod: 'approach' | 'intersection';
  /** Truck % typed by the engineer, by movement id. It always wins. */
  enteredTruckPercent?: Record<string, number>;
}

/** The rule that gave a value, so the engineer can trace it. */
export type PhfRule = 'entered' | 'approach' | 'intersection' | 'default' | 'no vehicles';
export type TruckRule = 'entered' | 'movement' | 'approach' | 'default' | 'missing';

export interface MovementFactors {
  /** The movement, and the U-turn that is counted with it when there is one. */
  movements: string[];
  phf: number | null;
  phfRule: PhfRule;
  truckPercent: number | null;
  truckRule: TruckRule;
  /** Null when pedestrians were not counted. */
  pedestrians: number | null;
}

/** A U-turn joins the left turn of its approach, as it does in Synchro. */
function groupMovements(movements: Movement[]): Movement[][] {
  const groups = movements.filter((m) => m.turn !== 'uturn').map((m) => [m]);
  for (const uturn of movements.filter((m) => m.turn === 'uturn')) {
    const lefts = groups.filter((g) => g[0]!.from === uturn.from && g[0]!.turn === 'left');
    if (lefts.length > 1) throw new Error(`${uturn.id} could join more than one left turn`);
    if (lefts[0]) lefts[0].push(uturn);
    else groups.push([uturn]);
  }
  return groups;
}

const ids = (movements: Movement[]): string[] => movements.map((m) => m.id);
const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

function hourTrucks(rows: Interval[], movementIds: string[]): Counted {
  let total = 0;
  for (const row of rows) {
    for (const id of movementIds) {
      const value = row.trucks?.[id];
      if (value === null || value === undefined) return null;
      if (value > row.vehicles[id]!) throw new Error(`${id} has more trucks than vehicles`);
      total += value;
    }
  }
  return total;
}

/** Step 5. Turns meet the pedestrians crossing the leg they exit onto. Through movements meet none. */
function conflictingPedestrians(rows: Interval[], movement: Movement): Counted {
  if (movement.turn === 'through') return 0;
  let total = 0;
  for (const row of rows) {
    const value = row.pedestrians?.[movement.to];
    if (value === null || value === undefined) return null;
    total += value;
  }
  return total;
}

/** Steps 3 to 5 for every movement of one intersection in its peak hour. */
export function peakHourFactors(
  count: IntersectionCount,
  start: number,
  settings: FactorSettings,
): MovementFactors[] {
  const rows = requireHour(count, start);
  const intersectionPhf = peakHourFactor(quarterTotals(rows, ids(count.movements)));

  return groupMovements(count.movements).map((group) => {
    const approach = ids(count.movements.filter((m) => m.from === group[0]!.from));
    const approachQuarters = quarterTotals(rows, approach);
    const approachVolume = sum(approachQuarters);
    const volume = sum(quarterTotals(rows, ids(group)));

    const useApproach = settings.phfMethod === 'approach' && approachVolume >= settings.cutoff;
    const phf = useApproach ? peakHourFactor(approachQuarters) : intersectionPhf;

    const truckPercent = (): [number | null, TruckRule] => {
      const entered = settings.enteredTruckPercent?.[group[0]!.id];
      if (entered !== undefined) return [entered, 'entered'];
      const useMovement = volume > 0 && volume >= settings.cutoff;
      const trucks = hourTrucks(rows, useMovement ? ids(group) : approach);
      if (trucks === null) return [null, 'missing'];
      if (useMovement) return [round((100 * trucks) / volume), 'movement'];
      if (approachVolume > 0) return [round((100 * trucks) / approachVolume), 'approach'];
      return [settings.defaultTruckPercent, 'default'];
    };
    const [percent, truckRule] = truckPercent();

    return {
      movements: ids(group),
      phf,
      phfRule: phf === null ? 'no vehicles' : useApproach ? 'approach' : 'intersection',
      truckPercent: percent,
      truckRule,
      pedestrians: conflictingPedestrians(rows, group[0]!),
    };
  });
}

/** PHF and truck % for an intersection with no count, such as a new driveway. */
export interface UncountedSettings {
  phf: number;
  truckPercent: number;
  /** Typed by the engineer, by movement id. They always win. */
  enteredPhf?: Record<string, number>;
  enteredTruckPercent?: Record<string, number>;
}

/** Starting values that the engineer can change. */
export const UNCOUNTED_DEFAULTS: Readonly<UncountedSettings> = { phf: 0.92, truckPercent: 2 };

/** Steps 3 to 5 where there is no count. Pedestrians stay null, because nobody counted them. */
export function uncountedFactors(
  movements: Movement[],
  settings: UncountedSettings = UNCOUNTED_DEFAULTS,
): MovementFactors[] {
  return groupMovements(movements).map((group) => {
    const id = group[0]!.id;
    const phf = settings.enteredPhf?.[id];
    const truckPercent = settings.enteredTruckPercent?.[id];
    return {
      movements: ids(group),
      phf: phf ?? settings.phf,
      phfRule: phf === undefined ? 'default' : 'entered',
      truckPercent: truckPercent ?? settings.truckPercent,
      truckRule: truckPercent === undefined ? 'default' : 'entered',
      pedestrians: null,
    };
  });
}
