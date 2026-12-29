/** Reads the .txt reports that Synchro exports. Values are copied, never calculated. */
export type ReportKind = 'hcm signal' | 'hcm twsc' | 'hcm awsc' | 'synchro';

export interface ReportMovement {
  /** As printed: a lane group such as NBT, or a lane such as EBLn1 in a stop report. */
  name: string;
  /** In seconds per vehicle. */
  delay: number | null;
  los: string | null;
  vc: number | null;
  /** In feet. */
  queue95: number | null;
  /** The mark Synchro printed with the queue: ~, # or m. */
  queueFlag: string;
  /** In feet. */
  storage: number | null;
}

export interface ReportApproach {
  name: string;
  delay: number | null;
  los: string | null;
}

/** One intersection in one report. */
export interface ReportPage {
  kind: ReportKind;
  /** The Synchro scenario, as printed. */
  scenario: string;
  /** Line of the file where the page starts, counted from 1. */
  line: number;
  node: number;
  name: string;
  /** The volumes the results are for, by movement. */
  volumes: Record<string, number>;
  /** Lanes as printed, such as 2>, by movement. */
  lanes: Record<string, string>;
  movements: ReportMovement[];
  approaches: ReportApproach[];
  delay: number | null;
  /** Null at two-way stops, where the HCM has no LOS for the whole intersection. */
  los: string | null;
  /** Why Synchro printed no result, such as a speed the HCM method doesn't cover. Not an error. */
  noResult: string | null;
  /** Worth a look, but the values are as Synchro printed them. */
  notes: string[];
  /** Anything unreadable, missing or contradictory. The page can't be used. */
  problems: string[];
}

/** Synchro gives the queue at stops in vehicles. */
const FEET_PER_VEHICLE = 25;
const LIMITS = { signal: [10, 20, 35, 55, 80], stop: [10, 15, 25, 35, 50] };

const KINDS: [RegExp, ReportKind][] = [
  [/^HCM 7th Signalized Intersection Summary$/, 'hcm signal'],
  [/^HCM 7th TWSC$/, 'hcm twsc'],
  [/^HCM 7th AWSC$/, 'hcm awsc'],
  [/^Lanes, Volumes, Timings$/, 'synchro'],
];
const MOVEMENT = /^(?:NB|SB|EB|WB|NE|NW|SE|SW)[LTRU]2?$/;
const LANE = /^(?:NB|SB|EB|WB|NE|NW|SE|SW)(?:[LTRU]2?|Ln\d+)$/;
const DIRECTION = /^(?:NB|SB|EB|WB|NE|NW|SE|SW)$/;
/** The rows that start a table with its own columns. */
const TABLE = /^(Movement|Lane Group|Approach|Lane|Major\/Minor|Minor Lane\/Major Mvmt|Intersection|Intersection Summary|Timer.*)$/;

interface Row {
  line: number;
  label: string;
  cells: string[];
}
interface Table {
  label: string;
  columns: { name: string; at: number }[];
  rows: Row[];
}

/** Every intersection in the text of a report. The text can hold more than one report. */
export function readReports(text: string): ReportPage[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const starts = lines.flatMap((line, i) => (/^[^\t]+\t[^\t]/.test(line) && /^\d+: [^\t]*(\t|$)/.test(lines[i + 1] ?? '') ? [i] : []));
  const before = lines.slice(0, starts[0] ?? lines.length).findIndex((l) => l.trim() !== '');
  if (starts.length === 0 || before >= 0) {
    throw new Error(`Line ${before + 1}: this is not a Synchro .txt report`);
  }
  return starts.map((start, i) => readPage(lines.slice(start, starts[i + 1] ?? lines.length), start + 1));
}

