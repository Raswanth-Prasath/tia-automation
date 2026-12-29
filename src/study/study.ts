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
  name: string;
  /** Years after opening, 0 for the opening year itself. Null for a year typed on its own. */
  after: number | null;
  /** As typed, such as 2030. */
  year: string;
  /** As typed, in percent a year. */
  rate: string;
  method: Growth['method'];
  source: string;
  network: string | null;
  /** The rate as it was when the engineer confirmed it. */
  confirmed: string;
}

/** As typed, for one land use in one period. */
export interface TripEntry {
  in: string;
  out: string;
  /** Pass-by cars that turn in, and turn back out. Or a percent of the external trips. */
  passBy: string;
  /** Internal capture in percent. */
  captureIn: string;
  captureOut: string;
}

/** How the ITE file gave the trips of one period. */
export interface IteTrips {
  /** ITE's name for the time period. */
  period: string;
  method: 'fitted curve' | 'average rate';
  averageRate: number;
  /** Kept with the average rate too, to show why the curve was not used. */
  curve?: { form: 'linear' | 'log'; a: number; b: number; r2: number };
  studies: number;
  /** Share of the trips that enter. */
  entering: number;
  in: number;
  out: number;
  flags: string[];
}

export interface LandUseEntry {
  id: string;
  name: string;
  /** ITE land use code. */
  code: string;
  size: string;
  unit: string;
  openingYear: string;
  /** Percent of the trips already on the road when traffic was counted. Asked only when it opened in the count year. */
  alreadyCounted: string;
  source: string;
  /** As typed. Used only to compare with the agency's limits. */
  daily: string;
  /** Whether internal capture and pass-by are already taken off the typed trips. */
  net: boolean;
  passByInput: 'trips' | 'percent';
  /** By period id. */
  trips: Record<string, TripEntry>;
  /** What the trips were worked out from, when they came from the ITE file. */
  ite: {
    code: string; size: string; unit: string;
    setting?: string; subcategory?: string;
    /** By period id. Kept so the calculation report can show each calculation without the ITE file. */
    periods?: Record<string, IteTrips>;
  } | null;
  /** The years as they were when the engineer accepted that it opens outside them. */
  outsideConfirmed?: string;
}

/** One route drawn by the engineer. */
export interface RouteEntry {
  id: string;
  kind: 'in' | 'out';
  /** Node numbers of the route network from start to end. */
  nodes: number[];
  share: string;
}

export interface DevelopmentEntry {
  id: string;
  name: string;
  /** The site is only in Build. Other developments are in No Build too. */
  kind: 'site' | 'other';
  /** Whether internal capture is typed. */
  capture: boolean;
  landUses: LandUseEntry[];
  /** Whether routes come from the percentages by road, or are drawn one by one. */
  routing: 'percent' | 'routes';
  /** Percent of the trips by the node where they enter the network. */
  gateways: Record<string, string>;
  /** Percent of the trips that never enter the network. */
  outside: string;
  /** Percent of the trips by the end node of each site driveway. */
  driveways: Record<string, string>;
  routes: RouteEntry[];
  /** Percent of the pass-by cars by direction of travel, such as EB. */
  passBy: Record<string, string>;
  /** The percentages by road that the drawn routes stand for, from when the engineer last left the routes. */
  routesFrom?: string;
  /** The routes that start or end on the road between two intersections, as they were when the engineer confirmed them. */
  roadEndsConfirmed?: string;
}

/** A turn that is blocked in Build. Its cars make a U-turn at another intersection instead. */
export interface RestrictionEntry {
  id: string;
  node: string;
  /** The movement id, "from>to". */
  movement: string;
  uturn: string;
  /** The id of the first future year it applies to, or empty for every year. */
  year: string;
}

/** An intersection of the study that was typed, because it is not in the Synchro file or there is no file yet. */
export interface TypedIntersection {
  id: string;
  name: string;
  /** False for a new intersection or driveway. */
  counted: boolean;
  /** The node of a new intersection in a future network, where its name differs. */
  node?: string;
}

/** The agency's rules for the type of study. */
export interface Agency {
  name: string;
  /** Peak hour trips after or before internal capture and pass-by, or daily trips. */
  basis: 'new' | 'gross' | 'day';
  /** As typed. A study type applies from this number of trips. */
  limits: { id: string; from: string; type: string }[];
  /** The type the engineer chose. Empty takes the one from the limits. */
  type: string;
}

/** The Build volumes of a year on another network, such as one with a new turn lane. */
export interface Improvement {
  id: string;
  /** The id of the future year. */
  year: string;
  network: string | null;
}

/** A .txt report that Synchro exported, as it is in the file. */
export interface ReportFile {
  id: string;
  name: string;
  text: string;
}

