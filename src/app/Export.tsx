import { zipSync } from 'fflate';
import { useState } from 'react';
import { type ExportFile, type Issue, scenarioKey } from '../study/scenarios.ts';
import { movementName, type Results } from '../study/results.ts';
import type { Study } from '../study/study.ts';
import { download } from './parts.tsx';
import type { Edit } from './useStudy.ts';
import { Issues } from './Volumes.tsx';

export function Export({ study, results, files, edit, go }: { study: Study; results: Results; files: ExportFile[]; edit: Edit; go: (issue: Issue, period: string) => void }) {
  const [picked, setPicked] = useState('');
  const { periods, future: { scenarios } } = results;
  const fileOf = (key: string) => files.find((f) => f.result.key === key);
  const ready = files.filter((f) => f.signature !== '');
  const on = fileOf(picked) ?? ready[0] ?? files[0];
  const mark = (list: ExportFile[]) => edit((s) => ({ ...s, exported: { ...s.exported, ...Object.fromEntries(list.map((f) => [f.result.key, f.signature])) } }));
  const one = (f: ExportFile) => { download(f.file.fileName, f.file.bytes as Uint8Array<ArrayBuffer>, 'text/csv'); mark([f]); };
  const all = () => {
    const zip = zipSync(Object.fromEntries(ready.map((f) => [f.file.fileName, f.file.bytes!])));
    download(`${study.name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'Study'} Synchro files.zip`, zip as Uint8Array<ArrayBuffer>, 'application/zip');
    mark(ready);
  };
  const status = (f: ExportFile | undefined) => {
    if (!f || f.signature === '') return 'Blocked';
    const before = study.exported[f.result.key];
    return !before ? 'Ready' : before === f.signature ? 'Exported' : 'Changed, export again';
  };
  const issues = files.flatMap((f) => f.errors.map((e) => ({ ...e, period: f.result.period.id })));
  const nameAt = (node: number, id: string) => {
    const [from, to] = id.split('>').map(Number);
    return movementName(on ? results.networks.get(on.result.networkId) ?? null : null, node, from!, to!) ?? id;
  };
  return (
    <main className="screen">
      <div className="content">
        <h1>Export to Synchro</h1>
        <span className="muted">UTDF merge files</span>
        {files.length === 0 ? <span className="notice">No scenarios yet. Complete Setup and Counts.</span> : (
          <>
            <div className="scroll">
              <table className="files">
                <thead><tr><th>Scenario</th>{periods.map((p) => <th key={p.id}>{p.name}</th>)}</tr></thead>
                <tbody>
                  {scenarios.map((s) => (
                    <tr key={s.name}>
                      <th scope="row">{s.name}</th>
                      {periods.map((p) => {
                        const f = fileOf(scenarioKey(s, p));
                        const text = status(f);
                        return (
                          <td key={p.id}>
                            <button type="button" className={text === 'Blocked' ? 'blocked' : 'ready'} aria-pressed={f !== undefined && f === on} aria-label={`${s.name} ${p.name}: ${text}`} onClick={() => setPicked(scenarioKey(s, p))}>{text}</button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div><button type="button" className="primary" disabled={ready.length === 0} onClick={all}>Export {ready.length} of {files.length} files</button></div>
            {issues.length > 0 && <><h2>Errors</h2><Issues issues={issues} go={(i) => go(i, issues.find((x) => x.text === i.text)!.period)} /></>}
          </>
        )}
      </div>
      {on && (
        <aside><div className="side">
          <h2>{on.file.fileName}</h2>
          <strong>{status(on)}</strong>
          <span>Volume, PHF, HV %, peds. Lanes and timing unchanged.</span>
          <span>Network<br /><strong>{study.networks.find((n) => n.id === on.result.networkId)?.name}</strong></span>
          {on.signature === ''
            ? <Issues issues={on.errors} go={(i) => go(i, on.result.period.id)} />
            : <button type="button" className="primary" onClick={() => one(on)}>Export file</button>}
          {on.signature !== '' && <ol className="notes"><li>Activate this scenario in Synchro.</li><li>File, Merge. The file merges into the active scenario.</li></ol>}
          {on.file.movedUturns.length > 0 && (
            <><h3>U-turns added to through</h3><span className="muted">No left turn lane in Synchro</span>
              <ul className="list">{on.file.movedUturns.map((u) => <li key={`${u.node} ${u.uturn}`}>{nameAt(u.node, u.uturn)} at {u.node}: {u.volume} to {u.to}</li>)}</ul></>
          )}
          {on.file.nodesLeftOut.length > 0 && <><h3>Not in this file</h3><span>Intersection {on.file.nodesLeftOut.join(', ')}: no count. Synchro keeps its volumes.</span></>}
        </div></aside>
      )}
    </main>
  );
}
