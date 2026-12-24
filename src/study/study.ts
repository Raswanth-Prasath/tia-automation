import type { TextEncodingName } from '../synchro/encoding.ts';
import type { Growth } from '../volumes/growth.ts';
import type { Sheet } from '../volumes/passByTable.ts';

export type Day = 'Weekday' | 'Saturday' | 'Sunday';

export interface Period {
  id: string;
  name: string;
  day: Day;
  /** As typed, such as 7:00 AM. */
  start: string;
  end: string;
  used: boolean;
}

export interface CountFile {
  id: string;
  name: string;
  /** As read from the file. A correction never changes them. */
  sheets: Sheet[];
  /** Whether the Vehicles sheet already includes trucks. Null until the engineer says. */
  trucksIncluded: boolean | null;
  /** INTIDs in the file that stand for another Synchro node. */
  nodes: Record<string, number>;
  /**
   * Columns that have another name in Synchro, by "INTID|column". An approach such as "1|NB" stands for all
   * its turns and its crosswalk, and a movement such as "1|EBT" for itself only.
   */
  names: Record<string, string>;
}

export interface NetworkFile {
  id: string;
  name: string;
  text: string;
  encoding: TextEncodingName;
}

export interface Correction {
  /** As typed. An empty text means the count is missing. */
  value: string;
  reason: string;
}

export interface FutureYear {
  id: string;
  /** As typed, such as 2030. */
  year: string;
  /** As typed, in percent a year. */
  rate: string;
  method: Growth['method'];
  source: string;
  network: string | null;
  /** The year and rate as they were when the engineer confirmed them. */
  confirmed: string;
}

/** Everything the engineer entered. Results are always calculated again from it. */
export interface Study {
  format: 'tia-study';
  version: 2;
  name: string;
  periods: Period[];
  peakHour: 'common' | 'own';
  countFiles: CountFile[];
  networks: NetworkFile[];
  /** The network of the existing scenario. */
  existingNetwork: string | null;
  /** The count locations as they were when the engineer confirmed them. */
  locationsConfirmed: string;
  /** By cellKey. */
  corrections: Record<string, Correction>;
  /** By slotKey: the count day, when an intersection has more than one for a period. */
  dates: Record<string, string>;
  /** By slotKey: heavy vehicle % typed where trucks were not counted. */
  truckPercents: Record<string, string>;
  truckSource: string;
  /** By slotKey: the counts as they were when the engineer checked them. */
  checked: Record<string, string>;
  /** As typed, in vehicles per hour. */
  cutoff: string;
  /** As typed. */
  defaultTruckPercent: string;
  phfMethod: 'approach' | 'intersection';
  /** The PHF and heavy vehicle settings as they were when the engineer confirmed them. */
  settingsConfirmed: string;
  /** As typed. Null takes the year of the count dates. */
  countYear: string | null;
  futureYears: FutureYear[];
  /** The Synchro node whose counts stay as they are when volumes are balanced. Null is no balancing. */
  heldNode: string | null;
  /** Rounds future volumes up to the next 5. */
  roundUp: boolean;
}

const period = (id: string, name: string, day: Day, start: string, end: string, used: boolean): Period => ({
  id, name, day, start, end, used,
});

export const newStudy = (): Study => ({
  format: 'tia-study',
  version: 2,
  name: '',
  periods: [
    period('am', 'AM', 'Weekday', '7:00 AM', '9:00 AM', true),
    period('mid', 'Mid-Day', 'Weekday', '11:00 AM', '1:00 PM', false),
    period('pm', 'PM', 'Weekday', '4:00 PM', '6:00 PM', true),
    period('sat', 'Saturday', 'Saturday', '11:00 AM', '1:00 PM', false),
    period('sun', 'Sunday', 'Sunday', '11:00 AM', '1:00 PM', false),
    period('school', 'School', 'Weekday', '2:00 PM', '4:00 PM', false),
  ],
  peakHour: 'common',
  countFiles: [],
  networks: [],
  existingNetwork: null,
  locationsConfirmed: '',
  corrections: {},
  dates: {},
  truckPercents: {},
  truckSource: '',
  checked: {},
  cutoff: '20',
  defaultTruckPercent: '2',
  phfMethod: 'approach',
  settingsConfirmed: '',
  countYear: null,
  futureYears: [],
  heldNode: null,
  roundUp: false,
});

/** One cell of a count file. The row is the row in the sheet, counted from 1. */
export const cellKey = (file: string, sheet: string, row: number, header: string): string =>
  [file, sheet, row, header].join('|');
/** One intersection in one period. */
export const slotKey = (node: number, periodId: string): string => `${node}|${periodId}`;

/** Minutes after midnight, or null when the text is not a time such as 7:00 AM or 16:30. */
export function parseTime(text: string): number | null {
  const m = /^\s*(\d{1,2}):(\d{2})\s*([ap])?\.?(?:m\.?)?\s*$/i.exec(text);
  if (!m) return null;
  const [hour, minute, half] = [Number(m[1]), Number(m[2]), m[3]?.toLowerCase()];
  if (minute > 59 || hour > 24 || (half && (hour < 1 || hour > 12))) return null;
  const total = (half ? (hour % 12) + (half === 'p' ? 12 : 0) : hour) * 60 + minute;
  return total <= 1440 ? total : null;
}

export const formatTime = (minutes: number): string => {
  const hour = Math.floor(minutes / 60) % 24;
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
};

export const saveStudy = (study: Study): string => JSON.stringify(study);

/** Version 1 had no future years and kept the two settings as numbers. */
function upgrade(study: Record<string, unknown>): Record<string, unknown> {
  if (study.version !== 1) return study;
  const { settingsConfirmed, countYear, futureYears, heldNode, roundUp } = newStudy();
  const text = (value: unknown) => (typeof value === 'number' ? String(value) : value);
  return {
    settingsConfirmed, countYear, futureYears, heldNode, roundUp,
    ...study,
    cutoff: text(study.cutoff),
    defaultTruckPercent: text(study.defaultTruckPercent),
    version: 2,
  };
}

/** Reads a saved study. Anything that is not a study of this version is refused, not repaired. */
export function openStudy(text: string): Study {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This is not a saved study');
  }
  if ((data as Study | null)?.format !== 'tia-study') throw new Error('This is not a saved study');
  const study = upgrade(data as Record<string, unknown>) as unknown as Study;
  if (study.version !== 2) throw new Error('This study was saved by another version of the tool');
  for (const [key, value] of Object.entries(newStudy())) {
    const found = (study as unknown as Record<string, unknown>)[key];
    const same = value === null
      ? found === null || typeof found === 'string'
      : typeof found === typeof value && found !== null && Array.isArray(found) === Array.isArray(value);
    if (!same) throw new Error(`The saved study is damaged: ${key} is missing or unreadable`);
  }
  return study;
}
