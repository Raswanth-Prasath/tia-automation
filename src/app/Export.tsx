import { zipSync } from 'fflate';
import { useState } from 'react';
import { calculationReport, type PageSetup } from '../report/report.ts';
import { byMovement, movementName, nodeName, type Results } from '../study/results.ts';
import type { MergeRecord } from '../synchro/merge.ts';
import type { ExportFile, Issue } from '../study/scenarios.ts';
import type { Improvement, Study } from '../study/study.ts';
import { Cross, download, Field, Issues, Title } from './parts.tsx';
import type { Go, Outcome } from './place.ts';
import type { Edit } from './useStudy.ts';

const RECORD: Record<MergeRecord, string> = { Volume: 'Volume', PHF: 'PHF', HeavyVehicles: 'HV %', Peds: 'Peds' };

/** What stays as it is in Synchro: the nodes where every movement does, then single movements. */
function keptOf({ file, result }: ExportFile, outcome: Outcome): string[] {
  const movements = outcome.results.networks.get(result.networkId)?.movements ?? [];
  const isWhole = (k: (typeof file.kept)[number]) => k.movements.length === movements.filter((m) => m.node === k.node).length;
  return (Object.keys(RECORD) as MergeRecord[]).flatMap((record) => {
    const here = file.kept.filter((k) => k.record === record);
    const whole = here.filter(isWhole).map((k) => k.node);
    return [
      ...(whole.length > 0 ? [`${RECORD[record]} at ${whole.join(', ')}`] : []),
      ...here.filter((k) => !isWhole(k)).map((k) => `${RECORD[record]} at ${k.node}: ${k.movements.join(', ')}`),
    ];
  });
}

/** A volume to look up in Synchro after the merge: the largest one of the first counted intersection. */
function checkOf({ result }: ExportFile, outcome: Outcome): { name: string; node: string; volume: number } | null {
  const area = outcome.plan.area.networks.get(result.networkId);
  const at = area?.intersections.find((i) => i.counted) ?? area?.intersections[0];
  if (!area || !at) return null;
  const { legs } = area.matches[at.id]!;
  const list = at.movements.filter((m) => m.turn === 'through').map((m) => ({
    name: movementName(area.network, Number(at.id), legs[m.from]!, legs[m.to]!) ?? '', node: at.id, volume: result.volumes[at.id]?.[m.id] ?? 0,
  })).filter((m) => m.name !== '').sort((a, b) => b.volume - a.volume || byMovement(a.name, b.name));
  return list[0] ?? null;
}

