import { useState } from 'react';
import { STEPS } from '../study/scenarios.ts';
import type { ToDo as Item } from '../study/todo.ts';
import { Tick } from './parts.tsx';
import type { Go, Outcome } from './place.ts';
import type { Edit } from './useStudy.ts';
import { Icon } from './icons.tsx';

const LIMIT = 100;

/** Every open problem in one place. A value that is typed here is the same one as on its own screen. */
export function ToDo({ outcome, edit, go }: { outcome: Outcome; edit: Edit; go: Go }) {
  const { toDo, results, scenarios, files } = outcome;
  // A finished item stays in its place until the engineer leaves, so typing is not cut off at the first digit.
  const [kept, setKept] = useState<Item[]>([]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const open = new Set(toDo.map((t) => t.key));
  const steps = Object.keys(STEPS);
  const list = [...toDo, ...kept.filter((k) => !open.has(k.key))].sort((a, b) => steps.indexOf(a.step) - steps.indexOf(b.step) || order(a) - order(b));
  function order(item: Item): number {
    const at = kept.findIndex((k) => k.key === item.key);
    return at >= 0 ? at : kept.length + toDo.indexOf(item);
  }
  const touch = () => { if (kept.length === 0) setKept(toDo); };
  const set = (item: Item, value: string) => {
    touch();
    setTyped({ ...typed, [item.key]: value });
    const { fix } = item;
    edit((s) => (fix!.kind === 'confirm' ? fix!.set(s) : fix!.set(s, value)), `to do ${item.key}`);
  };
  return (
    <main className="screen">
      <div className="content">
        <div className="title"><h1><Icon name="clock-alert" size={20} />Pending</h1></div>
        {list.length === 0 ? <span>None</span> : (
          <div className="todos">
            {list.slice(0, LIMIT).map((t) => {
              const done = !open.has(t.key);
              const { fix } = t;
              const value = typed[t.key] ?? (fix && fix.kind !== 'confirm' ? fix.value : '');
              const name = `${t.title}, ${t.where}`;
              return (
                <div key={t.key} className={done ? 'done' : ''}>
                  <div className="what"><strong>{t.title}</strong><br /><span className="muted">{[STEPS[t.step], t.where].filter(Boolean).join(', ')}</span></div>
                  <span className="muted stops">{t.blocks.length > 0 && `Blocks ${t.blocks.length} ${t.blocks.length === 1 ? 'file' : 'files'}`}</span>
                  <div className="fix">
                    {fix?.kind === 'number' && <><input type="text" inputMode="decimal" aria-label={name} value={value} onChange={(e) => set(t, e.target.value)} /><span>{fix.unit}</span></>}
                    {fix?.kind === 'pick' && <select aria-label={name} value={value} onChange={(e) => set(t, e.target.value)}>{fix.options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>}
                    {fix?.kind === 'confirm' && <><button type="button" aria-label={`${fix.button ?? 'Confirm'}: ${name}`} disabled={done} onClick={() => set(t, '')}>{fix.button ?? 'Confirm'}</button><span>{fix.note}</span></>}
                  </div>
                  <span className="end">{done ? <strong>Done</strong> : <button type="button" className="link" aria-label={`Open: ${name}`}
                    onClick={() => go(t.step, { node: t.node ?? null, period: t.period ?? null, sheet: t.sheet ?? 'Vehicles', cell: t.cell ?? null, development: t.development ?? null, tab: t.tab ?? null })}>Open</button>}</span>
                </div>
              );
            })}
            {list.length > LIMIT && <div>{list.length - LIMIT} more</div>}
          </div>
        )}
      </div>
      <aside className="wide"><div className="side">
        <h2>Synchro files</h2>
        {scenarios.length === 0 ? <span className="muted">No scenarios yet</span> : (
          <>
            <table className="ready-grid">
              <thead><tr><th>Scenario</th>{results.periods.map((p) => <th key={p.id}>{p.name}</th>)}</tr></thead>
              <tbody>
                {results.future.scenarios.map((s) => (
                  <tr key={s.name}>
                    <th scope="row">{s.name}</th>
                    {results.periods.map((p) => {
                      const one = scenarios.find((x) => x.scenario === s && x.period === p)!;
                      const file = files.find((f) => f.result === one);
                      const ready = file !== undefined && file.signature !== '';
                      const n = toDo.filter((t) => t.blocks.includes(one.key)).length;
                      return <td key={p.id} className={ready ? 'good' : 'bad'} aria-label={`${s.name} ${p.name}: ${ready ? 'ready' : `${n} pending`}`}>{ready ? <Tick /> : n || '–'}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <span className="muted">Number: items pending. ✓: ready</span>
          </>
        )}
        <button type="button" onClick={() => go('export')}><Icon name="file-up" />Go to Export</button>
      </div></aside>
    </main>
  );
}
