import { useEffect, useMemo, useReducer, useState } from 'react';
import { calculate } from '../study/results.ts';
import { type DevelopmentEntry, type LandUseEntry, newStudy, type Study } from '../study/study.ts';

export const PROPOSED = 'Proposed development';

export const newLandUse = (): LandUseEntry => ({
  id: crypto.randomUUID(), name: '', code: '', size: '', unit: '', openingYear: '', alreadyCounted: '', source: '', daily: '',
  net: false, passByInput: 'trips', trips: {}, ite: null,
});

export const newDevelopment = (kind: DevelopmentEntry['kind'], name: string): DevelopmentEntry => ({
  id: crypto.randomUUID(), name, kind, capture: false, landUses: [newLandUse()],
  routing: 'percent', gateways: {}, outside: '', driveways: {}, routes: [], passBy: {},
});

/** A study with nothing in it but the development it is for. */
export const blankStudy = (): Study => ({ ...newStudy(), developments: [newDevelopment('site', PROPOSED)] });

/** The study on the screen and the steps to undo, which outlive an error in drawing it. */
export const kept: { study: Study | null; past: Study[] } = { study: null, past: [] };

interface History {
  study: Study;
  past: Study[];
  future: Study[];
  /** Typing in the same box within a second is one step to undo. */
  last: { key: string; at: number } | null;
  /** The study as last saved or opened. */
  saved: Study;
}

type Action =
  | { type: 'edit'; change: (study: Study) => Study; key: string; at: number }
  | { type: 'undo' | 'redo' }
  | { type: 'open'; study: Study }
  | { type: 'saved'; study: Study };

const LIMIT = 100;

function reduce(h: History, action: Action): History {
  switch (action.type) {
    case 'edit': {
      const study = action.change(h.study);
      if (study === h.study) return h;
      const typing = action.key !== '' && h.last?.key === action.key && action.at - h.last.at < 1000;
      return {
        ...h,
        study,
        past: typing ? h.past : [...h.past.slice(1 - LIMIT), h.study],
        future: [],
        last: { key: action.key, at: action.at },
      };
    }
    case 'undo': {
      const study = h.past.at(-1);
      return study ? { ...h, study, past: h.past.slice(0, -1), future: [h.study, ...h.future], last: null } : h;
    }
    case 'redo': {
      const [study, ...future] = h.future;
      return study ? { ...h, study, past: [...h.past, h.study], future, last: null } : h;
    }
    case 'open':
      return { study: action.study, past: [], future: [], last: null, saved: action.study };
    case 'saved':
      return { ...h, saved: action.study };
  }
}

/** Changes the study. Give a key to undo a run of typing in one box as one step. */
export type Edit = (change: (study: Study) => Study, key?: string) => void;

export function useStudy() {
  const [history, dispatch] = useReducer(reduce, null, (): History => {
    const study = kept.study ?? blankStudy();
    return { study, past: kept.past, future: [], last: null, saved: kept.study ? newStudy() : study };
  });
  const { study } = history;
  kept.study = study;
  kept.past = history.past;
  const results = useMemo(() => calculate(study), [study]);
  const actions = useMemo(
    () => ({
      edit: ((change, key = '') => dispatch({ type: 'edit', change, key, at: Date.now() })) as Edit,
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      open: (opened: Study) => dispatch({ type: 'open', study: opened }),
      markSaved: (saved: Study) => dispatch({ type: 'saved', study: saved }),
    }),
    [],
  );
  return {
    study,
    results,
    ...actions,
    canUndo: history.past.length > 0,
    unsaved: study !== history.saved,
  };
}

/** The value once it has stopped changing for a moment. */
export function useSettled<T>(value: T, wait: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (value === settled) return;
    const timer = setTimeout(() => setSettled(value), wait);
    return () => clearTimeout(timer);
  }, [value, settled, wait]);
  return settled;
}
