import { hourIntervals, quarterTotals } from '../counts/counts.ts';
import type { AreaNetwork } from '../study/area.ts';
import { findAssumptions } from '../study/assumptions.ts';
import { findChecks } from '../study/checks.ts';
import { GAP_LIMIT, number } from '../study/future.ts';
import { partsOf } from '../study/parts.ts';
import { byMovement, fileValue, movementName, nodeName, periodWindow, type Results, type Slot } from '../study/results.ts';
import { endNodes, show } from '../study/routing.ts';
import type { ExportFile, Plan, ScenarioResult } from '../study/scenarios.ts';
import { formatTime, slotKey, type Study } from '../study/study.ts';
import type { DevelopmentResult } from '../study/trips.ts';

export interface ReportInput {
  study: Study;
  results: Results;
  plan: Plan;
  scenarios: ScenarioResult[];
  files: ExportFile[];
}

export interface PageSetup {
  paper: 'Letter' | 'A4';
  orientation: 'portrait' | 'landscape';
  /** Printed on the first page, such as January 15, 2030. */
  date: string;
}

type Cell = string | number | null | undefined;
interface Row {
  cells: Cell[];
  /** A total, or the title of the rows below it. */
  kind?: 'total' | 'group';
}
type Table = {
  heads: string[];
  rows: (Cell[] | Row)[];
  /** How many columns from the left are text. The others are numbers of equal width. */
  text?: number;
};

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const cell = (value: Cell) => (value === null || value === undefined || value === '' ? '–' : escape(String(value)));
/** Up to 4 decimals, so a step can be calculated again from the page. */
const exact = (value: number) => String(+value.toFixed(4));
const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

function table({ heads, rows, text = 1 }: Table): string {
  const row = (r: Cell[] | Row) => {
    const { cells, kind } = Array.isArray(r) ? { cells: r, kind: undefined } : r;
    if (kind === 'group') return `<tr class="group"><th colspan="${heads.length}">${cell(cells[0])}</th></tr>`;
    return `<tr${kind ? ` class="${kind}"` : ''}>${cells.map((c, i) => (i === 0 ? `<th>${cell(c)}</th>` : `<td${i < text ? ' class="text"' : ''}>${cell(c)}</td>`)).join('')}</tr>`;
  };
  return `<table><thead><tr>${heads.map((h, i) => `<th${i < text ? ' class="text"' : ''}>${escape(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row).join('')}</tbody></table>`;
}
const paragraph = (text: string) => `<p>${escape(text)}</p>`;
const list = (items: string[]) => (items.length === 0 ? '' : `<ul>${items.map((i) => `<li>${escape(i)}</li>`).join('')}</ul>`);
/** Keeps a heading on the page of what follows. */
const block = (title: string, ...content: string[]) => `<section><h3>${escape(title)}</h3>${content.join('')}</section>`;

const long = (title: string, ...content: string[]) => `<section class="long"><h3>${escape(title)}</h3>${content.join('')}</section>`;

/** Every input and step from the counts to the volumes, as a page to print. Values come from the study and are never calculated differently here. */
export function calculationReport(input: ReportInput, { paper, orientation, date }: PageSetup): string {
  const { study, results, files, scenarios } = input;
  const name = study.name.trim() || 'Study without a name';
  const open = scenarios.length - files.filter((f) => f.signature !== '').length;
  const issues = [...new Set(scenarios.flatMap((s) => s.errors.map((e) => e.text)))];
  const draft = scenarios.length === 0 ? 'Draft: no scenarios yet'
    : open > 0 ? `Draft: ${open} of ${scenarios.length} scenarios and periods are not finished` : '';
  const parts: [string, string][] = [
    ['Inputs', inputs(input)],
    ['Counts and peak hours', counts(input)],
    ['Growth', growth(input)],
    ['Trip generation', trips(input)],
    ['Trip distribution', distribution(input)],
    ['Scenario volumes', volumes(input)],
    ['Checks', checks(input)],
  ];
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${escape(name)}, volume calculations</title><style>
@page { size: ${paper.toLowerCase() === 'a4' ? 'A4' : 'letter'} ${orientation}; margin: 0.6in 0.5in; @bottom-left { content: "${name.replace(/["\\\n<]/g, ' ')}"; font: 8pt Arial, sans-serif; } @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8pt Arial, sans-serif; } }
body { font: 9pt/1.35 Arial, sans-serif; color: #000; margin: 0; }
h1 { font-size: 16pt; margin: 0 0 4pt; }
h2 { font-size: 13pt; margin: 18pt 0 6pt; break-after: avoid; }
h3 { font-size: 10pt; margin: 10pt 0 4pt; break-after: avoid; }
h2 + p { break-after: avoid; }
p, ul { margin: 0 0 6pt; } ul { padding-left: 14pt; }
section { break-inside: avoid-page; } section.long { break-inside: auto; }
table { width: calc(100% - 1pt); border-collapse: collapse; margin: 0 0 8pt; font-size: ${orientation === 'portrait' ? '7' : '8'}pt; font-variant-numeric: tabular-nums; }
thead { display: table-header-group; } tr { break-inside: avoid; }
th, td { border: 0.5pt solid #999; padding: 1.5pt 3pt; text-align: right; }
th.text, td.text, tbody th { text-align: left; font-weight: normal; }
thead th, thead th.text { font-weight: bold; background: #eee; }
tr.total th, tr.total td, tr.group th { font-weight: bold; } tr.group th { background: #f6f6f6; }
.columns table { break-inside: avoid; table-layout: fixed; }
.columns { columns: ${orientation === 'portrait' ? 2 : 3}; column-gap: 14pt; }
.draft { border: 1pt solid #000; padding: 4pt 6pt; }
@media screen { body { max-width: ${orientation === 'portrait' ? '7.5' : '10'}in; margin: 24px auto; } }
</style></head><body>
<h1>Volume calculations</h1>
<p>${escape(name)}<br>${escape(date)}</p>
${draft && `<div class="draft"><strong>${escape(draft)}</strong>${list([...issues.slice(0, 20), ...(issues.length > 20 ? [`${issues.length - 20} more`] : [])])}</div>`}
${parts.map(([title, content], i) => `<h2>${i + 1}. ${title}</h2>${content}`).join('\n')}
</body></html>`;
}

