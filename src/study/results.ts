import {
  findPeakHour,
  hourIntervals,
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
  LEG_NAMES,
} from '../counts/template.ts';
import { encodeText } from '../synchro/encoding.ts';
import { type Direction, type Network, readNetwork } from '../synchro/network.ts';
import { readUtdf } from '../synchro/utdf.ts';
import type { Movement } from '../model/movement.ts';
import type { Sheet } from '../volumes/passByTable.ts';
import { type Future, findFuture, isWholePercent, number, percent as readPercent, readSettings } from './future.ts';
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
  /** Counted columns that Synchro has under another name, or not at all. */
  names: NameToSet[];
  /** Synchro nodes where a required name is not matched yet. */
  waiting: Set<number>;
}

/** A counted approach or movement that the engineer has to match to the Synchro network. */
export interface NameToSet {
  intid: number;
  /** Such as NB, or EBT for one movement. */
  column: string;
  vehicles: number;
  value: string | null;
  options: string[];
  /** Nothing is calculated at the intersection until this is matched. */
  required: boolean;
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
  /** The peak hour is the first or last hour of the count times, so the real one can be outside them. */
  peakAtEdge: 'first' | 'last' | null;
  skipped: string[];
  /** The count behind the results. Null without a peak hour. */
  count: IntersectionCount | null;
  volumes: Record<string, number> | null;
  /** The movements that `volumes` has. */
  movements: Movement[];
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
  future: Future;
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

const isDirection = (text: string): text is Direction => text in LEG_NAMES;

/** Synchro's name for a column of the file. Most columns already have it. */
function synchroName(file: CountFile, intid: unknown, header: string): string {
  const own = file.names[`${intid}|${header}`];
  if (own) return own;
  const leg = Object.keys(LEG_NAMES).find((d) => sameHeader(LEG_NAMES[d as Direction], header));
  if (leg) {
    const to = file.names[`${intid}|${leg}`];
    return to && isDirection(to) ? LEG_NAMES[to] : header;
  }
  const to = file.names[`${intid}|${header.slice(0, 2)}`];
  return to ? to + header.slice(2) : header;
}

/** The value in the file, before any correction. The header is the one in the file. */
export function fileValue(file: CountFile, sheet: string, row: number, header: string): unknown {
  const rows = findSheet(file.sheets, sheet)?.rows;
  const column = rows?.[0]?.findIndex((h) => sameHeader(h, header)) ?? -1;
  return column < 0 ? null : (rows?.[row - 1]?.[column] ?? null);
}

/**
 * A newer version of a count file in the place of the old one, with its matches to Synchro. A correction stays
 * where the same intersection, date and time still has the value that was corrected, also when the row moved.
 */
export function replaceCount(study: Study, id: string, next: CountFile): { study: Study; dropped: number } {
  const old = study.countFiles.find((f) => f.id === id)!;
  const places = (file: CountFile, sheet: string) => {
    const rows = findSheet(file.sheets, sheet)?.rows ?? [];
    const columns = ['INTID', 'Date', 'Time'].map((name) => (rows[0] ?? []).findIndex((h) => sameHeader(h, name)));
    return rows.map((row) => columns.map((c) => String(row[c] ?? '')).join('|'));
  };
  const known = new Map<string, { before: string[]; after: string[] }>();
  let dropped = 0;
  const corrections = Object.fromEntries(Object.entries(study.corrections).flatMap(([key, correction]) => {
    const [file, sheet, row, header] = key.split('|') as [string, string, string, string];
    if (file !== id) return [[key, correction]];
    if (!known.has(sheet)) known.set(sheet, { before: places(old, sheet), after: places(next, sheet) });
    const { before, after } = known.get(sheet)!;
    const place = before[Number(row) - 1];
    const at = after.indexOf(place ?? '');
    const same = at > 0 && at === after.lastIndexOf(place!) && fileValue(old, sheet, Number(row), header) === fileValue(next, sheet, at + 1, header);
    if (!same) { dropped += 1; return []; }
    return [[cellKey(id, sheet, at + 1, header), correction]];
  }));
  const file: CountFile = { ...next, id, trucksIncluded: old.trucksIncluded, nodes: old.nodes, names: old.names };
  return { dropped, study: { ...study, corrections, countFiles: study.countFiles.map((f) => (f.id === id ? file : f)) } };
}

/** Problems of whole rows, with the same one on several rows as one line. */
export function groupRows(problems: readonly TemplateProblem[]): { sheet: SheetName; message: string; rows: number[] }[] {
  const groups = new Map<string, { sheet: SheetName; message: string; rows: number[] }>();
  for (const { sheet, message, row } of problems) {
    const key = `${sheet}|${message}`;
    if (!groups.has(key)) groups.set(key, { sheet, message, rows: [] });
    if (row !== null) groups.get(key)!.rows.push(row);
  }
  return [...groups.values()];
}
export const rowsText = (rows: number[]): string =>
  (rows.length === 0 ? '' : rows.length === 1 ? ` row ${rows[0]}` : `, ${rows.length} rows from row ${Math.min(...rows)}`);

/** The column of the file that a Synchro name comes from in one row. */
export function fileHeader(file: CountFile, sheet: string, row: number, name: string): string {
  if (Object.keys(file.names).length === 0) return name;
  const rows = findSheet(file.sheets, sheet)?.rows;
  const headers = (rows?.[0] ?? []).map((h) => String(h ?? '').trim());
  const intid = rows?.[row - 1]?.[headers.findIndex((h) => sameHeader(h, 'INTID'))];
  const renamed = headers.filter((h) => h !== '' && !sameHeader(synchroName(file, intid, h), h));
  return renamed.find((h) => sameHeader(synchroName(file, intid, h), name)) ?? name;
}

/** The cell a correction stands for: a number when it is one, empty when it is empty, else the text itself. */
export const correctedValue = ({ value }: Correction): unknown => {
  const text = value.trim();
  const count = number(text);
  return text === '' ? null : count !== null && Number.isInteger(count) && count >= 0 ? count : text;
};

/** The sheets with the corrections and node numbers of the study put in. The file's own sheets don't change. */
function usedSheets(file: CountFile, corrections: Study['corrections']): { sheets: Sheet[]; clashes: TemplateProblem[] } {
  const clashes: TemplateProblem[] = [];
  const own = Object.entries(corrections).flatMap(([key, correction]) => {
    const [id, sheet, row, header] = key.split('|');
    return id === file.id ? [{ sheet: sheet!, row: Number(row), header: header!, value: correctedValue(correction) }] : [];
  });
  const sheets = file.sheets.map((sheet) => {
    const headers = sheet.rows[0] ?? [];
    const column = (header: string) => headers.findIndex((h) => sameHeader(h, header));
    const rows = sheet.rows.map((row) => [...row]);
    const set = (row: number, at: number, value: unknown) => {
      const cells = rows[row];
      if (at < 0 || !cells) return;
      while (cells.length <= at) cells.push(null);
      cells[at] = value;
    };
    for (const c of own) if (sameHeader(sheet.name, c.sheet)) set(c.row - 1, column(c.header), c.value);
    const intid = column('INTID');
    if (intid >= 0) {
      const names = [...headers];
      const movesOf = new Map<unknown, { from: number; to: string }[]>();
      for (let row = 1; row < rows.length; row++) {
        const before = [...rows[row]!];
        const id = before[intid];
        const moves = movesOf.get(id) ?? headers.flatMap((h, from) => {
          const text = String(h ?? '').trim();
          const to = text === '' ? text : synchroName(file, id, text);
          return sameHeader(to, text) ? [] : [{ from, to }];
        });
        movesOf.set(id, moves);
        // Every renamed column is emptied first, because one can take the name of another.
        for (const { from } of moves) set(row, from, null);
        for (const { from, to } of moves) {
          let at = names.findIndex((h) => sameHeader(h, to));
          if (at < 0) at = names.push(to) - 1;
          if ((rows[row]![at] ?? null) !== null) {
            const name = SHEETS.find((s) => sameHeader(sheet.name, s)) ?? 'Vehicles';
            clashes.push({ sheet: name, row: row + 1, message: `${to} has counts in two columns` });
            set(row, at, null);
          } else set(row, at, before[from]);
        }
        const node = file.nodes[String(id)];
        if (node !== undefined) set(row, intid, node);
      }
      rows[0] = names;
    }
    return { name: sheet.name, rows };
  });
  return { sheets, clashes };
}

const EMPTY: Network = { units: null, nodes: [], legs: [], movements: [], problems: [] };

function readFile(file: CountFile, study: Study, network: Network | null): FileResult {
  const { sheets, clashes } = usedSheets(file, study.corrections);
  const template = readCountTemplate(sheets);
  template.problems.unshift(...clashes);
  const vehicles = findSheet(file.sheets, 'Vehicles')?.rows ?? [];
  const column = vehicles[0]?.findIndex((h) => sameHeader(h, 'INTID')) ?? -1;
  // The template can have INTIDs filled in ahead that were never counted.
  const intids = [...new Set(template.vehicles.map((r) => vehicles[r.row - 1]?.[column]).filter((v): v is number => typeof v === 'number'))];
  // Without a network the movements can't be named, so only the problems of the sheets themselves are shown.
  const matched = network
    ? matchTemplate(template, network, { trucksIncluded: file.trucksIncluded ?? true })
    : { counts: [], problems: template.problems, notes: [] };
  const names = network ? namesToSet(file, network, intids, column) : [];
  // Until the names are set, every turn there would be listed as missing or not in Synchro.
  const waiting = new Set(names.filter((n) => n.value === null && n.required).map((n) => file.nodes[n.intid] ?? n.intid));
  const about = (message: string) => Number(/ at intersection (\d+)/.exec(message)?.[1] ?? NaN);
  const own = new Set(template.problems);
  const nodeOf = new Map(SHEETS.flatMap((sheet, i) =>
    [template.vehicles, template.trucks, template.pedestrians][i]!.map((r) => [`${sheet} ${r.row}`, r.node] as const)));
  const problems = matched.problems.filter((p) =>
    own.has(p) || !waiting.has(p.row === null ? about(p.message) : nodeOf.get(`${p.sheet} ${p.row}`) ?? NaN));
  for (const node of waiting) {
    const open = names.filter((n) => n.value === null && n.required && (file.nodes[n.intid] ?? n.intid) === node).map((n) => n.column);
    problems.push({ sheet: 'Vehicles', row: null, message: `${open.join(', ')} at intersection ${node} ${open.length === 1 ? 'has' : 'have'} no Synchro name yet. Match under Count locations` });
  }
  return { file, template, ...matched, problems, hasTrucks: hasTrucks(template), intids, names, waiting };
}

/** Counted approaches and movements that the Synchro network has no such name for. */
function namesToSet(file: CountFile, network: Network, intids: number[], intidColumn: number): NameToSet[] {
  const rows = findSheet(file.sheets, 'Vehicles')?.rows ?? [];
  const headers = (rows[0] ?? []).map((h) => String(h ?? '').trim().toUpperCase());
  return intids.flatMap((intid) => {
    const node = file.nodes[intid] ?? intid;
    const movements = network.movements.filter((m) => m.node === node).map((m) => m.name);
    if (movements.length === 0) return [];
    const legs = network.legs.filter((l) => l.node === node).map((l) => l.direction as string);
    const totals = new Map<string, number>();
    const here = rows.slice(1).filter((r) => r[intidColumn] === intid);
    headers.forEach((h, i) => {
      if (!/^(NB|SB|EB|WB|NE|NW|SE|SW)[LTRU]2?$/.test(h)) return;
      const values = here.map((r) => r[i]).filter((v): v is number => typeof v === 'number');
      if (values.length > 0) totals.set(h, values.reduce((x, y) => x + y, 0));
    });
    const counted = [...new Set([...totals.keys()].map((h) => h.slice(0, 2)))];
    const vehicles = (approach: string) => [...totals].reduce((sum, [h, n]) => sum + (h.startsWith(approach) ? n : 0), 0);
    const taken = (options: string[], used: (string | undefined)[], own: string | undefined) =>
      options.filter((o) => o === own || !used.includes(o));

    // Where one approach has another name, one with the same name can still be another road, so the engineer picks all.
    const other = counted.some((a) => vehicles(a) > 0 && !legs.includes(a));
    const valueOf = (a: string) => file.names[`${intid}|${a}`] ?? (!other && legs.includes(a) ? a : undefined);
    const approaches = !other ? [] : counted.flatMap((column): NameToSet[] => {
      const own = valueOf(column);
      const options = taken(legs, counted.map(valueOf), own);
      // An approach nobody used needs a match only when Synchro has a road left for it.
      if (vehicles(column) === 0 && options.length === 0) return [];
      return [{ intid, column, vehicles: vehicles(column), value: own ?? null, options, required: vehicles(column) > 0 }];
    });
    const open = approaches.filter((a) => a.value === null).map((a) => a.column);
    // Synchro can have two turns to one side, such as EBL and EBL2. Counts name only one, and the same name
    // can be the other turn in Synchro, so every turn of that approach is matched by the engineer.
    const double = (approach: string | undefined) => approach !== undefined && movements.some((m) => m.startsWith(approach) && m.endsWith('2'));
    const turns = [...totals.keys()].filter((h) => {
      const approach = h.slice(0, 2);
      const ownNames = [...totals.keys()].some((x) => x.startsWith(approach) && x.endsWith('2'));
      return !h.endsWith('U') && !open.includes(approach) && !ownNames && double(valueOf(approach));
    });
    const turnNames = turns.map((column): NameToSet => {
      const approach = valueOf(column.slice(0, 2))!;
      const own = file.names[`${intid}|${column}`];
      const options = taken(movements.filter((m) => m.startsWith(approach) && !m.endsWith('U')), turns.map((h) => file.names[`${intid}|${h}`]), own);
      return { intid, column, vehicles: totals.get(column)!, value: own ?? null, options, required: options.length > 0 };
    });
    const singles = [...totals.keys()].filter((h) => {
      if (turns.includes(h) || totals.get(h) === 0 || h.endsWith('U') || open.includes(h.slice(0, 2))) return false;
      const { [`${intid}|${h}`]: _, ...others } = file.names;
      return !movements.includes(synchroName({ ...file, names: others }, intid, h));
    });
    const singleNames = singles.map((column): NameToSet => {
      const own = file.names[`${intid}|${column}`];
      const used = headers.filter((h) => (totals.get(h) ?? 0) > 0 && h !== column).map((h) => synchroName(file, intid, h));
      return { intid, column, vehicles: totals.get(column)!, value: own ?? null, options: taken(movements, used, own), required: true };
    });
    return [...approaches, ...turnNames, ...singleNames];
  });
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
  const locations = JSON.stringify([study.existingNetwork, files.map((f) => [f.file.id, f.intids.map((id) => f.file.nodes[id] ?? id), f.file.names])]);
  if (network && files.length > 0 && study.locationsConfirmed !== locations) setupErrors.push('Count locations not confirmed');

  const slots = new Map<string, Slot>();
  for (const period of periods) {
    const inPeriod = nodes.map((node) => findSlot(study, files, node, period));
    addPeaks(study, network, period, inPeriod);
    for (const slot of inPeriod) slots.set(slotKey(slot.node, period.id), slot);
  }
  const base = { networks, network, files, nodes, uncounted, periods, slots, setupErrors, locations };
  return { ...base, future: findFuture(study, base) };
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

  if (file?.waiting.has(node)) errors.push('Synchro names not matched (Setup, Count locations)');

  const rowsOf = (rows: TemplateRow[]) =>
    rows.filter((r) => r.node === node && r.date === date && inside(r.start)).sort((a, b) => a.start - b.start);
  const rows: Slot['rows'] = {
    Vehicles: file ? rowsOf(file.template.vehicles) : [],
    Trucks: file ? rowsOf(file.template.trucks) : [],
    Pedestrians: file ? rowsOf(file.template.pedestrians) : [],
  };
  // Trucks can be counted in one period and not in another.
  const trucksCounted = rows.Trucks.some((r) => Object.values(r.values).some((v) => v !== null));
  if (file?.file.trucksIncluded === false && !trucksCounted) errors.push('No truck counts, and Vehicles excludes trucks, so the total is not known');
  const signature = JSON.stringify([
    date,
    file?.file.trucksIncluded,
    SHEETS.map((s) => rows[s].map((r) => [r.start, r.values])),
    trucksCounted ? null : (study.truckPercents[key] ?? ''),
  ]);
  return {
    node, period, dates, date, file, rows, errors, trucksCounted, signature,
    peak: null, peakAtEdge: null, skipped: [], count: null, volumes: null, movements: [], factors: null,
    checked: study.checked[key] === signature,
  };
}

function addPeaks(study: Study, network: Network | null, period: Period, slots: Slot[]): void {
  const window = periodWindow(period);
  if (typeof window === 'string') return;
  const countOf = (slot: Slot): IntersectionCount | null => {
    const count = slot.file?.counts.find((c) => c.node === slot.node && c.date === slot.date);
    if (!count || slot.errors.length > 0) return null;
    // A U-turn counted as 0 all day adds nothing, and at a node with two left turns it would have no place to go.
    const unused = (id: string) => count.intervals.every((i) => i.vehicles[id] === 0);
    return { ...count, movements: count.movements.filter((m) => m.turn !== 'uturn' || !unused(m.id)) };
  };
  const usable = slots.flatMap((slot) => { const count = countOf(slot); return count ? [{ slot, count }] : []; });

  const search = (group: typeof usable): void => {
    if (group.length === 0) return;
    let peak: PeakHour;
    try {
      peak = findPeakHour(group.map((g) => g.count), window);
    } catch (error) {
      // Say which counts are in the way, not only that no hour is complete.
      const gaps = group.flatMap(({ count }) => {
        for (let start = window.start; start + 60 <= window.end; start += 15) {
          const rows = hourIntervals(count, start);
          if (!Array.isArray(rows)) return [`intersection ${rows.intersection}, ${readable(network, rows.intersection, rows.message)}`];
        }
        return [];
      });
      const message = [readable(network, 0, (error as Error).message), ...gaps.slice(0, 5)].join('; ');
      for (const { slot } of group) slot.errors.push(message);
      return;
    }
    const skipped = peak.skipped.map(({ start, problems }) =>
      `${formatTime(start)}: ${problems.map((p) => `intersection ${p.intersection}, ${readable(network, p.intersection, p.message)}`).join('; ')}`);
    for (const { slot, count } of group) {
      slot.peak = peak.start;
      // With one hour in the count times there is nothing on either side to compare.
      if (window.end - window.start > 60) slot.peakAtEdge = peak.start === window.start ? 'first' : peak.start === window.end - 60 ? 'last' : null;
      slot.skipped = skipped;
      addVolumes(study, network, slot, count, peak.start);
      // The busiest hour can be one that was left out. Only the engineer can say it isn't.
      const own = peak.skipped.flatMap(({ problems }) => problems.filter((p) => p.intersection === count.intersection).map((p) => readable(network, p.intersection, p.message)));
      if (own.length > 0) slot.errors.push(`Peak hour not certain: ${[...new Set(own)].slice(0, 3).join(', ')}. Enter the count, or change the count times on Setup`);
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

/** The heavy vehicle % typed for an intersection in one period, or null when it can't be used. */
function typedPercent(study: Study, slot: Slot): number | null {
  const typed = study.truckPercents[slotKey(slot.node, slot.period.id)]?.trim() ?? '';
  const value = readPercent(typed);
  return value !== null && isWholePercent(value) ? value : null;
}

/**
 * PHF, heavy vehicle % and pedestrians for movements that open after the counts, on approaches that were counted.
 * They had no vehicles, so they follow the rule for a movement with few: the values of their approach.
 */
export function laterFactors(study: Study, slot: Slot, later: Movement[]): MovementFactors[] {
  const settings = readSettings(study);
  const { count, peak } = slot;
  // Without factors the count has an error of its own, such as more trucks than vehicles.
  if (!settings || !count || peak === null || slot.factors === null) return [];
  const none = Object.fromEntries(later.map((m) => [m.id, 0]));
  const percent = slot.trucksCounted ? null : typedPercent(study, slot);
  const all: IntersectionCount = {
    ...count, movements: [...count.movements, ...later],
    intervals: count.intervals.map((i) => ({ ...i, vehicles: { ...i.vehicles, ...none }, trucks: i.trucks && { ...i.trucks, ...none } })),
  };
  return peakHourFactors(all, peak, { ...settings, ...(percent !== null && { enteredTruckPercent: Object.fromEntries(all.movements.map((m) => [m.id, percent])) }) })
    .filter((f) => later.some((m) => m.id === f.movements[0]));
}

function addVolumes(study: Study, network: Network | null, slot: Slot, count: IntersectionCount, start: number): void {
  const typed = study.truckPercents[slotKey(slot.node, slot.period.id)]?.trim() ?? '';
  const percent = typedPercent(study, slot);
  if (!slot.trucksCounted && typed !== '' && percent === null) slot.errors.push('Heavy vehicle % must be a whole number from 0 to 100, as in Synchro');
  const entered = !slot.trucksCounted && percent !== null
    ? { enteredTruckPercent: Object.fromEntries(count.movements.map((m) => [m.id, percent])) }
    : {};
  try {
    slot.volumes = hourVolumes(count, start);
    slot.movements = count.movements;
    slot.count = count;
    const settings = readSettings(study);
    if (!settings) {
      slot.errors.push('PHF and heavy vehicle settings missing (Growth and PHF)');
      return;
    }
    slot.factors = peakHourFactors(count, start, {
      ...settings,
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
    rows.filter((r) => r.node === node && r.values[header] === null)
      .flatMap((r) => {
        const column = fileHeader(file.file, sheet, r.row, header);
        // A column with this name can be matched to another movement, and its counts must stay.
        const intid = file.intids.find((id) => (file.file.nodes[id] ?? id) === node);
        return sameHeader(synchroName(file.file, intid, column), header) ? [cellKey(file.file.id, sheet, r.row, column)] : [];
      });
  return [...cells('Vehicles', file.template.vehicles), ...(file.hasTrucks ? cells('Trucks', file.template.trucks) : [])];
}
