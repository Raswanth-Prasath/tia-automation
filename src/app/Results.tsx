import { type ReactNode, useState } from 'react';
import { decodeBytes } from '../synchro/encoding.ts';
import type { IntersectionReport, ScenarioIntersection } from '../reports/combine.ts';
import type { ReportKind } from '../reports/report.ts';
import { headline, nameOfNode, pagesOf } from '../study/reports.ts';
import type { ScenarioResult } from '../study/scenarios.ts';
import type { ReportFile, Study } from '../study/study.ts';
import { Chip, Cross, Drop, Section, Title } from './parts.tsx';
import type { Go, Outcome } from './place.ts';
import type { Edit } from './useStudy.ts';

const KINDS: [ReportKind, string][] = [['hcm signal', 'HCM 7th Signalized'], ['synchro', 'Lanes, Volumes, Timings'], ['hcm twsc', 'HCM 7th TWSC'], ['hcm awsc', 'HCM 7th AWSC']];
const CONTROL = { signal: 'Signal', 'two-way stop': 'Two-way stop', 'all-way stop': 'All-way stop' };
const GRADES = ['A', 'B', 'C', 'D', 'E', 'F'];

export function Results({ study, edit, go, say, outcome }: { study: Study; edit: Edit; go: Go; say: (message: string) => void; outcome: Outcome }) {
  const { scenarios, results, reports } = outcome;
  const [year, setYear] = useState<number | null>(null);
  const [cell, setCell] = useState<{ node: number; key: string } | null>(null);
  const years = [...new Set(scenarios.map((s) => s.scenario.year))];
  const read = new Set(reports.nodes.flatMap((n) => n.scenarios.map((s) => s.scenario)));
  const shownYear = year !== null && years.includes(year) ? year : scenarios.find((s) => s.scenario.kind !== 'existing' && read.has(s.key))?.scenario.year ?? years.at(-1);
  const here = scenarios.filter((s) => s.scenario.year === shownYear);
  // Period by period, with the scenarios of the year side by side.
  const columns = results.periods.flatMap((p) => here.filter((s) => s.period.id === p.id));
  // The reports table has every scenario. The results only have those with a report, so nothing is hidden behind empty columns.
  const shown = columns.filter((c) => read.has(c.key));
  const short = (s: ScenarioResult) => ({ existing: 'Existing', 'no build': 'No Build', build: 'Build', improved: 'Improved' })[s.scenario.kind];
  const nameOf = (node: number) => nameOfNode(results, scenarios, node);

  const add = async (list: File[]) => {
    const added: ReportFile[] = [];
    const failed: string[] = [];
    for (const file of list) {
      try {
        const report = { id: crypto.randomUUID(), name: file.name, text: decodeBytes(new Uint8Array(await file.arrayBuffer())).text };
        if (pagesOf(report).length === 0) throw new Error('Not a Synchro report (.txt)');
        added.push(report);
      } catch (error) {
        failed.push(`${file.name}: ${(error as Error).message}`);
      }
    }
    // A report exported again replaces the one with the same name.
    if (added.length > 0) edit((s) => ({ ...s, reports: [...s.reports.filter((r) => !added.some((a) => a.name === r.name)), ...added] }));
    say(failed.join('. '));
  };

  const over = (los: string | null) => los !== null && study.losTarget !== '' && GRADES.indexOf(los) > GRADES.indexOf(study.losTarget);
  /** Why the results of a scenario may not be for the volumes of the study now. */
  const oldOf = (s: ScenarioResult) => { const d = reports.differ.get(s.key); return !d ? 'Volumes not compared' : d.length > 0 ? 'Volumes differ' : ''; };
  const nodes = reports.nodes.filter((n) => n.scenarios.some((r) => columns.some((c) => c.key === r.scenario)));
  const waiting = reports.nodes.filter((n) => n.missing.length > 0 && !nodes.includes(n));
  const lanes = reports.lanes.filter((l) => columns.some((c) => c.key in l.queues));
  const at = (node: IntersectionReport, s: ScenarioResult) => node.scenarios.find((r) => r.scenario === s.key);
  const long = (queue: number | null | undefined, storage: number | null | undefined) => queue !== null && queue !== undefined && storage !== null && storage !== undefined && queue > storage;
  const list = [
    ...nodes.flatMap((n) => columns.flatMap((c) => {
      const r = at(n, c);
      const h = r && headline(r);
      return h && over(h.los) ? [{ key: `${n.node} ${c.key}`, what: nameOf(n.node), why: `${c.period.name} ${short(c)}: LOS ${h.los}${h.approach ? ` on ${h.approach}` : ''}, ${h.delay ?? '–'} s${oldOf(c) && `. ${oldOf(c)}`}` }] : [];
    })),
    ...lanes.flatMap((l) => columns.flatMap((c) => (long(l.queues[c.key], l.storage[c.key])
      ? [{ key: `${l.key} ${c.key}`, what: `${nameOf(l.node)}, ${l.name}`, why: `${c.period.name} ${short(c)}: queue ${Math.round(l.queues[c.key]!)} ft, storage ${l.storage[c.key]} ft${oldOf(c) && `. ${oldOf(c)}`}` }] : []))),
  ];

  const head = (first: ReactNode, list: ScenarioResult[]) => (
    <thead>
      <tr>{first}{results.periods.filter((p) => list.some((c) => c.period === p)).map((p) => <th key={p.id} colSpan={list.filter((c) => c.period === p).length} scope="colgroup" className="center">{p.name}</th>)}</tr>
      <tr>{list.map((c) => <th key={c.key} className={list === shown && oldOf(c) ? 'num bad' : 'num'}>{short(c)}{list === shown && oldOf(c) && <><br /><small>{oldOf(c)}</small></>}</th>)}</tr>
    </thead>
  );
  const table = (first: number, list: ScenarioResult[], body: ReactNode) => (
    <div className="scroll"><table className="fixed" style={{ minWidth: first + 78 * list.length }}>{body}</table></div>
  );
  const picked = cell && nodes.find((n) => n.node === cell.node);
  const pickedColumn = columns.find((c) => c.key === cell?.key);
  const pickedResult = picked && pickedColumn && at(picked, pickedColumn);
  const source = (n: IntersectionReport, r: ScenarioIntersection) => (r.control === 'signal' ? n.method === 'hcm' ? 'HCM 7th Signalized' : 'Lanes, Volumes, Timings' : r.control === 'two-way stop' ? 'HCM 7th TWSC' : 'HCM 7th AWSC');

  return (
    <main className="screen">
      <div className="content">
        <Title text="Results from Synchro" step="results" go={go}>
          {years.length > 0 && <label className="check">Year<select className="auto" value={shownYear} onChange={(e) => setYear(Number(e.target.value))}>{years.map((y) => <option key={y}>{y}</option>)}</select></label>}
          <label className="check">LOS target
            <select className="auto" value={study.losTarget} onChange={(e) => edit((s) => ({ ...s, losTarget: e.target.value }))}><option value="">None</option>{GRADES.slice(0, 5).map((g) => <option key={g}>{g}</option>)}</select>
          </label>
        </Title>
        {scenarios.length === 0 ? <span className="notice">No scenarios yet. Add the study years on Scope and the counts on Setup.</span> : (
          <>
            <Section title="Synchro reports" tools={study.reports.length > 0 && <button type="button" onClick={() => edit((s) => ({ ...s, reports: [], reportTitles: {} }))}>Clear reports</button>}>
              <Drop accept=".txt" multiple add={(files) => void add(files)}>Drop Synchro reports (.txt) here, or <u>browse</u></Drop>
              {study.reports.length === 0 && <span className="muted">Export from each scenario: HCM 7th Signalized, HCM 7th TWSC, and Lanes, Volumes, Timings</span>}
              {study.reports.length > 0 && (
                <div className="card">
                  {study.reports.map((r) => {
                    const pages = pagesOf(r);
                    return (
                      <div key={r.id} className="file filehead reportfile">
                        <strong>{r.name}</strong>
                        <span className="muted grow">{[...new Set(pages.map((p) => p.scenario))].join(', ')}</span>
                        <button type="button" className="icon" aria-label={`Remove ${r.name}`} onClick={() => edit((s) => ({ ...s, reports: s.reports.filter((x) => x.id !== r.id) }))}><Cross /></button>
                      </div>
                    );
                  })}
                </div>
              )}
              {reports.problems.length > 0 && (
                <ul className="problems">
                  {reports.problems.slice(0, 50).map((p, i) => (
                    <li key={i}>
                      <span className="grow">{p.text}<span className="muted"> {p.where}</span></span>
                      {p.title !== undefined && (
                        <select className="auto" aria-label={`Scenario for ${p.title}`} value="" onChange={(e) => { const { value } = e.target; edit((s) => ({ ...s, reportTitles: { ...s.reportTitles, [p.title!]: value } })); }}>
                          <option value="">Select scenario</option>{scenarios.map((s) => <option key={s.key} value={s.key}>{s.scenario.name}, {s.period.name}</option>)}
                        </select>
                      )}
                    </li>
                  ))}
                  {reports.problems.length > 50 && <li>{reports.problems.length - 50} more</li>}
                </ul>
              )}
              {study.reports.length > 0 && table(232, columns, (
                <>
                  <colgroup><col style={{ width: 232 }} />{columns.map((c) => <col key={c.key} />)}</colgroup>
                  {head(<th rowSpan={2}>Report</th>, columns)}
                  <tbody>
                    {KINDS.filter(([kind]) => kind !== 'hcm awsc' || columns.some((c) => (reports.status.get(c.key)?.[kind]?.read ?? 0) > 0)).map(([kind, name]) => (
                      <tr key={kind}>
                        <th scope="row">{name}</th>
                        {columns.map((c) => {
                          const s = reports.status.get(c.key)?.[kind];
                          return <td key={c.key} className="num">{!s ? 'N/A' : s.read === 0 ? 'Not read' : s.read === s.needed ? 'Read' : `${s.read} of ${s.needed}`}</td>;
                        })}
                      </tr>
                    ))}
                    <tr>
                      <th scope="row">Volumes match the export</th>
                      {columns.map((c) => {
                        const d = reports.differ.get(c.key);
                        return <td key={c.key} className={d?.length ? 'num bad' : 'num'} title={d?.slice(0, 20).map((x) => `${x.node} ${x.name}: report ${x.report}, file ${x.file}`).join('\n')}>{!d ? '–' : d.length === 0 ? 'Yes' : `No, ${d.length}`}</td>;
                      })}
                    </tr>
                  </tbody>
                </>
              ))}
            </Section>

            {waiting.length > 0 && (
              <Section title="No result yet" note={`${waiting.length} ${waiting.length === 1 ? 'intersection' : 'intersections'}`}>
                <ul className="problems">{waiting.map((n) => <li key={n.node}><span className="grow"><strong>{n.node} {nameOf(n.node)}</strong><span className="muted"> Missing: {n.missing.slice(0, 4).join('; ')}{n.missing.length > 4 ? `; ${n.missing.length - 4} more` : ''}</span></span></li>)}</ul>
              </Section>
            )}
            {nodes.length > 0 && (
              <Section title="LOS (delay, s)">
                <div className="bar" role="group" aria-label="Selected result">
                  <strong>{pickedResult ? `${nameOf(picked.node)}, ${pickedColumn.period.name} ${short(pickedColumn)}` : 'No result selected'}</strong>
                  <span role="status">{pickedResult && `${source(picked, pickedResult)}, ${pickedColumn.scenario.name}. ${pickedResult.approaches.map((a) => `${a.name} ${a.los ?? '–'} (${a.delay ?? '–'})`).join(', ')}${picked.why ? `. ${picked.why}` : ''}`}</span>
                </div>
                {table(232, shown, (
                  <>
                    <colgroup><col style={{ width: 232 }} />{shown.map((c) => <col key={c.key} />)}</colgroup>
                    {head(<th rowSpan={2}>Intersection</th>, shown)}
                    <tbody>
                      {nodes.map((n) => {
                        const all = shown.flatMap((c) => at(n, c) ?? []);
                        const control = [...new Set(all.map((r) => CONTROL[r.control]))].join(', ');
                        const approaches = [...new Set(all.map((r) => headline(r).approach).filter((a) => a !== null))];
                        return (
                          <tr key={n.node}>
                            <th scope="row" className="two">{n.node} {nameOf(n.node)}<br /><small>{control}{approaches.length === 1 ? `, ${approaches[0]} approach` : approaches.length > 1 ? ', worst approach' : ''}. {n.method === 'synchro' ? 'Synchro' : 'HCM 7th'}</small></th>
                            {shown.map((c) => {
                              const r = at(n, c);
                              const h = r && headline(r);
                              const bad = h && over(h.los);
                              const on = cell?.node === n.node && cell.key === c.key;
                              return (
                                <td key={c.key} className={`num pick${bad ? ' bad' : ''}${on ? ' chosen' : ''}`} onClick={() => setCell({ node: n.node, key: c.key })}>
                                  {h && (h.los !== null || h.delay !== null) ? <span className={bad ? 'strong' : ''}>{h.los ?? '–'} ({h.delay?.toFixed(1) ?? '–'})</span> : '–'}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </>
                ))}
              </Section>
            )}

            {lanes.length > 0 && (
              <Section title="95% queue, ft">
                {table(312, shown, (
                  <>
                    <colgroup><col style={{ width: 232 }} /><col style={{ width: 80 }} />{shown.map((c) => <col key={c.key} />)}</colgroup>
                    {head(<><th rowSpan={2}>Turn lane</th><th rowSpan={2} className="num">Storage</th></>, shown)}
                    <tbody>
                      {lanes.map((l) => {
                        // One length, or each of them where the scenarios differ.
                        const lengths = [...new Set(shown.filter((c) => c.key in l.storage).map((c) => l.storage[c.key]))];
                        return (<tr key={l.key}>
                          <th scope="row" className="clip"><span className="movement">{l.name}</span><span className="muted">{l.node} {nameOf(l.node)}</span></th>
                          <td className={lengths.includes(null) ? 'num bad' : 'num'}>{lengths.map((x) => x ?? 'Missing').join(', ') || '–'}</td>
                          {shown.map((c) => {
                            const q = l.queues[c.key];
                            const bad = long(q, l.storage[c.key]);
                            return <td key={c.key} className={bad ? 'num bad' : 'num'}><span className={bad ? 'strong' : ''}>{q === null || q === undefined ? '–' : Math.round(q)}</span></td>;
                          })}
                        </tr>);
                      })}
                    </tbody>
                  </>
                ))}
              </Section>
            )}
          </>
        )}
      </div>
      {nodes.length > 0 && (
        <aside><div className="side">
          <h2>Over target or storage</h2>
          {study.losTarget === '' && <Chip good={false}>LOS target not set</Chip>}
          {list.length === 0 && study.losTarget !== '' && <span>None</span>}
          {list.length > 0 && <ul className="list">{list.map((x) => <li key={x.key}><strong>{x.what}</strong><br /><span className="muted">{x.why}</span></li>)}</ul>}
          {reports.notes.length > 0 && <><h2>Check in Synchro</h2><ul className="list">{reports.notes.slice(0, 30).map((n, i) => <li key={i}><strong>{n.text}</strong><br /><span className="muted">{n.where}</span></li>)}</ul></>}
        </div></aside>
      )}
    </main>
  );
}
