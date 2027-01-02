import { type DragEvent, type ReactNode, useRef, useState } from 'react';
import { type Issue, type Step, STEPS } from '../study/scenarios.ts';
import { saveStudy, type Study } from '../study/study.ts';
import type { Go } from './place.ts';
import { Icon, type IconName, STEP_ICONS } from './icons.tsx';

export const Tick = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M2 7.5L5.5 11L12 3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const Cross = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    <path d="M2 2L12 12M12 2L2 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const Field = ({ label, width, children }: { label: string; width?: number; children: ReactNode }) => (
  <label className="field" style={width ? { width, flexShrink: 1 } : undefined}>
    <span>{label}</span>
    {children}
  </label>
);

interface Option<T extends string> {
  id: T;
  icon?: IconName;
  text: ReactNode;
}

export function Segments<T extends string>({ label, options, value, onPick }: {
  label: string;
  options: Option<T>[];
  value: T;
  onPick: (id: T) => void;
}) {
  return (
    <div className="segments" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onPick(o.id)}>
          {o.icon && <Icon name={o.icon} />}{o.text}
        </button>
      ))}
    </div>
  );
}

/** The ways to see a network. */
export const VIEWS: Option<'map' | 'both' | 'table'>[] = [{ id: 'map', icon: 'map', text: 'Map' }, { id: 'both', icon: 'columns-2', text: 'Both' }, { id: 'table', icon: 'table', text: 'Table' }];

export const Chip = ({ good, children }: { good: boolean; children: ReactNode }) => (
  <span className={good ? 'chip good' : 'chip'}>{children}</span>
);

/** Errors with a way to each one. The same text shows once. */
export function Issues({ issues, go }: { issues: Issue[]; go: (issue: Issue) => void }) {
  const list = [...new Map(issues.map((i) => [i.text, i])).values()];
  return (
    <ul className="problems">
      {list.slice(0, 30).map((i) => <li key={i.text}><span className="grow">{i.text}</span><button type="button" className="link" onClick={() => go(i)}>Go to</button></li>)}
      {list.length > 30 && <li>{list.length - 30} more</li>}
    </ul>
  );
}

/** Gives a file to the browser to save. */
export function download(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const downloadStudy = (study: Study): void =>
  download(`${study.name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'Study'}.tia`, saveStudy(study), 'application/json');

const ORDER = Object.keys(STEPS) as Step[];

/** The first row of a screen: its name, a note, its own controls, and the way to the next step. */
export function Title({ text, note, step, go, next: other, quiet = false, children }: {
  text: string; note?: ReactNode; step: Step; go: Go;
  /** Another screen of the same step that comes first. */
  next?: { text: string; go: () => void } | undefined;
  /** The screen has a main button of its own. */
  quiet?: boolean;
  children?: ReactNode;
}) {
  const after = ORDER[ORDER.indexOf(step) + 1];
  const next = other ?? (after && { text: STEPS[after], go: () => go(after) });
  return (
    <div className="title">
      <h1><Icon name={STEP_ICONS[step]} size={20} />{text}</h1>
      <span className="muted grow">{note}</span>
      {children}
      {next && <button type="button" className={quiet ? '' : 'primary'} onClick={next.go}>Next: {next.text}<Icon name="arrow-right" /></button>}
    </div>
  );
}

/** A section with its heading row. */
export const Section = ({ title, note, tools, children }: { title: string; note?: ReactNode; tools?: ReactNode; children: ReactNode }) => (
  <section className="section" aria-label={title}>
    <div className="heading"><h2>{title}</h2>{note !== undefined && <span className="muted">{note}</span>}<span className="fill" />{tools}</div>
    {children}
  </section>
);

export const Check = ({ on, set, disabled = false, children }: { on: boolean; set: (on: boolean) => void; disabled?: boolean; children: ReactNode }) => (
  <label className="check"><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />{children}</label>
);

/** Confirmed by the engineer, or still to do. */
export const Confirmed = ({ on, set, label, disabled = false }: { on: boolean; set: (on: boolean) => void; label: string; disabled?: boolean }) => (
  <label className={on ? 'check state good' : 'check state'}><input type="checkbox" aria-label={label} checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} />{on ? 'Confirmed' : 'Not confirmed'}</label>
);

/** A place to drop files, which also opens the file window. With `button`, only a button. */
export function Drop({ accept, multiple = false, button, add, children }: {
  accept: string; multiple?: boolean; button?: string; add: (files: File[]) => void; children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); add([...e.dataTransfer.files]); };
  return (
    <>
      <button type="button" className={button ? '' : over ? 'drop over' : 'drop'} onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}><Icon name={button ? 'refresh-cw' : 'upload'} size={button ? 16 : 20} />{button ?? <span>{children}</span>}</button>
      <input ref={input} type="file" multiple={multiple} accept={accept} hidden aria-label={button ?? 'Add files'}
        onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />
    </>
  );
}
