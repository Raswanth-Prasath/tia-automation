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
import { cellKey, type Correction, formatTime, slotKey, type Study } from '../study/study.ts';
import { type CellAt, gridKeys, gridPaste } from './grid.ts';
import { Field, Segments, Tick } from './parts.tsx';
import type { Edit } from './useStudy.ts';

/** What the Counts screen shows. */
export interface Place {
  node: number | null;
  period: string | null;
  sheet: SheetName;
  /** Row in the sheet and column header. */
  cell: { row: number; header: string } | null;
}

interface Props {
  study: Study;
  results: Results;
  edit: Edit;
  place: Place;
  setPlace: (place: Place) => void;
  say: (message: string) => void;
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

export function Counts({ study, results, edit, place, setPlace, say }: Props) {
  const { network, periods, nodes, uncounted } = results;
  const period = periods.find((p) => p.id === place.period) ?? periods[0];
  const all = [...nodes, ...uncounted];
  const node = all.includes(place.node ?? NaN) ? place.node! : all[0];

  if (!network || !period || node === undefined || nodes.length === 0) {
    return (
      <main className="screen">
        <div className="content">
          <h1>Turning movement counts</h1>
          <span className="notice">Add a count template and the Existing Synchro network on Setup.</span>
        </div>
      </main>
    );
  }
  const slot = results.slots.get(slotKey(node, period.id));
  const pick = (change: Partial<Place>) => setPlace({ ...place, node, period: period.id, cell: null, ...change });
  const label = (n: number) => `${n}  ${nodeName(network, n)}`;

  return (
    <main className="screen">
      <div className="content">
        <h1>Turning movement counts</h1>
        <div className="row">
          <Segments label="Period" value={period.id} onPick={(id) => pick({ period: id })}
            options={periods.map((p) => ({ id: p.id, text: p.name }))} />
          {all.length <= 4 ? (
            <Segments label="Intersection" value={String(node)} onPick={(id) => pick({ node: Number(id) })}
              options={all.map((n) => ({ id: String(n), text: label(n) }))} />
          ) : (
            <select aria-label="Intersection" className="auto" value={node} onChange={(e) => pick({ node: Number(e.target.value) })}>
              {all.map((n) => {
                const s = results.slots.get(slotKey(n, period.id));
                return <option key={n} value={n}>{label(n)}{!s ? ' (no count)' : s.checked && s.errors.length === 0 ? ' ✓' : ''}</option>;
              })}
            </select>
          )}
        </div>
        {slot
          ? <SlotCounts {...{ study, results, edit, say, slot }} place={{ ...place, node, period: period.id }} setPlace={setPlace} />
          : <span className="notice">No count at this intersection. Its volumes are on the Volumes screen.</span>}
      </div>
      {slot && <Panel study={study} results={results} edit={edit} slot={slot} place={place} />}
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
        <Segments label="Sheet" value={sheet} onPick={(s) => setPlace({ ...place, sheet: s, cell: null })} options={SHEETS.map((s) => ({ id: s, text: s }))} />
        <strong>{slot.peak === null ? 'No peak hour' : `${formatTime(slot.peak)} to ${formatTime(slot.peak + 60)}`}</strong>
        {slot.dates.length === 1 && <span className="muted">{slot.date}</span>}
      </div>
      {slot.errors.length > 0 && <ul className="problems">{slot.errors.map((e) => <li key={e}>{e}</li>)}</ul>}

      {rows.length === 0 ? <span className="notice">No {sheet === 'Trucks' ? 'truck' : sheet === 'Pedestrians' ? 'pedestrian' : 'vehicle'} counts</span> : (
        <>
          <div className="bar" role="group" aria-label="Selected cell">
            <strong>{selected ? `${cell.header} at ${formatTime(selected.start)}` : 'No cell selected'}</strong>
            <span role="status">
              {selected && (correction
                ? `= ${correction.value || 'blank'} (edited; file value ${original}). ${correction.reason}`
                : `= ${original}`)}
            </span>
          </div>
          <div className="scroll">
            <table className="grid" onKeyDown={(e) => gridKeys(e, copyDown)} onPaste={(e) => gridPaste(e, paste)}>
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
          <span className="muted">Blue: peak hour. Underlined: edited. Yellow: missing. Ctrl+V paste range, Ctrl+D fill down, Ctrl+Z undo</span>
        </>
      )}
      <PeakTable slot={slot} results={results} />
    </>
  );
}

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
    <>
      <h2>Peak hour</h2>
      {slot.skipped.length > 0 && (
        <ul className="problems">{slot.skipped.map((s) => <li key={s}>Hour not compared. {s}</li>)}</ul>
      )}
      <div className="scroll">
        <table className="grid">
          <thead><tr><th scope="col" aria-label="Value" />{movements.map((m) => <th key={m.id} scope="col">{m.name}</th>)}</tr></thead>
          <tbody>
            {line('Volume', (id) => String(volumes[id]))}
            {line('PHF', factor((f) => f.phf?.toFixed(2) ?? '–'))}
            {line('PHF basis', (id) => joined(id) ?? of(id).phfRule, true)}
            {line('HV %', factor((f) => (f.truckPercent === null ? 'Missing' : `${f.truckPercent}%`)))}
            {line('HV basis', (id) => joined(id) ?? of(id).truckRule, true)}
            {line('Peds', factor((f) => (f.pedestrians === null ? 'Not counted' : String(f.pedestrians))))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Panel({ study, results, edit, slot, place }: Pick<Props, 'study' | 'results' | 'edit' | 'place'> & { slot: Slot }) {
  const { sheet, cell } = place;
  const file = slot.file?.file;
  const key = slotKey(slot.node, slot.period.id);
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
            <button type="button" disabled={!correction} onClick={restore}>Restore file value</button>
          </>
        ) : <span className="muted">No cell selected</span>}
        <button type="button" className={slot.checked ? 'state good' : 'primary'} aria-pressed={slot.checked}
          onClick={() => edit((s) => ({ ...s, checked: { ...s.checked, [key]: slot.checked ? '' : slot.signature } }))}>
          {slot.checked ? <><Tick />Checked</> : 'Mark as checked'}
        </button>
      </div>
    </aside>
  );
}
