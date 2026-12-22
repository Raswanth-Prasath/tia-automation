import { describe, expect, it } from 'vitest';
import {
  CAPTURE_USES,
  distanceFactor,
  internalCapture,
  readCaptureTables,
  suggestCaptureGroup,
} from '../../src/volumes/internalCapture.ts';
import type { Sheet } from '../../src/volumes/passByTable.ts';
import { captureSheets } from './captureSheets.ts';

const AM = 'Weekday AM Peak Period';
const PM = 'Weekday PM Peak Period';
const one = { in: 1, out: 1 };
const all = Object.fromEntries(CAPTURE_USES.map((use) => [use, one]));

describe('internalCapture', () => {
  const tables = readCaptureTables(captureSheets({ 'Office Retail': [0.2, 0.5], 'Retail Office': [0.4, 0.1] }));

  it('uses the smaller of what one use sends and what the other attracts', () => {
    const trips = { Office: { in: 100, out: 50 }, Retail: { in: 40, out: 60 } };
    const result = internalCapture({ trips, occupancy: all }, AM, tables);
    // Office to retail: 10 of 50 out, against 20 of 40 in. Retail to office: 24 of 60, against 10 of 100.
    expect(result.Office).toEqual({ in: 10 / 100, out: 10 / 50 });
    expect(result.Retail).toEqual({ in: 10 / 40, out: 10 / 60 });
    expect(result.Hotel).toEqual({ in: 0, out: 0 });
  });

  it('counts people, not vehicles', () => {
    const trips = { Office: { in: 0, out: 50 }, Retail: { in: 40, out: 0 } };
    const occupancy = { Office: { in: 1, out: 1.2 }, Retail: one };
    expect(internalCapture({ trips, occupancy }, AM, tables).Retail.in).toBe(12 / 40);
  });

  it('lowers capture with walking distance in the PM only', () => {
    const site = {
      trips: { Office: { in: 0, out: 500 }, Retail: { in: 1000, out: 0 } },
      occupancy: all,
      walkingFeet: { Office: { Retail: 1000 } },
    };
    expect(internalCapture(site, AM, tables).Office.out).toBeCloseTo(0.2, 9);
    expect(internalCapture(site, PM, tables).Office.out).toBeCloseTo(0.152, 9);
  });

  it('never captures more trips than a use has', () => {
    const greedy = readCaptureTables(captureSheets({ 'Retail Office': [1, 0.7], 'Restaurant Office': [1, 0.7] }));
    const trips = { Office: { in: 101, out: 0 }, Retail: { in: 0, out: 500 }, Restaurant: { in: 0, out: 500 } };
    // Both would send 70.7. They are scaled down to share 100.
    const result = internalCapture({ trips, occupancy: all }, AM, greedy);
    expect(result.Office.in).toBeCloseTo(100 / 101, 9);
    expect(result.Retail.out).toBe(0.1);
  });

  it('asks for a missing occupancy', () => {
    const trips = { Office: one };
    expect(() => internalCapture({ trips, occupancy: {} }, AM, tables)).toThrow('Enter the vehicle occupancy for Office');
  });
});

describe('distanceFactor', () => {
  it('adjusts walks to homes only where they start', () => {
    expect(distanceFactor('Retail', 'Residential', 1000, 'origin')).toBeCloseTo(0.93, 9);
    expect(distanceFactor('Retail', 'Residential', 1000, 'destination')).toBe(1);
    expect(distanceFactor('Residential', 'Retail', 2360, 'destination')).toBe(0.1);
    expect(distanceFactor('Retail', 'Restaurant', 5000, 'origin')).toBe(1);
  });
});

describe('tables and groups', () => {
  it('stops when a rate is missing or unreadable', () => {
    const [first, second] = captureSheets({}) as [Sheet, Sheet];
    expect(() => readCaptureTables([first])).toThrow('no sheet called Table 7.2');
    expect(() => readCaptureTables([{ ...first, rows: first.rows.slice(1) }, second])).toThrow();
    const broken = first.rows.map((r, i) => (i === 3 ? [...r.slice(0, 3), '?', 0] : r));
    expect(() => readCaptureTables([{ ...first, rows: broken }, second])).toThrow('could not be read');
  });

  it('suggests a group only for codes that clearly fit one', () => {
    expect([210, 310, 445, 710, 820, 934].map(suggestCaptureGroup)).toEqual([
      'Residential',
      'Hotel',
      'Cinema/Entertainment',
      'Office',
      'Retail',
      'Restaurant',
    ]);
    expect([110, 520, 565, 720, 912, 945].map(suggestCaptureGroup)).toEqual(Array(6).fill(undefined));
  });
});
