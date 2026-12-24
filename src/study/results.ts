import {
  findPeakHour,
  hourVolumes,
  type IntersectionCount,
  type PeakHour,
} from '../counts/counts.ts';
import { type MovementFactors, peakHourFactors } from '../counts/factors.ts';
import {
  type CountTemplate,
  hasTrucks,
  matchTemplate,
  readCountTemplate,
  type TemplateCount,
  type TemplateProblem,
  type TemplateRow,
} from '../counts/template.ts';
import { encodeText } from '../synchro/encoding.ts';
import { type Network, readNetwork } from '../synchro/network.ts';
import { readUtdf } from '../synchro/utdf.ts';
import type { Sheet } from '../volumes/passByTable.ts';
import {
  cellKey,
  type Correction,
  type CountFile,
  type Day,
  formatTime,
  type NetworkFile,
  parseTime,
  type Period,
  slotKey,
  type Study,
} from './study.ts';

export type SheetName = TemplateProblem['sheet'];
export const SHEETS: readonly SheetName[] = ['Vehicles', 'Trucks', 'Pedestrians'];

export interface FileResult {
  file: CountFile;
  template: CountTemplate;
  counts: TemplateCount[];
  problems: TemplateProblem[];
  notes: string[];
  hasTrucks: boolean;
  /** INTIDs as written in the file, in file order. */
  intids: number[];
}

/** One intersection in one period. */
export interface Slot {
  node: number;
  period: Period;
  /** Count days that fall in this period. */
  dates: string[];
  date: string | null;
  file: FileResult | null;
  /** The template rows inside the count times. */
  rows: Record<SheetName, TemplateRow[]>;
  /** What stops the results, or has to be entered. */
  errors: string[];
  peak: number | null;
  skipped: string[];
  volumes: Record<string, number> | null;
  factors: MovementFactors[] | null;
  trucksCounted: boolean;
  checked: boolean;
  /** Changes whenever a count or an entered value changes. */
  signature: string;
}

export interface Results {
  networks: Map<string, Network>;
  network: Network | null;
  files: FileResult[];
  /** Counted intersections. */
  nodes: number[];
  /** Intersections in the existing network with no count. */
  uncounted: number[];
  periods: Period[];
  slots: Map<string, Slot>;
  setupErrors: string[];
  locations: string;
}

const networkCache = new WeakMap<NetworkFile, Network>();
export function networkOf(file: NetworkFile): Network {
  let network = networkCache.get(file);
  if (!network) {
    network = readNetwork(readUtdf(encodeText(file.text, file.encoding)));
    networkCache.set(file, network);
  }
  return network;
}

const DAYS: Day[] = ['Sunday', 'Weekday', 'Weekday', 'Weekday', 'Weekday', 'Weekday', 'Saturday'];
const dayOf = (date: string): Day => DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;

export const sameHeader = (a: unknown, b: string): boolean => String(a ?? '').trim().toLowerCase() === b.toLowerCase();
const findSheet = (sheets: readonly Sheet[], name: string) => sheets.find((s) => sameHeader(s.name, name));

/** The value in the file, before any correction. */
export function fileValue(file: CountFile, sheet: string, row: number, header: string): unknown {
  const rows = findSheet(file.sheets, sheet)?.rows;
  const column = rows?.[0]?.findIndex((h) => sameHeader(h, header)) ?? -1;
  return column < 0 ? null : (rows?.[row - 1]?.[column] ?? null);
}

/** The cell a correction stands for: a number when it is one, empty when it is empty, else the text itself. */
export const correctedValue = ({ value }: Correction): unknown => {
  const text = value.trim();
  return text === '' ? null : /^\d+$/.test(text) ? Number(text) : text;
};

