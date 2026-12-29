import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findPeakHour, hourVolumes } from '../../src/counts/counts.ts';
import { peakHourFactors } from '../../src/counts/factors.ts';
import { COUNT_TEMPLATE, fillCountTemplate, hasTrucks, LEG_NAMES, matchTemplate, readCountTemplate } from '../../src/counts/template.ts';
import { readNetwork } from '../../src/synchro/network.ts';
import { readUtdf } from '../../src/synchro/utdf.ts';

const network = (name: string) =>
  readNetwork(readUtdf(readFileSync(new URL(`../fixtures/synchro/${name}`, import.meta.url))));
const grid = network('grid.csv');

const DATE = 47498; // 2030-01-15
const at = (hour: number, minute: number) => (hour * 60 + minute) / 1440;
type Cells = unknown[];

const HEADERS = COUNT_TEMPLATE.map((s) => s.rows[0]!);
/** Four 15-minute rows from 7:00 at node 1. NBL is 1, NBT is 2 and so on, and the U-turns are blank. */
const hour = (values: unknown[]): Cells[] => [0, 15, 30, 45].map((m) => [DATE, at(7, m), 1, ...values]);
const TWELVE = Array.from({ length: 12 }, (_, i) => i + 1);
const BLANK_U = [null, null, null, null];

const sheets = (vehicles: Cells[], trucks: Cells[] = [], pedestrians: Cells[] = [], headers = HEADERS) =>
  ['Vehicles', 'Trucks', 'Pedestrians'].map((name, i) => ({
    name,
    rows: [headers[i]!, ...[vehicles, trucks, pedestrians][i]!],
  }));
const match = (input: ReturnType<typeof sheets>, trucksIncluded = true, net = grid) =>
  matchTemplate(readCountTemplate(input), net, { trucksIncluded });
const said = ({ problems }: { problems: { sheet: string; row: number | null; message: string }[] }) =>
  problems.map((p) => `${p.sheet} ${p.row ?? '-'}: ${p.message}`);

/** The rows with one cell changed. Row 0 is the first count. */
const edit = (rows: Cells[], row: number, column: number, value: unknown): Cells[] =>
  rows.map((r, i) => (i === row ? r.map((v, c) => (c === column ? value : v)) : r));

