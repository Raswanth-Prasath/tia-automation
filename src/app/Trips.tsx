import { useEffect, useMemo, useState } from 'react';
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { readXlsx } from '../files/xlsx.ts';
import { number } from '../study/future.ts';
import type { Results } from '../study/results.ts';
import type { Plan } from '../study/scenarios.ts';
import type { DevelopmentEntry, LandUseEntry, Period, Study, TripEntry } from '../study/study.ts';
import { NO_TRIPS, type LandUseResult } from '../study/trips.ts';
import { readTripDatabase } from '../volumes/tripDatabase.ts';
import { generateTrips, readTripTable, type TripTable } from '../volumes/tripGeneration.ts';
import { type CellAt, gridKeys, gridPaste } from './grid.ts';
import { Field, Segments } from './parts.tsx';
import type { Edit } from './useStudy.ts';

export const newLandUse = (): LandUseEntry => ({
  id: crypto.randomUUID(), name: '', code: '', size: '', unit: '', openingYear: '', alreadyCounted: '', source: '', trips: {}, ite: null,
});

export const newDevelopment = (kind: DevelopmentEntry['kind'], name: string): DevelopmentEntry => ({
  id: crypto.randomUUID(), name, kind, net: false, capture: false, passByInput: 'trips', landUses: [newLandUse()],
  routing: 'percent', gateways: {}, outside: '', driveways: {}, routes: [], passBy: {},
});

const show = (value: number | null | undefined): string => (value === null || value === undefined ? '–' : String(+value.toFixed(1)));

/** The ITE file of the engineer. It stays in memory only, because the data is licensed. */
export interface IteFile {
  name: string;
  table: TripTable;
}

