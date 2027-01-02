import { useState } from 'react';
import { number, percent, yearOf } from '../study/future.ts';
import type { Results } from '../study/results.ts';
import type { Plan } from '../study/scenarios.ts';
import type { DevelopmentEntry, LandUseEntry, Period, Study, TripEntry } from '../study/study.ts';
import { type DevelopmentResult, NO_TRIPS } from '../study/trips.ts';
import { confirmOutside } from '../study/todo.ts';
import { type CellAt, gridKeys, gridPaste } from './grid.ts';
import { Check, Chip, Field, Title } from './parts.tsx';
import type { Go } from './place.ts';
import { type Edit, newDevelopment, newLandUse, PROPOSED } from './useStudy.ts';
import { Icon } from './icons.tsx';

const show = (value: number | null | undefined): string => (value === null || value === undefined ? '–' : String(+value.toFixed(1)));
/** A total, or nothing while a part is missing. */
const total = (values: (number | null | undefined)[]) => (values.some((v) => v === null || v === undefined) ? null : values.reduce<number>((a, b) => a + b!, 0));

type Column = { title: string; get: (u: LandUseEntry) => string; set: (u: LandUseEntry, value: string) => LandUseEntry; text?: boolean; optional?: boolean; percent?: (u: LandUseEntry) => boolean; sum?: boolean };

const columnsOf = (periods: Period[]): Column[] => {
  const plain = (title: string, key: 'name' | 'code' | 'size' | 'unit' | 'openingYear', more: Partial<Column> = {}): Column =>
    ({ title, get: (u) => u[key], set: (u, value) => ({ ...u, [key]: value }), ...more });
  const totals = (p: Period): Column => ({
    title: `${p.name} total`, get: (u) => show(total([u.trips[p.id]?.in, u.trips[p.id]?.out].map((v) => number(v ?? '')))), set: (u) => u, sum: true,
  });
  const trips = (p: Period, title: string, key: keyof TripEntry, more: Partial<Column> = {}): Column => ({
    title: `${p.name} ${title}`, get: (u) => (u.trips[p.id] ?? NO_TRIPS)[key],
    set: (u, value) => ({ ...u, trips: { ...u.trips, [p.id]: { ...(u.trips[p.id] ?? NO_TRIPS), [key]: value } } }), ...more,
  });
  return [
    plain('Land use', 'name', { text: true, optional: true }), plain('ITE code', 'code', { optional: true }), plain('Size', 'size', { optional: true }),
    plain('Unit', 'unit', { text: true, optional: true }), plain('Opens', 'openingYear'),
    ...periods.flatMap((p) => [trips(p, 'in', 'in'), trips(p, 'out', 'out'), totals(p), trips(p, 'pass-by', 'passBy', { percent: (u) => u.passByInput === 'percent' })]),
  ];
};

