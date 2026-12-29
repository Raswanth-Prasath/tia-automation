import type { Movement } from '../model/movement.ts';
import type { Direction, Network } from '../synchro/network.ts';
import type { Sheet } from '../volumes/passByTable.ts';
import { allVehicles, clock, type Counted, type IntersectionCount, type Interval } from './counts.ts';

const KEYS = ['DATE', 'TIME', 'INTID'];
const MOVEMENT_HEADERS = [
  ...['NB', 'SB', 'EB', 'WB'].flatMap((d) => ['L', 'T', 'R'].map((turn) => d + turn)),
  ...['NBU', 'SBU', 'EBU', 'WBU'],
];

/** The leg traffic arrives from, by its direction of travel. */
export const LEG_NAMES: Record<Direction, string> = {
  NB: 'South leg',
  SB: 'North leg',
  EB: 'West leg',
  WB: 'East leg',
  NE: 'SW leg',
  NW: 'SE leg',
  SE: 'NW leg',
  SW: 'NE leg',
};

const SHEET_NAMES = ['Vehicles', 'Trucks', 'Pedestrians'] as const;
type SheetName = (typeof SHEET_NAMES)[number];

/** The blank template. An engineer can add columns for a skewed intersection, such as SWT or NE leg. */
export const COUNT_TEMPLATE: readonly Sheet[] = [
  { name: 'Vehicles', rows: [[...KEYS, ...MOVEMENT_HEADERS]] },
  { name: 'Trucks', rows: [[...KEYS, ...MOVEMENT_HEADERS]] },
  { name: 'Pedestrians', rows: [[...KEYS, 'North leg', 'South leg', 'East leg', 'West leg']] },
];

export interface TemplateRows {
  /** Such as 2030-01-15. */
  dates: readonly string[];
  /** In minutes after midnight. A full day is 0 to 1440. */
  periods: readonly { start: number; end: number }[];
  /** Synchro node numbers. Without any, INTID stays blank for the engineer to fill in. */
  nodes: readonly number[];
  /** Adds the columns that these nodes need beyond the usual ones, such as SWT and NE leg. */
  network?: Network | null;
}

/** The template with DATE, TIME and INTID filled in, one intersection after another. Counts stay blank, never 0. */
export function fillCountTemplate({ dates, periods, nodes, network }: TemplateRows): Sheet[] {
  const starts = new Set<number>();
  for (const { start, end } of periods) {
    if (start % 15 !== 0 || end % 15 !== 0 || start < 0 || end > 1440 || start >= end) {
      throw new Error(`A count can't run from ${clock(start)} to ${clock(end)}`);
    }
    for (let time = start; time < end; time += 15) starts.add(time);
  }
  const days = [...new Set(dates)].sort().map((date) => {
    const day = (Date.parse(`${date}T00:00:00Z`) - FIRST_DATE) / 86_400_000;
    // Date.parse turns some dates that don't exist, such as February 30, into another day.
    if (readDate(day) !== date) throw new Error(`"${date}" is not a date`);
    return day;
  });
  const times = [...starts].sort((a, b) => a - b).map((time) => time / 1440);
  const rows = (nodes.length === 0 ? [null] : [...new Set(nodes)]).flatMap((node) =>
    days.flatMap((day) => times.map((time) => [day, time, node])),
  );
  const legs = network?.legs.filter((l) => nodes.includes(l.node)) ?? [];
  const named = network?.movements.filter((m) => nodes.includes(m.node)).map((m) => m.name) ?? [];
  const extra = Object.keys(LEG_NAMES).flatMap((d) => [
    ...['L', 'L2', 'T', 'T2', 'R', 'R2'].map((turn) => d + turn).filter((name) => named.includes(name)),
    ...(legs.some((l) => l.direction === d) ? [`${d}U`] : []),
  ]);
  const crossings = Object.entries(LEG_NAMES).flatMap(([d, leg]) => (legs.some((l) => l.direction === d) ? [leg] : []));
  return COUNT_TEMPLATE.map(({ name, rows: [headers] }) => ({
    name, rows: [[...new Set([...(headers as string[]), ...(name === 'Pedestrians' ? crossings : extra)])], ...rows],
  }));
}