export function Trips({ study, results, plan, edit, picked, setPicked, ite, setIte }: {
  study: Study;
  results: Results;
  plan: Plan;
  edit: Edit;
  picked: string | null;
  setPicked: (id: string) => void;
  ite: IteFile | null;
  setIte: (file: IteFile) => void;
}) {
  const [use, setUse] = useState<string | null>(null);
  const development = study.developments.find((d) => d.id === picked) ?? study.developments[0];
  const landUse = development?.landUses.find((u) => u.id === use) ?? development?.landUses[0];

  const change = (value: Partial<DevelopmentEntry>, key?: string) =>
    edit((s) => ({ ...s, developments: s.developments.map((d) => (d.id === development!.id ? { ...d, ...value } : d)) }), key && `${development!.id} ${key}`);
  const changeUse = (value: (use: LandUseEntry) => Partial<LandUseEntry>, key?: string) =>
    edit((s) => ({
      ...s, developments: s.developments.map((d) => (d.id !== development!.id ? d : {
        ...d, landUses: d.landUses.map((u) => (u.id === landUse!.id ? { ...u, ...value(u) } : u)),
      })),
    }), key && `${landUse!.id} ${key}`);
  const addDevelopment = (added: DevelopmentEntry) => {
    edit((s) => ({ ...s, developments: [...s.developments, added] }));
    setPicked(added.id);
  };
  const hasSite = study.developments.some((d) => d.kind === 'site');
  const add = () => addDevelopment(newDevelopment(hasSite ? 'other' : 'site', hasSite ? `Development ${study.developments.filter((d) => d.kind === 'other').length + 1}` : 'Site'));

  if (!development || !landUse) {
    return (
      <main className="screen"><div className="content">
        <h1>Trip generation</h1>
        <div><button type="button" className="primary" onClick={add}>Add site</button></div>
        <div><button type="button" onClick={() => addDevelopment(newDevelopment('other', 'Development 1'))}>Add other development</button></div>
      </div></main>
    );
  }
  const result = plan.developments.find((d) => d.entry.id === development.id);
  const useResult = result?.landUses.find((u) => u.entry.id === landUse.id);
  const text = (key: 'name' | 'code' | 'size' | 'unit' | 'openingYear' | 'source' | 'alreadyCounted', needed = false) => ({
    type: 'text', value: landUse[key], className: needed && landUse[key].trim() === '' ? 'missing' : '',
    onChange: (e: { target: { value: string } }) => changeUse(() => ({ [key]: e.target.value }), key),
  });
  const copyUse = () => {
    const copy = { ...landUse, id: crypto.randomUUID(), name: `${landUse.name} copy`.trim() };
    change({ landUses: [...development.landUses, copy] });
    setUse(copy.id);
  };
  const errors = result?.errors ?? [];

  return (
    <main className="screen">
      <div className="content">
        <h1>Trip generation</h1>
        <div className="row middle">
          <Picker label="Development" list={study.developments.map((d) => ({ id: d.id, text: d.name.trim() || 'No name' }))} value={development.id} onPick={setPicked} />
          <button type="button" onClick={add}>Add development</button>
          <button type="button" onClick={() => addDevelopment({
            ...structuredClone(development), id: crypto.randomUUID(), name: `${development.name} copy`, kind: 'other',
            landUses: development.landUses.map((u) => ({ ...structuredClone(u), id: crypto.randomUUID() })),
          })}>Duplicate</button>
          <button type="button" onClick={() => edit((s) => ({ ...s, developments: s.developments.filter((d) => d.id !== development.id) }))}>Remove</button>
        </div>
        <div className="row">
          <label className="field grow"><span>Development name</span>
            <input type="text" className={development.name.trim() === '' ? 'missing' : ''} value={development.name} onChange={(e) => change({ name: e.target.value }, 'name')} />
          </label>
          <Field label="Included in" width={300}>
            <select value={development.kind} onChange={(e) => change({ kind: e.target.value as DevelopmentEntry['kind'] })}>
              <option value="site">Build only (site)</option>
              <option value="other">No Build and Build</option>
            </select>
          </Field>
        </div>

        <h2>Land uses</h2>
        <div className="row middle">
          <Picker label="Land use" list={development.landUses.map((u, i) => ({ id: u.id, text: u.name.trim() || `Land use ${i + 1}` }))} value={landUse.id} onPick={setUse} />
          <button type="button" onClick={() => { const added = { ...newLandUse(), openingYear: landUse.openingYear, source: landUse.source }; change({ landUses: [...development.landUses, added] }); setUse(added.id); }}>Add land use</button>
          <button type="button" onClick={copyUse}>Duplicate</button>
          <button type="button" disabled={development.landUses.length === 1} onClick={() => change({ landUses: development.landUses.filter((u) => u.id !== landUse.id) })}>Remove</button>
        </div>
        <div className="row">
          <label className="field grow"><span>Land use</span><input {...text('name')} /></label>
          <Field label="ITE code (LUC)" width={120}><input {...text('code')} inputMode="numeric" /></Field>
          <Field label="Size" width={100}><input {...text('size')} inputMode="decimal" /></Field>
          <Field label="Unit" width={180}><input {...text('unit')} /></Field>
          <Field label="Opening year" width={120}><input {...text('openingYear', true)} inputMode="numeric" /></Field>
          {landUse.openingYear.trim() === String(results.future.countYear) && (
            <Field label="Open when counted, %" width={170}><input {...text('alreadyCounted', true)} inputMode="decimal" /></Field>
          )}
          <label className="field grow"><span>Source</span><input {...text('source')} /></label>
        </div>
        {landUse.ite && useResult?.errors.some((e) => e.startsWith('code, size')) && (
          <div className="row middle notice">
            <span className="grow">Trips are for LUC {landUse.ite.code}, {landUse.ite.size} {landUse.ite.unit}</span>
            <button type="button" onClick={() => changeUse(() => ({ ite: null }))}>Keep these trips</button>
          </div>
        )}
        {results.periods.length === 0 && <span className="notice">No peak period selected on Setup.</span>}
        <div className="cards">
          {results.periods.map((p) => <PeriodCard key={p.id} period={p} development={development} landUse={landUse} result={useResult} change={changeUse} />)}
        </div>
        <span className="muted">Vehicle trips, vph. Ctrl+V paste range, Ctrl+Z undo</span>
        {errors.length > 0 && <><h2>To do</h2><ul className="problems">{errors.map((e) => <li key={e}>{e}</li>)}</ul></>}
      </div>
      <aside>
        <div className="side">
          <h2>Input basis</h2>
          <Field label="Entered trips">
            <select value={String(development.net)} onChange={(e) => change({ net: e.target.value === 'true' })}>
              <option value="false">Before pass-by and internal capture</option>
              <option value="true">New trips, after both</option>
            </select>
          </Field>
          <Field label="Pass-by input">
            <select value={development.passByInput} onChange={(e) => change({ passByInput: e.target.value as DevelopmentEntry['passByInput'] })}>
              <option value="trips">Entering trips</option>
              <option value="percent">% of trips after internal capture</option>
            </select>
          </Field>
          {!development.net && (
            <label className="check"><input type="checkbox" checked={development.capture} onChange={(e) => change({ capture: e.target.checked })} />Internal capture</label>
          )}
          <Totals plan={plan} id={development.id} periods={results.periods} />
          <Ite key={landUse.id} landUse={landUse} periods={results.periods} change={changeUse} ite={ite} setIte={setIte} />
        </div>
      </aside>
    </main>
  );
}

