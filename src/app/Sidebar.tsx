import { type Results, nodeName } from '../study/results.ts';
import { type Step, STEPS } from '../study/scenarios.ts';
import type { Scope } from '../study/scope.ts';
import { slotKey, type Study } from '../study/study.ts';
import type { ToDo } from '../study/todo.ts';
import { Tick } from './parts.tsx';
import type { Go, Place } from './place.ts';
import { Icon, STEP_ICONS } from './icons.tsx';

const Count = ({ n }: { n: number }) => (n > 0 ? <span className="count" aria-label={`${n} pending`}>{n}</span> : null);

/** The steps of the study. A step with several screens lists them while it is open. */
export function Sidebar({ study, results, scope, toDo, resultsRead, place, go }: {
  study: Study; results: Results; scope: Scope; toDo: ToDo[]; resultsRead: boolean; place: Place; go: Go;
}) {
  const of = (step: Step) => toDo.filter((t) => t.step === step);
  const developments = study.developments;
  const development = developments.find((d) => d.id === place.development) ?? developments[0];
  const parts: Partial<Record<Step, { key: string; text: string; n: number; on: boolean; go: () => void }[]>> = {
    counts: results.nodes.length === 0 ? [] : [
      { key: 'all', text: 'Overview', n: 0, on: place.node === null, go: () => go('counts') },
      ...results.nodes.map((node) => ({
        key: String(node), text: `${node}  ${nodeName(results.network, node)}`, n: of('counts').filter((t) => t.node === node).length,
        on: place.node === node, go: () => go('counts', { node }),
      })),
    ],
    distribution: developments.length < 2 ? [] : developments.map((d) => ({
      key: d.id, text: d.name.trim() || 'No name', n: of('distribution').filter((t) => t.development === d.id).length,
      on: d === development, go: () => go('distribution', { development: d.id }),
    })),
  };
  parts.volumes = [
    { key: 'volumes', text: 'Volumes', n: 0, on: !place.lanes, go: () => go('volumes') },
    { key: 'lanes', text: 'Lanes', n: 0, on: place.lanes, go: () => go('volumes', { lanes: true }) },
  ];
  // A step nobody has worked on yet has no tick, even with nothing to do.
  const worked: Partial<Record<Step, boolean>> = {
    trips: developments.length > 0, scope: scope.agreed, setup: results.files.length > 0, counts: results.nodes.some((n) => results.periods.some((p) => results.slots.has(slotKey(n, p.id)))),
    growth: study.futureYears.length > 0, distribution: developments.length > 0 && study.networks.length > 0 && study.futureYears.length > 0, results: resultsRead,
  };
  return (
    <nav aria-label="Study steps">
      <button type="button" className="step" aria-current={place.screen === 'todo' ? 'step' : undefined} onClick={() => go('todo')}>
        <Icon name="clock-alert" /><span className="fill">Pending</span><Count n={toDo.length} />
      </button>
      {(Object.keys(STEPS) as Step[]).map((step, i) => {
        const n = of(step).length;
        const on = place.screen === step;
        const list = parts[step] ?? [];
        return (
          <div key={step} className="steps">
            <button type="button" className="step" aria-current={on ? 'step' : undefined} onClick={() => go(step)}>
              <Icon name={STEP_ICONS[step]} /><span className="no">{i + 1}</span><span className="fill">{STEPS[step]}</span>
              <Count n={n} />
              {n === 0 && step === 'scope' && !scope.agreed && <span className="note">Not agreed</span>}
              {n === 0 && worked[step] && <span className="tick"><Tick /></span>}
            </button>
            {on && list.map((p) => (
              <button key={p.key} type="button" className="step sub" aria-pressed={p.on} title={p.text} onClick={p.go}><span className="fill">{p.text}</span><Count n={p.n} /></button>
            ))}
          </div>
        );
      })}
    </nav>
  );
}