export function Trips({ study, results, plan, edit, go, say }: { study: Study; results: Results; plan: Plan; edit: Edit; go: Go; say: (message: string) => void }) {
  const [picked, setPicked] = useState('');
  const { periods } = results;
  const { developments } = study;
  const rows = developments.flatMap((d) => d.landUses.map((u) => ({ d, u })));
  const on = rows.find((r) => r.u.id === picked) ?? rows[0];
  const columns = columnsOf(periods);

  const changeUses = (change: Map<string, (u: LandUseEntry) => LandUseEntry>, key?: string) =>
    edit((s) => ({ ...s, developments: s.developments.map((d) => ({ ...d, landUses: d.landUses.map((u) => change.get(u.id)?.(u) ?? u) })) }), key);
  const changeDevelopment = (id: string, change: Partial<DevelopmentEntry>, key?: string) =>
    edit((s) => ({ ...s, developments: s.developments.map((d) => (d.id === id ? { ...d, ...change } : d)) }), key && `${id} ${key}`);
  /** Pastes into one development, which gets the rows that are missing. */
  const paste = (at: CellAt, block: string[][]) => {
    const { d, u: first } = rows[at.row]!;
    const from = d.landUses.indexOf(first);
    const lines = block.filter((line, i) => from + i < d.landUses.length || line.some((v) => v !== ''));
    const fill = (use: LandUseEntry, line: string[]) => line.reduce((u, value, j) => columns[at.column + j]?.set(u, value) ?? u, use);
    const next = [...d.landUses];
    lines.forEach((line, i) => { next[from + i] = fill(next[from + i] ?? newLandUse(), line); });
    changeDevelopment(d.id, { landUses: next });
    // A pasted total is not stored, so one that differs from In + Out is reported.
    const wrong = lines.flatMap((line, i) => line.filter((v, j) => { const c = columns[at.column + j]; return c?.sum && v !== '' && c.get(next[from + i]!) !== show(number(v)); })).length;
    const [added, outside] = [next.length - d.landUses.length, lines.flatMap((line) => line.slice(columns.length - at.column)).filter((v) => v !== '').length];
    const parts = [added > 0 && `${added} ${added === 1 ? 'row' : 'rows'} added to ${d.name.trim() || 'the development'}`, outside > 0 && `${outside} ${outside === 1 ? 'value' : 'values'} outside the table, not pasted`, wrong > 0 && `${wrong} pasted ${wrong === 1 ? 'total is' : 'totals are'} not In + Out. Check the columns`].filter(Boolean);
    if (parts.length > 0) say(parts.join('. '));
  };
  const copyDown = ({ row, column }: CellAt) => {
    const [above, here, c] = [rows[row - 1], rows[row], columns[column]];
    if (above && here && c) changeUses(new Map([[here.u.id, (u) => c.set(u, c.get(above.u))]]));
  };
  const addUse = (d: DevelopmentEntry, use: LandUseEntry, after = d.landUses.length) => {
    changeDevelopment(d.id, { landUses: d.landUses.toSpliced(after, 0, use) });
    setPicked(use.id);
  };
  const addDevelopment = (d: DevelopmentEntry, first = false) => {
    edit((s) => ({ ...s, developments: first ? [d, ...s.developments] : [...s.developments, d] }));
    setPicked(d.landUses[0]!.id);
  };
  const letter = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((x) => !developments.some((d) => d.name === `Development ${x}`)) ?? '';
  // Empty cells show in the table. The list is for the rest.
  const errors = plan.tripErrors.filter((e) => !/missing|No development/.test(e));
  const out = plan.developments.flatMap(({ entry: d, landUses }) => landUses.flatMap(({ entry: u, outside }) => (outside && !outside.confirmed ? [{ d, u, ...outside }] : [])));

  return (
    <main className="screen">
      <div className="content">
        <Title text="Trip generation" note="Vehicle trips, vph" step="trips" go={go} />
        <div className="row top">
          <Field label="Project name" width={320}>
            <input type="text" value={study.name} onChange={(e) => edit((s) => ({ ...s, name: e.target.value }), 'name')} />
          </Field>
          <div className="field" role="group" aria-label="Peak hours">
            <span>Peak hours</span>
            <div className="checks">
              {study.periods.map((p) => (
                <Check key={p.id} on={p.used} set={(used) => edit((s) => ({ ...s, periods: s.periods.map((q) => (q.id === p.id ? { ...q, used } : q)) }))}>{p.name}</Check>
              ))}
            </div>
          </div>
        </div>

        <div className="scroll">
          <table className="fixed" style={{ minWidth: 384 + 194 * periods.length }} onKeyDown={(e) => gridKeys(e, copyDown)} onPaste={(e) => gridPaste(e, paste)}>
            <colgroup>
              {[128, 66, 44, 96, 50].map((width, i) => <col key={i} style={{ width }} />)}
              {periods.map((p) => <PeriodColumns key={p.id} />)}
            </colgroup>
            <thead>
              <tr>
                <th rowSpan={2}>Land use</th><th rowSpan={2} className="num tight">ITE code</th><th rowSpan={2} className="num tight">Size</th><th rowSpan={2}>Unit</th><th rowSpan={2} className="num tight">Opens</th>
                {periods.map((p) => <th key={p.id} colSpan={4} scope="colgroup" className="center">{p.name}</th>)}
              </tr>
              <tr>{periods.flatMap((p) => ['In', 'Out', 'Total', 'Pass-by'].map((t) => <th key={`${p.id} ${t}`} className="num tight">{t}</th>))}</tr>
            </thead>
            {developments.map((d) => {
              const result = plan.developments.find((x) => x.entry.id === d.id);
              const gross = d.landUses.some((u) => !u.net);
              const isSite = d.kind === 'site';
              const missing = result?.errors.filter((e) => /missing/.test(e)).length ?? 0;
              return (
                <tbody key={d.id}>
                  <tr className="group">
                    <th scope="rowgroup" colSpan={columns.length}>
                      <div className="row middle">
                        {isSite && d.name === PROPOSED ? <strong className="name">{PROPOSED}</strong>
                          : <input type="text" aria-label="Development name" className={d.name.trim() === '' ? 'name missing' : 'name'} value={d.name} onChange={(e) => changeDevelopment(d.id, { name: e.target.value }, 'name')} />}
                        <span className="muted">{isSite ? 'In Build' : 'In No Build and Build'}</span>
                        {missing > 0 && <Chip good={false}>{missing} missing</Chip>}
                        <span className="fill" />
                        {gross && <Check on={d.capture} set={(capture) => changeDevelopment(d.id, { capture })}>Internal capture</Check>}
                        <button type="button" aria-label={`Add land use to ${d.name}`} onClick={() => addUse(d, { ...newLandUse(), openingYear: d.landUses.at(-1)?.openingYear ?? '', source: d.landUses.at(-1)?.source ?? '' })}><Icon name="plus" />Add land use</button>
                        {!isSite && <button type="button" aria-label={`Remove ${d.name}`} onClick={() => edit((s) => ({ ...s, developments: s.developments.filter((x) => x.id !== d.id) }))}><Icon name="trash-2" />Remove</button>}
                      </div>
                    </th>
                  </tr>
                  {d.landUses.map((u) => {
                    const row = rows.findIndex((r) => r.u === u);
                    return (
                      <tr key={u.id}>
                        {columns.map((c, column) => {
                          const value = c.get(u);
                          const kind = [!c.text && 'num', !c.text && 'tight', c.sum && 'total', column === 0 && on?.u === u && 'on', (c.optional || c.sum ? false : c.title === 'Opens' ? yearOf(value) === null || out.some((o) => o.u === u) : (c.percent?.(u) ? percent : number)(value) === null) && 'bad', c.percent?.(u) && 'percent'].filter(Boolean).join(' ');
                          return (
                            <td key={c.title} className={kind}>
                              <input type="text" inputMode={c.text ? 'text' : 'decimal'} data-row={row} data-column={column} aria-label={`${u.name.trim() || `Row ${row + 1}`}, ${c.title}`}
                                value={value} readOnly={c.sum} tabIndex={c.sum ? -1 : undefined} onFocus={(e) => { e.target.select(); setPicked(u.id); }}
                                onChange={(e) => changeUses(new Map([[u.id, (x) => c.set(x, e.target.value)]]), `${u.id} ${column}`)} />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {result && <Sums result={result} periods={periods} capture={d.capture && gross} />}
                </tbody>
              );
            })}
          </table>
        </div>
        {errors.length + out.length > 0 && (
          <ul className="problems">
            {errors.map((e) => <li key={e}>{e}</li>)}
            {out.map((o) => {
              const text = `${o.d.name.trim() || 'Development'}, ${o.u.name.trim() || 'land use'}: ${o.text}`;
              return <li key={o.u.id}><span className="grow">{text}</span><button type="button" aria-label={`Confirm: ${text}`} onClick={() => edit((s) => confirmOutside(s, o.u.id, o.signature))}><Icon name="check" />Confirm</button></li>;
            })}
          </ul>
        )}
        <div className="row middle">
          {!developments.some((d) => d.kind === 'site') && <button type="button" className="primary" onClick={() => addDevelopment(newDevelopment('site', PROPOSED), true)}><Icon name="plus" />Add proposed development</button>}
          <button type="button" onClick={() => addDevelopment(newDevelopment('other', `Development ${letter}`.trim()))}><Icon name="plus" />Add development</button>
          <button type="button" disabled={!on} onClick={() => addUse(on!.d, { ...structuredClone(on!.u), id: crypto.randomUUID() }, on!.d.landUses.indexOf(on!.u) + 1)}><Icon name="copy" />Duplicate row</button>
          <button type="button" disabled={!on || on.d.landUses.length === 1} onClick={() => changeDevelopment(on!.d.id, { landUses: on!.d.landUses.filter((u) => u !== on!.u) })}><Icon name="trash-2" />Remove row</button>
          <span className="muted">Ctrl+V paste range, Ctrl+D fill down, Ctrl+Z undo</span>
        </div>
        {on && <Details key={on.u.id} development={on.d} use={on.u} periods={periods} countYear={results.future.countYear}
          change={(value, key) => changeUses(new Map([[on.u.id, (u) => ({ ...u, ...value(u) })]]), key && `${on.u.id} ${key}`)} />}
      </div>
    </main>
  );
}

const PeriodColumns = () => <><col /><col /><col /><col style={{ width: 60 }} /></>;

/** The totals of a development under its land uses. */
function Sums({ result, periods, capture }: { result: DevelopmentResult; periods: Period[]; capture: boolean }) {
  const of = (p: Period) => result.landUses.map(({ entry, reduced }) => {
    const typed = entry.trips[p.id] ?? NO_TRIPS;
    const [enter, exit, r] = [number(typed.in), number(typed.out), reduced[p.id] ?? null];
    // What is typed after reductions leaves out the pass-by cars that also use the driveway.
    const driveway = (value: number | null) => (value === null || !r ? null : entry.net ? value + r.passByCars : value);
    const taken = (value: number | null, share: string) => (entry.net ? 0 : value === null || percent(share) === null ? null : (value * percent(share)!) / 100);
    return { in: driveway(enter), out: driveway(exit), passBy: r?.passByCars, newIn: r?.newTrips.in, newOut: r?.newTrips.out, lessIn: taken(enter, typed.captureIn), lessOut: taken(exit, typed.captureOut) };
  });
  const line = (name: string, cells: (u: ReturnType<typeof of>) => [number | null, number | null, string], sign = '') => (
    <tr className="sum">
      <th scope="row" colSpan={5}>{name}</th>
      {periods.flatMap((p) => {
        const [a, b, c] = cells(of(p));
        // The total of the values as shown, so that it adds up on the screen.
        return [show(a), show(b), show(total([number(show(a)), number(show(b))]))].map((t) => (sign && t !== '–' && t !== '0' ? sign + t : t)).concat(c).map((t, i) => <td key={`${p.id} ${i}`} className="num tight">{t}</td>);
      })}
    </tr>
  );
  return (
    <>
      {line('Driveway trips', (u) => [total(u.map((x) => x.in)), total(u.map((x) => x.out)), show(total(u.map((x) => x.passBy)))])}
      {capture && line('Internal capture', (u) => [total(u.map((x) => x.lessIn)), total(u.map((x) => x.lessOut)), ''], '−')}
      {line('New trips', (u) => [total(u.map((x) => x.newIn)), total(u.map((x) => x.newOut)), ''])}
    </>
  );
}

function Details({ development, use, periods, countYear, change }: {
  development: DevelopmentEntry; use: LandUseEntry; periods: Period[]; countYear: number | null;
  change: (value: (u: LandUseEntry) => Partial<LandUseEntry>, key?: string) => void;
}) {
  const changed = use.ite && (use.ite.code !== use.code || use.ite.size !== use.size || use.ite.unit !== use.unit);
  const set = (p: Period, key: 'captureIn' | 'captureOut', value: string) =>
    change((u) => ({ trips: { ...u.trips, [p.id]: { ...(u.trips[p.id] ?? NO_TRIPS), [key]: value } } }), `${p.id} ${key}`);
  return (
    <section className="card pad" aria-label="Selected land use">
      <h2>{use.name.trim() || 'Land use'}, {development.name.trim() || 'Development'}</h2>
      <div className="row">
        <label className="field grow"><span>Source</span><input type="text" value={use.source} onChange={(e) => change(() => ({ source: e.target.value }), 'source')} /></label>
        <Field label="Daily trips" width={110}><input type="text" inputMode="decimal" value={use.daily} onChange={(e) => change(() => ({ daily: e.target.value }), 'daily')} /></Field>
        {use.openingYear.trim() === String(countYear) && (
          <Field label="Open when counted, %" width={170}>
            <input type="text" inputMode="decimal" className={use.alreadyCounted.trim() === '' ? 'missing' : ''} value={use.alreadyCounted} onChange={(e) => change(() => ({ alreadyCounted: e.target.value }), 'counted')} />
          </Field>
        )}
        <Field label="Trips entered" width={340}>
          <select value={String(use.net)} onChange={(e) => change(() => ({ net: e.target.value === 'true' }))}>
            <option value="false">Before reductions</option>
            <option value="true">After internal capture and pass-by</option>
          </select>
        </Field>
        <Field label="Pass-by as" width={160}>
          <select value={use.passByInput} onChange={(e) => change(() => ({ passByInput: e.target.value as LandUseEntry['passByInput'] }))}>
            <option value="trips">Entering trips</option>
            <option value="percent">Percent</option>
          </select>
        </Field>
      </div>
      {changed && (
        <div className="row middle notice">
          <span className="grow">Trips are for ITE code {use.ite!.code}, {use.ite!.size} {use.ite!.unit}</span>
          <button type="button" onClick={() => change(() => ({ ite: null }))}><Icon name="check" />Keep these trips</button>
        </div>
      )}
      {development.capture && !use.net && (
        <div className="scroll">
          <table className="narrow">
            <thead><tr><th>Internal capture</th>{periods.map((p) => <th key={p.id} className="num">{p.name}</th>)}</tr></thead>
            <tbody>
              {(['captureIn', 'captureOut'] as const).map((key, i) => (
                <tr key={key}>
                  <th scope="row">{i === 0 ? 'In, %' : 'Out, %'}</th>
                  {periods.map((p) => {
                    const value = (use.trips[p.id] ?? NO_TRIPS)[key];
                    return <td key={p.id} className={value.trim() === '' ? 'num bad' : 'num'}><input type="text" inputMode="decimal" aria-label={`Internal capture ${p.name} ${i === 0 ? 'in' : 'out'}, %`} value={value} onChange={(e) => set(p, key, e.target.value)} /></td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <span className="muted">Pass-by exiting = entering</span>
    </section>
  );
}
