import { CAPTURE_USES, type CaptureUse } from '../../src/volumes/internalCapture.ts';
import type { Sheet } from '../../src/volumes/passByTable.ts';

/** Laid out like the estimator's Tables 7.1 and 7.2, with made-up rates. */
export const captureSheets = (rates: Record<string, [origin: number, destination: number]>): Sheet[] => {
  const rows = (first: string, second: string, rate: (a: CaptureUse, b: CaptureUse) => number) =>
    CAPTURE_USES.flatMap((a) =>
      CAPTURE_USES.map((b, i) => [
        null,
        i === 0 ? `${first} ${a.toUpperCase()}` : null,
        `${second} ${b}`,
        rate(a, b),
        rate(a, b),
      ]),
    );
  return [
    { name: 'Table 7.1', rows: rows('From', 'To', (a, b) => rates[`${a} ${b}`]?.[0] ?? 0) },
    { name: 'Table 7.2', rows: rows('To', 'From', (a, b) => rates[`${b} ${a}`]?.[1] ?? 0) },
  ];
};
