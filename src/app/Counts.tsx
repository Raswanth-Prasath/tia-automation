import { zipSync } from 'fflate';
import { useMemo } from 'react';
import type { TemplateRow } from '../counts/template.ts';
import {
  byMovement,
  correctedValue,
  fileHeader,
  fileValue,
  movementName,
  nodeName,
  type Results,
  type SheetName,
  SHEETS,
  type Slot,
} from '../study/results.ts';
import type { ExportFile } from '../study/scenarios.ts';
import { cellKey, type Correction, formatTime, slotKey, type Study } from '../study/study.ts';
import { type CellAt, gridKeys, gridPaste } from './grid.ts';
import { Check, download, Field, Segments, Tick, Title } from './parts.tsx';
import type { Go, Place } from './place.ts';
import type { Edit } from './useStudy.ts';
import { Icon } from './icons.tsx';

interface Props {
  study: Study;
  results: Results;
  edit: Edit;
  place: Place;
  setPlace: (place: Place) => void;
  files: ExportFile[];
  say: (message: string) => void;
  go: Go;
}

const show = (value: unknown): string => (value === null || value === undefined ? '' : String(value));

/** A typed value next to the file's. Typing the file's own value takes the correction away. */
function correct(study: Study, original: unknown, key: string, change: Partial<Correction>): Study {
  const next: Correction = { value: show(original), reason: '', ...study.corrections[key], ...change };
  const { [key]: _, ...others } = study.corrections;
  const same = correctedValue(next) === (original === '' ? null : original);
  if (same && !(key in study.corrections)) return study;
  return { ...study, corrections: same ? others : { ...others, [key]: next } };
}

/** Every count in the order of the overview: by intersection, then by peak hour. */
const inOrder = ({ nodes, periods, slots }: Results): Slot[] => nodes.flatMap((n) => periods.map((p) => slots.get(slotKey(n, p.id))!));

/** The next count to check after this one, from the top again at the end. */
export function nextUnchecked(results: Results, after: Slot): Slot | undefined {
  const all = inOrder(results);
  const at = all.indexOf(after);
  return [...all.slice(at + 1), ...all.slice(0, at)].find((s) => !s.checked);
}

const SHEET_ICONS = { Vehicles: 'car', Trucks: 'truck', Pedestrians: 'person-standing' } as const;

export function Counts({ study, results, files, edit, place, setPlace, say, go }: Props) {
  const { network, periods, nodes } = results;
  const period = periods.find((p) => p.id === place.period) ?? periods[0];
  if (!network || !period || nodes.length === 0) {
    return (
      <main className="screen">
        <div className="content">
          <Title text="Counts" step="counts" go={go} />
          <span className="notice">{!network ? 'No Synchro network. Add it on Scope.' : nodes.length === 0 ? 'No counts. Add the count template on Setup.' : 'No peak hour selected.'}</span>
        </div>
      </main>
    );
  }
  const node = nodes.find((n) => n === place.node);
  if (node === undefined) return <Overview study={study} results={results} go={go} />;
  const slot = results.slots.get(slotKey(node, period.id))!;
  return (
    <main className="screen">
      <div className="content">
        <Title text={`Counts: ${nodeName(network, node)}`} step="counts" go={go} quiet />
        <SlotCounts {...{ study, results, files, edit, say, slot, go }} place={{ ...place, node, period: period.id }} setPlace={setPlace} />
      </div>
      <Panel study={study} results={results} files={files} edit={edit} slot={slot} place={place} go={go} />
    </main>
  );
}

