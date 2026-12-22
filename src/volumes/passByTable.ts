/** The periods used by the ITE pass-by tables. */
export const TIME_PERIODS = [
  'Weekday AM Peak Period',
  'Weekday Midday',
  'Weekday PM Peak Period',
  'Saturday Midday',
] as const;
export type TimePeriod = (typeof TIME_PERIODS)[number];

/** One average rate from the tables. Some land uses have one rate for each range of sizes. */
export interface PassByRate {
  code: number;
  landUse: string;
  period: TimePeriod;
  /** A share, so 0.25 is 25%. */
  share: number;
  /** How many sites were surveyed. */
  sites: number;
  /** Both ends are included. The unit is as printed, such as "k GLA" for 1,000 sq ft of leasable area. */
  sizes?: { from: number; to: number; unit: string };
}

/** A worksheet as rows of cell values. */
export interface Sheet {
  name: string;
  rows: readonly (readonly unknown[])[];
}

export interface PassByTable {
  rates: PassByRate[];
  /** Sheets that look like rate tables but could not be read. */
  problems: string[];
}

const isShare = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value < 1;

/**
 * Reads the average rates from the user's own copy of the ITE pass-by workbook.
 * The rates are licensed, so they are never kept in the code.
 */
export function readPassByTable(sheets: readonly Sheet[]): PassByTable {
  const rates: PassByRate[] = [];
  const problems: string[] = [];
  for (const { name, rows } of sheets) {
    const row = (label: string): unknown[] =>
      (rows.find((r) => r[0] === label) ?? []).slice(1).filter((v) => v !== null && v !== undefined && v !== '');
    const [code] = row('Land Use Code');
    if (code === undefined) continue;
    const [landUse] = row('Land Use');
    const [printedPeriod] = row('Time Period');
    const period = TIME_PERIODS.find((p) => p === String(printedPeriod).trim());
    if (typeof code !== 'number' || typeof landUse !== 'string' || !period) {
      problems.push(`${name}: the land use code, name or time period could not be read`);
      continue;
    }

    const averages = row('Average Pass-By Rate');
    const counts = row('# Data Sites');
    const found = averages.map((average, i): PassByRate | undefined => {
      const base = { code, landUse: landUse.trim(), period };
      const sites = counts[i];
      if (isShare(average) && averages.length === 1 && typeof sites === 'number') {
        return { ...base, share: average, sites };
      }
      const range = /^(\d+(?:\.\d+)?)% for Sites with (?:(\w+) )?between (\d+) and (\d+)(k?)(?: (\w+))?$/.exec(
        String(average).trim(),
      );
      const site = /^(\d+) Sites with (.+)$/.exec(String(sites).trim());
      if (!range || !site || !String(average).trim().endsWith(site[2]!)) return undefined;
      const unit = `${range[5]} ${range[2] ?? range[6] ?? ''}`.trim();
      const share = Number(range[1]) / 100;
      if (unit === '' || !isShare(share)) return undefined;
      return { ...base, share, sites: Number(site[1]), sizes: { from: Number(range[3]), to: Number(range[4]), unit } };
    });
    const read = found.filter((r) => r !== undefined);
    if (read.length === 0 || read.length < found.length || counts.length !== averages.length) {
      problems.push(`${name}: the average rate or the number of sites could not be read`);
    } else if (rates.some((r) => r.code === code && r.period === period)) {
      problems.push(`${name}: land use ${code} already has a rate for ${period}`);
    } else {
      rates.push(...read);
    }
  }
  if (rates.length === 0 && problems.length === 0) problems.push('No pass-by rates were found');
  return { rates, problems };
}

export type PassByLookup = { found: true; rate: PassByRate } | { found: false; reason: string };

/** Finds the rate for a land use. When there is none it says why, and never uses another period or size. */
export function findPassBy(
  table: PassByTable,
  code: number,
  period: TimePeriod,
  size?: { amount: number; unit: string },
): PassByLookup {
  const missing = (reason: string): PassByLookup => ({ found: false, reason });
  const forCode = table.rates.filter((r) => r.code === code);
  if (forCode.length === 0) return missing(`The table has no pass-by rate for land use ${code}`);
  const rates = forCode.filter((r) => r.period === period);
  if (rates.length === 0) {
    const others = [...new Set(forCode.map((r) => r.period))].join(', ');
    return missing(`The table has no ${period} pass-by rate for land use ${code}, only ${others}`);
  }
  if (!rates[0]!.sizes) return { found: true, rate: rates[0]! };

  const ranges = rates.map((r) => `${r.sizes!.from} to ${r.sizes!.to}`).join(', ');
  const unit = rates[0]!.sizes.unit;
  if (!size || size.unit !== unit) return missing(`Land use ${code} needs a size in ${unit} (${ranges})`);
  const matching = rates.filter((r) => size.amount >= r.sizes!.from && size.amount <= r.sizes!.to);
  if (matching.length === 1) return { found: true, rate: matching[0]! };
  return missing(
    `A size of ${size.amount} ${unit} is in ${matching.length === 0 ? 'none' : 'more than one'} of the ranges for land use ${code} (${ranges})`,
  );
}
