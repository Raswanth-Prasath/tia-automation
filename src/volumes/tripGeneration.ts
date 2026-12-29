import type { Sheet } from './passByTable.ts';
import { round } from './rounding.ts';
import type { InOut } from './trips.ts';

/** What picks one data set in the ITE trip generation data. Every value is spelled as in the data. */
export interface TripDataChoice {
  code: number;
  /** Such as "General Urban/Suburban". */
  setting: string;
  /** Such as "All Sites". */
  subcategory: string;
  /** What the size counts, such as "1000 Sq. Ft. GFA" or "Dwelling Units". */
  unit: string;
  /** Such as "TASIDE", the weekday AM peak hour of the adjacent street. */
  periodCode: string;
}

export interface TripDataSet extends TripDataChoice {
  landUse: string;
  period: string;
  studies: number;
  /** Weighted average trips for each unit of size. */
  averageRate: number;
  /** Linear is T = aX + b. Log is Ln(T) = a Ln(X) + b. */
  curve?: { form: 'linear' | 'log'; a: number; b: number; r2: number };
  /** Share of the trips that enter. Missing when ITE gives none. */
  entering?: number;
  /** Smallest and largest site studied. */
  sizes: { from: number; to: number };
}

export interface TripTable {
  dataSets: TripDataSet[];
  /** Rows that could not be read. */
  problems: string[];
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isBlank = (value: unknown): boolean => value === null || value === undefined || value === '';

const COLUMNS = [
  'Land Use',
  'Setting',
  'Subcategory',
  'Independent Variable',
  'Trip Type',
  'Time Period Code',
  'Time Period',
  'No. of Studies',
  'Avg Rate',
  'Eq Form',
  'Coef a',
  'Coef b',
  'R2',
  'Entering %',
  'X Min (data)',
  'X Max (data)',
] as const;

/**
 * Reads the vehicle trip data from the user's own trip generation workbook.
 * The data is licensed, so it is never kept in the code.
 */
export function readTripTable(sheets: readonly Sheet[]): TripTable {
  for (const { name, rows } of sheets) {
    const top = rows.findIndex((row) => COLUMNS.every((column) => row.includes(column)));
    if (top === -1) continue;
    const at = new Map(COLUMNS.map((column) => [column, rows[top]!.indexOf(column)]));
    const dataSets: TripDataSet[] = [];
    const problems: string[] = [];
    const seen = new Set<string>();
    rows.slice(top + 1).forEach((row, i) => {
      const cell = (column: (typeof COLUMNS)[number]): unknown => row[at.get(column)!];
      if (row.every(isBlank) || cell('Trip Type') !== 'Vehicle') return;
      const problem = (text: string): void => {
        problems.push(`${name} row ${top + i + 2} (${cell('Land Use')}, ${cell('Time Period')}): ${text}`);
      };

      const landUse = /^(\d+) - (.+)$/.exec(String(cell('Land Use')));
      const texts = (['Setting', 'Subcategory', 'Independent Variable', 'Time Period Code', 'Time Period'] as const).map(cell);
      if (!landUse || texts.some(isBlank)) return problem('the land use, setting, unit or period is missing');
      const [setting, subcategory, unit, periodCode, period] = texts.map(String) as [string, string, string, string, string];
      const [studies, averageRate, from, to] = [
        cell('No. of Studies'),
        cell('Avg Rate'),
        cell('X Min (data)'),
        cell('X Max (data)'),
      ];
      if (!isNumber(studies) || !isNumber(averageRate) || averageRate < 0 || !isNumber(from) || !isNumber(to)) {
        return problem('the average rate, number of studies or size range could not be read');
      }

      const [form, a, b, r2] = [cell('Eq Form'), cell('Coef a'), cell('Coef b'), cell('R2')];
      const hasCurve = !isBlank(form);
      if (hasCurve && !((form === 'linear' || form === 'log') && isNumber(a) && isNumber(b) && isNumber(r2))) {
        return problem('the fitted curve could not be read');
      }
      const entering = cell('Entering %');
      if (!isBlank(entering) && !(isNumber(entering) && entering >= 0 && entering <= 1)) {
        return problem('the entering share could not be read');
      }

      const key = [landUse[1], setting, subcategory, unit, periodCode].join('|');
      if (seen.has(key)) return problem('the same data set is listed twice');
      seen.add(key);
      dataSets.push({
        code: Number(landUse[1]),
        landUse: landUse[2]!,
        setting,
        subcategory,
        unit,
        periodCode,
        period,
        studies,
        averageRate,
        sizes: { from, to },
        ...(hasCurve ? { curve: { form: form as 'linear' | 'log', a: a as number, b: b as number, r2: r2 as number } } : {}),
        ...(isBlank(entering) ? {} : { entering: entering as number }),
      });
    });
    return { dataSets, problems };
  }
  return { dataSets: [], problems: ['No trip generation data was found'] };
}

export interface TripMethod {
  /** The fitted curve is used when its R² is at least this, or when it has enough studies. */
  lowestR2: number;
  /** This many studies are enough for the fitted curve, whatever its R² is. */
  enoughStudies: number;
  /** The engineer's own choice, whatever the R² and the number of studies are. */
  use?: 'fitted curve' | 'average rate';
  /** The engineer's own share of trips that enter. Needed when ITE gives none. */
  entering?: number;
}

export type GeneratedTrips =
  | { found: false; reason: string }
  | {
      found: true;
      trips: InOut & { total: number };
      method: 'fitted curve' | 'average rate';
      /** The share of trips that enter, ITE's or the engineer's. */
      entering: number;
      dataSet: TripDataSet;
      /** Things to check. They do not change the trips. */
      flags: string[];
    };

/** Works out in and out trips from a land use code and size. When it cannot, it says why and gives no trips. */
export function generateTrips(table: TripTable, choice: TripDataChoice, size: number | undefined, how: TripMethod): GeneratedTrips {
  const none = (reason: string): GeneratedTrips => ({ found: false, reason });
  if (size === undefined || !(Number.isFinite(size) && size > 0)) return none(`Enter a size in ${choice.unit}`);

  let left = table.dataSets.filter((d) => d.code === choice.code);
  if (left.length === 0) return none(`There is no trip data for land use ${choice.code}`);
  for (const part of ['setting', 'subcategory', 'unit', 'periodCode'] as const) {
    const matching = left.filter((d) => d[part] === choice[part]);
    if (matching.length === 0) {
      const others = [...new Set(left.map((d) => d[part]))].join(', ');
      return none(`Land use ${choice.code} has no data for ${choice[part]}, only ${others}`);
    }
    left = matching;
  }
  const dataSet = left[0]!;
  const { curve, averageRate } = dataSet;

  if (how.use === 'fitted curve' && !curve) return none(`ITE gives no fitted curve for land use ${choice.code}`);
  const method = how.use ?? (curve && (curve.r2 >= how.lowestR2 || dataSet.studies >= how.enoughStudies) ? 'fitted curve' : 'average rate');
  let exact = averageRate * size;
  if (method === 'fitted curve') {
    const { form, a, b } = curve!;
    exact = form === 'log' ? Math.exp(a * Math.log(size) + b) : a * size + b;
    if (exact <= 0) {
      return none(`The fitted curve gives no trips for a size of ${size}. Use the average rate or type the trips`);
    }
  }

  const entering = how.entering ?? dataSet.entering;
  if (entering === undefined) return none('ITE gives no entering %. Type one');
  if (!(entering >= 0 && entering <= 1)) return none(`${entering} is not a share between 0 and 1`);

  const { sizes, studies } = dataSet;
  const flags: string[] = [];
  if (size < sizes.from || size > sizes.to) flags.push(`The size is outside the sites studied, ${sizes.from} to ${sizes.to}`);
  if (studies < 3) flags.push(`Only ${studies} ${studies === 1 ? 'study' : 'studies'}`);
  const total = round(exact);
  const inbound = round(total * entering);
  return { found: true, trips: { total, in: inbound, out: total - inbound }, method, entering, dataSet, flags };
}
