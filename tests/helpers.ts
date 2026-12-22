import type { IntersectionCount, Interval } from '../src/counts/counts.ts';
import type { Movement, Turn } from '../src/model/movement.ts';

/** Made-up four-leg intersection. Movement ids read "from leg > to leg". */
const LEFT: Record<string, string> = { S: 'W', N: 'E', W: 'N', E: 'S' };
const THROUGH: Record<string, string> = { S: 'N', N: 'S', W: 'E', E: 'W' };
const RIGHT: Record<string, string> = { S: 'E', N: 'W', W: 'S', E: 'N' };

export const movement = (from: string, to: string): Movement => {
  const turn: Turn =
    from === to ? 'uturn' : LEFT[from] === to ? 'left' : THROUGH[from] === to ? 'through' : 'right';
  if (turn === 'right' && RIGHT[from] !== to) throw new Error(`Unknown movement ${from} to ${to}`);
  return { id: `${from}>${to}`, from, to, turn };
};

export const interval = (
  start: number,
  vehicles: Interval['vehicles'],
  trucks: Interval['trucks'] = null,
  pedestrians: Interval['pedestrians'] = null,
): Interval => ({ start, vehicles, trucks, pedestrians });

/** An intersection with one movement, counted from `start` every 15 minutes. */
export const oneMovement = (
  intersection: string,
  start: number,
  values: (number | null)[],
): IntersectionCount => ({
  intersection,
  movements: [movement('S', 'N')],
  intervals: values.map((v, i) => interval(start + 15 * i, { 'S>N': v })),
});