/** Something the engineer has to fix or check. Nothing is corrected or filled in. */
export interface TemplateProblem {
  sheet: SheetName;
  /** Row in the sheet, counted from 1. Null when it is about more than one row. */
  row: number | null;
  message: string;
}

export interface TemplateRow {
  row: number;
  /** Such as 2030-01-15. */
  date: string;
  /** Start of the 15 minutes, in minutes after midnight. */
  start: number;
  node: number;
  /** By column header. A blank or unreadable cell is null. */
  values: Record<string, Counted>;
}

/** Rows with nothing typed under the counts are left out of the three lists. */
export interface CountTemplate {
  vehicles: TemplateRow[];
  trucks: TemplateRow[];
  pedestrians: TemplateRow[];
  /** The rows of Vehicles that were left out, such as hours filled in ahead that were not counted. */
  unused: TemplateRow[];
  problems: TemplateProblem[];
}

export interface TemplateCount extends IntersectionCount {
  node: number;
  date: string;
}

export interface TemplateCounts {
  /** One for each intersection and day. */
  counts: TemplateCount[];
  problems: TemplateProblem[];
  /** What was not counted. Not an error, but the engineer should know. */
  notes: string[];
}

const isBlank = (value: unknown): boolean =>
  value === null || value === undefined || (typeof value === 'string' && value.trim() === '');

/** Excel stores a date as days since the end of 1899, and a time as a share of a day. */
const FIRST_DATE = Date.UTC(1899, 11, 30);
const readDate = (value: unknown): string | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 36526 && value < 100000
    ? new Date(FIRST_DATE + value * 86_400_000).toISOString().slice(0, 10)
    : null;

function readStart(value: unknown): number | null {
  if (typeof value !== 'number' || value < 0 || value >= 1) return null;
  const quarters = Math.round(value * 96);
  return quarters < 96 && Math.abs(value * 96 - quarters) < 0.01 ? quarters * 15 : null;
}

/**
 * Reads the three sheets of a filled-in template.
 * Rows start at row 1 of the sheet, and dates and times are Excel's own numbers, not text.
 */
