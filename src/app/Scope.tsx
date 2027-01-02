import { useState } from 'react';
import { writeXlsx } from '../files/xlsx.ts';
import { number, yearOf } from '../study/future.ts';
import { addNetworks, removeNetwork, replaceNetwork, setExisting } from '../study/networks.ts';
import { nodeName, type Results } from '../study/results.ts';
import { addYear, intersectionsOf, type Scope as ScopeResult, setYear } from '../study/scope.ts';
import type { Agency, Study, TypedIntersection } from '../study/study.ts';
import { NetworkMap } from './NetworkMap.tsx';
import { Check, Chip, Cross, download, Drop, Field, Section, Segments, Title, VIEWS } from './parts.tsx';
import type { Go } from './place.ts';
import { readUpload } from './upload.ts';
import type { Edit } from './useStudy.ts';
import { Icon } from './icons.tsx';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const whole = (n: number | null) => (n === null ? '–' : Math.round(n).toLocaleString('en-US'));
const BASIS: Record<Agency['basis'], string> = { new: 'new trips', gross: 'total trips', day: 'daily trips' };

interface Props {
  study: Study;
  results: Results;
  scope: ScopeResult;
  edit: Edit;
  say: (message: string) => void;
  go: Go;
}

export function Scope({ study, results, scope, edit, say, go }: Props) {
  const statement = /statement/i.test(scope.type);
  const periods = results.periods;
  const scenarios = results.future.scenarios;
  const counted = scope.intersections.filter((i) => i.counted);
  const opening = study.futureYears.find((y) => y.after === 0);
  const openingYear = yearOf(opening?.year ?? '');
  const warnings = results.future.years.flatMap((y) => y.errors.filter((e) => e.startsWith('year ')).map((e) => `${y.entry.name || y.entry.year || 'New year'}: ${e}`));

  const label = (i: ScopeResult['intersections'][number]) => `${i.node ?? ''}  ${i.name || 'Name missing'}`.trim();
  const saveRequest = () => download(`${study.name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'Study'} count request.xlsx`, writeXlsx([{
    name: 'Counts', rows: [['Intersection', 'Synchro node', 'Peak hour', 'Day', 'Start', 'End'], ...counted.flatMap((i) => periods.map((p) => [i.name, i.node === null ? null : Number(i.node), p.name, p.day, p.start, p.end]))],
  }]) as BlobPart, XLSX);
  const saveScope = () => download(`${study.name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'Study'} scope.xlsx`, writeXlsx([
    { name: 'Study', rows: [['Item', 'Value'], ['Project', study.name], ['Agency', study.agency.name], ['Study type', scope.type], ['Peak hours', periods.map((p) => p.name).join(', ')],
      ...scope.trips.peaks.map((p) => [`${p.name} new trips`, p.fresh === null ? null : Math.round(p.fresh)])] },
    { name: 'Intersections', rows: [['Intersection', 'Synchro node', 'Count'], ...scope.intersections.map((i) => [i.name, i.node === null ? null : Number(i.node), i.counted ? 'Count' : 'New, no count'])] },
    { name: 'Years', rows: [['Name', 'Year', 'Scenarios'], ['Existing', results.future.countYear, 'Existing'], ...study.futureYears.map((y) => [y.name, yearOf(y.year), 'No Build, Build'])] },
  ]) as BlobPart, XLSX);

  return (
    <main className="screen">
      <div className="content">
        <Title text="Scope" step="scope" go={go} />
        <Limits study={study} scope={scope} edit={edit} />
        <Intersections {...{ study, results, scope, edit, say }} />
        {statement ? <div role="status" className="info">Traffic statement: no counts or Synchro files needed.</div> : (
          <div className="columns">
            <Section title="Study years" note={plural(scenarios.length * periods.length, 'Synchro file')}>
              <div className="scroll">
                <table>
                  <thead><tr><th>Name</th><th className="num">Year</th><th>Scenarios</th><th className="num">Files</th><th aria-label="Remove" className="last" /></tr></thead>
                  <tbody>
                    <tr>
                      <th scope="row">Existing</th>
                      <td className={results.future.countYear === null ? 'num bad' : 'num'}>
                        <input type="text" inputMode="numeric" aria-label="Existing, year" value={study.countYear ?? results.future.countYear ?? ''}
                          onChange={(e) => edit((s) => ({ ...s, countYear: e.target.value }), 'count year')} />
                      </td>
                      <td className={scope.otherDates.length > 0 ? 'bad' : ''}>Existing{scope.otherDates.length > 0 && `. Counts are dated ${scope.otherDates.join(' and ')}`}</td><td className="num">{results.future.countYear === null ? '–' : periods.length}</td><td />
                    </tr>
                    {study.futureYears.map((y) => {
                      const mine = scenarios.filter((s) => s.kind !== 'existing' && s.year === yearOf(y.year));
                      // A year is right while only the count year is missing.
                      const wrong = results.future.years.find((x) => x.entry.id === y.id)?.errors.some((e) => e.startsWith('year ')) ?? true;
                      return (
                        <tr key={y.id}>
                          <td><input type="text" aria-label={`Name of ${y.name || y.year || 'year'}`} placeholder="Name" value={y.name} onChange={(e) => edit((s) => ({ ...s, futureYears: s.futureYears.map((x) => (x.id === y.id ? { ...x, name: e.target.value } : x)) }), `${y.id} name`)} /></td>
                          <td className={wrong ? 'num bad' : 'num'}><input type="text" inputMode="numeric" aria-label={`${y.name || 'Year'}, year`} value={y.year} onChange={(e) => edit((s) => setYear(s, y.id, e.target.value), `${y.id} year`)} /></td>
                          <td>{mine.length === 0 ? '–' : mine.map((s) => s.name.replace(`${s.year} `, '')).join(', ')}</td>
                          <td className="num">{mine.length === 0 ? '–' : mine.length * periods.length}</td>
                          <td><button type="button" className="icon" aria-label={`Remove ${y.name || y.year || 'year'}`}
                            onClick={() => edit((s) => ({ ...s, futureYears: s.futureYears.filter((x) => x.id !== y.id), improvements: s.improvements.filter((m) => m.year !== y.id) }))}><Cross /></button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {warnings.length > 0 && <ul className="problems">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
              <div className="row middle">
                {!opening && <button type="button" onClick={() => edit((s) => addYear(s, { name: 'Opening year', year: '', after: 0 }))}><Icon name="plus" />Add opening year</button>}
                <span>Years after opening</span>
                {[5, 10, 20].map((after) => {
                  const on = study.futureYears.some((y) => y.after === after);
                  return (
                    <button key={after} type="button" aria-pressed={on} disabled={openingYear === null} onClick={() => edit((s) => (on
                      ? { ...s, futureYears: s.futureYears.filter((y) => y.after !== after) }
                      : addYear(s, { name: `${after} years after opening`, year: String(openingYear! + after), after })))}>+{after}</button>
                  );
                })}
                <button type="button" onClick={() => edit((s) => addYear(s, { name: 'Custom year', year: '', after: null }))}><Icon name="plus" />Add custom year</button>
              </div>
            </Section>
            <Section title="Counts to order" note={`${counted.length} to count`} tools={<button type="button" className="link flush" onClick={() => go('trips')}>Change peak hours</button>}>
              <div className="scroll">
                <table>
                  <thead><tr><th>Intersection</th><th>Peak hours</th></tr></thead>
                  <tbody>
                    {scope.intersections.map((i) => <tr key={i.key}><td>{label(i)}</td><td>{i.counted ? periods.map((p) => p.name).join(', ') || '–' : 'New, no count'}</td></tr>)}
                    {scope.intersections.length === 0 && <tr><td colSpan={2} className="muted">No study intersections</td></tr>}
                  </tbody>
                </table>
              </div>
              <div className="row">
                <button type="button" disabled={counted.length === 0 || periods.length === 0} onClick={saveRequest}><Icon name="download" />Export count request</button>
                <button type="button" onClick={saveScope}><Icon name="download" />Export scope for the agency</button>
              </div>
              <Check on={study.scopeAgreed === scope.signature} set={(on) => edit((s) => ({ ...s, scopeAgreed: on ? scope.signature : '' }))}>Scope agreed with the agency</Check>
            </Section>
          </div>
        )}
      </div>
    </main>
  );
}

/** The trips of the site against the agency's limits for each type of study. */
function Limits({ study, scope, edit }: Pick<Props, 'study' | 'scope' | 'edit'>) {
  const [opened, setOpened] = useState(false);
  const { agency } = study;
  const { largest, reached, limitsIncomplete, trips } = scope;
  const open = opened || limitsIncomplete;
  const set = (change: Partial<Agency>, key?: string) => edit((s) => ({ ...s, agency: { ...s.agency, ...change } }), key);
  const setLimit = (id: string, change: Partial<Agency['limits'][number]>, key: string) => set({ limits: agency.limits.map((l) => (l.id === id ? { ...l, ...change } : l)) }, `${id} ${key}`);
  const basis = BASIS[agency.basis];
  const hasSite = study.developments.some((d) => d.kind === 'site');
  const suggested = reached ? reached.type.trim() : limitsIncomplete ? 'Limits incomplete' : largest === null ? (hasSite ? 'Trips missing' : '') : agency.limits.length === 0 ? '' : 'Below every limit';
  const summary = !hasSite ? 'No proposed development' : largest === null ? `${basis[0]!.toUpperCase()}${basis.slice(1)} missing`
    : `${whole(largest.trips)} ${basis}${agency.basis === 'day' ? '' : `, ${largest.name}`}.${reached ? ` ${reached.type.trim()} from ${reached.from.trim()}.` : ''}`;
  const types = [...new Set([...agency.limits.map((l) => l.type.trim()), agency.type].filter(Boolean))];
  return (
    <section className="card limits" aria-label="Study type">
      <div className="row middle">
        <strong>{summary}</strong><span className="fill" />
        {(agency.type !== '' || (!reached && suggested !== '')) && <Chip good={agency.type !== ''}>{agency.type || suggested}</Chip>}
        <button type="button" aria-expanded={open} onClick={() => setOpened(!open)}><Icon name="ruler" />{open ? 'Hide limits' : 'Agency limits'}</button>
      </div>
      {open && (
        <>
          <div className="columns">
            <div className="stack">
              <h3>Site trips, all phases</h3>
              <table>
                <thead><tr><th aria-label="Peak hour" /><th className="num">Total</th><th className="num">New</th></tr></thead>
                <tbody>
                  {trips.peaks.map((p) => <tr key={p.name}><th scope="row">{p.name} peak hour</th><td className="num">{whole(p.gross)}</td><td className="num">{whole(p.fresh)}</td></tr>)}
                  <tr><th scope="row">Daily</th><td className="num">{whole(trips.daily)}</td><td className="num">–</td></tr>
                </tbody>
              </table>
              <span className="muted">New = after internal capture and pass-by</span>
            </div>
            <div className="stack">
              <h3>Agency limits</h3>
              <div className="row">
                <label className="field grow"><span>Agency</span><input type="text" value={agency.name} onChange={(e) => set({ name: e.target.value }, 'agency')} /></label>
                <Field label="Trips used" width={210}>
                  <select value={agency.basis} onChange={(e) => set({ basis: e.target.value as Agency['basis'] })}>
                    <option value="new">New trips, peak hour</option><option value="gross">Total trips, peak hour</option><option value="day">Total trips, daily</option>
                  </select>
                </Field>
              </div>
              {agency.limits.length > 0 && (
                <table>
                  <thead><tr><th className="num short">Trips from</th><th>Study type</th><th aria-label="Remove" className="last" /></tr></thead>
                  <tbody>
                    {agency.limits.map((l, i) => (
                      <tr key={l.id}>
                        <td className={number(l.from) === null ? 'num bad' : 'num'}><input type="text" inputMode="numeric" aria-label={`Trips from, row ${i + 1}`} value={l.from} onChange={(e) => setLimit(l.id, { from: e.target.value }, 'from')} /></td>
                        <td className={l.type.trim() === '' ? 'bad' : ''}><input type="text" aria-label={`Study type, row ${i + 1}`} value={l.type} onChange={(e) => setLimit(l.id, { type: e.target.value }, 'type')} /></td>
                        <td><button type="button" className="icon" aria-label={`Remove ${l.type || 'limit'}`} onClick={() => set({ limits: agency.limits.filter((x) => x.id !== l.id) })}><Cross /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div><button type="button" onClick={() => set({ limits: [...agency.limits, { id: crypto.randomUUID(), from: '', type: '' }] })}><Icon name="plus" />Add limit</button></div>
            </div>
          </div>
          <div className="row">
            <Field label="Study type" width={260}>
              <select value={agency.type} onChange={(e) => set({ type: e.target.value })}>
                <option value="">{suggested ? `As suggested: ${suggested}` : 'As suggested'}</option>{types.map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
          </div>
        </>
      )}
    </section>
  );
}

function Intersections({ study, results, scope, edit, say }: Omit<Props, 'go'>) {
  const [view, setView] = useState<'map' | 'both' | 'table'>('map');
  const { network } = results;
  const file = study.networks.find((n) => n.id === study.existingNetwork);
  const nodes = intersectionsOf(network);
  const isIn = (node: number) => study.scopeNodes.includes(String(node));
  const flip = (node: number) => edit((s) => ({ ...s, scopeNodes: isIn(node) ? s.scopeNodes.filter((n) => n !== String(node)) : [...s.scopeNodes, String(node)] }));
  const setTyped = (id: string, change: Partial<TypedIntersection>, key?: string) =>
    edit((s) => ({ ...s, typedIntersections: s.typedIntersections.map((t) => (t.id === id ? { ...t, ...change } : t)) }), key && `${id} ${key}`);

  const read = async ([picked]: File[]) => {
    if (!picked) return;
    try {
      const upload = await readUpload(picked);
      if (!('network' in upload)) throw new Error('Not a Synchro network (.csv). Add counts on Setup');
      const added = upload.network;
      edit((s) => (file ? replaceNetwork(s, file.id, added) : setExisting(addNetworks(s, [added]), added)));
      say('');
    } catch (error) {
      say(`${picked.name}: ${(error as Error).message}`);
    }
  };
  // The ticked intersections stay in the study by name.
  const remove = () => edit((s) => removeNetwork({
    ...s, scopeNodes: [],
    typedIntersections: [...s.scopeNodes.map((n): TypedIntersection => ({ id: crypto.randomUUID(), name: nodeName(network, Number(n)), counted: true })), ...s.typedIntersections],
  }, file!.id));
  const heading = (zoom: React.ReactNode) => (
    <>
      <div className="heading">
        <h2>Study intersections</h2><span className="muted">{plural(scope.intersections.length, 'intersection')}</span><span className="fill" />
        {file && <Segments label="View" value={view} onPick={setView} options={VIEWS.filter((v) => v.id !== 'both')} />}
        {zoom}
      </div>
      {file && (
        <div className="row middle">
          <strong>{file.name}</strong><span className="muted">{plural(nodes.length, 'intersection')}</span>
          <Drop accept=".csv" button="Replace file" add={read} />
          <button type="button" onClick={remove}><Icon name="trash-2" />Remove file</button>
        </div>
      )}
    </>
  );
  return (
    <section className="section" aria-label="Study intersections">
      {!network || view === 'table' ? heading(null) : (
        <NetworkMap network={network} height={330} label="Study intersections" head={heading}>
          {(map) => (
            <>
              {map.roads.map((r) => {
                const [p, q] = [map.at(r.a), map.at(r.b)];
                return p && q && <line key={`${r.a} ${r.b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="var(--road)" strokeWidth="14" strokeLinecap="round" />;
              })}
              {nodes.map((node) => {
                const p = map.at(node);
                if (!p) return null;
                const [on, name, small] = [isIn(node), nodeName(network, node), map.room(node) < 36];
                return (
                  <g key={node} transform={`translate(${p.x} ${p.y})`} className="pick" role="checkbox" aria-checked={on} aria-label={`${node} ${name}`} tabIndex={0}
                    onClick={() => flip(node)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(node); } }}>
                    <title>{`${node} ${name}: ${on ? 'in the study' : 'not in the study'}`}</title>
                    <circle r={small ? 9 : 18} fill={on ? 'var(--blue)' : 'var(--page)'} stroke={on ? 'var(--blue)' : 'var(--box-line)'} strokeWidth="2" />
                    {!small && <text y="4.5" textAnchor="middle" fontSize="var(--text-note)" fontWeight="600" fill={on ? 'var(--page)' : 'currentColor'}>{node}</text>}
                    {map.room(node) > 170 && (
                      <g fontSize="var(--text-note)" className="halo">
                        <text x="24" y="-28" fontWeight="600">{name}</text><text x="24" y="-13">{on ? 'In the study' : 'Not in the study'}</text>
                      </g>
                    )}
                  </g>
                );
              })}
            </>
          )}
        </NetworkMap>
      )}
      {network && view === 'table' && (
        <div className="scroll">
          <table>
            <thead><tr><th className="num short">Node</th><th>Intersection</th><th>In the study</th></tr></thead>
            <tbody>
              {nodes.map((n) => (
                <tr key={n}><td className="num">{n}</td><td>{nodeName(network, n)}</td>
                  <td><input type="checkbox" aria-label={`${n} ${nodeName(network, n)}, in the study`} checked={isIn(n)} onChange={() => flip(n)} /></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!network && <Drop accept=".csv" add={read}>Drop the existing Synchro network (.csv) here, or <u>browse</u></Drop>}
      {study.typedIntersections.length > 0 && (
        <div className="scroll">
          <table>
            <thead><tr><th>{network ? 'Not in the Synchro file' : 'Intersection'}</th><th>Count</th><th>Synchro node</th><th aria-label="Remove" className="last" /></tr></thead>
            <tbody>
              {study.typedIntersections.map((t, i) => {
                const name = t.name.trim() || `row ${i + 1}`;
                return (
                  <tr key={t.id}>
                    <td className={t.name.trim() === '' ? 'bad' : ''}><input type="text" aria-label={`Intersection name, row ${i + 1}`} value={t.name} onChange={(e) => setTyped(t.id, { name: e.target.value }, 'name')} /></td>
                    <td><select aria-label={`Count, ${name}`} value={t.counted ? 'count' : 'new'} onChange={(e) => setTyped(t.id, { counted: e.target.value === 'count' })}><option value="count">Count</option><option value="new">New, no count</option></select></td>
                    {network && t.counted ? (
                      <td className="bad">
                        <select aria-label={`Synchro node, ${name}`} value="" onChange={(e) => edit((s) => ({ ...s, scopeNodes: [...s.scopeNodes, e.target.value], typedIntersections: s.typedIntersections.filter((x) => x.id !== t.id) }))}>
                          <option value="">Not found, select</option>{nodes.filter((n) => !isIn(n)).map((n) => <option key={n} value={n}>{n}  {nodeName(network, n)}</option>)}
                        </select>
                      </td>
                    ) : t.counted || !network ? <td className="muted">{t.counted ? 'No file yet' : 'New'}</td> : (
                      <td className={scope.newNodes.get(t.id) == null ? 'bad' : ''}>
                        <select aria-label={`Synchro node, ${name}`} value={scope.newNodes.get(t.id) ?? ''} onChange={(e) => setTyped(t.id, { node: e.target.value })}>
                          <option value="">{scope.added.length === 0 ? 'In no Synchro file' : 'Not found, select'}</option>{scope.added.map((a) => <option key={a.node} value={a.node}>{a.node}  {a.name}</option>)}
                        </select>
                      </td>
                    )}
                    <td><button type="button" className="icon" aria-label={`Remove ${name}`} onClick={() => edit((s) => ({ ...s, typedIntersections: s.typedIntersections.filter((x) => x.id !== t.id) }))}><Cross /></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div><button type="button" onClick={() => edit((s) => ({ ...s, typedIntersections: [...s.typedIntersections, { id: crypto.randomUUID(), name: '', counted: !network }] }))}><Icon name="plus" />Add intersection</button></div>
    </section>
  );
}