describe('a filled-in template', () => {
  const trucks = hour([1, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, ...BLANK_U]);
  const good = sheets(hour([...TWELVE, ...BLANK_U]), trucks, hour([3, 4, 5, 6]));

  it('gives counts by the nodes each movement joins', () => {
    const { counts, problems, notes } = match(good);
    expect(problems).toEqual([]);
    expect(notes).toEqual(['U-turns were not counted at intersection 1: NBU, SBU, EBU, WBU']);
    expect(counts).toHaveLength(1);
    const [count] = counts;
    expect(count).toMatchObject({ node: 1, date: '2030-01-15' });
    expect(count!.intervals.map((i) => i.start)).toEqual([420, 435, 450, 465]);
    // In Synchro, NBL at node 1 goes from node 104 to 101, and EBT from 101 to 2.
    expect(count!.movements).toHaveLength(12);
    expect(count!.movements).toContainEqual({ id: '104>101', from: '104', to: '101', turn: 'left' });
    expect(count!.intervals[0]!.vehicles).toMatchObject({ '104>101': 1, '101>2': 8 });
    expect(count!.intervals[0]!.trucks).toMatchObject({ '104>101': 1, '101>2': 2 });
    // SB traffic arrives on the north leg, from node 103.
    expect(count!.intervals[0]!.pedestrians).toEqual({ '103': 3, '104': 4, '2': 5, '101': 6 });
  });

  it('runs through the peak hour, PHF, truck % and pedestrian steps', () => {
    const { counts } = match(good);
    expect(findPeakHour(counts, { start: 420, end: 540 })).toMatchObject({ start: 420, total: 4 * 78 });
    expect(hourVolumes(counts[0]!, 420)['101>2']).toBe(32);
    const factors = peakHourFactors(counts[0]!, 420, { cutoff: 20, defaultTruckPercent: 2, phfMethod: 'approach' });
    // EBR exits onto the south leg, where 4 pedestrians cross in every quarter.
    expect(factors.find((f) => f.movements[0] === '101>104')).toMatchObject({ pedestrians: 16 });
    expect(factors.find((f) => f.movements[0] === '101>2')).toMatchObject({ phf: 1, truckPercent: 25 });
  });

  it('adds the trucks when the vehicle counts leave them out', () => {
    expect(hasTrucks(readCountTemplate(good))).toBe(true);
    expect(match(good, false).counts[0]!.intervals[0]!.vehicles).toMatchObject({ '104>101': 2, '101>2': 10 });
  });

  it('matches columns by header, in any order and case', () => {
    const swap = (row: readonly unknown[]) => [...row.slice(9), ...row.slice(0, 9)];
    const moved = good.map((s) => ({ name: s.name.toUpperCase(), rows: s.rows.map(swap) }));
    moved[0]!.rows[0] = moved[0]!.rows[0]!.map((h) => ` ${String(h).toLowerCase()} `);
    expect(match(moved)).toEqual(match(good));
  });

  it('reads U-turns, which Synchro has no column for', () => {
    const { counts, notes } = match(sheets(hour([...TWELVE, 5, null, null, null])));
    expect(counts[0]!.movements.at(-1)).toEqual({ id: '104>104', from: '104', to: '104', turn: 'uturn' });
    expect(counts[0]!.intervals[0]!.vehicles['104>104']).toBe(5);
    expect(notes).toContain('U-turns were not counted at intersection 1: SBU, EBU, WBU');
  });

  it('splits days and puts the rows of a day in order', () => {
    const rows = hour([...TWELVE, ...BLANK_U]).reverse();
    const { counts, problems } = match(sheets([...rows, ...rows.map((r) => [DATE + 1, ...r.slice(1)])]));
    expect(problems).toEqual([]);
    expect(counts.map((c) => c.date)).toEqual(['2030-01-15', '2030-01-16']);
    expect(counts[1]!.intervals.map((i) => i.start)).toEqual([420, 435, 450, 465]);
  });

  it('takes the movement names of a skewed intersection from added columns', () => {
    const net = network('skewed.csv');
    const names = net.movements.filter((m) => m.node === 10).map((m) => m.name);
    const headers = [[...HEADERS[0]!.slice(0, 3), ...names], HEADERS[1]!, HEADERS[2]!];
    const rows = [[DATE, at(7, 0), 10, ...names.map((_, i) => i)]];
    const { counts, problems } = match(sheets(rows, [], [], headers), true, net);
    expect(problems).toEqual([]);
    expect(counts[0]!.intervals[0]!.vehicles['12>11']).toBe(names.indexOf('SWT'));
    expect(counts[0]!.intervals[0]!.vehicles['14>15']).toBe(names.indexOf('SBR2'));
  });
});

describe('what was not counted', () => {
  const vehicles = hour([...TWELVE, 0, 0, 0, 0]);

  it('keeps trucks and pedestrians as missing, not 0', () => {
    const { counts, problems, notes } = match(sheets(vehicles));
    expect(problems).toEqual([]);
    expect(counts[0]!.intervals[0]).toMatchObject({ trucks: null, pedestrians: null });
    expect(notes).toEqual(['Trucks were not counted at intersection 1', 'Pedestrians were not counted at intersection 1']);
  });

  it('has no total when trucks are left out and were not counted', () => {
    const result = match(sheets(vehicles), false);
    expect(said(result)).toEqual(['Trucks -: Intersection 1 has no truck counts, so its total vehicles are not known']);
    expect(result.counts[0]!.intervals[0]!.vehicles['101>2']).toBeNull();
  });
});

