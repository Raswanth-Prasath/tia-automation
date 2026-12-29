import initSqlJs from 'sql.js';
import { describe, expect, it } from 'vitest';
import { readTripDatabase } from '../../src/volumes/tripDatabase.ts';
import { generateTrips } from '../../src/volumes/tripGeneration.ts';

const sql = await initSqlJs();

/** A made-up database with two land uses. `more` runs last, to change it. */
function make(more = ''): Uint8Array {
  const database = new sql.Database();
  database.run(`
    CREATE TABLE land_use (code TEXT, name TEXT, edition TEXT);
    CREATE TABLE query (id INTEGER, lu_code TEXT, subcategory TEXT, setting TEXT, iv_label TEXT,
      time_period_code TEXT, time_period TEXT, trip_type TEXT, edition TEXT);
    CREATE TABLE statistics (query_id INTEGER, n_studies REAL, avg_rate REAL, eq_form TEXT,
      coef_a REAL, coef_b REAL, r2 REAL, direction_dist_value TEXT);
    CREATE TABLE data_point (query_id INTEGER, x REAL, y REAL);
    INSERT INTO land_use VALUES ('021', 'Made-up depot', 'E1'), ('901', 'Made-up shop', 'E1');
    INSERT INTO query VALUES
      (1, '021', 'All Sites', 'Rural', 'Acres', 'TASIDE', 'Weekday AM', 'Vehicle', 'E1'),
      (2, '901', 'All Sites', 'Rural', 'Rooms', 'TASIDE', 'Weekday AM', 'Vehicle', 'E1'),
      (3, '901', 'All Sites', 'Rural', 'Rooms', 'TASIDE', 'Weekday AM', 'Truck', 'E1');
    INSERT INTO statistics VALUES
      (1, 4, 2.5, NULL, NULL, NULL, NULL, '0,0'),
      (2, 12, 0.5, 'linear', 0.4, 20, 0.9, '30_70'),
      (3, 12, 0.1, NULL, NULL, NULL, NULL, '50_50');
    INSERT INTO data_point VALUES (1, 5, 12), (1, 40, 100), (2, 200, 90), (2, 10, 24), (3, 10, 1);
    ${more}`);
  const file = database.export();
  database.close();
  return file;
}
const read = (more?: string) => readTripDatabase(make(more), sql);

describe('readTripDatabase', () => {
  it('reads the vehicle data sets, with the size range from the studies', () => {
    const file = make();
    const before = file.slice();
    const table = readTripDatabase(file, sql);
    expect(file).toEqual(before);
    expect(table).toEqual({
      problems: [],
      dataSets: [
        {
          code: 21, landUse: 'Made-up depot', setting: 'Rural', subcategory: 'All Sites', unit: 'Acres',
          periodCode: 'TASIDE', period: 'Weekday AM', studies: 4, averageRate: 2.5, sizes: { from: 5, to: 40 },
        },
        {
          code: 901, landUse: 'Made-up shop', setting: 'Rural', subcategory: 'All Sites', unit: 'Rooms',
          periodCode: 'TASIDE', period: 'Weekday AM', studies: 12, averageRate: 0.5, sizes: { from: 10, to: 200 },
          curve: { form: 'linear', a: 0.4, b: 20, r2: 0.9 }, entering: 0.3,
        },
      ],
    });
    const choice = { code: 901, setting: 'Rural', subcategory: 'All Sites', unit: 'Rooms', periodCode: 'TASIDE' };
    expect(generateTrips(table, choice, 100, { lowestR2: 0.75, enoughStudies: 20 })).toMatchObject({ trips: { total: 60, in: 18, out: 42 } });
  });

  it('lists the data sets it could not read, and keeps the rest', () => {
    for (const [change, problem] of [
      ["UPDATE statistics SET direction_dist_value = '30_60' WHERE query_id = 2", 'the entering share could not be read'],
      ['UPDATE statistics SET avg_rate = NULL WHERE query_id = 2', 'the average rate, number of studies or size range'],
      ['DELETE FROM data_point WHERE query_id = 2', 'the average rate, number of studies or size range'],
      ["UPDATE statistics SET eq_form = 'cubic' WHERE query_id = 2", 'the fitted curve could not be read'],
      ["DELETE FROM land_use WHERE code = '901'", 'the land use, setting, unit or period is missing'],
    ]) {
      const { dataSets, problems } = read(change);
      expect(dataSets.map((d) => d.code)).toEqual([21]);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(problem);
    }
  });

  it('stops for a file that is not the expected database', () => {
    const problem = (file: Uint8Array) => {
      const { dataSets, problems } = readTripDatabase(file, sql);
      expect(dataSets).toEqual([]);
      return problems.join();
    };
    expect(problem(new TextEncoder().encode('Land Use,Rate'))).toBe('This is not a SQLite database');
    expect(problem(new Uint8Array())).toBe('This is not a SQLite database');
    expect(problem(make('DROP TABLE statistics'))).toContain('no such table: statistics');
    expect(problem(make().subarray(0, 5000))).toContain('could not be read');
    expect(problem(make('DELETE FROM query'))).toBe('The database has no trip generation data');
    expect(problem(make("UPDATE query SET edition = 'E2' WHERE id = 1"))).toBe(
      'The database holds more than one edition: E2, E1',
    );
  });
});