export function readCountTemplate(sheets: readonly Sheet[]): CountTemplate {
  const problems: TemplateProblem[] = [];
  const unused: TemplateRow[] = [];
  const read = (name: SheetName): TemplateRow[] => {
    const add = (row: number | null, message: string) => problems.push({ sheet: name, row, message });
    const sheet = sheets.find((s) => s.name.trim().toLowerCase() === name.toLowerCase());
    if (!sheet) {
      add(null, `The file has no ${name} sheet`);
      return [];
    }

    const columns = new Map<string, number>();
    const unnamed = new Set<number>();
    const [headers = [], ...body] = sheet.rows;
    const width = sheet.rows.reduce((most, row) => Math.max(most, row.length), 0);
    for (let i = 0; i < width; i++) {
      if (isBlank(headers[i])) {
        unnamed.add(i);
        continue;
      }
      const text = String(headers[i]).trim();
      const header = headerName(name, text);
      if (header === null) add(1, `The column ${text} is not one this sheet can have`);
      else if (columns.has(header)) add(1, `There are two ${header} columns`);
      else columns.set(header, i);
    }
    const missing = KEYS.filter((key) => !columns.has(key));
    if (missing.length > 0) {
      add(1, `There is no ${missing.join(' or ')} column`);
      return [];
    }

    const rows: TemplateRow[] = [];
    const seen = new Set<string>();
    body.forEach((cells, i) => {
      if (cells.every(isBlank)) return;
      const row = i + 2;
      if ([...unnamed].some((column) => !isBlank(cells[column]))) add(row, 'There is a value in a column with no header');
      const cell = (header: string): unknown => cells[columns.get(header)!];
      const date = readDate(cell('DATE'));
      const start = readStart(cell('TIME'));
      const node = cell('INTID');
      const typed = cells.some((value, c) => !isBlank(value) && !KEYS.some((key) => columns.get(key) === c));
      // A row filled in ahead without a network, and never used.
      if (!typed && isBlank(node)) return;
      if (date === null) add(row, 'DATE is missing or not a date');
      if (start === null) add(row, 'TIME is missing or not a quarter hour, such as 7:15');
      const isNode = typeof node === 'number' && Number.isInteger(node) && node > 0;
      if (!isNode) add(row, 'INTID is missing or not a node number');
      if (date === null || start === null || !isNode) return;

      const values: Record<string, Counted> = {};
      for (const header of columns.keys()) {
        if (KEYS.includes(header)) continue;
        const value = cell(header);
        const valid = typeof value === 'number' && Number.isInteger(value) && value >= 0;
        if (!valid && !isBlank(value)) add(row, `${header} is "${value}", which is not a whole number, 0 or more`);
        values[header] = valid ? value : null;
      }
      const key = rowKey({ date, start, node });
      if (seen.has(key)) add(row, `Intersection ${node} has ${date} ${clock(start)} twice`);
      seen.add(key);
      if (typed) rows.push({ row, date, start, node, values });
      else if (name === 'Vehicles') unused.push({ row, date, start, node, values });
    });
    return rows;
  };
  const [vehicles, trucks, pedestrians] = [read('Vehicles'), read('Trucks'), read('Pedestrians')];
  return { vehicles, trucks, pedestrians, unused, problems };
}

/** The header as the tool writes it, or null when the sheet can't have such a column. */
function headerName(sheet: SheetName, text: string): string | null {
  const same = (name: string) => name.toLowerCase() === text.toLowerCase();
  const key = KEYS.find(same);
  if (key) return key;
  if (sheet === 'Pedestrians') return Object.values(LEG_NAMES).find(same) ?? null;
  return /^(NB|SB|EB|WB|NE|NW|SE|SW)[LTRU]2?$/i.test(text) ? text.toUpperCase() : null;
}

const rowKey = ({ date, start, node }: Pick<TemplateRow, 'date' | 'start' | 'node'>): string => `${node} ${date} ${start}`;

/** Whether to ask the engineer if the vehicle counts already include the trucks. */
export const hasTrucks = (template: CountTemplate): boolean => template.trucks.some(hasValue);
const hasValue = (row: TemplateRow): boolean => Object.values(row.values).some((v) => v !== null);

/**
 * Turns the template into counts, using the Synchro network the INTIDs and movement names come from.
 * A leg's id is the number of the node at its other end, and a movement's id is "from>to".
 */
