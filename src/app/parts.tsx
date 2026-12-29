import type { ReactNode } from 'react';
import type { Issue } from '../study/scenarios.ts';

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
  <label className="field" style={width ? { flex: `0 1 ${width}px` } : undefined}>
    <span>{label}</span>
    {children}
  </label>
);

interface Option<T extends string> {
  id: T;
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
          {o.text}
        </button>
      ))}
    </div>
  );
}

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
