import { describe, expect, it } from 'vitest';
import { generateTrips, readTripTable, type TripDataChoice, type TripMethod } from '../../src/volumes/tripGeneration.ts';

const HEADER = [
  'Key', 'Land Use', 'Setting', 'Subcategory', 'Independent Variable', 'Trip Type', 'Time Period Code', 'Time Period',
  'No. of Studies', 'Avg Rate', 'Eq Form', 'Coef a', 'Coef b', 'R2', 'Entering %', 'X Min (data)', 'X Max (data)',
];
/** A made-up row. The curve is written as [form, a, b, R2]. */
const row = (code: string, curve: unknown[], changes: Record<string, unknown> = {}): unknown[] => {
  const values: Record<string, unknown> = {
    'Land Use': `${code} - Made-up use ${code}`,
    Setting: 'Rural',
    Subcategory: 'All Sites',
    'Independent Variable': 'Rooms',
    'Trip Type': 'Vehicle',
    'Time Period Code': 'TASIDE',
    'Time Period': 'Weekday AM',
    'No. of Studies': 12,
    'Avg Rate': 0.5,
    'Eq Form': curve[0] ?? null,
    'Coef a': curve[1] ?? null,
    'Coef b': curve[2] ?? null,
    R2: curve[3] ?? null,
    'Entering %': 0.3,
    'X Min (data)': 10,
    'X Max (data)': 200,
    ...changes,
  };
  return HEADER.map((name) => values[name] ?? null);
};
const table = readTripTable([
  { name: 'Method', rows: [['Some text']] },
  {
    name: 'Data',
    rows: [
      HEADER,
      row('901', ['linear', 0.4, 20, 0.75]),
      row('902', ['log', 0.9, 0.1, 0.8]),
      row('903', ['linear', 0.4, 20, 0.74]),
      row('904', [], { 'Entering %': null, 'No. of Studies': 1 }),
      row('905', ['linear', 0.6, -18, 0.9]),
      row('905', [], { 'Trip Type': 'Truck' }),
      row('021', []),
      row('906', ['linear', 0.4, 20, 0.3], { 'No. of Studies': 20 }),
      row('907', ['linear', 0.4, 20, 0.3], { 'No. of Studies': 19 }),
      row('908', [], { 'No. of Studies': 40 }),
    ],
  },
]);
const run = (code: number, size: number | undefined, how: Partial<TripMethod> = {}, where: Partial<TripDataChoice> = {}) => {
  const choice = { code, setting: 'Rural', subcategory: 'All Sites', unit: 'Rooms', periodCode: 'TASIDE', ...where };
  const result = generateTrips(table, choice, size, { lowestR2: 0.75, enoughStudies: 20, ...how });
  return result.found ? [result.method, result.trips.total, result.trips.in, result.trips.out, ...result.flags] : result.reason;
};

describe('generateTrips', () => {
  it('uses a fitted curve when its R² is high enough or it has enough studies', () => {
    expect(table.problems).toEqual([]);
    expect(run(901, 100)).toEqual(['fitted curve', 60, 18, 42]);
    expect(run(902, 100)).toEqual(['fitted curve', 70, 21, 49]); // e^(0.9 ln 100 + 0.1) = 69.73
    expect(run(903, 100)).toEqual(['average rate', 50, 15, 35]);
    expect(run(903, 100, { lowestR2: 0.7 })).toEqual(['fitted curve', 60, 18, 42]);
    expect(run(906, 100)).toEqual(['fitted curve', 60, 18, 42]);
    expect(run(907, 100)).toEqual(['average rate', 50, 15, 35]);
    expect(run(908, 100)).toEqual(['average rate', 50, 15, 35]);
    expect(run(906, 100, { use: 'average rate' })).toEqual(['average rate', 50, 15, 35]);
  });

  it('lets the engineer pick the method and the entering share', () => {
    expect(run(901, 100, { use: 'average rate', entering: 0.5 })).toEqual(['average rate', 50, 25, 25]);
    expect(run(21, 100, { use: 'fitted curve' })).toContain('no fitted curve');
  });

  it('gives no trips without a size', () => {
    for (const size of [undefined, 0, -5, Number.NaN]) expect(run(901, size)).toBe('Enter a size in Rooms');
  });

  it('gives no trips when a curve goes to zero or below', () => {
    expect(run(905, 20)).toContain('gives no trips for a size of 20');
    expect(run(905, 20, { use: 'average rate' })).toEqual(['average rate', 10, 3, 7]);
  });

  it('asks for an entering share when ITE gives none', () => {
    expect(run(904, 100)).toBe('ITE gives no entering %. Type one');
    expect(run(904, 100, { entering: 0.4 })).toEqual(['average rate', 50, 20, 30, 'Only 1 study']);
  });

  it('flags a size outside the sites studied', () => {
    expect(run(901, 201)).toContain('The size is outside the sites studied, 10 to 200');
  });

  it('says what data there is, and never uses another period or unit', () => {
    expect(run(999, 1)).toBe('There is no trip data for land use 999');
    expect(run(901, 1, {}, { periodCode: 'TPSIDE' })).toBe('Land use 901 has no data for TPSIDE, only TASIDE');
    expect(run(901, 1, {}, { unit: 'Beds' })).toBe('Land use 901 has no data for Beds, only Rooms');
  });
});

describe('readTripTable', () => {
  it('lists rows it could not read', () => {
    const rows = [
      HEADER,
      row('901', []),
      row('901', []),
      row('902', ['cubic', 1, 1, 0.9]),
      row('903', [], { 'Avg Rate': null }),
      row('904', [], { 'Entering %': 45 }),
      row('no code', []),
    ];
    const { dataSets, problems } = readTripTable([{ name: 'Data', rows }]);
    expect(dataSets).toHaveLength(1);
    expect(problems).toHaveLength(5);
    expect(problems[0]).toContain('row 3 (901 - Made-up use 901, Weekday AM): the same data set is listed twice');
    expect(readTripTable([]).problems).toEqual(['No trip generation data was found']);
  });
});