function readPage(lines: string[], line: number): ReportPage {
  const [title = '', scenario = ''] = lines[0]!.split('\t').map((c) => c.trim());
  const [, node, name] = /^(\d+): ([^\t]*)/.exec(lines[1]!)!;
  const kind = KINDS.find(([title_]) => title_.test(title))?.[1];
  const page: ReportPage = {
    kind: kind ?? 'synchro', scenario, line, node: Number(node), name: name!.trim(), volumes: {}, lanes: {},
    movements: [], approaches: [], delay: null, los: null, noResult: null, notes: [], problems: [],
  };
  if (!kind) {
    page.problems.push(`"${title}" is not a report this tool reads. Export HCM 7th and Lanes, Volumes, Timings`);
    return page;
  }
  const rows = lines.slice(2).map((text, i): Row => {
    const [label = '', ...cells] = text.split('\t').map((c) => c.trim());
    return { line: line + 2 + i, label, cells };
  });
  const tables: Table[] = [];
  for (const row of rows) {
    if (TABLE.test(row.label)) tables.push({ label: row.label, columns: row.cells.flatMap((c, at) => (c === '' ? [] : [{ name: c, at }])), rows: [] });
    else tables.at(-1)?.rows.push(row);
  }
  const read = new PageReader(page, tables);
  // A message stands on a line of its own, without columns.
  const messages = lines.slice(2).map((l) => l.trim()).filter((l) => l !== '' && !l.includes('\t'));
  const unsignalized = messages.find((m) => /^Control Type: *(Unsignalized|Roundabout)/i.test(m));
  const inputs = tables.some((t) => t.columns.some((c) => MOVEMENT.test(c.name)));
  const unsupported = messages.find((m) => /^HCM 7th Edition methodology/i.test(m));

  if (kind === 'synchro' && unsignalized) {
    page.noResult = unsignalized;
    read.inputs('Lane Group');
    return page;
  }
  if (kind !== 'synchro' && unsupported && !rows.some((r) => /^LnGrp LOS|^HCM Lane LOS/.test(r.label) && r.cells.some((c) => /^[A-F]$/.test(c)))) {
    page.noResult = unsupported;
    if (inputs) read.inputs('Movement');
    return page;
  }
  if (!inputs) {
    page.problems.push(messages[0] ? `No results. Synchro says: ${messages[0]}` : 'No results in the report');
    return page;
  }
  if (kind === 'hcm signal') read.hcmSignal();
  else if (kind === 'synchro') read.synchro(messages);
  else read.stop(kind);
  page.notes.push(...messages.filter((m) => /^HCM 7th|^\* |^Unsignalized Delay|^User approved/i.test(m)));
  checkLos(page);
  return page;
}

class PageReader {
  private page: ReportPage;
  private tables: Table[];

  constructor(page: ReportPage, tables: Table[]) {
    this.page = page;
    this.tables = tables;
  }

  private find(table: string): Table[] {
    return this.tables.filter((t) => t.label === table);
  }

  private row(table: Table | undefined, label: RegExp): Row | undefined {
    const found = table?.rows.filter((r) => label.test(r.label)) ?? [];
    if (found.length !== 1) this.page.problems.push(`${found.length === 0 ? 'No row' : 'More than one row'} "${label.source.replace(/[\^$\\]/g, '')}" under ${table?.label ?? 'the results'}`);
    return found.length === 1 ? found[0] : undefined;
  }