/** The sheets with the corrections and node numbers of the study put in. The file's own sheets don't change. */
function usedSheets(file: CountFile, corrections: Study['corrections']): Sheet[] {
  const own = Object.entries(corrections).flatMap(([key, correction]) => {
    const [id, sheet, row, header] = key.split('|');
    return id === file.id ? [{ sheet: sheet!, row: Number(row), header: header!, value: correctedValue(correction) }] : [];
  });
  return file.sheets.map((sheet) => {
    const headers = sheet.rows[0] ?? [];
    const column = (header: string) => headers.findIndex((h) => sameHeader(h, header));
    const rows = [...sheet.rows];
    const set = (row: number, at: number, value: unknown) => {
      if (at < 0 || !rows[row]) return;
      const cells: unknown[] = Array.from({ length: Math.max(rows[row].length, at + 1) }, (_, i) => rows[row]![i] ?? null);
      cells[at] = value;
      rows[row] = cells;
    };
    for (const c of own) if (sameHeader(sheet.name, c.sheet)) set(c.row - 1, column(c.header), c.value);
    const intid = column('INTID');
    if (intid >= 0) {
      for (let row = 1; row < rows.length; row++) {
        const node = file.nodes[String(rows[row]![intid])];
        if (node !== undefined) set(row, intid, node);
      }
    }
    return { name: sheet.name, rows };
  });
}

const EMPTY: Network = { units: null, nodes: [], legs: [], movements: [], problems: [] };

function readFile(file: CountFile, study: Study, network: Network | null): FileResult {
  const template = readCountTemplate(usedSheets(file, study.corrections));
  const vehicles = findSheet(file.sheets, 'Vehicles')?.rows ?? [];
  const column = vehicles[0]?.findIndex((h) => sameHeader(h, 'INTID')) ?? -1;
  const intids = [...new Set(vehicles.slice(1).map((r) => r[column]).filter((v): v is number => typeof v === 'number'))];
  // Without a network the movements can't be named, so only the problems of the sheets themselves are shown.
  const matched = network
    ? matchTemplate(template, network, { trucksIncluded: file.trucksIncluded ?? true })
    : { counts: [], problems: template.problems, notes: [] };
  return { file, template, ...matched, hasTrucks: hasTrucks(template), intids };
}

export function periodWindow(period: Period): { start: number; end: number } | string {
  const [start, end] = [parseTime(period.start), parseTime(period.end)];
  if (start === null || end === null) return `${period.name}: enter count times such as 7:00 AM`;
  if (start % 15 !== 0 || end % 15 !== 0) return `${period.name}: count times must be on a quarter hour`;
  if (end < start + 60) return `${period.name}: count end must be at least 1 hour after count start`;
  return { start, end };
}

/** Names the movement in a message that uses its id, such as "3>7 is missing at 7:15". */
export const readable = (network: Network | null, node: string | number, message: string): string =>
  message
    .replace(/\b(\d+)>(\d+)\b/g, (id, from, to) => movementName(network, Number(node), Number(from), Number(to)) ?? id)
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (time) => { const minutes = parseTime(time); return minutes === null ? time : formatTime(minutes); });

export function movementName(network: Network | null, node: number, from: number, to: number): string | undefined {
  const name = network?.movements.find((m) => m.node === node && m.from === from && m.to === to)?.name;
  if (name || from !== to) return name;
  const direction = network?.legs.find((l) => l.node === node && l.neighbor === from)?.direction;
  return direction && `${direction}U`;
}

/** Calculates everything the Setup and Counts screens show. */
export function calculate(study: Study): Results {
  const networks = new Map(study.networks.map((f) => [f.id, networkOf(f)]));
  const network = networks.get(study.existingNetwork ?? '') ?? null;
  const files = study.countFiles.map((file) => readFile(file, study, network));
  const setupErrors: string[] = [];
  const periods = study.periods.filter((p) => p.used);

  if (periods.length === 0) setupErrors.push('No peak period selected');
  for (const period of periods) {
    const window = periodWindow(period);
    if (typeof window === 'string') setupErrors.push(window);
  }
  if (study.countFiles.length === 0) setupErrors.push('No count file');
  if (!network) setupErrors.push(study.networks.length === 0 ? 'No Synchro network' : 'No Synchro network set for Existing');
  for (const { file } of files) if (file.trucksIncluded === null) setupErrors.push(`${file.name}: Vehicles sheet not set, includes or excludes trucks`);

  const nodes = [...new Set(files.flatMap((f) => f.counts.map((c) => c.node)))].sort((a, b) => a - b);
  const intersections = [...new Set((network ?? EMPTY).movements.map((m) => m.node))];
  const uncounted = intersections.filter((n) => !nodes.includes(n)).sort((a, b) => a - b);
  const locations = JSON.stringify([study.existingNetwork, files.map((f) => [f.file.id, f.intids.map((id) => f.file.nodes[id] ?? id)])]);
  if (network && files.length > 0 && study.locationsConfirmed !== locations) setupErrors.push('Count locations not confirmed');

  const slots = new Map<string, Slot>();
  for (const period of periods) {
    const inPeriod = nodes.map((node) => findSlot(study, files, node, period));
    addPeaks(study, network, period, inPeriod);
    for (const slot of inPeriod) slots.set(slotKey(slot.node, period.id), slot);
  }
  return { networks, network, files, nodes, uncounted, periods, slots, setupErrors, locations };
}

