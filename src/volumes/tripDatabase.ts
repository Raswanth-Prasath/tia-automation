import type { Database, SqlJsStatic } from 'sql.js';
import { readTripTable, type TripTable } from './tripGeneration.ts';

/** The first 16 bytes of every SQLite file. */
const SIGNATURE = 'SQLite format 3\0';

/** One row for each data set, under the column names that `readTripTable` looks for. */
const DATA_SETS = `
  SELECT
    q.lu_code || ' - ' || l.name AS "Land Use",
    q.setting AS "Setting",
    q.subcategory AS "Subcategory",
    q.iv_label AS "Independent Variable",
    q.trip_type AS "Trip Type",
    q.time_period_code AS "Time Period Code",
    q.time_period AS "Time Period",
    s.n_studies AS "No. of Studies",
    s.avg_rate AS "Avg Rate",
    s.eq_form AS "Eq Form",
    s.coef_a AS "Coef a",
    s.coef_b AS "Coef b",
    s.r2 AS "R2",
    s.direction_dist_value AS "Entering %",
    p.smallest AS "X Min (data)",
    p.largest AS "X Max (data)"
  FROM query q
  LEFT JOIN land_use l ON l.code = q.lu_code AND l.edition = q.edition
  LEFT JOIN statistics s ON s.query_id = q.id
  LEFT JOIN (SELECT query_id, min(x) AS smallest, max(x) AS largest FROM data_point GROUP BY query_id) p
    ON p.query_id = q.id
  ORDER BY q.id`;

/** "30_70" is 30% entering and 70% exiting, and "0,0" is not available. Anything else is left as it is, to be reported. */
function enteringShare(value: unknown): unknown {
  if (value === '0,0') return null;
  const parts = /^(\d+(?:\.\d+)?)_(\d+(?:\.\d+)?)$/.exec(String(value));
  return parts && Number(parts[1]) + Number(parts[2]) === 100 ? Number(parts[1]) / 100 : value;
}

/**
 * Reads the vehicle trip data from the user's own ITE database, a SQLite file.
 * The data is licensed, so it is never kept in the code. The file itself is never changed.
 */
export function readTripDatabase(file: Uint8Array, sql: SqlJsStatic): TripTable {
  const fail = (problem: string): TripTable => ({ dataSets: [], problems: [problem] });
  if (String.fromCharCode(...file.subarray(0, SIGNATURE.length)) !== SIGNATURE) {
    return fail('This is not a SQLite database');
  }
  let database: Database | undefined;
  try {
    database = new sql.Database(file);
    // Two editions list the same land uses with different rates.
    const editions = (database.exec('SELECT DISTINCT edition FROM query')[0]?.values ?? []).map(([edition]) => edition);
    if (editions.length > 1) return fail(`The database holds more than one edition: ${editions.join(', ')}`);
    const result = database.exec(DATA_SETS)[0];
    if (!result) return fail('The database has no trip generation data');
    const at = result.columns.indexOf('Entering %');
    const rows = result.values.map((row) => row.map((value, i) => (i === at ? enteringShare(value) : value)));
    return readTripTable([{ name: 'Database', rows: [result.columns, ...rows] }]);
  } catch (error) {
    return fail(`The trip generation data could not be read: ${(error as Error).message}`);
  } finally {
    database?.close();
  }
}
