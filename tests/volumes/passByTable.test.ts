import { describe, expect, it } from 'vitest';
import { findPassBy, readPassByTable, type Sheet } from '../../src/volumes/passByTable.ts';

/** Laid out like the ITE workbook, with made-up land uses and rates. */
const sheet = (code: unknown, period: string, average: unknown[], sites: unknown[]): Sheet => ({
  name: `${String(code)} ${period}`,
  rows: [
    ['Vehicle Pass-By Rates by Land Use', null],
    ['Land Use Code', code, null],
    ['Land Use', 'Made-up Shop'],
    ['Time Period', period],
    ['# Data Sites', ...sites],
    ['Average Pass-By Rate', ...average],
  ],
});
const PM = 'Weekday PM Peak Period';
const table = readPassByTable([
  { name: 'List', rows: [['CODE', 'LAND USE'], [901, 'Made-up Shop']] },
  sheet(901, PM, [0.12], [4]),
  sheet(901, 'Saturday Midday', [0.08], [2]),
  sheet(
    902,
    PM,
    ['11% for Sites with GLA between 10 and 50k', null, '7% for Sites with GLA between 50 and 90k'],
    ['3 Sites with GLA between 10 and 50k', null, '5 Sites with GLA between 50 and 90k'],
  ),
  sheet(
    903,
    PM,
    ['33% for Sites with between 2 and 4 VFP', '44% for Sites with between 5 and 9 VFP'],
    ['6 Sites with between 2 and 4 VFP', '7 Sites with between 5 and 9 VFP'],
  ),
]);
const share = (...args: Parameters<typeof findPassBy> extends [unknown, ...infer R] ? R : never) => {
  const result = findPassBy(table, ...args);
  return result.found ? [result.rate.share, result.rate.sites] : result.reason;
};

describe('pass-by table', () => {
  it('finds the rate and the number of sites by code and period', () => {
    expect(table.problems).toEqual([]);
    expect(share(901, PM)).toEqual([0.12, 4]);
    expect(share(901, 'Saturday Midday')).toEqual([0.08, 2]);
  });

  it('finds the rate for the size of the site', () => {
    expect(share(902, PM, { amount: 20, unit: 'k GLA' })).toEqual([0.11, 3]);
    expect(share(903, PM, { amount: 5, unit: 'VFP' })).toEqual([0.44, 7]);
  });

  it('says why there is no rate, and never uses another period or size', () => {
    expect(share(999, PM)).toContain('no pass-by rate for land use 999');
    expect(share(901, 'Weekday AM Peak Period')).toContain('only Weekday PM Peak Period, Saturday Midday');
    expect(share(902, PM)).toContain('needs a size in k GLA');
    expect(share(902, PM, { amount: 50, unit: 'k GLA' })).toContain('more than one');
    expect(share(902, PM, { amount: 95, unit: 'k GLA' })).toContain('none');
  });

  it('lists the sheets it could not read', () => {
    const { rates, problems } = readPassByTable([
      sheet(904, PM, ['about a third'], [3]),
      sheet(905, 'Sunday', [0.1], [3]),
      sheet(906, PM, [25], [3]),
      sheet(907, PM, [0.1], [3]),
      sheet(907, PM, [0.2], [3]),
    ]);
    expect(rates.map((r) => r.share)).toEqual([0.1]);
    expect(problems).toHaveLength(4);
    expect(readPassByTable([]).problems).toEqual(['No pass-by rates were found']);
  });
});