export function Export({ study, results, outcome, edit, go, goTo }: {
  study: Study; results: Results; outcome: Outcome; edit: Edit; go: Go; goTo: (issue: Issue, period: string) => void;
}) {
  const [picked, setPicked] = useState('');
  const { files, scenarios } = outcome;
  const ready = files.filter((f) => f.signature !== '');
  const merged = (f: ExportFile) => study.merged[f.result.key] === f.signature;
  const next = ready.find((f) => !merged(f));
  const on = files.find((f) => f.result.key === picked) ?? next ?? ready[0];
  const exported = (f: ExportFile) => study.exported[f.result.key] === f.signature;
  const status = (f: ExportFile) => (exported(f) ? 'Exported' : study.exported[f.result.key] ? 'Changed, export again' : 'Not exported');
  const left = ready.filter((f) => !exported(f));
  const mark = (list: ExportFile[]) => edit((s) => ({ ...s, exported: { ...s.exported, ...Object.fromEntries(list.map((f) => [f.result.key, f.signature])) } }));
  const one = (f: ExportFile) => { download(f.file.fileName, f.file.bytes as Uint8Array<ArrayBuffer>, 'text/csv'); mark([f]); };
  const all = () => {
    const zip = zipSync(Object.fromEntries(ready.map((f) => [f.file.fileName, f.file.bytes!])));
    download(`${study.name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'Study'} Synchro files.zip`, zip as Uint8Array<ArrayBuffer>, 'application/zip');
    mark(ready);
  };
  const setMerged = (f: ExportFile, yes: boolean) => edit((s) => ({ ...s, merged: { ...s.merged, [f.result.key]: yes ? f.signature : '' } }));
  const nameAt = (f: ExportFile, node: number, id: string) => {
    const [from, to] = id.split('>').map(Number);
    return movementName(outcome.results.networks.get(f.result.networkId) ?? null, node, from!, to!) ?? id;
  };
  const check = on && checkOf(on, outcome);
  const blocked = scenarios.length - ready.length;
  const closed = [...new Set(ready.flatMap((f) => f.file.closedLanes.map((c) =>
    `${c.movement} at ${c.node}: Synchro has 0 lanes ${c.side === 'arriving' ? 'from' : 'to'} node ${c.neighbor}. Merging the volume can add a lane`)))];

  return (
    <main className="screen">
      <div className="content">
        <Title text="Export to Synchro" step="export" go={go} note={ready.length > 0 && `${ready.filter(merged).length} of ${ready.length} merged`}>
          {ready.length > 0 && <button type="button" className="primary" onClick={all}>Export {left.length === 0 ? 'all again' : ready.length === 1 ? '1 file' : `${ready.length} files`}</button>}
        </Title>
        {scenarios.length === 0 && <span className="notice">No scenarios yet. Add the study years on Scope and the counts on Setup.</span>}
        {ready.length > 0 && (
          <div className="scroll">
            <table>
              <thead><tr><th>Synchro scenario</th><th>Period</th><th>File</th><th>Exported</th><th>Merged</th></tr></thead>
              <tbody>
                {ready.map((f) => (
                  <tr key={f.result.key} className={f === on ? 'on' : ''}>
                    <th scope="row"><button type="button" className="link flush" aria-label={`Show ${f.file.fileName}`} onClick={() => setPicked(f.result.key)}>{f.result.scenario.name}</button></th>
                    <td>{f.result.period.name}</td>
                    <td>{f.file.fileName}</td>
                    <td className={status(f).startsWith('Changed') ? 'bad' : ''}>{status(f)}</td>
                    <td><label className="check"><input type="checkbox" aria-label={`${f.file.fileName} merged`} checked={merged(f)} disabled={!exported(f)} onChange={(e) => { setMerged(f, e.target.checked); setPicked(''); }} />{f === next && <strong className="next">Next</strong>}</label></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {closed.length > 0 && <ul className="problems">{closed.map((c) => <li key={c}>{c}</li>)}</ul>}
        {blocked > 0 && (
          <div className="row middle"><strong>{blocked} {blocked === 1 ? 'file' : 'files'} blocked</strong><button type="button" onClick={() => go('todo')}>Open to-do list</button></div>
        )}
        <Report outcome={outcome} />
        <Improvements study={study} results={results} edit={edit} />
      </div>
      {on && (
        <aside><div className="side">
          <h2>File {ready.indexOf(on) + 1} of {ready.length}</h2>
          <strong>{on.result.scenario.name}, {on.result.period.name}</strong>
          <ol className="notes">
            <li>In Synchro, activate <strong>{on.result.scenario.name}, {on.result.period.name}</strong>.</li>
            <li>Merge {on.file.fileName}.</li>
            {check && <li>Check that {check.name} at node {check.node} is <strong>{check.volume}</strong>.</li>}
          </ol>
          <span className="muted">Network: {study.networks.find((n) => n.id === on.result.networkId)?.name}</span>
          <span className="muted">Volume, PHF, HV %, peds. Lanes and timing unchanged.</span>
          {!exported(on) ? <button type="button" className="primary" onClick={() => one(on)}>Export file</button>
            : merged(on) ? <button type="button" onClick={() => one(on)}>Export file again</button>
              : <button type="button" className="primary" onClick={() => { setMerged(on, true); setPicked(''); }}>{ready.filter((f) => !merged(f)).length > 1 ? 'Merged, next file' : 'Merged'}</button>}
          {on.errors.length > 0 && <Issues issues={on.errors} go={(i) => goTo(i, on.result.period.id)} />}
          {on.file.movedUturns.length > 0 && (
            <><h3>U-turns added to through</h3><span className="muted">No left turn lane in Synchro</span>
              <ul className="list">{on.file.movedUturns.map((u) => <li key={`${u.node} ${u.uturn}`}>{nameAt(on, u.node, u.uturn)} at {u.node}: {u.volume} to {u.to}</li>)}</ul></>
          )}
          {on.file.kept.length > 0 && (
            <><h3>Not changed in Synchro</h3>
              <ul className="list">{keptOf(on, outcome).map((k) => <li key={k}>{k}</li>)}</ul></>
          )}
          {on.file.nodesLeftOut.length > 0 && <><h3>Not in this file</h3><span>{on.file.nodesLeftOut.map((n) => `${n} ${nodeName(results.network, n)}`).join(', ')}: no count. Synchro keeps its volumes.</span></>}
        </div></aside>
      )}
    </main>
  );
}

/** Prints a page of its own, without the tool around it. The browser's print window can save it as a PDF. */
function print(html: string): void {
  document.getElementById('print')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'print';
  frame.title = 'Calculation report';
  frame.className = 'printed';
  frame.srcdoc = html;
  frame.onload = () => {
    // The print window suggests the title of the tool's own page as the file name.
    const own = document.title;
    document.title = frame.contentDocument!.title;
    frame.contentWindow!.addEventListener('afterprint', () => { document.title = own; }, { once: true });
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
  };
  document.body.append(frame);
}

function Report({ outcome }: { outcome: Outcome }) {
  const [paper, setPaper] = useState<PageSetup['paper']>('Letter');
  const [orientation, setOrientation] = useState<PageSetup['orientation']>('portrait');
  const make = () => print(calculationReport(outcome, { paper, orientation, date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) }));
  return (
    <section className="card pad" aria-label="Calculation report">
      <div><h2>Calculation report</h2><span className="muted">Inputs, sources and each step from counts to volumes</span></div>
      <div className="row">
        <Field label="Paper" width={120}>
          <select value={paper} onChange={(e) => setPaper(e.target.value as PageSetup['paper'])}><option>Letter</option><option>A4</option></select>
        </Field>
        <Field label="Orientation" width={150}>
          <select value={orientation} onChange={(e) => setOrientation(e.target.value as PageSetup['orientation'])}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select>
        </Field>
        <button type="button" disabled={outcome.scenarios.length === 0} onClick={make}>Print or save as PDF</button>
      </div>
    </section>
  );
}

function Improvements({ study, results, edit }: { study: Study; results: Results; edit: Edit }) {
  const years = results.future.years.filter((y) => y.year !== null);
  const change = (id: string, value: Partial<Improvement>) => edit((s) => ({ ...s, improvements: s.improvements.map((m) => (m.id === id ? { ...m, ...value } : m)) }));
  return (
    <section className="card pad" aria-label="Improvement scenarios">
      <div><h2>Improvement scenarios</h2><span className="muted">Build volumes on an improved network</span></div>
      {study.improvements.map((m) => (
        <div key={m.id} className="row">
          <Field label="Year" width={120}>
            <select value={m.year} onChange={(e) => change(m.id, { year: e.target.value })}>{years.map((y) => <option key={y.entry.id} value={y.entry.id}>{y.year}</option>)}</select>
          </Field>
          <Field label="Improved network" width={300}>
            <select className={m.network === null ? 'missing' : ''} value={m.network ?? ''} onChange={(e) => change(m.id, { network: e.target.value || null })}>
              <option value="">Select</option>{study.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </Field>
          <button type="button" className="icon" aria-label="Remove improvement scenario" onClick={() => edit((s) => ({ ...s, improvements: s.improvements.filter((x) => x.id !== m.id) }))}><Cross /></button>
        </div>
      ))}
      <div><button type="button" disabled={years.length === 0} onClick={() => edit((s) => ({ ...s, improvements: [...s.improvements, { id: crypto.randomUUID(), year: years.at(-1)!.entry.id, network: null }] }))}>Add improvement scenario</button></div>
    </section>
  );
}