describe('problems in a template', () => {
  const vehicles = hour([...TWELVE, ...BLANK_U]);

  it.each([
    ['a blank count', edit(vehicles, 1, 3, null), 'Vehicles 3: NBL is blank or unreadable'],
    ['a date typed as text', edit(vehicles, 3, 0, 'Jan 15'), 'Vehicles 5: DATE is missing or not a date'],
    ['a time off the quarter hour', edit(vehicles, 3, 1, at(7, 50)), 'Vehicles 5: TIME is missing or not a quarter hour, such as 7:15'],
    ['a time such as 745', edit(vehicles, 3, 1, 745), 'Vehicles 5: TIME is missing or not a quarter hour, such as 7:15'],
    ['no INTID', edit(vehicles, 3, 2, null), 'Vehicles 5: INTID is missing or not a node number'],
    ['the same 15 minutes twice', edit(vehicles, 3, 1, at(7, 30)), 'Vehicles 5: Intersection 1 has 2030-01-15 7:30 twice'],
    ['a missing row', vehicles.filter((_, i) => i !== 1), 'Vehicles 2: Intersection 1 has no counts from 7:15 to 7:30'],
    ['an INTID that is not in Synchro', [...vehicles, ...edit(vehicles, 0, 2, 9).slice(0, 1)], 'Vehicles -: INTID 9 is not an intersection in the Synchro network'],
    ['a movement with no counts', vehicles.map((r) => r.map((v, c) => (c === 4 ? null : v))), 'Vehicles -: NBT has no counts at intersection 1. Type 0 if no one used it'],
    ['a value outside the table', edit(vehicles.map((r) => [...r, null]), 0, 19, 7), 'Vehicles 2: There is a value in a column with no header'],
  ])('lists %s', (_, rows, message) => {
    expect(said(match(sheets(rows)))).toEqual([message]);
  });

  it.each([2.5, -1, '12', 'n/a'])('does not use %s as a count', (value) => {
    const result = match(sheets(edit(vehicles, 0, 3, value)));
    expect(said(result)).toContain(`Vehicles 2: NBL is "${value}", which is not a whole number, 0 or more`);
    expect(result.counts[0]!.intervals[0]!.vehicles['104>101']).toBeNull();
    expect(findPeakHour.bind(null, result.counts, { start: 420, end: 480 })).toThrow('No complete hour');
  });

  it('lists truck and pedestrian rows that do not fit the vehicle rows', () => {
    const zero = hour([...TWELVE.map(() => 0), ...BLANK_U]);
    const trucks = [...edit(edit(zero, 0, 3, 2), 1, 4, null).slice(0, 3), [DATE, at(9, 0), 1, 5]];
    const walkers = edit(hour([0, 0, 0, 0]), 2, 6, null);
    expect(said(match(sheets(vehicles, trucks, walkers)))).toEqual([
      'Trucks 5: Vehicles has no counts for this date, time and INTID',
      'Trucks 2: NBL has more trucks than vehicles',
      'Trucks 3: NBT is blank or unreadable',
      'Pedestrians 4: West leg is blank or unreadable',
      'Trucks -: Intersection 1 has no counts for 2030-01-15 7:45',
    ]);
  });

  it('lists counts for movements and legs that Synchro does not have', () => {
    const headers = [[...HEADERS[0]!, 'SWT'], HEADERS[1]!, [...HEADERS[2]!, 'NE leg']];
    const rows = vehicles.map((r) => [...r, 3]);
    expect(said(match(sheets(rows, [], hour([0, 0, 0, 0, 1]), headers)))).toEqual([
      'Vehicles -: SWT has 12 counted at intersection 1, but Synchro has no such movement there',
      'Pedestrians -: NE leg has 4 counted at intersection 1, but Synchro has no such leg there',
    ]);
  });

  it('lists sheets and columns it cannot use', () => {
    const headers = [[...HEADERS[0]!.slice(1), 'NBL', 'Bikes'], ['DATE'], HEADERS[2]!];
    expect(said(readCountTemplate(sheets([], [], [], headers).slice(0, 2)))).toEqual([
      'Vehicles 1: There are two NBL columns',
      'Vehicles 1: The column Bikes is not one this sheet can have',
      'Vehicles 1: There is no DATE column',
      'Trucks 1: There is no TIME or INTID column',
      'Pedestrians -: The file has no Pedestrians sheet',
    ]);
  });
});