/** Buttons side by side, or a list when there are many. */
export function Picker({ label, list, value, onPick }: { label: string; list: { id: string; text: string }[]; value: string; onPick: (id: string) => void }) {
  return list.length <= 4
    ? <Segments label={label} options={list} value={value} onPick={onPick} />
    : <select aria-label={label} className="auto" value={value} onChange={(e) => onPick(e.target.value)}>{list.map((o) => <option key={o.id} value={o.id}>{o.text}</option>)}</select>;
}

type ChangeUse = (value: (use: LandUseEntry) => Partial<LandUseEntry>, key?: string) => void;

function PeriodCard({ period, development, landUse, result, change }: {
  period: Period; development: DevelopmentEntry; landUse: LandUseEntry; result: LandUseResult | undefined; change: ChangeUse;
}) {
  const typed = landUse.trips[period.id] ?? NO_TRIPS;
  const reduced = result?.reduced[period.id] ?? null;
  const set = (values: Partial<TripEntry>, key?: string) =>
    change((u) => ({ trips: { ...u.trips, [period.id]: { ...(u.trips[period.id] ?? NO_TRIPS), ...values } } }), key && `${period.id} ${key}`);
  const percent = development.passByInput === 'percent';
  const { net, capture } = development;
  type Key = keyof TripEntry;
  const rows: { name: string; cells: [Key | string, Key | string]; total: string }[] = [];
  const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
  const [enter, exit] = [number(typed.in), number(typed.out)];
  const cars = reduced?.passByCars ?? null;
  const entered = { cells: ['in', 'out'] as [Key, Key], total: show(sum(enter, exit)) };
  if (!net) rows.push({ name: 'Driveway volume', ...entered });
  if (!net && capture) rows.push({ name: 'Internal capture, %', cells: ['captureIn', 'captureOut'], total: '' });
  if (percent) rows.push({ name: 'Pass-by, %', cells: ['passBy', ''], total: '' });
  rows.push({ name: 'Pass-by volume', cells: [percent ? `=${show(cars)}` : 'passBy', `=${show(cars)}`], total: show(sum(cars, cars)) });
  if (net) rows.push({ name: 'New trips', ...entered });
  rows.push(net
    ? { name: 'Driveway volume', cells: [`=${show(sum(enter, cars))}`, `=${show(sum(exit, cars))}`], total: show(sum(sum(enter, exit), sum(cars, cars))) }
    : { name: 'Adjusted volume', cells: [`=${show(reduced?.newTrips.in)}`, `=${show(reduced?.newTrips.out)}`], total: show(sum(reduced?.newTrips.in ?? null, reduced?.newTrips.out ?? null)) });
  const isBox = (c: string): c is Key => c !== '' && !c.startsWith('=');
  const paste = (at: CellAt, block: string[][]) => set(Object.fromEntries(block.flatMap((line, i) => line.flatMap((value, j) => {
    const cell = rows[at.row + i]?.cells[at.column + j];
    return cell && isBox(cell) ? [[cell, value]] : [];
  }))));
  return (
    <section className="card pad" aria-label={`${period.name} trips`}>
      <h3>{period.name}</h3>
      <table className="trips" onKeyDown={(e) => gridKeys(e, () => {})} onPaste={(e) => gridPaste(e, paste)}>
        <thead><tr><th aria-label="Value" /><th className="num">Entering</th><th className="num">Exiting</th><th className="num">Total</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              {r.cells.map((c, j) => (
                <td key={j} className="num">
                  {isBox(c)
                    ? <input type="text" inputMode="decimal" data-row={i} data-column={j} aria-label={`${period.name} ${r.name} ${j === 0 ? 'entering' : 'exiting'}`}
                        className={typed[c].trim() === '' && c !== 'passBy' ? 'missing' : ''} value={typed[c]}
                        onFocus={(e) => e.target.select()} onChange={(e) => set({ [c]: e.target.value }, c)} />
                    : c.slice(1)}
                </td>
              ))}
              <td className="num">{r.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Totals({ plan, id, periods }: { plan: Plan; id: string; periods: Period[] }) {
  const result = plan.developments.find((d) => d.entry.id === id);
  if (!result) return null;
  return (
    <>
      <h2>Total, all land uses</h2>
      <table className="trips">
        <thead><tr><th /><th className="num">New in</th><th className="num">New out</th><th className="num">Pass-by</th></tr></thead>
        <tbody>
          {periods.map((p) => {
            const all = result.landUses.map((u) => u.reduced[p.id] ?? null);
            const total = (of: (r: NonNullable<(typeof all)[number]>) => number) => (all.includes(null) ? '–' : show(all.reduce((n, r) => n + of(r!), 0)));
            return <tr key={p.id}><th scope="row">{p.name}</th><td className="num">{total((r) => r.newTrips.in)}</td><td className="num">{total((r) => r.newTrips.out)}</td><td className="num">{total((r) => r.passByCars)}</td></tr>;
          })}
        </tbody>
      </table>
    </>
  );
}

const unique = (values: string[]) => [...new Set(values)];
/** The usual ITE period for each peak. The engineer can pick another one. */
const PERIOD_CODES: Record<string, string> = { am: 'TASIDE', pm: 'TPSIDE' };
const LOWEST_R2 = 0.75;

function Ite({ landUse, periods, change, ite, setIte }: { landUse: LandUseEntry; periods: Period[]; change: ChangeUse; ite: IteFile | null; setIte: (file: IteFile) => void }) {
  const [message, setMessage] = useState('');
  const [picks, setPicks] = useState<Record<string, string>>({});
  const load = async (file: File | undefined) => {
    if (!file) return;
    setMessage(`Reading ${file.name}`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const table = file.name.toLowerCase().endsWith('.db')
        ? readTripDatabase(bytes, await initSqlJs({ locateFile: () => wasmUrl }))
        : readTripTable(readXlsx(bytes) as Parameters<typeof readTripTable>[0]);
      if (table.dataSets.length === 0) throw new Error(table.problems[0] ?? 'No trip data');
      setIte({ name: file.name, table });
      setMessage(table.problems.length > 0 ? `${table.problems.length} rows could not be read: ${table.problems.slice(0, 3).join('; ')}` : '');
    } catch (error) {
      setMessage(`${file.name}: ${(error as Error).message}`);
    }
  };
  const code = Number(landUse.code.trim());
  const sets = useMemo(() => ite?.table.dataSets.filter((d) => d.code === code) ?? [], [ite, code]);
  useEffect(() => setPicks({}), [code]);
  // Each list only offers what the choices above it leave.
  let left = sets;
  const pick = (key: 'setting' | 'subcategory' | 'unit') => {
    const options = unique(left.map((d) => d[key]));
    const value = options.includes(picks[key] ?? '') ? picks[key]! : key === 'unit' && options.includes(landUse.unit) ? landUse.unit : options.length === 1 ? options[0]! : '';
    left = value ? left.filter((d) => d[key] === value) : [];
    return { key, options, value };
  };
  const lists = [pick('setting'), pick('subcategory'), pick('unit')];
  const [setting, subcategory, unit] = lists.map((l) => l.value) as [string, string, string];
  const codes = [...new Map(left.map((d) => [d.periodCode, d.period]))];
  const chosen = (p: Period) => picks[p.id] ?? (codes.some(([c]) => c === PERIOD_CODES[p.id]) ? PERIOD_CODES[p.id]! : '');
  const size = number(landUse.size) ?? undefined;
  const found = ite && unit ? periods.map((p) => ({
    period: p,
    trips: chosen(p) ? generateTrips(ite.table, { code, setting, subcategory, unit, periodCode: chosen(p) }, size, { lowestR2: LOWEST_R2 }) : null,
  })) : [];
  const usable = found.filter((f) => f.trips?.found);
  const fill = () => change((u) => ({
    unit, ite: { code: u.code, size: u.size, unit },
    name: u.name.trim() || left[0]!.landUse,
    source: `ITE LUC ${code}, ${usable.map(({ period, trips }) => `${period.name} ${trips!.found ? trips!.method : ''}`).join(', ')}`,
    trips: { ...u.trips, ...Object.fromEntries(usable.map(({ period, trips }) => [period.id, {
      ...(u.trips[period.id] ?? NO_TRIPS), ...(trips!.found ? { in: String(trips!.trips.in), out: String(trips!.trips.out) } : {}),
    }])) },
  }));
  return (
    <>
      <h2>Trips from ITE file</h2>
      <label className="field">
        <span>{ite ? ite.name : 'Your ITE file (.db or .xlsx)'}</span>
        <input type="file" accept=".db,.xlsx,.xlsm" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {message && <span className="notice" role="status">{message}</span>}
      {ite && (sets.length === 0 ? <span className="muted">{landUse.code.trim() ? `No data for LUC ${landUse.code}` : 'Enter an ITE code and size'}</span> : (
        <>
          <strong>{code} {sets[0]!.landUse}</strong>
          {lists.map(({ key, options, value }) => options.length > 0 && (
            <Field key={key} label={{ setting: 'Setting', subcategory: 'Subcategory', unit: 'Unit' }[key]}>
              <select className={value ? '' : 'missing'} value={value} onChange={(e) => setPicks({ ...picks, [key]: e.target.value })}>
                <option value="">Select</option>{options.map((o) => <option key={o}>{o}</option>)}
              </select>
            </Field>
          ))}
          {unit && found.map(({ period, trips }) => (
            <div key={period.id} className="stack tight">
              <Field label={`${period.name}, ITE period`}>
                <select value={chosen(period)} onChange={(e) => setPicks({ ...picks, [period.id]: e.target.value })}>
                  <option value="">None, type trips</option>{codes.map(([c, name]) => <option key={c} value={c}>{name}</option>)}
                </select>
              </Field>
              {trips && (trips.found
                ? <span>{trips.trips.in} in, {trips.trips.out} out, {trips.method}{trips.flags.map((f) => <span key={f} className="chip">{f}</span>)}</span>
                : <span className="notice">{trips.reason}</span>)}
            </div>
          ))}
          <button type="button" className="primary" disabled={usable.length === 0} onClick={fill}>Fill in trips</button>
          <span className="muted">Fitted curve where R² is {LOWEST_R2} or more, otherwise average rate. Replaces the entered trips.</span>
        </>
      ))}
    </>
  );
}