  /** A number with the mark Synchro can print before it. Null for a blank or a dash. */
  private value(row: Row | undefined, at: number, what: string): { value: number; flag: string } | null {
    const text = row?.cells[at] ?? '';
    if (text === '' || text === '-') return null;
    const m = /^([~#m$*]*)\s*(\d+(?:\.\d+)?|\.\d+)$/.exec(text);
    if (!m) {
      this.page.problems.push(`Line ${row!.line}: ${what} is "${text}", which is not a number`);
      return null;
    }
    return { value: Number(m[2]), flag: m[1]! };
  }

  private number(row: Row | undefined, at: number, what: string): number | null {
    return this.value(row, at, what)?.value ?? null;
  }

  private los(row: Row | undefined, at: number, what: string): string | null {
    const text = row?.cells[at] ?? '';
    if (text === '' || text === '-') return null;
    if (/^[A-F]$/.test(text)) return text;
    this.page.problems.push(`Line ${row!.line}: ${what} is "${text}", which is not A to F`);
    return null;
  }

  /** The movements of the page, with their lanes and volumes. */
  inputs(label: 'Movement' | 'Lane Group'): { table: Table; name: string; at: number }[] {
    const { page } = this;
    const seen = new Set<string>();
    return this.find(label).flatMap((table) => {
      const columns = table.columns.filter(({ name }) => {
        // Synchro adds a column such as Ø2 for a phase that serves no movement.
        if (/^\W\d+$/.test(name)) return false;
        if (MOVEMENT.test(name) && !seen.has(name)) return seen.add(name);
        page.problems.push(MOVEMENT.test(name) ? `${name} has two columns` : `"${name}" is not a movement this tool knows`);
        return false;
      });
      if (columns.length === 0) return [];
      const volume = this.row(table, /^Traffic Vol/);
      const future = this.row(table, /^Future Vol/);
      const lanes = this.row(table, /^Lane Configurations/);
      const grown: string[] = [];
      const found = columns.flatMap(({ name, at }) => {
        const entered = this.number(volume, at, `Volume of ${name}`);
        const used = this.number(future, at, `Future volume of ${name}`);
        // A direction with no road here has blank cells.
        if (entered === null && (volume?.cells[at] ?? '') === '') return [];
        if (entered !== null) page.volumes[name] = entered;
        if (entered !== used) grown.push(name);
        page.lanes[name] = lanes?.cells[at] ?? '';
        return [{ table, name, at }];
      });
      if (grown.length > 0) page.notes.push(`Synchro has a growth factor on ${grown.join(', ')}, so the results are for other volumes than the ones entered`);
      return found;
    });
  }

  private intersection(delay: RegExp, los: RegExp | null, table: string): void {
    const rows = this.tables.filter((t) => t.label === table)[0];
    const single = (label: RegExp) => {
      const row = this.row(rows, label);
      return { row, at: row?.cells.findIndex((c) => c !== '') ?? -1 };
    };
    const d = single(delay);
    this.page.delay = this.number(d.row, d.at, 'Intersection delay');
    if (d.row && this.page.delay === null) this.page.problems.push('Intersection delay is blank');
    if (!los) return;
    const l = single(los);
    this.page.los = this.los(l.row, l.at, 'Intersection LOS');
    if (l.row && this.page.los === null) this.page.problems.push('Intersection LOS is blank');
  }

  private signalApproaches(columns: { table: Table; name: string; at: number }[]): void {
    for (const table of new Set(columns.map((c) => c.table))) {
      const [delay, los] = [this.row(table, /^Approach Delay/), this.row(table, /^Approach LOS/)];
      for (const { name, at } of columns.filter((c) => c.table === table)) {
        const approach = { name: name.slice(0, 2), delay: this.number(delay, at, `Approach delay of ${name.slice(0, 2)}`), los: this.los(los, at, `Approach LOS of ${name.slice(0, 2)}`) };
        if (approach.delay !== null || approach.los !== null) this.page.approaches.push(approach);
      }
    }
  }

  hcmSignal(): void {
    const { page } = this;
    const columns = this.inputs('Movement');
    for (const table of new Set(columns.map((c) => c.table))) {
      const [delay, los, vc] = [this.row(table, /^LnGrp Delay/), this.row(table, /^LnGrp LOS/), this.row(table, /^V\/C Ratio/)];
      const free = table.rows.find((r) => /^Unsig. Movement Delay/.test(r.label));
      for (const { name, at } of columns.filter((c) => c.table === table)) {
        const letter = this.los(los, at, `LOS of ${name}`);
        const unsignalized = this.number(free, at, `Unsignalized delay of ${name}`);
        // A movement without its own lane group has a delay of 0.0 and no LOS.
        if (letter === null && !unsignalized) {
          if (this.number(delay, at, `Delay of ${name}`)) page.problems.push(`${name} has a delay but no LOS`);
          continue;
        }
        page.movements.push({
          name, delay: letter === null ? unsignalized : this.number(delay, at, `Delay of ${name}`), los: letter,
          vc: this.number(vc, at, `v/c of ${name}`), queue95: null, queueFlag: '', storage: null,
        });
      }
    }
    this.signalApproaches(columns);
    this.intersection(/^HCM 7th (Control|Ctrl) Delay/, /^HCM 7th LOS/, 'Intersection Summary');
  }

  synchro(messages: string[]): void {
    const { page } = this;
    const columns = this.inputs('Lane Group');
    for (const table of new Set(columns.map((c) => c.table))) {
      const delay = this.row(table, /^Total Delay/);
      const los = this.row(table, /^LOS$/);
      const vc = this.row(table, /^v\/c Ratio/);
      const [half, queue] = [this.row(table, /^Queue Length 50th \(ft\)/), this.row(table, /^Queue Length 95th \(ft\)/)];
      const storage = this.row(table, /^Turn Bay Length \(ft\)/);
      for (const { name, at } of columns.filter((c) => c.table === table)) {
        const letter = this.los(los, at, `LOS of ${name}`);
        const time = this.number(delay, at, `Delay of ${name}`);
        if (letter === null && time === null) continue;
        const q95 = this.value(queue, at, `95% queue of ${name}`);
        const q50 = this.value(half, at, `50% queue of ${name}`);
        if (queue && q95 === null) page.problems.push(`${name} has no 95% queue`);
        if (q95 && q50 && q95.value < q50.value) page.notes.push(`${name}: the 95% queue (${q95.value} ft) is shorter than the 50% queue (${q50.value} ft)`);
        page.movements.push({
          name, delay: time, los: letter, vc: this.number(vc, at, `v/c of ${name}`),
          queue95: q95?.value ?? null, queueFlag: q95?.flag ?? '', storage: this.number(storage, at, `Turn bay length of ${name}`),
        });
      }
    }
    this.signalApproaches(columns);
    const total = this.tables.flatMap((t) => t.rows).map((r) => [r.label, ...r.cells].join(' ')).concat(messages)
      .find((l) => /^Intersection Signal Delay/.test(l));
    const m = /^Intersection Signal Delay[^:]*: *(\d+(?:\.\d+)?)\s+Intersection LOS: *([A-F])/.exec(total ?? '');
    if (!m) page.problems.push('Intersection delay and LOS not found');
    else [page.delay, page.los] = [Number(m[1]), m[2]!];
  }

  stop(kind: 'hcm twsc' | 'hcm awsc'): void {
    const { page } = this;
    const twoWay = kind === 'hcm twsc';
    const columns = this.inputs('Movement');
    const storage = twoWay ? columns[0]?.table.rows.find((r) => /^Storage Length/.test(r.label)) : undefined;
    const lanes = this.find(twoWay ? 'Minor Lane/Major Mvmt' : 'Lane')[0];
    const delay = this.row(lanes, /^HCM (Ctrl Dly|Control Delay)/);
    const los = this.row(lanes, /^HCM Lane LOS/);
    const vc = this.row(lanes, /^HCM Lane V\/C Ratio/);
    const queue = this.row(lanes, /^HCM 95th/);
    for (const { name, at } of lanes?.columns ?? []) {
      if (!LANE.test(name)) {
        page.problems.push(`"${name}" is not a lane or movement this tool knows`);
        continue;
      }
      const time = this.number(delay, at, `Delay of ${name}`);
      const vehicles = this.value(queue, at, `95% queue of ${name}`);
      const letter = this.los(los, at, `LOS of ${name}`);
      // Through traffic that never stops has dashes.
      if (time === null && vehicles === null && letter === null) continue;
      if (time === null || vehicles === null || letter === null) page.problems.push(`${name} has only some of delay, LOS and 95% queue`);
      const column = columns.find((c) => c.name === name);
      const bay = column && storage?.cells[column.at];
      page.movements.push({
        name, delay: time, los: letter, vc: this.number(vc, at, `v/c of ${name}`),
        queue95: vehicles === null ? null : Math.round(vehicles.value * FEET_PER_VEHICLE * 10) / 10, queueFlag: vehicles?.flag ?? '',
        storage: column && bay && /^\d+$/.test(bay) && bay !== '0' ? Number(bay) : null,
      });
    }
    const table = this.find('Approach')[0];
    const [d, l] = [this.row(table, /^HCM (Ctrl Dly|Control Delay)/), this.row(table, /^HCM LOS/)];
    for (const { name, at } of table?.columns ?? []) {
      if (DIRECTION.test(name)) page.approaches.push({ name, delay: this.number(d, at, `Delay of ${name}`), los: this.los(l, at, `LOS of ${name}`) });
      else page.problems.push(`"${name}" is not an approach this tool knows`);
    }
    if (twoWay) this.intersection(/^Int Delay/, null, 'Intersection');
    else this.intersection(/^Intersection Delay/, /^Intersection LOS/, 'Intersection');
  }
}

/** The LOS has to fit the delay beside it. If not, a value was read from the wrong place. */
function checkLos(page: ReportPage): void {
  const limits = LIMITS[page.kind === 'hcm signal' || page.kind === 'synchro' ? 'signal' : 'stop'];
  const letter = (delay: number) => 'ABCDEF'[limits.filter((limit) => delay > limit).length];
  const check = (what: string, delay: number | null, los: string | null, vc: number | null) => {
    if (los === null) return;
    if (delay === null) page.problems.push(`${what} has LOS ${los} but no delay`);
    // A rounded delay can stand on either side of a limit. The HCM also gives F when v/c is over 1.
    else if (![delay - 0.05, delay + 0.05].some((d) => letter(d) === los) && !(los === 'F' && vc !== null && vc >= 1)) {
      page.problems.push(`${what} has LOS ${los}, which does not fit a delay of ${delay} s`);
    }
  };
  if (page.movements.length === 0) page.problems.push('No movement has a result');
  for (const m of page.movements) check(m.name, m.delay, m.los, m.vc);
  for (const a of page.approaches) check(`Approach ${a.name}`, a.delay, a.los, null);
  check('The intersection', page.delay, page.los, null);
}