describe('a template filled in ahead', () => {
  const day = { dates: ['2030-01-15'], periods: [{ start: 0, end: 1440 }], nodes: [1, 2] };
  type Filled = { name: string; rows: Cells[] }[];
  const fill = (input: Parameters<typeof fillCountTemplate>[0]): Filled =>
    fillCountTemplate(input).map(({ name, rows }) => ({ name, rows: rows.map((r) => [...r]) }));
  /** Types the same 12 counts in every Vehicles row of node 1 from `from` to `to`. */
  const type = (filled: Filled, from: number, to: number) =>
    filled.map((s, i) => ({
      name: s.name,
      rows: s.rows.map((r, row) => (i === 0 && row >= from / 15 + 1 && row <= to / 15 ? [...r, ...TWELVE, ...BLANK_U] : r)),
    }));

  it('has one row per 15 minutes and intersection on every sheet, with no counts', () => {
    const filled = fill(day);
    expect(filled.map((s) => s.name)).toEqual(['Vehicles', 'Trucks', 'Pedestrians']);
    for (const [i, { rows }] of filled.entries()) {
      expect(rows[0]).toEqual(HEADERS[i]);
      expect(rows).toHaveLength(1 + 2 * 96);
      expect(rows[1]).toEqual([DATE, 0, 1]);
      expect(rows[96]).toEqual([DATE, at(23, 45), 1]);
      expect(rows[97]).toEqual([DATE, 0, 2]);
    }
    expect(readCountTemplate(filled)).toMatchObject({ vehicles: [], trucks: [], pedestrians: [], problems: [] });
    expect(match(filled)).toEqual({ counts: [], problems: [], notes: ['Intersection 1 has no counts', 'Intersection 2 has no counts'] });
  });

  it('adds the columns of a skewed intersection from the network', () => {
    const skewed = network('skewed.csv');
    const nodes = [...new Set(skewed.movements.map((m) => m.node))];
    const [vehicles, trucks, pedestrians] = fillCountTemplate({ ...day, nodes, network: skewed }).map((s) => s.rows[0] as string[]);
    expect(vehicles).toEqual(expect.arrayContaining(skewed.movements.map((m) => m.name)));
    expect(vehicles!.slice(0, HEADERS[0]!.length)).toEqual(HEADERS[0]);
    expect(new Set(vehicles).size).toBe(vehicles!.length);
    expect(trucks).toEqual(vehicles);
    expect(pedestrians).toEqual(expect.arrayContaining(skewed.legs.filter((l) => nodes.includes(l.node)).map((l) => LEG_NAMES[l.direction])));
    // Nothing is added where the usual columns are enough.
    expect(fillCountTemplate({ ...day, network: grid }).map((s) => s.rows[0])).toEqual(HEADERS);
  });

  it('takes several days and periods, and joins periods that overlap', () => {
    const [vehicles] = fillCountTemplate({
      dates: ['2030-01-16', '2030-01-15'],
      periods: [{ start: 960, end: 1020 }, { start: 420, end: 480 }, { start: 450, end: 495 }],
      nodes: [7],
    });
    const rows = vehicles!.rows.slice(1);
    expect(rows).toHaveLength(2 * 9);
    expect(rows.map((r) => r[0])).toEqual([...Array(9).fill(DATE), ...Array(9).fill(DATE + 1)]);
    expect(rows.slice(0, 9).map((r) => Math.round(Number(r[1]) * 1440))).toEqual([420, 435, 450, 465, 480, 960, 975, 990, 1005]);
  });

  it('refuses dates and times that do not exist', () => {
    expect(() => fillCountTemplate({ ...day, dates: ['2030-02-30'] })).toThrow('"2030-02-30" is not a date');
    expect(() => fillCountTemplate({ ...day, dates: [''] })).toThrow('is not a date');
    for (const period of [{ start: 420, end: 420 }, { start: 425, end: 480 }, { start: 0, end: 1455 }]) {
      expect(() => fillCountTemplate({ ...day, periods: [period] })).toThrow("A count can't run from");
    }
  });

  it('lists the unused hours once, not as missing counts', () => {
    const filled = type(fill(day), 420, 540);
    // Row numbers stay those of the sheet.
    expect(readCountTemplate(filled).vehicles.map((r) => r.row)).toEqual([30, 31, 32, 33, 34, 35, 36, 37]);
    const { counts, problems, notes } = match(filled);
    expect(problems).toEqual([]);
    expect(counts).toHaveLength(1);
    expect(counts[0]!.intervals.map((i) => i.start)).toEqual([420, 435, 450, 465, 480, 495, 510, 525]);
    expect(notes).toContain('Blank rows at intersection 1 on 2030-01-15 are taken as not counted: 0:00 to 7:00, 9:00 to 24:00');
    expect(notes).toContain('Intersection 2 has no counts');
  });

  it('still lists a blank row between counted ones as missing', () => {
    const filled = type(fill({ ...day, periods: [{ start: 420, end: 540 }], nodes: [1] }), 0, 120);
    filled[0]!.rows[3] = filled[0]!.rows[3]!.slice(0, 3);
    const result = match(filled);
    expect(said(result)).toEqual(['Vehicles 3: Intersection 1 has no counts from 7:30 to 7:45']);
    expect(result.notes.join()).not.toContain('Blank rows');
  });

  it('lists trucks typed where the vehicles are blank', () => {
    const filled = fill({ ...day, nodes: [1] });
    filled[1]!.rows[5] = [...filled[1]!.rows[5]!, 3];
    expect(said(match(filled))).toEqual(['Trucks 6: Vehicles has no counts for this date, time and INTID']);
  });

  it('leaves INTID blank without a network, and ignores rows nobody used', () => {
    const filled = fill({ ...day, nodes: [] });
    expect(filled[0]!.rows[1]).toEqual([DATE, 0, null]);
    expect(readCountTemplate(filled)).toMatchObject({ vehicles: [], problems: [] });
    filled[0]!.rows[1] = [DATE, 0, null, 5];
    expect(said(readCountTemplate(filled))).toEqual(['Vehicles 2: INTID is missing or not a node number']);
  });
});
