import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { calculate } from '../study/results.ts';
import { findFiles, findPlan, findScenarios, type Issue } from '../study/scenarios.ts';
import { openStudy, saveStudy } from '../study/study.ts';
import { Counts, type Place } from './Counts.tsx';
import { Distribution } from './Distribution.tsx';
import { Export } from './Export.tsx';
import { Growth } from './Growth.tsx';
import { download, Tick } from './parts.tsx';
import { Setup } from './Setup.tsx';
import { type IteFile, Trips } from './Trips.tsx';
import { useStudy } from './useStudy.ts';
import { Volumes } from './Volumes.tsx';

const STEPS = ['Setup', 'Counts', 'Growth and PHF', 'Trip generation', 'Trip distribution', 'Volumes', 'Export'];

export function App() {
  const { study, results, edit, undo, redo, open, markSaved, canUndo, unsaved } = useStudy();
  const [step, setStep] = useState(1);
  const [place, setPlace] = useState<Place>({ node: null, period: null, sheet: 'Vehicles', cell: null });
  const [message, setMessage] = useState('');
  const [development, setDevelopment] = useState<string | null>(null);
  const [ite, setIte] = useState<IteFile | null>(null);
  // Typing comes first. These follow a moment later, and always belong to the same study.
  const current = useMemo(() => ({ study, results }), [study, results]);
  const late = useDeferredValue(current);
  const plan = useMemo(() => findPlan(late.study, late.results), [late]);
  const isLast = step >= 6;
  const scenarios = useMemo(() => (isLast ? findScenarios(late.study, late.results, plan) : []), [late, plan, isLast]);
  const files = useMemo(() => (step === 7 ? findFiles(late.study, late.results, plan, scenarios) : []), [late, plan, scenarios, step]);
  const openInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (key !== 'z' && key !== 'y')) return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const go = (to: number, at?: Partial<Place>) => {
    if (at) setPlace((p) => ({ ...p, ...at }));
    setStep(to);
    setMessage('');
    window.scrollTo(0, 0);
  };
  const save = () => {
    download(`${study.name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'Study'}.tia`, saveStudy(study), 'application/json');
    markSaved(study);
  };
  const load = async (file: File | undefined) => {
    if (!file) return;
    if (unsaved && !window.confirm('The open study has unsaved changes. Open another study without saving?')) return;
    try {
      const opened = openStudy(await file.text());
      // A damaged study must fail here, while the current one is still open.
      calculate(opened);
      open(opened);
      setPlace({ node: null, period: null, sheet: 'Vehicles', cell: null });
      go(1);
      setMessage(`${file.name} opened`);
    } catch (error) {
      setMessage(`${file.name}: ${(error as Error).message}`);
    }
  };

  const slots = [...results.slots.values()];
  const toDo = [results.setupErrors.length + results.files.reduce((n, f) => n + f.problems.length, 0), slots.filter((s) => s.errors.length > 0 || !s.checked).length, results.future.errors.length, plan.tripErrors.length, plan.routeErrors.length];
  const started = [results.files.length > 0 || results.network !== null, slots.length > 0, slots.length > 0 || study.futureYears.length > 0, study.developments.length > 0, study.developments.length > 0 || study.restrictions.length > 0];
  const goTo = ({ step: to, node }: Issue, period: string) => go(to, node === undefined ? undefined : { node, period, cell: null });

  return (
    <div className="app">
      <header>
        <strong>TIA volumes</strong>
        <span className="muted grow">{study.name}{unsaved ? ' (not saved)' : ''}</span>
        <button type="button" onClick={undo} disabled={!canUndo}>Undo</button>
        <button type="button" onClick={() => openInput.current?.click()}>Open</button>
        <button type="button" onClick={save}>Save</button>
        <input ref={openInput} type="file" accept=".tia" hidden aria-label="Open study"
          onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} />
      </header>
      {step === 1
        ? <Setup study={study} results={results} edit={edit} say={setMessage} go={go} />
        : step === 2
          ? <Counts study={study} results={results} edit={edit} place={place} setPlace={setPlace} say={setMessage} />
          : step === 3
            ? <Growth study={study} results={results} edit={edit} />
            : step === 4
              ? <Trips {...{ study, results, plan, edit, ite, setIte }} picked={development} setPicked={setDevelopment} />
              : step === 5
                ? <Distribution {...{ study, results, plan, edit }} picked={development} setPicked={setDevelopment} />
                : step === 6
                  ? <Volumes results={late.results} plan={plan} scenarios={scenarios} go={goTo} />
                  : <Export study={study} results={late.results} files={files} edit={edit} go={goTo} />}
      <div className="tabs">
        <div role="status">{message}</div>
        <nav aria-label="Study steps">
          {STEPS.map((name, i) => {
            const n = toDo[i] ?? 0;
            return (
              <button key={name} type="button" aria-current={step === i + 1 ? 'step' : undefined}
                onClick={() => go(i + 1)}>
                {i + 1} {name}
                {started[i] && (n > 0 ? <span className="count" aria-label={`${n} to do`}>{n}</span> : <Tick />)}
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