function inputs({ study, results, plan }: ReportInput): string {
  const { network } = results;
  const use = (id: string) => [
    ...(id === study.existingNetwork ? ['Existing'] : []),
    ...study.futureYears.filter((y) => y.network === id).map((y) => y.year.trim()),
    ...study.improvements.filter((m) => m.network === id).map((m) => `${study.futureYears.find((y) => y.id === m.year)?.year.trim() ?? ''} with improvements`),
  ].join(', ');
  const corrections = Object.entries(study.corrections).flatMap(([key, { value, reason }]) => {
    const [id, sheet, row, header] = key.split('|');
    const file = study.countFiles.find((f) => f.id === id);
    if (!file) return [];
    const read = fileValue(file, sheet!, Number(row), header!);
    return [[file.name, `${sheet} row ${row}, ${header}`, reason, read === null ? 'blank' : String(read), value]];
  });
  return [
    block('Files', table({
      heads: ['File', 'Holds', 'Used for'], text: 3,
      rows: [
        ...results.files.map((f) => [f.file.name, `Counts at ${f.intids.length} intersections`, f.file.trucksIncluded === null ? 'Not set if Vehicles includes trucks' : `Vehicles ${f.file.trucksIncluded ? 'includes' : 'excludes'} trucks`]),
        ...study.networks.map((n) => [n.name, 'Synchro network', use(n.id) || 'Not used']),
      ],
    })),
    long('Assumptions', table({
      heads: ['Assumption', 'For', 'Value', 'Source', 'Status'], text: 5,
      rows: findAssumptions(study, results, plan).map((a) => [a.name, a.where, a.value || 'Missing', a.source.trim() || 'Missing', a.confirmed ? 'Confirmed' : 'To confirm']),
    })),
    long('Intersections', table({
      heads: ['Number', 'Name', 'Count'], text: 3,
      rows: [...results.nodes.map((n) => [n, nodeName(network, n), 'Counted']), ...results.uncounted.map((n) => [n, nodeName(network, n), 'None'])],
    })),
    corrections.length === 0 ? '' : block('Corrected counts', table({ heads: ['File', 'Cell', 'Reason', 'In the file', 'Used'], text: 3, rows: corrections })),
  ].join('');
}

