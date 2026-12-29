import type { ExportFile, Plan, ScenarioResult, Step } from '../study/scenarios.ts';
import type { Results, SheetName } from '../study/results.ts';
import type { Reports } from '../study/reports.ts';
import type { Scope } from '../study/scope.ts';
import type { Study } from '../study/study.ts';
import type { ToDo } from '../study/todo.ts';

/** What the window shows. */
export interface Place {
  screen: Step | 'todo';
  /** The intersection on Counts. Null is the overview. */
  node: number | null;
  period: string | null;
  sheet: SheetName;
  /** Row in the sheet and column header. */
  cell: { row: number; header: string } | null;
  /** The lanes of an intersection, on Volumes. */
  lanes: boolean;
  /** The development on Trip distribution. */
  development: string | null;
  /** The tab on Trip distribution. */
  tab: 'roads' | 'passBy' | 'closed' | null;
}

export const NO_PLACE: Place = { screen: 'trips', node: null, period: null, sheet: 'Vehicles', cell: null, lanes: false, development: null, tab: null };

export type Go = (screen: Place['screen'], at?: Partial<Omit<Place, 'screen'>>) => void;

/** Everything worked out from one state of the study. */
export interface Outcome {
  study: Study;
  results: Results;
  plan: Plan;
  scope: Scope;
  scenarios: ScenarioResult[];
  files: ExportFile[];
  reports: Reports;
  toDo: ToDo[];
}
