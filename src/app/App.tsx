import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { calculate } from '../study/results.ts';
import { findFiles, findPlan, findScenarios, type Issue } from '../study/scenarios.ts';
import { findScope } from '../study/scope.ts';
import { openStudy } from '../study/study.ts';
import { findToDo } from '../study/todo.ts';
import { Counts } from './Counts.tsx';
import { Distribution } from './Distribution.tsx';
import { Export } from './Export.tsx';
import { Growth } from './Growth.tsx';
import { type Go, NO_PLACE, type Outcome, type Place } from './place.ts';
import { downloadStudy } from './parts.tsx';
import { findReports } from '../study/reports.ts';
import { Results } from './Results.tsx';
import { Scope } from './Scope.tsx';
import { Setup } from './Setup.tsx';
import { Sidebar } from './Sidebar.tsx';
import { ToDo } from './ToDo.tsx';
import { Trips } from './Trips.tsx';
import { blankStudy, useSettled, useStudy } from './useStudy.ts';
import { Volumes } from './Volumes.tsx';
import { Icon } from './icons.tsx';

/** The volumes, files and to-do list, which take the longest. */
function finish(base: Pick<Outcome, 'study' | 'results' | 'plan' | 'scope'>): Outcome {
  const { study, results, plan, scope } = base;
  const scenarios = findScenarios(study, results, plan);
  const files = findFiles(study, results, plan, scenarios);
  const reports = findReports(study, results, plan, scenarios, files);
  return { ...base, scenarios, files, reports, toDo: findToDo(study, results, plan, scope, scenarios, files, reports) };
}

export function App() {
  const { study, results, edit, undo, redo, open, markSaved, canUndo, unsaved } = useStudy();
  const [place, setPlace] = useState<Place>(NO_PLACE);
  const [message, setMessage] = useState('');
  // Typing comes first. These follow a moment later, and always belong to the same study.
  const current = useMemo(() => ({ study, results }), [study, results]);
  const late = useDeferredValue(current);
  const plan = useMemo(() => findPlan(late.study, late.results), [late]);
  const scope = useMemo(() => findScope(late.study, late.results, plan.developments), [late, plan]);
  // The files take the longest, so they wait for a pause in the typing.
  const settled = useSettled(useMemo(() => ({ ...late, plan, scope }), [late, plan, scope]), 250);
  const outcome = useMemo(() => finish(settled), [settled]);
  const saving = useRef(() => {});
  const openInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !['z', 'y', 's'].includes(key)) return;
      e.preventDefault();
      if (key === 's') saving.current();
      else if (key === 'y' || e.shiftKey) redo();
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

  const go: Go = (screen, at) => {
    // A step with several screens opens on its first one, unless it is told which.
    setPlace((p) => ({ ...p, cell: null, lanes: false, tab: null, ...(screen === 'counts' ? { node: null } : {}), ...at, screen }));
    setMessage('');
    window.scrollTo(0, 0);
  };
  const save = () => {
    downloadStudy(study);
    markSaved(study);
  };
  saving.current = save;
  const startNew = () => {
    if (unsaved && !window.confirm('The open study has unsaved changes. Start a new study without saving?')) return;
    open(blankStudy());
    setPlace(NO_PLACE);
    window.scrollTo(0, 0);
    setMessage('New study');
  };
  const load = async (file: File | undefined) => {
    if (!file) return;
    if (unsaved && !window.confirm('The open study has unsaved changes. Open another study without saving?')) return;
    try {
      const opened = openStudy(await file.text());
      // A damaged study must fail here, while the current one is still open.
      try {
        const checked = calculate(opened);
        const itsPlan = findPlan(opened, checked);
        finish({ study: opened, results: checked, plan: itsPlan, scope: findScope(opened, checked, itsPlan.developments) });
      } catch (error) {
        throw new Error(`The saved study is damaged (${(error as Error).message})`);
      }
      open(opened);
      setPlace(NO_PLACE);
      window.scrollTo(0, 0);
      setMessage(`${file.name} opened`);
    } catch (error) {
      setMessage(`${file.name}: ${(error as Error).message}`);
    }
  };

  const { scenarios, files, reports, toDo } = outcome;
  const ready = files.filter((f) => f.signature !== '').length;
  const goTo = ({ step, text, node }: Issue, period: string) => {
    const at = toDo.find((t) => t.key === text);
    go(step, { ...(node === undefined ? {} : { node, period }), ...(at?.development ? { development: at.development } : {}), tab: at?.tab ?? null });
  };
  const { screen } = place;
  const common = { study, results, edit, go };

  return (
    <div className="app">
      <header>
        <strong>TIA volumes</strong>
        <span className="muted grow">{study.name}{unsaved ? ' (not saved)' : ''}</span>
        {scenarios.length > 0 && (
          <div className="ready">
            <progress aria-label="Volume sets ready" value={ready} max={scenarios.length} />
            {ready} of {scenarios.length} volume sets ready
          </div>
        )}
        <div className="row">
          <button type="button" onClick={undo} disabled={!canUndo}><Icon name="undo-2" />Undo</button>
          <button type="button" className="new" onClick={startNew}><Icon name="file-plus" />New</button>
          <button type="button" className="open" onClick={() => openInput.current?.click()}><Icon name="folder-open" />Open</button>
          <button type="button" className="save" onClick={save}><Icon name="save" />Save</button>
        </div>
        <input ref={openInput} type="file" accept=".tia" hidden aria-label="Open study"
          onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} />
      </header>
      <div className="shell">
        <Sidebar {...{ study, results, scope, toDo, place, go }} resultsRead={reports.nodes.length > 0 && reports.nodes.every((n) => n.method !== null)} />
        {screen === 'todo' ? <ToDo outcome={outcome} edit={edit} go={go} />
          : screen === 'trips' ? <Trips {...common} plan={plan} say={setMessage} />
            : screen === 'scope' ? <Scope {...common} scope={scope} say={setMessage} />
              : screen === 'setup' ? <Setup {...common} say={setMessage} />
                : screen === 'counts' ? <Counts {...common} files={files} place={place} setPlace={setPlace} say={setMessage} />
                  : screen === 'growth' ? <Growth {...common} />
                    : screen === 'distribution' ? <Distribution key={`${place.development} ${place.tab}`} {...common} plan={plan} picked={place.development} start={place.tab ?? 'roads'} say={setMessage} />
                      : screen === 'volumes' ? <Volumes study={outcome.study} lanes={place.lanes} results={outcome.results} plan={outcome.plan} scenarios={scenarios} goTo={goTo} go={go} />
                        : screen === 'export' ? <Export {...common} outcome={outcome} goTo={goTo} />
                          : <Results {...common} outcome={outcome} say={setMessage} />}
      </div>
      <div role="status" className="message">{message}</div>
    </div>
  );
}