const RULES: Record<string, string> = {
  approach: 'approach', intersection: 'intersection', movement: 'movement', default: 'default', entered: 'typed', missing: 'missing', 'no vehicles': 'none',
};

/** The total of every hour that was compared for the peak. */
function hourTotals(slots: Slot[]): { start: number; total: number }[] {
  const window = slots[0] && periodWindow(slots[0].period);
  if (!window || typeof window === 'string' || slots.some((s) => !s.count)) return [];
  const totals: { start: number; total: number }[] = [];
  for (let start = window.start; start + 60 <= window.end; start += 15) {
    const rows = slots.map((s) => ({ count: s.count!, hour: hourIntervals(s.count!, start) }));
    if (!rows.every((r) => Array.isArray(r.hour))) continue;
    totals.push({ start, total: rows.reduce((sum, { count, hour }) => sum + quarterTotals(hour as never, count.movements.map((m) => m.id)).reduce((a, b) => a + b, 0), 0) });
  }
  return totals;
}

function counts({ study, results }: ReportInput): string {
  const { network, periods, nodes, slots } = results;
  const at = (node: number, period: string) => slots.get(slotKey(node, period));
  const text = [
    'The peak hour is the four 15-minute counts in a row with the highest total. All volumes include heavy vehicles.',
    'PHF = peak hour volume ÷ (4 × highest 15-minute volume). The row below it says if the volumes are those of the approach or the intersection.',
    'Heavy vehicle % = heavy vehicles ÷ all vehicles, rounded to a whole percent. The row below it says which volumes were used. A U-turn counts with the left turn.',
    'Pedestrians are those who cross the leg that a turn enters. Through movements have none.',
  ].map(paragraph).join('');
  return text + periods.map((period) => {
    const here = nodes.flatMap((n) => at(n, period.id) ?? []);
    const groups = study.peakHour === 'common' ? [here] : here.map((s) => [s]);
    const hours = groups.flatMap((group) => {
      const totals = hourTotals(group);
      if (totals.length === 0) return [];
      const peak = group[0]!.peak;
      return [table({ heads: [group.length === 1 ? `Intersection ${group[0]!.node}` : 'Hour from', ...totals.map((t) => formatTime(t.start))], rows: [['Vehicles', ...totals.map((t) => `${t.total}${t.start === peak ? ' (peak)' : ''}`)]] })];
    });
    return block(`${period.name}: hours from ${period.start} to ${period.end}`, ...hours) + here.map((s) => slotTable(results, s, nodeName(network, s.node))).join('');
  }).join('');
}

function slotTable(results: Results, s: Slot, name: string): string {
  const title = `${s.node} ${name}, ${s.period.name}`;
  const hour = s.count && s.peak !== null ? hourIntervals(s.count, s.peak) : null;
  if (!s.count || !Array.isArray(hour) || !s.volumes || !s.factors) return block(title, paragraph(`Not finished. ${s.errors.join('. ')}`));
  const list = s.movements.map((m) => ({ ...m, name: movementName(results.network, s.node, Number(m.from), Number(m.to)) ?? m.id })).sort((a, b) => byMovement(a.name, b.name));
  const factor = (id: string) => s.factors!.find((f) => f.movements.includes(id));
  const total = (values: (number | null | undefined)[]) => (values.some((v) => v === null || v === undefined) ? null : (values as number[]).reduce((a, b) => a + b, 0));
  const row = (label: string, of: (id: string) => number | null | undefined, kind?: 'total'): Row => {
    const values = list.map((m) => of(m.id));
    return { cells: [label, ...values, total(values)], ...(kind && { kind }) };
  };
  const plain = (label: string, of: (id: string) => Cell): Row => ({ cells: [label, ...list.map((m) => of(m.id)), ''] });
  const balanced = results.future.balanced.get(s.period.id)?.volumes[String(s.node)];
  return block(title,
    paragraph(`${s.file?.file.name ?? ''}, counted ${s.date}. Peak hour ${formatTime(s.peak!)} to ${formatTime(s.peak! + 60)}.`),
    table({
      heads: ['', ...list.map((m) => m.name), 'Total'],
      rows: [
        ...hour.map((i) => row(formatTime(i.start), (id) => i.vehicles[id])),
        row('Peak hour volume', (id) => s.volumes![id], 'total'),
        ...(balanced ? [row('After balancing', (id) => balanced[id], 'total')] : []),
        ...(s.trucksCounted ? [row('Heavy vehicles', (id) => total(hour.map((i) => i.trucks?.[id])))] : []),
        plain('PHF', (id) => factor(id)?.phf?.toFixed(2)),
        plain('PHF from', (id) => RULES[factor(id)?.phfRule ?? '']),
        plain('Heavy vehicle %', (id) => factor(id)?.truckPercent),
        plain('Heavy vehicle % from', (id) => RULES[factor(id)?.truckRule ?? '']),
        plain('Pedestrians', (id) => factor(id)?.pedestrians),
      ],
    }));
}