/** Every intersection in every peak hour. */
function Overview({ study, results, go }: Pick<Props, 'study' | 'results' | 'go'>) {
  const { network, periods, nodes, uncounted } = results;
  const slots = inOrder(results);
  const next = slots.find((s) => !s.checked);
  const faulty = slots.filter((s) => s.errors.length > 0).length;
  const peaks = (id: string) => [...new Set(slots.filter((s) => s.period.id === id && s.peak !== null).map((s) => s.peak!))];
  const inStudy = uncounted.filter((n) => study.scopeNodes.includes(String(n)));
  return (
    <main className="screen">
      <div className="content">
        <Title text="Counts" step="counts" go={go} quiet={next !== undefined || faulty > 0} note={`${slots.filter((s) => s.checked).length} of ${slots.length} checked${faulty > 0 ? `, ${faulty} to fix` : ''}`}>
          {next && <button type="button" className="primary" onClick={() => go('counts', { node: next.node, period: next.period.id })}>Open next unchecked<Icon name="arrow-right" /></button>}
        </Title>
        <div className="scroll">
          <table className="fixed overview" style={{ minWidth: 280 + 170 * periods.length }}>
            <thead><tr><th>Intersection</th>{periods.map((p) => <th key={p.id} className="num">{p.name}{peaks(p.id).length === 1 ? `, ${formatTime(peaks(p.id)[0]!)}` : ''}, vph</th>)}</tr></thead>
            <tbody>
              {nodes.map((n) => (
                <tr key={n}>
                  <th scope="row" className="clip" title={nodeName(network, n)}><button type="button" className="link flush" onClick={() => go('counts', { node: n, period: null })}>{n} {nodeName(network, n)}</button></th>
                  {periods.map((p) => {
                    const slot = results.slots.get(slotKey(n, p.id))!;
                    const total = slot.volumes && Object.values(slot.volumes).reduce((a, b) => a + b, 0);
                    const text = slot.errors.length > 0 ? slot.errors[0]! : slot.checked ? '' : 'Not checked';
                    return (
                      <td key={p.id} className={slot.errors.length > 0 ? 'bad' : ''}>
                        <button type="button" title={slot.errors.join('\n')} aria-label={`${n} ${p.name}: ${text || 'checked'}, ${total ?? 'no'} vph`} onClick={() => go('counts', { node: n, period: p.id })}>
                          {slot.checked && slot.errors.length === 0 && <span className="tick"><Tick /></span>}<span className="what">{text}</span><span>{total === null ? '–' : total.toLocaleString('en-US')}</span>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
              {inStudy.map((n) => <tr key={n}><th scope="row">{n} {nodeName(network, n)}</th>{periods.map((p) => <td key={p.id} className="bad">No count</td>)}</tr>)}
            </tbody>
          </table>
        </div>
        <span className="muted">Peak hour total entering each intersection</span>
      </div>
    </main>
  );
}

/** The columns of a sheet: Synchro's movements, and any other column that has a count. */
function columnsOf(slot: Slot, results: Results, sheet: SheetName): string[] {
  const rows = slot.rows[sheet];
  const headers = Object.keys(rows[0]?.values ?? {});
  const has = (h: string) => rows.some((r) => r.values[h] !== null);
  if (sheet === 'Pedestrians') return headers;
  const names = results.network!.movements.filter((m) => m.node === slot.node).map((m) => m.name);
  const other = results.files.flatMap((f) => (f === slot.file ? [...f.template.vehicles, ...f.template.trucks] : []))
    .filter((r) => r.node === slot.node);
  const counted = headers.filter((h) => has(h) || other.some((r) => (r.values[h] ?? null) !== null));
  return [...new Set([...names, ...counted])].sort(byMovement);
}

function SlotCounts({ study, results, edit, say, slot, place, setPlace }: Props & { slot: Slot }) {
  const { sheet, cell } = place;
  const rows = slot.rows[sheet];
  const columns = useMemo(() => columnsOf(slot, results, sheet), [slot, results, sheet]);
  const file = slot.file?.file;
  const key = slotKey(slot.node, slot.period.id);
  const inPeak = (r: TemplateRow) => slot.peak !== null && r.start >= slot.peak && r.start < slot.peak + 60;
  const total = (values: (number | null | undefined)[]) =>
    values.some((v) => v === null || v === undefined) ? '–' : String(values.reduce<number>((a, b) => a + b!, 0));

  const inFile = (r: TemplateRow, h: string) => {
    const header = fileHeader(file!, sheet, r.row, h);
    return { key: cellKey(file!.id, sheet, r.row, header), value: fileValue(file!, sheet, r.row, header) };
  };
  const text = (r: TemplateRow, h: string): string => {
    const { key, value } = inFile(r, h);
    return study.corrections[key]?.value ?? show(value);
  };
  const change = (cells: { r: TemplateRow; h: string; value: string }[], step = '') =>
    edit((s) => cells.reduce((next, { r, h, value }) => {
      const cell = inFile(r, h);
      return correct(next, cell.value, cell.key, { value });
    }, s), step);
  const has = (r: TemplateRow, h: string) => h in r.values;

  const copyDown = ({ row, column }: CellAt) => {
    const [above, here, h] = [rows[row - 1], rows[row], columns[column]];
    if (above && here && h && has(here, h)) change([{ r: here, h, value: text(above, h) }]);
  };
  const paste = ({ row, column }: CellAt, block: string[][]) => {
    let outside = 0;
    const cells = block.flatMap((line, i) => line.flatMap((value, j) => {
      const [r, h] = [rows[row + i], columns[column + j]];
      if (r && h && has(r, h)) return [{ r, h, value }];
      outside++;
      return [];
    }));
    change(cells);
    if (cells.length > 1 || outside > 0) say(`Pasted ${cells.length} ${cells.length === 1 ? 'value' : 'values'}${outside ? `. ${outside} outside the table, not pasted` : ''}`);
  };

  const selected = cell && rows.find((r) => r.row === cell.row && has(r, cell.header));
  const correction = selected && file ? study.corrections[inFile(selected, cell.header).key] : undefined;
  const original = selected && file ? show(inFile(selected, cell.header).value) || 'blank' : '';

  return (
    <>
      {slot.dates.length > 1 && (
        <Field label="Count date" width={220}>
          <select value={slot.date ?? ''} onChange={(e) => edit((s) => ({ ...s, dates: { ...s.dates, [key]: e.target.value } }))}>
            <option value="">Select</option>
            {slot.dates.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </Field>
      )}
      <div className="row middle">
        <Segments label="Period" value={slot.period.id} onPick={(id) => setPlace({ ...place, period: id, cell: null })} options={results.periods.map((p) => ({ id: p.id, text: p.name }))} />
        <Segments label="Sheet" value={sheet} onPick={(s) => setPlace({ ...place, sheet: s, cell: null })} options={SHEETS.map((s) => ({ id: s, icon: SHEET_ICONS[s], text: s }))} />
        <strong>{slot.peak === null ? 'No peak hour' : `${formatTime(slot.peak)} to ${formatTime(slot.peak + 60)}`}</strong>
        {slot.peakAtEdge && <span className="notice">Peak hour is the {slot.peakAtEdge} hour counted. The real one can be {slot.peakAtEdge === 'first' ? 'earlier' : 'later'}</span>}
        {slot.dates.length === 1 && <span className="muted">{slot.date}</span>}
      </div>
      {slot.errors.length > 0 && <ul className="problems">{slot.errors.map((e) => <li key={e}>{e}</li>)}</ul>}

      {rows.length === 0 ? <span className="notice">No {sheet === 'Trucks' ? 'truck' : sheet === 'Pedestrians' ? 'pedestrian' : 'vehicle'} counts</span> : (
        <div className="stack">
          <div className="bar" role="group" aria-label="Selected cell">
            <strong>{selected ? `${cell.header} at ${formatTime(selected.start)}` : 'No cell selected'}</strong>
            <span role="status">
              {selected && (correction
                ? `= ${correction.value || 'blank'} (edited; file value ${original}). ${correction.reason}`
                : `= ${original}`)}
            </span>
          </div>
          <div className="scroll">
            <table className="grid" style={{ minWidth: 152 + 52 * columns.length }} onKeyDown={(e) => gridKeys(e, copyDown)} onPaste={(e) => gridPaste(e, paste)}>
              <thead><tr><th scope="col">Start</th>{columns.map((h) => <th key={h} scope="col">{h}</th>)}<th scope="col">Total</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.row} className={inPeak(r) ? 'peak' : ''}>
                    <th scope="row">{formatTime(r.start)}</th>
                    {columns.map((h, j) => {
                      if (!has(r, h)) return <td key={h}>–</td>;
                      const k = inFile(r, h).key;
                      const used = r.values[h];
                      const bad = used === null && (h.endsWith('U') ? text(r, h) !== '' : true);
                      const kind = [bad && 'bad', k in study.corrections && 'edited', selected === r && cell?.header === h && 'on'].filter(Boolean).join(' ');
                      return (
                        <td key={h} className={kind}>
                          <input type="text" inputMode="numeric" data-row={i} data-column={j} aria-label={`${formatTime(r.start)} ${h}`}
                            value={text(r, h)} onChange={(e) => change([{ r, h, value: e.target.value }], k)}
                            onFocus={(e) => { e.target.select(); if (cell?.row !== r.row || cell.header !== h) setPlace({ ...place, cell: { row: r.row, header: h } }); }} />
                        </td>
                      );
                    })}
                    <td className="total">{total(columns.filter((h) => !(h.endsWith('U') && (r.values[h] ?? null) === null)).map((h) => r.values[h]))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  {columns.map((h) => <td key={h}>{total(rows.map((r) => r.values[h]))}</td>)}
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <span>Blue: peak hour. Underlined: edited. Yellow: missing.</span>
          <span className="muted">Ctrl+V paste range, Ctrl+D fill down, Ctrl+Z undo</span>
        </div>
      )}
      <PeakTable slot={slot} results={results} />
    </>
  );
}

const SHORT: Record<string, string> = { movement: 'mvmt', approach: 'appr', intersection: 'int' };

function PeakTable({ slot, results }: { slot: Slot; results: Results }) {
  const { volumes, factors } = slot;
  if (!volumes || !factors) return null;
  const movements = slot.file!.counts.find((c) => c.node === slot.node && c.date === slot.date)!.movements
    .filter((m) => m.id in volumes)
    .map((m) => ({ ...m, name: movementName(results.network, slot.node, Number(m.from), Number(m.to)) ?? m.id }))
    .sort((a, b) => byMovement(a.name, b.name));
  const of = (id: string) => factors.find((f) => f.movements.includes(id))!;
  const nameOf = (id: string) => movements.find((m) => m.id === id)!.name;
  // A U-turn is counted with its left turn, so its factors are shown there.
  const joined = (id: string) => (of(id).movements[0] === id ? null : `with ${nameOf(of(id).movements[0]!)}`);
  const line = (name: string, value: (id: string) => string, small = false) => (
    <tr className={small ? 'small' : ''}>
      <th scope="row">{name}</th>
      {movements.map((m) => <td key={m.id}>{value(m.id)}</td>)}
    </tr>
  );
  const factor = (value: (f: ReturnType<typeof of>) => string) => (id: string) => (joined(id) === null ? value(of(id)) : '');
  return (
    <section className="section" aria-label="Peak hour">
      <h2>Peak hour</h2>
      {slot.skipped.length > 0 && (
        <ul className="problems">{slot.skipped.map((s) => <li key={s}>Hour not compared. {s}</li>)}</ul>
      )}
      <div className="scroll">
        <table className="grid" style={{ minWidth: 152 + 52 * movements.length }}>
          <thead><tr><th scope="col" aria-label="Value" />{movements.map((m) => <th key={m.id} scope="col">{m.name}</th>)}</tr></thead>
          <tbody>
            {line('Volume', (id) => String(volumes[id]))}
            {line('PHF', factor((f) => f.phf?.toFixed(2) ?? '–'))}
            {line('PHF basis', (id) => joined(id) ?? SHORT[of(id).phfRule] ?? of(id).phfRule, true)}
            {line('HV %', factor((f) => (f.truckPercent === null ? 'Missing' : `${f.truckPercent}%`)))}
            {line('HV basis', (id) => joined(id) ?? SHORT[of(id).truckRule] ?? of(id).truckRule, true)}
            {line('Peds', factor((f) => (f.pedestrians === null ? 'Not counted' : String(f.pedestrians))))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Panel({ study, results, files, edit, slot, place, go }: Pick<Props, 'study' | 'results' | 'files' | 'edit' | 'place' | 'go'> & { slot: Slot }) {
  const { sheet, cell } = place;
  const file = slot.file?.file;
  const key = slotKey(slot.node, slot.period.id);
  const next = nextUnchecked(results, slot);
  const row = cell && slot.rows[sheet].find((r) => r.row === cell.row && cell.header in r.values);
  const header = file && row ? fileHeader(file, sheet, row.row, cell.header) : '';
  const k = file && row ? cellKey(file.id, sheet, row.row, header) : null;
  const original = file && row ? fileValue(file, sheet, row.row, header) : null;
  const correction = k ? study.corrections[k] : undefined;
  const restore = () => edit((s) => {
    const { [k!]: _, ...others } = s.corrections;
    return { ...s, corrections: others };
  });

  return (
    <aside>
      <div className="side">
        <h2>{nodeName(results.network, slot.node)}, {slot.period.name}</h2>
        {slot.file?.file.trucksIncluded && !slot.trucksCounted && (
          <>
            <h3>No truck count</h3>
            <Field label={`Heavy vehicles (%), ${slot.period.name}`}>
              <input type="text" inputMode="numeric" placeholder="Missing" className={study.truckPercents[key] ? '' : 'missing'} value={study.truckPercents[key] ?? ''}
                onChange={(e) => edit((s) => ({ ...s, truckPercents: { ...s.truckPercents, [key]: e.target.value } }), `hv ${key}`)} />
            </Field>
            <Field label="Source">
              <input type="text" value={study.truckSource} onChange={(e) => edit((s) => ({ ...s, truckSource: e.target.value }), 'hv source')} />
            </Field>
          </>
        )}
        {file && row && k ? (
          <>
            <h3>{cell.header} at {formatTime(row.start)}</h3>
            <div className="pair"><span>File value</span><strong>{show(original) || 'Blank'}</strong></div>
            <span className="muted">{sheet} sheet, row {row.row}, column {header}</span>
            <Field label="Correction">
              <input type="text" inputMode="numeric" placeholder="None" value={correction?.value ?? ''}
                onChange={(e) => edit((s) => {
                  if (e.target.value.trim() !== '') return correct(s, original, k, { value: e.target.value });
                  const { [k]: _, ...others } = s.corrections;
                  return { ...s, corrections: others };
                }, k)} />
            </Field>
            <Field label="Reason">
              <input type="text" disabled={!correction} value={correction?.reason ?? ''}
                onChange={(e) => edit((s) => correct(s, original, k, { reason: e.target.value }), `reason ${k}`)} />
            </Field>
            <div className="pair"><span>Used</span><strong>{row.values[cell.header] ?? 'Missing'}</strong></div>
            <button type="button" disabled={!correction} onClick={restore}><Icon name="undo-2" />Restore file value</button>
          </>
        ) : <span className="muted">No cell selected</span>}
        {slot.checked && next && <button type="button" className="primary" onClick={() => go('counts', { node: next.node, period: next.period.id })}>Open next unchecked<Icon name="arrow-right" /></button>}
        {slot.checked
          ? <Check on set={() => edit((s) => ({ ...s, checked: { ...s.checked, [key]: '' } }))}>Checked</Check>
          : <button type="button" className="primary" onClick={() => edit((s) => ({ ...s, checked: { ...s.checked, [key]: slot.signature } }))}><Icon name="check" />Mark as checked</button>}
        <span className="muted">{[...results.slots.values()].filter((s) => s.checked).length} of {results.slots.size} checked</span>
        <Existing study={study} results={results} files={files} edit={edit} />
      </div>
    </aside>
  );
}

/** The files of the existing scenario, which need no later step. */
function Existing({ study, results, files, edit }: Pick<Props, 'study' | 'results' | 'files' | 'edit'>) {
  const mine = files.filter((f) => f.result.scenario.kind === 'existing');
  const ready = mine.filter((f) => f.signature !== '');
  const save = () => {
    const zip = zipSync(Object.fromEntries(ready.map((f) => [f.file.fileName, f.file.bytes!])));
    download(`${study.name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'Study'} Existing.zip`, zip as Uint8Array<ArrayBuffer>, 'application/zip');
    edit((s) => ({ ...s, exported: { ...s.exported, ...Object.fromEntries(ready.map((f) => [f.result.key, f.signature])) } }));
  };
  return (
    <section className="card pad" aria-label="Existing scenario">
      <div className="pair"><h2>Existing scenario</h2><span>{ready.length} of {results.periods.length} ready</span></div>
      <button type="button" className="outline" disabled={ready.length === 0} onClick={save}><Icon name="download" />Export {ready.length === 1 ? '1 file' : `${ready.length} files`}</button>
    </section>
  );
}
