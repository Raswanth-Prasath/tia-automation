import { useState } from 'react';
import { type Future, GAP_LIMIT, type YearResult } from '../study/future.ts';
import { byMovement, movementName, nodeName, type Results } from '../study/results.ts';
import type { FutureYear, Study } from '../study/study.ts';
import { Chip, Cross, Field, Segments, Tick } from './parts.tsx';
import type { Edit } from './useStudy.ts';

interface Props {
  study: Study;
  results: Results;
  edit: Edit;
}

const whole = (n: number) => n.toLocaleString('en-US');
const signed = (n: number, digits = 0) =>
  `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export function Growth({ study, results, edit }: Props) {
  const { future } = results;
  const set = (change: Partial<Study>, key?: string) => edit((s) => ({ ...s, ...change }), key);
  const addYear = () =>
    edit((s) => {
      const last = s.futureYears.at(-1);
      const only = s.networks.length === 1 ? s.networks[0]!.id : null;
      const added: FutureYear = {
        id: crypto.randomUUID(), year: '', rate: last?.rate ?? '', method: last?.method ?? 'compounded',
        source: '', network: last ? last.network : only, confirmed: '',
      };
      return { ...s, futureYears: [...s.futureYears, added] };
    });
  const { scenarios, settingsConfirmed } = future;
  const periods = results.periods.length;

  return (
    <main className="screen">
      <div className="content">
        <h1>Growth and PHF</h1>
        <div className="row between">
          <h2>Growth rate</h2>
          <label className="check">
            <span className="nowrap">Count year</span>
            <input type="text" inputMode="numeric" size={6} className={future.countYear === null ? 'missing' : ''}
              value={study.countYear ?? future.countYear ?? ''} onChange={(e) => set({ countYear: e.target.value }, 'count year')} />
          </label>
        </div>
        <div className="stack">
          {future.years.map((y) => <YearCard key={y.entry.id} result={y} countYear={future.countYear} study={study} edit={edit} />)}
          <button type="button" className="dashed" onClick={addYear}>Add year</button>
        </div>

        <div className="row between">
          <h2>PHF and heavy vehicle settings</h2>
          <button type="button" className={settingsConfirmed ? 'state good' : 'state'} aria-pressed={settingsConfirmed} aria-label="PHF and heavy vehicle settings confirmed"
            onClick={() => set({ settingsConfirmed: settingsConfirmed ? '' : future.settingsSignature })}>
            {settingsConfirmed ? <><Tick />Confirmed</> : 'Confirm'}
          </button>
        </div>
        <div className="lines">
          <div>
            <span>PHF by</span>
            <select aria-label="PHF by" value={study.phfMethod} onChange={(e) => set({ phfMethod: e.target.value as Study['phfMethod'] })}>
              <option value="approach">approach (default)</option>
              <option value="intersection">intersection</option>
            </select>
          </div>
          <div>
            <span>{study.phfMethod === 'approach' ? 'Low volume, under' : 'Movements under'}</span>
            <input type="text" inputMode="numeric" aria-label="Low-volume cutoff, vph" className={study.cutoff.trim() === '' ? 'missing' : ''} value={study.cutoff}
              onChange={(e) => set({ cutoff: e.target.value }, 'cutoff')} />
            <span>{study.phfMethod === 'approach' ? 'vph: approaches use intersection PHF, movements use approach HV %' : 'vph: approach HV %'}</span>
          </div>
          <div>
            <span>Approaches with no volume:</span>
            <input type="text" inputMode="decimal" aria-label="HV % for approaches with no volume" className={study.defaultTruckPercent.trim() === '' ? 'missing' : ''}
              value={study.defaultTruckPercent} onChange={(e) => set({ defaultTruckPercent: e.target.value }, 'default hv')} />
            <span>% HV</span>
          </div>
          <div>
            <span>Intersections without a count: PHF</span>
            <input type="text" inputMode="decimal" aria-label="PHF without a count" className={study.uncountedPhf.trim() === '' ? 'missing' : ''} value={study.uncountedPhf}
              onChange={(e) => set({ uncountedPhf: e.target.value }, 'uncounted phf')} />
            <input type="text" inputMode="numeric" aria-label="HV % without a count" className={study.uncountedTrucks.trim() === '' ? 'missing' : ''} value={study.uncountedTrucks}
              onChange={(e) => set({ uncountedTrucks: e.target.value }, 'uncounted hv')} />
            <span>% HV</span>
          </div>
        </div>

        <Balance study={study} results={results} edit={edit} />

        {future.errors.length > 0 && (
          <>
            <h2>To do</h2>
            <ul className="problems">{future.errors.map((e) => <li key={e}><span className="grow">{e}</span></li>)}</ul>
          </>
        )}
      </div>
      <aside>
        <div className="side">
          <h2>Scenarios</h2>
          {scenarios.length === 0
            ? <span className="muted">None</span>
            : <ul className="list">{scenarios.map((s) => <li key={s.name}>{s.name}</li>)}</ul>}
          {scenarios.length > 0 && periods > 0 && (
            <strong>{scenarios.length} {scenarios.length === 1 ? 'scenario' : 'scenarios'} × {periods} {periods === 1 ? 'period' : 'periods'} = {scenarios.length * periods} files</strong>
          )}
        </div>
      </aside>
    </main>
  );
}

function YearCard({ result, countYear, study, edit }: { result: YearResult; countYear: number | null; study: Study; edit: Edit }) {
  const { entry, year, factor, factors, totals, confirmed } = result;
  const change = (value: Partial<FutureYear>, key?: string) =>
    edit((s) => ({ ...s, futureYears: s.futureYears.map((y) => (y.id === entry.id ? { ...y, ...value } : y)) }), key && `${entry.id} ${key}`);
  const name = entry.year.trim() || 'new year';
  const after = year !== null && countYear !== null ? year - countYear : null;
  const method = (id: FutureYear['method'], label: string) => ({ id, text: `${label}  ${factors[id] === null ? '–' : `× ${factors[id].toFixed(4)}`}` });
  return (
    <section className="card year" aria-label={`Growth to ${name}`}>
      <div className="row middle">
        <input type="text" inputMode="numeric" aria-label="Future year" placeholder="Year" className={year === null ? 'yearbox missing' : 'yearbox'} value={entry.year}
          onChange={(e) => change({ year: e.target.value }, 'year')} />
        <span className="muted grow">{after === null ? '' : `${after} ${after === 1 ? 'year' : 'years'} from count year`}</span>
        <button type="button" className={confirmed ? 'state good' : 'state'} aria-pressed={confirmed} disabled={factor === null}
          onClick={() => change({ confirmed: confirmed ? '' : result.signature })}>
          {factor === null ? 'Incomplete' : confirmed ? <><Tick />Confirmed</> : 'Confirm'}
        </button>
        <button type="button" className="icon" aria-label={`Remove ${name}`}
          onClick={() => edit((s) => ({ ...s, futureYears: s.futureYears.filter((y) => y.id !== entry.id) }))}><Cross /></button>
      </div>
      <div className="row">
        <Field label="Annual rate, %" width={120}>
          <input type="text" inputMode="decimal" className={factor === null ? 'missing' : ''} value={entry.rate} onChange={(e) => change({ rate: e.target.value }, 'rate')} />
        </Field>
        <div className="field">
          <span>Growth factor</span>
          <Segments label="Growth factor" value={entry.method} onPick={(m) => change({ method: m })}
            options={[method('compounded', 'Compounded'), method('linear', 'Linear')]} />
        </div>
        <label className="field grow">
          <span>Source</span>
          <input type="text" value={entry.source} onChange={(e) => change({ source: e.target.value }, 'source')} />
        </label>
        <label className="field grow">
          <span>Synchro network</span>
          <select className={entry.network === null ? 'missing' : ''} value={entry.network ?? ''} onChange={(e) => change({ network: e.target.value || null })}>
            <option value="">Select</option>
            {study.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>
        </label>
      </div>
      {factor !== null && (
        <p>
          <strong>{signed((factor - 1) * 100, 1)}%</strong>{' '}
          {totals.length > 0 && (
            <span className="muted">Counted intersections, vph: {totals.map((t) => `${t.period.name} ${whole(t.before)} to ${whole(t.after)}`).join(', ')}</span>
          )}
        </p>
      )}
    </section>
  );
}

function Balance({ study, results, edit }: Props) {
  const { gaps, balanced } = results.future;
  const [opened, setOpened] = useState<boolean | null>(null);
  const [picked, setPicked] = useState('');
  const [options, setOptions] = useState(study.heldNode !== null || study.roundUp);
  const over = gaps.filter((g) => g.over).length;
  const open = opened ?? over > 0;
  const periods = results.periods.filter((p) => gaps.some((g) => g.period.id === p.id));
  const period = periods.find((p) => p.id === picked) ?? periods[0];
  const lines = gaps.filter((g) => g.period === period);
  const result = period && balanced.get(period.id);
  return (
    <>
      <div className="row middle">
        <h2>Volume balance between intersections</h2>
        <Chip good={over === 0}>{gaps.length === 0 ? 'No data' : over === 0 ? 'All within limit' : `${over} of ${gaps.length} over limit`}</Chip>
        {gaps.length > 0 && <button type="button" className="link" aria-expanded={open} onClick={() => setOpened(!open)}>{open ? 'Hide' : 'Details'}</button>}
      </div>
      {open && period && (
        <>
          {periods.length > 1 && (
            <div className="row"><Segments label="Period" options={periods.map((p) => ({ id: p.id, text: p.name }))} value={period.id} onPick={setPicked} /></div>
          )}
          <div className="scroll">
            <table>
              <thead><tr><th>From, to</th><th>Uncounted between</th><th className="num">Departing</th><th className="num">Arriving</th><th className="num">Difference</th><th /></tr></thead>
              <tbody>
                {lines.map((g, i) => (
                  <tr key={i}>
                    <th scope="row">{g.from} to {g.to}</th>
                    <td>{g.between.join(', ') || '–'}</td>
                    <td className="num">{whole(g.sent)}</td>
                    <td className="num">{whole(g.arriving)}</td>
                    <td className="num">{signed(g.arriving - g.sent)}</td>
                    <td><Chip good={!g.over}>{g.over ? 'Check' : 'OK'}</Chip></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <span className="muted">
            Counted volumes, peak hour. Limit: {GAP_LIMIT.percent}% and {GAP_LIMIT.vehicles} vph
            {study.peakHour === 'own' ? '. Peak hours can differ between intersections' : ''}
          </span>
        </>
      )}
      <div className="row">
        <button type="button" className="link" aria-expanded={options} onClick={() => setOptions(!options)}>{options ? 'Hide balancing and rounding' : 'Balancing and rounding'}</button>
      </div>
      {options && <div className="row">
        <Field label="Volume balancing" width={340}>
          <select value={study.heldNode ?? ''} onChange={(e) => edit((s) => ({ ...s, heldNode: e.target.value || null }))}>
            <option value="">Off (default)</option>
            {study.heldNode !== null && !results.nodes.includes(Number(study.heldNode)) && <option value={study.heldNode}>Hold intersection {study.heldNode} (no count)</option>}
            {results.nodes.map((n) => <option key={n} value={n}>Hold intersection {n}  {nodeName(results.network, n)}</option>)}
          </select>
        </Field>
        <Field label="Round future volumes up to next 5" width={280}>
          <select value={String(study.roundUp)} onChange={(e) => edit((s) => ({ ...s, roundUp: e.target.value === 'true' }))}>
            <option value="false">Off (default)</option>
            <option value="true">On</option>
          </select>
        </Field>
      </div>}
      {open && period && result && <Balanced results={results} result={result} period={period.name} />}
    </>
  );
}

function Balanced({ results, result, period }: { results: Results; result: NonNullable<ReturnType<Future['balanced']['get']>>; period: string }) {
  const { network } = results;
  const name = (node: string, id: string) => movementName(network, Number(node), Number(id.split('>')[0]), Number(id.split('>')[1])) ?? id;
  const lowered = result.lowered
    .map((l) => ({ ...l, name: name(l.intersection, l.movement) }))
    .sort((a, b) => Number(a.intersection) - Number(b.intersection) || byMovement(a.name, b.name));
  return (
    <>
      {result.remaining.length > 0 && (
        <ul className="problems">
          {result.remaining.map((r) => <li key={`${r.from} ${r.to}`}><span className="grow">{period}, {r.from} to {r.to} not balanced: {whole(r.sent)} departing, {whole(r.arriving)} arriving, {r.reason}</span></li>)}
        </ul>
      )}
      <h3>Lowered by balancing, {period}</h3>
      {lowered.length === 0 ? <span className="muted">None</span> : (
        <div className="scroll">
          <table>
            <thead><tr><th>Intersection</th><th>Movement</th><th className="num">Counted</th><th className="num">Balanced</th></tr></thead>
            <tbody>
              {lowered.map((l) => (
                <tr key={`${l.intersection} ${l.movement}`}>
                  <th scope="row">{l.intersection}  {nodeName(network, Number(l.intersection))}</th><td>{l.name}</td>
                  <td className="num">{whole(l.before)}</td><td className="num">{whole(l.after)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
