import { useState } from 'react';
import { type Future, GAP_LIMIT, type YearResult } from '../study/future.ts';
import { byMovement, movementName, nodeName, type Results } from '../study/results.ts';
import type { FutureYear, Study } from '../study/study.ts';
import { Chip, Confirmed, Field, Section, Segments, Title } from './parts.tsx';
import type { Go } from './place.ts';
import type { Edit } from './useStudy.ts';

interface Props {
  study: Study;
  results: Results;
  edit: Edit;
  go: Go;
}

const whole = (n: number) => n.toLocaleString('en-US');
const signed = (n: number, digits = 0) =>
  `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export function Growth({ study, results, edit, go }: Props) {
  const { future } = results;
  const set = (change: Partial<Study>, key?: string) => edit((s) => ({ ...s, ...change }), key);
  const { settingsConfirmed } = future;
  const box = (key: 'cutoff' | 'defaultTruckPercent' | 'uncountedPhf' | 'uncountedTrucks', label: string) => (
    <input type="text" inputMode="decimal" aria-label={label} className={study[key].trim() === '' ? 'missing' : ''} value={study[key]} onChange={(e) => set({ [key]: e.target.value }, key)} />
  );

  return (
    <main className="screen">
      <div className="content">
        <Title text="Growth and PHF" step="growth" go={go} />
        <Section title="Growth rate" tools={<span>Count year {future.countYear ?? 'missing'}. Years from <button type="button" className="link flush" onClick={() => go('scope')}>Scope</button></span>}>
          {future.years.length === 0
            ? <span className="notice">No future year. Add the study years on Scope.</span>
            : <div className="stack">{future.years.map((y) => <YearCard key={y.entry.id} result={y} countYear={future.countYear} study={study} edit={edit} />)}</div>}
        </Section>

        <Section title="PHF and heavy vehicle settings"
          tools={<Confirmed on={settingsConfirmed} label="PHF and heavy vehicle settings confirmed" set={(on) => set({ settingsConfirmed: on ? future.settingsSignature : '' })} />}>
          <div className="settings">
            <span>PHF by</span>
            <select aria-label="PHF by" value={study.phfMethod} onChange={(e) => set({ phfMethod: e.target.value as Study['phfMethod'] })}>
              <option value="approach">Approach (default)</option>
              <option value="intersection">Intersection</option>
            </select>
            <span />
            <span>{study.phfMethod === 'approach' ? 'Low volume, under' : 'Movements under'}</span>
            {box('cutoff', 'Low-volume cutoff, vph')}
            <span>{study.phfMethod === 'approach' ? 'vph: approaches use intersection PHF, movements use approach HV %' : 'vph: approach HV %'}</span>
            <span>Approaches with no volume</span>{box('defaultTruckPercent', 'HV % for approaches with no volume')}<span>% HV</span>
            <span>Intersections without a count</span>{box('uncountedPhf', 'PHF without a count')}<span>PHF</span>
            <span />{box('uncountedTrucks', 'HV % without a count')}<span>% HV</span>
          </div>
        </Section>

        <Balance study={study} results={results} edit={edit} />
      </div>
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
        <strong className={year === null ? 'missing' : ''}>{entry.year.trim() || 'Year missing'}</strong>
        <span className="muted grow">{[entry.name, after === null ? '' : `${after} ${after === 1 ? 'year' : 'years'} from count year`].filter(Boolean).join(', ')}</span>
        <Confirmed on={confirmed} disabled={factor === null} label={`Growth to ${name} confirmed`} set={(on) => change({ confirmed: on ? result.signature : '' })} />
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

function Balance({ study, results, edit }: Omit<Props, 'go'>) {
  const { gaps, balanced } = results.future;
  const [opened, setOpened] = useState<boolean | null>(null);
  const [picked, setPicked] = useState('');
  // Hidden, except in a study that already uses them.
  const options = study.heldNode !== null || study.roundUp;
  const over = gaps.filter((g) => g.over).length;
  const open = opened ?? over > 0;
  const periods = results.periods.filter((p) => gaps.some((g) => g.period.id === p.id));
  const period = periods.find((p) => p.id === picked) ?? periods[0];
  const lines = gaps.filter((g) => g.period === period);
  const result = period && balanced.get(period.id);
  return (
    <>
      <section className="section" aria-label="Count differences between intersections">
      <div className="heading">
        <h2>Count differences between intersections</h2>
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
      </section>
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