function growth({ study, results: { future } }: ReportInput): string {
  if (future.years.length === 0) return paragraph('No future year.');
  return [
    paragraph('Compounded: factor = (1 + rate) ^ years. Linear: factor = 1 + rate × years. Each existing volume is multiplied by the factor and rounded to a whole vehicle.'),
    table({
      heads: ['Year', 'Method', 'Synchro network', 'Source', 'From', 'Rate', 'Years', 'Factor'], text: 4,
      rows: future.years.map((y) => [
        [y.entry.year.trim(), y.entry.name.trim()].filter(Boolean).join(' '), y.entry.method, study.networks.find((n) => n.id === y.entry.network)?.name, y.entry.source,
        future.countYear, y.entry.rate.trim() && `${y.entry.rate.trim()}%`, y.year !== null && future.countYear !== null ? y.year - future.countYear : null, y.factor === null ? null : exact(y.factor),
      ]),
    }),
  ].join('');
}

function trips({ plan, results }: ReportInput): string {
  if (plan.developments.length === 0) return paragraph('No development.');
  return [
    'External trips = trips × (1 − internal capture). New trips = external trips − pass-by cars, in each direction.',
    'Pass-by cars turn in and back out, so the same number comes off each direction. Typed as a percent: pass-by cars = percent × (external trips in + external trips out) ÷ 2.',
    'New trips are not rounded here. Volumes are rounded once, after all land uses are added.',
  ].map(paragraph).join('') + plan.developments.map((d) => block(`${d.entry.name.trim() || 'Development'} (${d.entry.kind === 'site' ? 'Build only' : 'No Build and Build'})`, landUses(d, results), iteData(d, results), list(d.warnings))).join('');
}

function landUses({ entry, landUses: uses }: DevelopmentResult, { periods, future }: Results): string {
  const opened = (year: string, counted: string) => (number(year) === future.countYear ? `${year}, ${counted.trim() || '–'}% in the counts` : year);
  return table({
    heads: ['Land use', 'Code and size', 'Opens', 'Source', 'Period', 'In', 'Out', 'Capture in', 'Capture out', 'Pass-by', 'New in', 'New out', 'Pass-by cars'], text: 5,
    rows: uses.flatMap(({ entry: u, reduced }) => periods.map((p, i) => {
      const t = u.trips[p.id];
      const r = reduced[p.id];
      const capture = (value: string | undefined) => (u.net ? 'taken off' : entry.capture ? value?.trim() && `${value.trim()}%` : '0%');
      return [
        ...(i === 0 ? [u.name.trim() || 'Land use', [u.code.trim(), u.size.trim(), u.unit.trim()].filter(Boolean).join(' '), opened(u.openingYear.trim(), u.alreadyCounted), u.source] : [' ', ' ', ' ', ' ']), p.name,
        t?.in, t?.out, capture(t?.captureIn), capture(t?.captureOut), t?.passBy.trim() && `${t.passBy.trim()}${u.passByInput === 'percent' ? '%' : ''}`,
        r && exact(r.newTrips.in), r && exact(r.newTrips.out), r && exact(r.passByCars),
      ];
    })),
  });
}