export function matchTemplate(
  template: CountTemplate,
  network: Network,
  { trucksIncluded }: { trucksIncluded: boolean },
): TemplateCounts {
  const problems = [...template.problems];
  const notes: string[] = [];
  const counts: TemplateCount[] = [];
  const add = (sheet: SheetName, row: number | null, message: string) => problems.push({ sheet, row, message });
  const find = (rows: TemplateRow[], { date, start }: TemplateRow) =>
    rows.filter((r) => r.date === date && r.start === start);

  const countedRows = new Set(template.vehicles.map(rowKey));
  const nodes = [...new Set([...template.vehicles, ...template.unused].map((r) => r.node))];
  for (const name of ['Trucks', 'Pedestrians'] as const) {
    for (const row of template[name === 'Trucks' ? 'trucks' : 'pedestrians']) {
      if (hasValue(row) && !countedRows.has(rowKey(row))) {
        add(name, row.row, 'Vehicles has no counts for this date, time and INTID');
      }
    }
  }

  for (const node of nodes) {
    const here = (rows: TemplateRow[]) => rows.filter((r) => r.node === node);
    const vehicleRows = here(template.vehicles);
    const truckRows = here(template.trucks);
    const pedestrianRows = here(template.pedestrians);
    const inSynchro = network.movements.filter((m) => m.node === node);
    if (inSynchro.length === 0) {
      add('Vehicles', null, `INTID ${node} is not an intersection in the Synchro network`);
      continue;
    }

    if (vehicleRows.length === 0) {
      notes.push(`Intersection ${node} has no counts`);
      continue;
    }
    notes.push(...notCounted(node, vehicleRows, here(template.unused)));

    const legs = network.legs.filter((l) => l.node === node);
    const counted = (rows: TemplateRow[], header: string) => rows.some((r) => (r.values[header] ?? null) !== null);
    const truckCount = truckRows.some(hasValue);
    if (!truckCount) {
      if (trucksIncluded) notes.push(`Trucks were not counted at intersection ${node}`);
      else add('Trucks', null, `Intersection ${node} has no truck counts, so its total vehicles are not known`);
    }

    // Movements by column header. Synchro's own come first, then the U-turns, which it often leaves out.
    const movements = new Map<string, Movement>();
    const movement = (from: number, to: number, turn: Movement['turn']): Movement => ({
      id: `${from}>${to}`,
      from: String(from),
      to: String(to),
      turn,
    });
    for (const m of inSynchro) {
      movements.set(m.name, movement(m.from, m.to, m.turn));
      if (!counted(vehicleRows, m.name)) {
        add('Vehicles', null, `${m.name} has no counts at intersection ${node}. Type 0 if no one used it`);
      }
    }
    const extra = new Set([...vehicleRows, ...truckRows].flatMap((r) => Object.keys(r.values)));
    const blankUturns: string[] = [];
    for (const header of extra) {
      if (movements.has(header)) continue;
      const leg = header.endsWith('U') ? legs.find((l) => l.direction === header.slice(0, 2)) : undefined;
      if (leg && (counted(vehicleRows, header) || counted(truckRows, header))) {
        movements.set(header, movement(leg.neighbor, leg.neighbor, 'uturn'));
        continue;
      }
      if (leg) blankUturns.push(header);
      for (const [sheet, rows] of [['Vehicles', vehicleRows], ['Trucks', truckRows]] as const) {
        const total = rows.reduce((sum, r) => sum + (r.values[header] ?? 0), 0);
        if (total > 0) add(sheet, null, `${header} has ${total} counted at intersection ${node}, but Synchro has no such movement there`);
      }
    }
    if (blankUturns.length > 0) notes.push(`U-turns were not counted at intersection ${node}: ${blankUturns.join(', ')}`);

    const pedestrianCount = pedestrianRows.some(hasValue);
    if (!pedestrianCount) notes.push(`Pedestrians were not counted at intersection ${node}`);
    const legColumns = legs.map((l) => ({ id: String(l.neighbor), header: LEG_NAMES[l.direction] }));
    if (pedestrianCount) {
      const total = new Map<string, number>();
      for (const { values } of pedestrianRows) {
        for (const [header, value] of Object.entries(values)) total.set(header, (total.get(header) ?? 0) + (value ?? 0));
      }
      for (const [header, sum] of total) {
        if (sum > 0 && !legColumns.some((l) => l.header === header)) {
          add('Pedestrians', null, `${header} has ${sum} counted at intersection ${node}, but Synchro has no such leg there`);
        }
      }
    }

    /** The matching row of another sheet. Lists what is missing in it, unless its whole column is already listed. */
    const values = (sheet: SheetName, rows: TemplateRow[], at: TemplateRow, headers: string[]): Record<string, Counted> => {
      const found = find(rows, at);
      if (found.length === 0) {
        add(sheet, null, `Intersection ${node} has no counts for ${at.date} ${clock(at.start)}`);
        return {};
      }
      // Two rows for the same 15 minutes are already listed, and neither can be trusted.
      if (found.length > 1) return {};
      const row = found[0]!;
      const blank = headers.filter((h) => (row.values[h] ?? null) === null);
      if (blank.length > 0) add(sheet, row.row, `${blank.join(', ')} ${blank.length === 1 ? 'is' : 'are'} blank or unreadable`);
      return row.values;
    };

    const byDate = new Map<string, Interval[]>();
    for (const row of vehicleRows) {
      const headers = [...movements.keys()];
      const blank = headers.filter((h) => counted(vehicleRows, h) && (row.values[h] ?? null) === null);
      if (blank.length > 0) add('Vehicles', row.row, `${blank.join(', ')} ${blank.length === 1 ? 'is' : 'are'} blank or unreadable`);
      const trucks = truckCount ? values('Trucks', truckRows, row, headers.filter((h) => counted(vehicleRows, h))) : null;
      const crossing = pedestrianCount
        ? values('Pedestrians', pedestrianRows, row, legColumns.map((l) => l.header))
        : null;

      const interval: Interval = { start: row.start, vehicles: {}, trucks: trucks && {}, pedestrians: crossing && {} };
      for (const [header, { id }] of movements) {
        const vehicles = row.values[header] ?? null;
        const truck = trucks?.[header] ?? null;
        const sum = allVehicles(
          { vehicles, trucks: truck },
          { truckClasses: ['trucks'], ...(trucksIncluded && { allVehiclesClass: 'vehicles' }) },
        );
        interval.vehicles[id] = sum.vehicles;
        if (interval.trucks) interval.trucks[id] = sum.trucks;
        if (trucksIncluded && vehicles !== null && truck !== null && truck > vehicles) {
          add('Trucks', find(truckRows, row)[0]!.row, `${header} has more trucks than vehicles`);
        }
      }
      if (interval.pedestrians) {
        for (const { id, header } of legColumns) interval.pedestrians[id] = crossing![header] ?? null;
      }
      const day = byDate.get(row.date);
      if (day) day.push(interval);
      else byDate.set(row.date, [interval]);

      // A break of an hour or more is a break between two count periods.
      const later = vehicleRows.filter((r) => r.date === row.date && r.start > row.start).map((r) => r.start);
      const next = Math.min(...later);
      if (next > row.start + 15 && next < row.start + 75) {
        add('Vehicles', row.row, `Intersection ${node} has no counts from ${clock(row.start + 15)} to ${clock(next)}`);
      }
    }
    for (const [date, intervals] of byDate) {
      intervals.sort((a, b) => a.start - b.start);
      counts.push({ intersection: String(node), node, date, movements: [...movements.values()], intervals });
    }
  }
  return { counts, problems, notes };
}

/** The times whose rows are blank. A break under an hour is a missing count, which is listed as a problem instead. */
function notCounted(node: number, vehicles: TemplateRow[], unused: TemplateRow[]): string[] {
  return [...new Set(unused.map((r) => r.date))].sort().flatMap((date) => {
    const startsOf = (rows: TemplateRow[]) => new Set(rows.filter((r) => r.date === date).map((r) => r.start));
    const counted = startsOf(vehicles);
    const blank = [...startsOf(unused)].filter((start) => !counted.has(start)).sort((a, b) => a - b);
    const breaks: { start: number; end: number }[] = [];
    for (const start of blank) {
      const last = breaks.at(-1);
      if (last?.end === start) last.end += 15;
      else breaks.push({ start, end: start + 15 });
    }
    const listed = breaks.filter((b) => b.end - b.start >= 60 || !counted.has(b.start - 15) || !counted.has(b.end));
    if (listed.length === 0) return [];
    const times = listed.map((b) => `${clock(b.start)} to ${clock(b.end)}`).join(', ');
    return [`Blank rows at intersection ${node} on ${date} are taken as not counted: ${times}`];
  });
}
