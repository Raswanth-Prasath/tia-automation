import { tabOf } from './routing.ts';
import type { ExportFile, Plan, ScenarioResult, Step } from './scenarios.ts';
import { cellKey, formatTime, slotKey, type Study } from './study.ts';
import { fileHeader, type FileResult, groupRows, locate, rowsText, nodeName, readable, type Results, type SheetName } from './results.ts';
import type { Reports } from './reports.ts';
import type { Scope } from './scope.ts';

/** A box, a list or a button on the to-do list that changes the same value as its own screen. */
export type Fix =
  | { kind: 'number'; value: string; unit: string; set: (study: Study, value: string) => Study }
  | { kind: 'pick'; value: string; options: [string, string][]; set: (study: Study, value: string) => Study }
  | { kind: 'confirm'; note: string; button?: string; set: (study: Study) => Study };

export interface ToDo {
  key: string;
  step: Step;
  title: string;
  /** Where it is, next to the name of the step. */
  where: string;
  /** Scenarios and periods that this stops, by ScenarioResult key. */
  blocks: string[];
  node?: number;
  period?: string;
  sheet?: SheetName;
  cell?: { row: number; header: string } | null;
  /** The development it belongs to. */
  development?: string;
  /** The tab of Trip distribution. */
  tab?: ReturnType<typeof tabOf>;
  fix?: Fix;
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Says that another problem holds this one back, which is on the list itself. */
const isRepeat = (text: string) => /Network peak hour needs intersection|\(Setup\b/.test(text);

/** Splits "Intersection 2, PM: counts not checked" into where and what. */
function split(text: string): { title: string; where: string } {
  const at = text.indexOf(': ');
  return at < 0 ? { title: upper(text), where: '' } : { title: upper(text.slice(at + 2)), where: text.slice(0, at) };
}

/** The engineer accepts that a land use opens outside the study years. */
export const confirmOutside = (study: Study, use: string, signature: string): Study => ({
  ...study, developments: study.developments.map((d) => ({ ...d, landUses: d.landUses.map((u) => (u.id === use ? { ...u, outsideConfirmed: signature } : u)) })),
});

/** Every open problem of the study, once, in the order of the steps. */
export function findToDo(study: Study, results: Results, plan: Plan, scope: Scope, scenarios: ScenarioResult[], files: ExportFile[] = [], reports?: Reports): ToDo[] {
  const list = new Map<string, ToDo>();
  const stops = (test: (error: ScenarioResult['errors'][number], s: ScenarioResult) => boolean) =>
    scenarios.filter((s) => s.errors.some((e) => test(e, s))).map((s) => s.key);
  const add = (step: Step, text: string, more: Partial<ToDo> = {}) => {
    if (!list.has(text)) list.set(text, { key: text, step, ...split(text), blocks: stops((e) => e.text === text), ...more });
  };
  const { network } = results;

  for (const { entry, errors, warnings } of plan.developments) {
    for (const e of errors) add('trips', e, { development: entry.id });
    for (const w of warnings) add('trips', w, { development: entry.id });
  }
  if (plan.developments.length === 0) add('trips', 'No development');
  for (const { entry: d, landUses } of plan.developments) for (const { entry: u, outside } of landUses) {
    if (!outside || outside.confirmed) continue;
    add('trips', `${d.name.trim() || 'Development'}, ${u.name.trim() || 'land use'}: ${outside.text}`, {
      development: d.id, fix: { kind: 'confirm', note: '', set: (s) => confirmOutside(s, u.id, outside.signature) },
    });
  }
  for (const e of scope.errors) add('scope', e);
  if (scope.notInScope.length > 0) {
    const nodes = scope.notInScope.map(String);
    add('scope', `not in scope ${nodes.join(' ')}`, {
      title: `Counted, but not in the study: ${nodes.join(', ')}`,
      fix: { kind: 'confirm', button: 'Add', note: 'to the study', set: (s) => ({ ...s, scopeNodes: [...new Set([...s.scopeNodes, ...nodes])] }) },
    });
  }

  for (const f of results.files) {
    if (f.file.trucksIncluded !== null) continue;
    const text = results.setupErrors.find((e) => e.startsWith(`${f.file.name}: `))!;
    add('setup', text, {
      title: 'Vehicles sheet not set', where: f.file.name,
      fix: {
        kind: 'pick', value: '', options: [['', 'Select'], ['false', 'Excludes trucks'], ['true', 'Includes trucks']],
        set: (s, value) => ({ ...s, countFiles: s.countFiles.map((c) => (c.id === f.file.id && value !== '' ? { ...c, trucksIncluded: value === 'true' } : c)) }),
      },
    });
  }
  for (const e of results.setupErrors) add('setup', e);
  const { uncounted } = plan;
  if (!uncounted.confirmed) {
    add('setup', uncounted.text, { title: 'No count, but in the Existing network', fix: { kind: 'confirm', note: 'New, so its turns start at 0. If it is open today, add its count', set: (s) => ({ ...s, uncountedConfirmed: uncounted.signature }) } });
  }

  for (const f of study.networks) for (const e of results.networks.get(f.id)?.problems ?? []) add('setup', `${f.name}: ${e.message} (line ${e.line})`, { title: e.message, where: `${f.name}, line ${e.line}` });

  for (const f of results.files) {
    const loose = f.problems.filter((p) => !locate(results, f, p));
    for (const p of f.problems) if (!loose.includes(p)) addProblem(f, p);
    for (const { sheet, message, rows } of groupRows(loose)) {
      add('setup', `${f.file.id} ${sheet} ${message}`, { title: readable(network, 0, message), where: `${f.file.name}, ${sheet}${rowsText(rows)}` });
    }
  }
  function addProblem(f: FileResult, p: FileResult['problems'][number]): void {
    const at = locate(results, f, p)!;
    const key = `${f.file.id} ${p.sheet} ${p.row} ${p.message}`;
    const slot = results.slots.get(slotKey(at.node, at.period))!;
    const row = slot.rows[p.sheet].find((r) => r.row === p.row)!;
    const where = `${nodeName(network, at.node)}, ${slot.period.name}`;
    const place = { node: at.node, period: at.period, sheet: p.sheet };
    const blank = /^(.+) (?:is|are) blank or unreadable$/.exec(p.message)?.[1]!.split(', ') ?? [];
    if (blank.length === 0 || blank.length > 4) {
      add('counts', key, { title: `${readable(network, at.node, p.message)} at ${formatTime(row.start)}`, where, ...place, cell: at.header === null ? null : { row: row.row, header: at.header } });
      return;
    }
    for (const header of blank) {
      const cell = cellKey(f.file.id, p.sheet, row.row, fileHeader(f.file, p.sheet, row.row, header));
      const unit = p.sheet === 'Vehicles' ? 'vehicles' : p.sheet.toLowerCase();
      add('counts', `${key} ${header}`, {
        title: `${header} blank at ${formatTime(row.start)}`, where, ...place, cell: { row: row.row, header },
        fix: {
          kind: 'number', value: study.corrections[cell]?.value ?? '', unit,
          set: (s, value) => ({ ...s, corrections: { ...s.corrections, [cell]: { reason: '', ...s.corrections[cell], value } } }),
        },
      });
    }
  }

  for (const slot of results.slots.values()) {
    const { node, period } = slot;
    const key = slotKey(node, period.id);
    const place = { node, period: period.id, where: `${nodeName(network, node)}, ${period.name}` };
    const blocks = stops((e, s) => e.node === node && s.period.id === period.id);
    for (const e of slot.errors.filter((x) => !isRepeat(x))) {
      add('counts', `Intersection ${node}, ${period.name}: ${e}`, {
        title: upper(e), ...place, blocks,
        ...(/^(No truck counts\. Enter|Heavy vehicle %)/.test(e) ? {
          title: e.startsWith('No') ? 'Heavy vehicle % missing' : e,
          fix: {
            kind: 'number' as const, value: study.truckPercents[key] ?? '', unit: '% heavy vehicles',
            set: (s: Study, value: string) => ({ ...s, truckPercents: { ...s.truckPercents, [key]: value } }),
          },
        } : {}),
      });
    }
    if (!slot.checked) add('counts', `Intersection ${node}, ${period.name}: counts not checked`, { ...place, blocks });
  }

  const { future } = results;
  for (const y of future.years) {
    const name = y.entry.year.trim() || 'New year';
    const change = (value: Partial<typeof y.entry>) => (s: Study): Study => ({ ...s, futureYears: s.futureYears.map((x) => (x.id === y.entry.id ? { ...x, ...value } : x)) });
    for (const e of y.errors) {
      const text = `${name}: ${e}`;
      // Years are typed on Scope.
      if (/^year /.test(e)) add('scope', text, { where: y.entry.name });
      else if (e.startsWith('growth rate') && !e.includes('under')) add('growth', text, { fix: { kind: 'number', value: y.entry.rate, unit: '% per year', set: (s, rate) => change({ rate })(s) } });
      else if (e === 'Synchro network not assigned') {
        add('growth', text, { fix: {
          kind: 'pick', value: '', options: [['', 'Select'], ...study.networks.map((n): [string, string] => [n.id, n.name])], set: (s, network) => change({ network: network || null })(s),
        } });
      } else add('growth', text);
    }
    if (y.errors.length === 0 && !y.confirmed) {
      add('growth', `${name}: growth rate not confirmed`, { fix: { kind: 'confirm', note: `${y.entry.rate.trim()}% ${y.entry.method}`, set: change({ confirmed: y.signature }) } });
    }
  }
  const settings = 'PHF and heavy vehicle settings not confirmed';
  if (future.errors.includes(settings)) {
    add('growth', settings, { fix: { kind: 'confirm', note: `PHF by ${study.phfMethod}`, set: (s) => ({ ...s, settingsConfirmed: future.settingsSignature }) } });
  }
  for (const e of future.errors) if (e === 'No future year') add('scope', e); else add('growth', e);

  for (const { development: d, roadEnds } of plan.routing) {
    if (roadEnds.confirmed) continue;
    add('distribution', `${d.name.trim() || 'Development'}: routes start or end at intersection ${roadEnds.nodes.join(', ')}. Trips are not counted past it`, {
      development: d.id,
      fix: { kind: 'confirm', note: 'The site has an access on the road there', set: (s) => ({ ...s, developments: s.developments.map((x) => (x.id === d.id ? { ...x, roadEndsConfirmed: roadEnds.signature } : x)) }) },
    });
  }
  for (const r of plan.routing) for (const e of r.errors) add('distribution', `${r.development.name.trim() || 'Development'}: ${e}`, { development: r.development.id, tab: tabOf(e) });
  for (const e of plan.routeErrors) add('distribution', e, { tab: tabOf(e) });
  // These intersections are in no file, so trips that pass them would be lost without a sign.
  for (const node of plan.area.leftOut.filter((n) => plan.routing.some((r) => r.routes.some((x) => x.nodes.includes(n))))) {
    add('distribution', `Intersection ${node} has development trips but no volumes in the files`, { where: 'It has no count, and its volumes can\'t be found from adjacent intersections' });
  }

  // A rate that is missing can't be confirmed yet, so that waits.
  const unfinished = new Set(future.years.filter((y) => y.errors.length > 0).map((y) => `${y.entry.year.trim()}: growth rate not confirmed`));
  // What only the scenarios found, such as a volume below 0.
  for (const s of scenarios) for (const e of s.errors) if (!isRepeat(e.text) && !unfinished.has(e.text)) add(e.step, e.text, e.node === undefined ? {} : { node: e.node, period: s.period.id });

  for (const f of files) {
    const before = study.exported[f.result.key];
    if (before && f.signature !== '' && before !== f.signature) {
      add('export', `changed ${f.result.key}`, { title: study.merged[f.result.key] === before ? 'Changed since it was merged. Export and merge again' : 'Changed since it was exported. Export again', where: f.file.fileName });
    }
  }

  for (const p of reports?.problems ?? []) {
    add('results', `${p.where}: ${p.text}`, {
      title: p.text, where: p.where,
      ...(p.title === undefined ? {} : { fix: {
        kind: 'pick' as const, value: '', options: [['', 'Select'], ...scenarios.map((s): [string, string] => [s.key, `${s.scenario.name}, ${s.period.name}`])],
        set: (s: Study, value: string) => ({ ...s, reportTitles: { ...s.reportTitles, [p.title!]: value } }),
      } }),
    });
  }
  for (const s of scenarios) {
    const differ = reports?.differ.get(s.key) ?? [];
    if (differ.length > 0) add('results', `volumes ${s.key}`, { title: `${differ.length} ${differ.length === 1 ? 'volume differs' : 'volumes differ'} between the report and the exported file`, where: `${s.scenario.name}, ${s.period.name}` });
  }
  return [...list.values()];
}