/** The rate or equation behind the trips that came from the ITE file. */
function iteData({ landUses: uses }: DevelopmentResult, { periods }: Results): string {
  const rows = uses.flatMap(({ entry: u }) => periods.flatMap((p): Cell[][] => {
    const from = u.ite?.periods?.[p.id];
    if (!u.ite || !from) return [];
    const { size } = u.ite;
    const { method, averageRate, curve } = from;
    const typed = u.trips[p.id];
    const plus = (b: number) => `${b < 0 ? '−' : '+'} ${Math.abs(b)}`;
    const equation = method === 'average rate' || !curve ? `T = ${averageRate} × ${size}`
      : curve.form === 'log' ? `ln(T) = ${curve.a} × ln(${size}) ${plus(curve.b)}` : `T = ${curve.a} × ${size} ${plus(curve.b)}`;
    const changed = number(typed?.in ?? '') !== from.in || number(typed?.out ?? '') !== from.out;
    return [[
      u.name.trim() || 'Land use', `${u.ite.code} ${size} ${u.ite.unit}`, [u.ite.setting, u.ite.subcategory].filter((x) => x && x !== 'None').join(', '), p.name, from.period, method, equation,
      [...from.flags, ...(changed ? ['Trips changed by hand after this'] : [])].join('. '),
      curve?.r2, from.studies, show(100 * from.entering), from.in + from.out, from.in, from.out,
    ]];
  }));
  if (rows.length === 0) return '';
  return paragraph('Trips from the ITE file. T = trips in and out together, rounded, then split by the share that enters.')
    + table({ heads: ['Land use', 'Code and size', 'Setting', 'Period', 'ITE time period', 'Method', 'Rate or equation', 'Notes', 'R²', 'Studies', 'Entering', 'Trips', 'In', 'Out'], text: 8, rows });
}

/** Synchro's name of a study movement in one network. */
const nameIn = ({ network, matches }: AreaNetwork, node: string, id: string): string => {
  const [from, to] = id.split('>').map((leg) => matches[node]?.legs[leg]);
  return (from !== undefined && to !== undefined && movementName(network, Number(node), from, to)) || id;
};

function distribution({ study, plan }: ReportInput): string {
  const { routes: here, routing, restrictions } = plan;
  if (!here) return paragraph('No Synchro network.');
  const ends = endNodes(here.network);
  const nameOf = (node: string | number) => ends.find((e) => e.node === Number(node))?.name ?? `Node ${node}`;
  const typed = (values: Record<string, string>, name: (key: string) => string) =>
    Object.entries(values).filter(([, v]) => v.trim() !== '' && number(v) !== 0).map(([key, v]): Cell[] => [name(key), `${v.trim()}%`]);
  return [
    paragraph('Each movement gets new trips in × its share in, plus new trips out × its share out, plus pass-by cars × its pass-by share. Pass-by is below 0 on the through movement that the cars leave.'),
    ...routing.map(({ development: d, routes, shares, errors, distribution: { routes: all } }) => {
      const passBy = all.some((r) => r.kind === 'passBy');
      const chosen = d.routing === 'percent'
        ? table({ heads: ['Trips by road and driveway', 'Share'], rows: [
          { cells: ['Road'], kind: 'group' }, ...typed(d.gateways, nameOf), ...(d.outside.trim() ? [['Outside the network', `${d.outside.trim()}%`]] : []),
          { cells: ['Site driveway'], kind: 'group' }, ...typed(d.driveways, nameOf),
          ...(passBy ? [{ cells: ['Pass-by, direction of travel'], kind: 'group' as const }, ...typed(d.passBy, (k) => k)] : []),
        ] })
        : table({ heads: ['Route', 'Through', 'Share'], text: 2, rows: [
          ...routes.map((r): Cell[] => [r.kind === 'in' ? 'In' : 'Out', r.nodes.length === 0 ? 'Outside the network' : `${nameOf(r.nodes[0]!)} to ${nameOf(r.nodes.at(-1)!)}, nodes ${r.nodes.join(', ')}`, show(100 * r.share)]),
          ...(passBy ? typed(d.passBy, (k) => k).map(([k, v]): Cell[] => ['Pass-by', String(k), v]) : []),
        ] });
      const rows = shares ? here.intersections.flatMap(({ id, movements }) => movements.flatMap((m) => {
        const of = (['in', 'out', 'passBy'] as const).map((kind) => shares[kind][id]?.[m.id] ?? 0);
        return of.every((v) => Math.abs(v) < 1e-9) ? [] : [{ id, name: nameIn(here, id, m.id), of }];
      }).sort((a, b) => byMovement(a.name, b.name))) : [];
      const name = d.name.trim() || 'Development';
      const shareTables = here.intersections.flatMap(({ id }) => {
        const own = rows.filter((r) => r.id === id);
        return own.length === 0 ? [] : [table({ heads: [`Intersection ${id}`, 'In', 'Out', 'Pass-by'], rows: own.map((r) => [r.name, ...r.of.map((v) => (Math.abs(v) < 1e-9 ? '' : show(100 * v).replace('-', '−')))]) })];
      });
      return block(name, chosen, list(errors)) + (rows.length === 0 ? '' : long(`${name}: share on each movement`, `<div class="columns">${shareTables.join('')}</div>`));
    }),
    restrictions.length === 0 ? '' : block('Closed turns in Build', table({
      heads: ['Turn', 'From', 'New route'], text: 3,
      rows: restrictions.map(({ entry, path }) => [
        `${nameIn(here, entry.node, entry.movement)} at ${entry.node}`, entry.year === '' ? 'Every year' : study.futureYears.find((y) => y.id === entry.year)?.year.trim(),
        typeof path === 'string' ? `Not finished: ${path}` : path.map((m) => `${nameIn(here, m.intersection, m.movement)} at ${m.intersection}`).join(', '),
      ]),
    })),
  ].join('');
}

