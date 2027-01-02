import type { Direction, Turn } from '../synchro/network.ts';
import type { Point } from './NetworkMap.tsx';

export const Signal = ({ x, y }: Point) => (
  <g transform={`translate(${x} ${y})`}>
    <rect x="-5" y="-13" width="10" height="26" rx="2" fill="var(--ink)" />
    <circle cy="-8" r="3" fill="var(--signal-red)" /><circle r="3" fill="var(--signal-yellow)" /><circle cy="8" r="3" fill="var(--signal-green)" />
  </g>
);
export const Stop = ({ x, y }: Point) => (
  <g transform={`translate(${x} ${y})`}>
    <path d="M-4 -9.5H4L9.5 -4V4L4 9.5H-4L-9.5 4V-4Z" fill="var(--stop-sign)" />
    <text y="2.5" textAnchor="middle" fontSize="var(--text-stop-sign)" fontWeight="700" fill="var(--page)">STOP</text>
  </g>
);

/** For a car going to the right of the drawing. The left turn points up, as seen by the driver. */
export const ARROWS: Record<Turn, string> = {
  through: 'M-8 0H8M3 -4L8 0L3 4',
  left: 'M-7 5H3V-6M-1 -2L3 -7L7 -2',
  right: 'M-7 -5H3V6M-1 2L3 7L7 2',
  uturn: 'M-6 5H5V-4H-6M-2 -8L-6 -4L-2 0',
};
export const ARROW = { fill: 'none', stroke: 'var(--blue)', strokeWidth: 1.8 } as const;
/** Turns the arrow to the direction of travel. */
export const ANGLE: Record<Direction, number> = { EB: 0, SE: 45, SB: 90, SW: 135, WB: 180, NW: 225, NB: 270, NE: 315 };