function findSlot(study: Study, files: FileResult[], node: number, period: Period): Slot {
  const key = slotKey(node, period.id);
  const window = periodWindow(period);
  const inside = (start: number) => typeof window !== 'string' && start >= window.start && start < window.end;
  const found = files.flatMap((file) =>
    file.counts
      .filter((c) => c.node === node && dayOf(c.date) === period.day && c.intervals.some((i) => inside(i.start)))
      .map((count) => ({ file, count })),
  );
  const dates = [...new Set(found.map((f) => f.count.date))].sort();
  const chosen = study.dates[key];
  const date = dates.length === 1 ? dates[0]! : dates.includes(chosen ?? '') ? chosen! : null;
  const matches = found.filter((f) => f.count.date === date);
  const file = matches.length === 1 ? matches[0]!.file : null;

  const errors: string[] = [];
  if (typeof window === 'string') errors.push(window);
  else if (dates.length === 0) errors.push(`No ${period.day.toLowerCase()} count from ${period.start} to ${period.end}`);
  else if (date === null) errors.push(`${dates.length} count dates. Select one`);
  else if (matches.length > 1) errors.push(`${date} is in ${matches.length} files: ${matches.map((m) => m.file.file.name).join(', ')}`);
  if (file && file.file.trucksIncluded === null) errors.push('Vehicles sheet not set, includes or excludes trucks (Setup)');

  const rowsOf = (rows: TemplateRow[]) =>
    rows.filter((r) => r.node === node && r.date === date && inside(r.start)).sort((a, b) => a.start - b.start);
  const rows: Slot['rows'] = {
    Vehicles: file ? rowsOf(file.template.vehicles) : [],
    Trucks: file ? rowsOf(file.template.trucks) : [],
    Pedestrians: file ? rowsOf(file.template.pedestrians) : [],
  };
  const trucksCounted = file?.template.trucks.some((r) => r.node === node && Object.values(r.values).some((v) => v !== null)) ?? false;
  const signature = JSON.stringify([
    date,
    file?.file.trucksIncluded,
    SHEETS.map((s) => rows[s].map((r) => [r.start, r.values])),
    trucksCounted ? null : (study.truckPercents[key] ?? ''),
  ]);
  return {
    node, period, dates, date, file, rows, errors, trucksCounted, signature,
    peak: null, skipped: [], volumes: null, factors: null,
    checked: study.checked[key] === signature,
  };
}

function addPeaks(study: Study, network: Network | null, period: Period, slots: Slot[]): void {
  const window = periodWindow(period);
  if (typeof window === 'string') return;
  const countOf = (slot: Slot): IntersectionCount | null =>
    slot.errors.length > 0 ? null : (slot.file?.counts.find((c) => c.node === slot.node && c.date === slot.date) ?? null);
  const usable = slots.flatMap((slot) => { const count = countOf(slot); return count ? [{ slot, count }] : []; });

  const search = (group: typeof usable): void => {
    if (group.length === 0) return;
    let peak: PeakHour;
    try {
      peak = findPeakHour(group.map((g) => g.count), window);
    } catch (error) {
      for (const { slot } of group) slot.errors.push(readable(network, slot.node, (error as Error).message));
      return;
    }
    const skipped = peak.skipped.map(({ start, problems }) =>
      `${formatTime(start)}: ${problems.map((p) => `intersection ${p.intersection}, ${readable(network, p.intersection, p.message)}`).join('; ')}`);
    for (const { slot, count } of group) {
      slot.peak = peak.start;
      slot.skipped = skipped;
      addVolumes(study, network, slot, count, peak.start);
    }
  };
  // A common peak hour needs every intersection, or a missing one would change it without a sign.
  if (study.peakHour === 'own') for (const one of usable) search([one]);
  else if (usable.length === slots.length) search(usable);
  else {
    const missing = slots.filter((s) => !usable.some((u) => u.slot === s)).map((s) => s.node);
    for (const { slot } of usable) slot.errors.push(`Network peak hour needs intersection ${missing.join(', ')}`);
  }
}