function volumes({ plan, scenarios, files, results }: ReportInput): string {
  const text = paragraph('No Build = existing + growth + other developments. Build = No Build + site in + site out + pass-by + closed turns. At an intersection without a count, the through volume comes from the next intersection on the road. The last rows of each scenario are what its Synchro file holds. PHF, heavy vehicle % and pedestrians are printed for the first scenario, and again only where they change.');
  const ids = plan.area.intersections;
  return text + results.periods.map((period) => ids.map((i) => {
    const title = `${i.id} ${intersectionName(results, plan, i.id)}, ${period.name}`;
    const here = scenarios.filter((s) => s.period.id === period.id).flatMap((s) => {
      const area = plan.area.networks.get(s.networkId);
      const at = area?.intersections.find((x) => x.id === i.id);
      if (!area || !at) return [];
      const moves = at.movements.filter((m) => m.turn !== 'uturn' || scenarios.some((x) => x.period === period && (x.volumes[i.id]?.[m.id] ?? 0) !== 0))
        .map((m) => ({ id: m.id, name: nameIn(area, i.id, m.id) })).sort((a, b) => byMovement(a.name, b.name));
      return [{ s, moves, heads: moves.map((m) => m.name).join(' ') }];
    });
    // A later network can have other movements or names, and then needs columns of its own.
    const groups = here.reduce<(typeof here)[]>((all, x) => {
      if (all.at(-1)?.[0]!.heads === x.heads) all.at(-1)!.push(x);
      else all.push([x]);
      return all;
    }, []);
    let factorsBefore = '';
    const tables = groups.map((group) => table({
      heads: ['', ...group[0]!.moves.map((m) => m.name), 'Total'],
      rows: group.flatMap(({ s, moves }): Row[] => {
        const heading: Row = { cells: [s.scenario.name], kind: 'group' };
        const own = s.volumes[i.id];
        if (!own) return [heading, { cells: ['Not finished', ...moves.map(() => null), null] }];
        const line = (label: string, of: (id: string) => number, plain: boolean, kind?: 'total'): Row => {
          const values = moves.map((m) => of(m.id));
          const sum = values.reduce((a, b) => a + b, 0);
          return { cells: [label, ...values.map((v) => (plain ? v : signed(v))), plain ? sum : signed(sum)], ...(kind && { kind }) };
        };
        const parts = partsOf(s, i.id, i.counted);
        const rows = parts.map((p) => line(p.name, (m) => p.values[i.id]?.[m] ?? 0, !!p.total || p.name === 'Existing', p.total ? 'total' : undefined));
        // One total is enough where nothing was added.
        const shown = s.scenario.kind === 'existing' ? rows.slice(-1) : rows;
        const file = files.find((f) => f.result === s)?.file;
        const sent = (record: string, name: string) => file?.values.find((v) => v.node === Number(i.id) && v.record === record && v.movement === name)?.value;
        const moved = file && moves.some((m) => sent('Volume', m.name) !== own[m.id]);
        const factors: Row[] = (['PHF', 'HeavyVehicles', 'Peds'] as const).map((record) => ({
          cells: [{ PHF: 'PHF', HeavyVehicles: 'Heavy vehicle %', Peds: 'Pedestrians' }[record], ...moves.map((m) => { const v = sent(record, m.name); return v !== undefined && record === 'PHF' ? v.toFixed(2) : v; }), ''],
        }));
        const key = JSON.stringify(factors);
        const changed = key !== factorsBefore;
        factorsBefore = key;
        return [
          heading, ...shown,
          ...(moved ? [{ cells: ['In the Synchro file', ...moves.map((m) => sent('Volume', m.name)), ''], kind: 'total' as const }] : []),
          ...(changed ? factors : []),
        ];
      }),
    }));
    return tables.length === 0 ? '' : `<section class="long"><h3>${escape(title)}</h3>${tables.join('')}</section>`;
  }).join('')).join('');
}

