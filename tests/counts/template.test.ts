import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findPeakHour, hourVolumes } from '../../src/counts/counts.ts';
import { peakHourFactors } from '../../src/counts/factors.ts';
import { COUNT_TEMPLATE, hasTrucks, matchTemplate, readCountTemplate } from '../../src/counts/template.ts';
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
      'Trucks 5: Vehicles has no row with this date, time and INTID',
      'Trucks 2: NBL has more trucks than vehicles',
      'Trucks 3: NBT is blank or unreadable',
      'Pedestrians 4: West leg is blank or unreadable',
      'Trucks -: Intersection 1 has no row for 2030-01-15 7:45',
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