function addVolumes(study: Study, network: Network | null, slot: Slot, count: IntersectionCount, start: number): void {
  const typed = study.truckPercents[slotKey(slot.node, slot.period.id)]?.trim() ?? '';
  const percent = /^\d+(\.\d+)?$/.test(typed) && Number(typed) <= 100 ? Number(typed) : null;
  if (!slot.trucksCounted && typed !== '' && percent === null) slot.errors.push('Heavy vehicles must be a percent from 0 to 100');
  const entered = !slot.trucksCounted && percent !== null
    ? { enteredTruckPercent: Object.fromEntries(count.movements.map((m) => [m.id, percent])) }
    : {};
  try {
    slot.volumes = hourVolumes(count, start);
    slot.factors = peakHourFactors(count, start, {
      cutoff: study.cutoff,
      defaultTruckPercent: study.defaultTruckPercent,
      phfMethod: study.phfMethod,
      ...entered,
    });
  } catch (error) {
    slot.errors.push(readable(network, slot.node, (error as Error).message));
    return;
  }
  if (slot.factors.some((f) => f.truckPercent === null)) {
    slot.errors.push(slot.trucksCounted ? 'Truck counts missing in the peak hour' : 'No truck counts. Enter heavy vehicle %');
  }
}

const ORDER = ['EB', 'WB', 'NB', 'SB', 'NE', 'NW', 'SE', 'SW'];
const TURN_ORDER = 'LTRU';
/** Synchro's report order: EBL first. */
export const byMovement = (a: string, b: string): number => {
  const rank = (name: string) => ORDER.indexOf(name.slice(0, 2)) * 100 + TURN_ORDER.indexOf(name[2] ?? '') * 10 + (name[3] ? 1 : 0);
  return rank(a) - rank(b);
};

/** A name for an intersection from its streets, such as "Main St and 1st Ave". */
export function nodeName(network: Network | null, node: number): string {
  const legs = network?.legs.filter((l) => l.node === node) ?? [];
  const description = network?.nodes.find((n) => n.id === node)?.description.trim();
  if (description) return description;
  const street = (directions: string[]) => [...new Set(legs.filter((l) => directions.includes(l.direction)).map((l) => l.street.trim()).filter(Boolean))];
  const names = [...new Set([...street(['EB', 'WB']), ...street(['NB', 'SB']), ...street(['NE', 'NW', 'SE', 'SW'])])];
  return names.length > 0 ? names.join(' and ') : 'No street name';
}

/** Where a problem of a count file can be corrected on the Counts screen. */
export function locate(results: Results, file: FileResult, problem: TemplateProblem): { node: number; period: string; header: string | null } | null {
  if (problem.row === null) return null;
  const rows = { Vehicles: file.template.vehicles, Trucks: file.template.trucks, Pedestrians: file.template.pedestrians }[problem.sheet];
  const row = rows.find((r) => r.row === problem.row);
  if (!row) return null;
  for (const slot of results.slots.values()) {
    if (slot.file === file && slot.rows[problem.sheet].includes(row)) {
      return { node: slot.node, period: slot.period.id, header: Object.keys(row.values).find((h) => new RegExp(`\\b${h}\\b`).test(problem.message)) ?? null };
    }
  }
  return null;
}

/** The cells of a movement with no counts at all, to set to 0 when the engineer says no one used it. */
export function blankCells(file: FileResult, node: number, header: string): string[] {
  const cells = (sheet: SheetName, rows: TemplateRow[]) =>
    rows.filter((r) => r.node === node && r.values[header] === null).map((r) => cellKey(file.file.id, sheet, r.row, header));
  return [...cells('Vehicles', file.template.vehicles), ...(file.hasTrucks ? cells('Trucks', file.template.trucks) : [])];
}