function checks({ study, results, plan, scenarios, files }: ReportInput): string {
  const all = findChecks(results, plan, scenarios, files, (id) => study.networks.find((n) => n.id === id)?.name ?? '');
  if (all.length === 0) return paragraph('No finished scenario.');
  const name = ({ result: { scenario, period } }: (typeof all)[number]) => `${scenario.name}, ${period.name}`;
  const roads = all.flatMap((c) => c.roads.filter((r) => r.over).map((r): Cell[] => [name(c), `${r.from} to ${r.to}`, r.between.join(', '), r.sent, r.arriving, signed(r.arriving - r.sent)]));
  const closed = all.flatMap((c) => c.closedLanes.map((l): Cell[] => [name(c), `${l.movement} at ${l.node}`, l.volume]));
  const lower = all.flatMap((c) => c.lower.map((l): Cell[] => [name(c), `${l.movement} at ${l.node}`, l.noBuild, l.build]));
  return [
    paragraph('Every scenario is checked against the Synchro network of its own year.'),
    table({
      heads: ['Scenario', 'Synchro network', 'Roads checked', 'Roads over the limit', 'Turns on roads with 0 lanes', 'Turns lower than No Build'], text: 2,
      rows: all.map((c) => [name(c), c.network, c.roads.length, c.roads.filter((r) => r.over).length, c.closedLanes.length, c.lower.length]),
    }),
    long('Cars that leave one intersection and arrive at the next', roads.length === 0 ? paragraph('No difference over the limit.') : table({ heads: ['Scenario', 'Road', 'Without volumes on the way', 'Leave', 'Arrive', 'Difference'], text: 3, rows: roads }),
      paragraph(`Listed when the difference is over ${GAP_LIMIT.vehicles} vehicles and ${GAP_LIMIT.percent}%. Driveways and streets that were not counted are the usual reason.`)),
    closed.length === 0 ? '' : long('Turns onto or off a road with 0 lanes', table({ heads: ['Scenario', 'Turn', 'Volume'], text: 2, rows: closed })),
    lower.length === 0 ? '' : long('Build lower than No Build, from pass-by or closed turns', table({ heads: ['Scenario', 'Turn', 'No Build', 'Build'], text: 2, rows: lower })),
  ].join('');
}

/** An intersection that opens later has its streets in a later network only. */
function intersectionName(results: Results, plan: Plan, id: string): string {
  for (const { network } of [{ network: results.network }, ...plan.area.networks.values()]) {
    if (network?.movements.some((m) => m.node === Number(id))) return nodeName(network, Number(id));
  }
  return '';
}