/** Everything the engineer entered. Results are always calculated again from it. */
export interface Study {
  format: 'tia-study';
  version: 5;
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
  developments: DevelopmentEntry[];
  /** The network that routes are drawn on. Null takes the one of the last future year. */
  routeNetwork: string | null;
  /** As typed, for intersections without a count. */
  uncountedPhf: string;
  uncountedTrucks: string;
  restrictions: RestrictionEntry[];
  /** By scenario and period: the file as it was when the engineer exported it. */
  exported: Record<string, string>;
  /** Node numbers of the existing network that are in the study. */
  scopeNodes: string[];
  typedIntersections: TypedIntersection[];
  agency: Agency;
  /** The scope as it was when the agency agreed. */
  scopeAgreed: string;
  /** By scenario and period: the file as it was when the engineer merged it in Synchro. */
  merged: Record<string, string>;
  improvements: Improvement[];
  reports: ReportFile[];
  /** By scenario title in Synchro: the scenario and period it stands for, where the names differ. */
  reportTitles: Record<string, string>;
  /** The worst LOS that is still accepted, or empty. */
  losTarget: string;
  /** The intersections of the existing network without a count, as they were when the engineer confirmed that their turns start at 0. */
  uncountedConfirmed: string;
  /** By assumption key: where it comes from. Some assumptions have a source of their own, such as a growth rate. */
  sources: Record<string, SourceEntry>;
}

export interface SourceEntry {
  text: string;
  /** The assumption as it was when the engineer confirmed it. */
  confirmed: string;
}

const period = (id: string, name: string, day: Day, start: string, end: string, used: boolean): Period => ({
  id, name, day, start, end, used,
});

export const newStudy = (): Study => ({
  format: 'tia-study',
  version: 5,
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
  developments: [],
  routeNetwork: null,
  uncountedPhf: '0.92',
  uncountedTrucks: '2',
  restrictions: [],
  exported: {},
  scopeNodes: [],
  typedIntersections: [],
  agency: { name: '', basis: 'new', limits: [], type: '' },
  scopeAgreed: '',
  merged: {},
  improvements: [],
  reports: [],
  reportTitles: {},
  losTarget: '',
  uncountedConfirmed: '',
  sources: {},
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

/** What each version added. Studies saved before it open with these empty. */
const ADDED = {
  2: ['settingsConfirmed', 'countYear', 'futureYears', 'heldNode', 'roundUp'],
  3: ['developments', 'routeNetwork', 'uncountedPhf', 'uncountedTrucks', 'restrictions', 'exported'],
  4: ['scopeNodes', 'typedIntersections', 'agency', 'scopeAgreed', 'merged', 'improvements'],
  5: ['reports', 'reportTitles', 'losTarget', 'uncountedConfirmed', 'sources'],
} as const;

function upgrade(study: Record<string, unknown>): Record<string, unknown> {
  const version = study.version;
  if (version !== 1 && version !== 2 && version !== 3 && version !== 4) return study;
  const blank = newStudy();
  const added = ([2, 3, 4, 5] as const).filter((v) => v > version).flatMap((v): readonly (keyof Study)[] => ADDED[v]);
  // Version 1 kept two settings as numbers.
  const text = (value: unknown) => (typeof value === 'number' ? String(value) : value);
  const upgraded = {
    ...Object.fromEntries(added.map((key) => [key, blank[key]])),
    ...study,
    cutoff: text(study.cutoff),
    defaultTruckPercent: text(study.defaultTruckPercent),
    version: 5,
  } as unknown as Study;
  if (!Array.isArray(upgraded.futureYears) || !Array.isArray(upgraded.developments)) return upgraded as unknown as Record<string, unknown>;
  // A closed turn named its year, and now it follows the year when that changes.
  const restrictions = !Array.isArray(upgraded.restrictions) ? upgraded.restrictions
    : upgraded.restrictions.map((r) => ({ ...r, year: r.year.trim() === '' ? '' : upgraded.futureYears.find((y) => y.year.trim() === r.year.trim())?.id ?? r.year }));
  if (version === 4) return { ...upgraded, restrictions };
  return {
    ...upgraded, restrictions,
    futureYears: upgraded.futureYears.map((y) => ({ ...y, name: '', after: null, confirmed: withoutYear(y.confirmed) })),
    // Two settings of a development now belong to each land use, and the site has the name that the screens use.
    developments: upgraded.developments.map((d) => {
      const { net, passByInput, ...rest } = d as DevelopmentEntry & Pick<LandUseEntry, 'net' | 'passByInput'>;
      return { ...rest, name: d.kind === 'site' && d.name === 'Site' ? 'Proposed development' : d.name, landUses: rest.landUses.map((u) => ({ ...u, daily: '', net, passByInput })) };
    }),
  };
}

/** A confirmed rate as version 3 saved it, with the years it was for. Now only the rate has to stay the same. */
function withoutYear(confirmed: string): string {
  if (confirmed === '') return '';
  const [, , percent, method] = JSON.parse(confirmed) as unknown[];
  return JSON.stringify([percent, method]);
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
  if (study.version !== 5) throw new Error('This study was saved by another version of the tool');
  for (const [key, value] of Object.entries(newStudy())) {
    const found = (study as unknown as Record<string, unknown>)[key];
    const same = value === null
      ? found === null || typeof found === 'string'
      : typeof found === typeof value && found !== null && Array.isArray(found) === Array.isArray(value);
    if (!same) throw new Error(`The saved study is damaged: ${key} is missing or unreadable`);
  }
  return study;
}
