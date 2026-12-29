import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readReports } from '../../src/reports/report.ts';

const text = (name: string) => readFileSync(new URL(`../fixtures/reports/${name}.txt`, import.meta.url), 'utf8');
const row = (page: ReturnType<typeof readReports>[number], name: string) => page.movements.find((m) => m.name === name);

describe('HCM 7th signals', () => {
  const [first, second] = readReports(text('signals hcm'));
  it('copies the delay, LOS and v/c of each lane group', () => {
    expect(first).toMatchObject({ kind: 'hcm signal', node: 1, name: 'Main St & 1st Ave', scenario: '2030 Build PM', line: 1, delay: 29.3, los: 'C', problems: [], notes: [] });
    expect(first!.movements.map((m) => m.name)).toEqual(['EBL', 'EBT', 'EBR', 'WBL', 'WBR', 'NBL', 'NBR', 'SBL', 'SBT']);
    expect(row(first!, 'SBL')).toEqual({ name: 'SBL', delay: 88.6, los: 'F', vc: 1.04, queue95: null, queueFlag: '', storage: null });
    expect(first!.approaches[1]).toEqual({ name: 'WB', delay: 56.9, los: 'E' });
    expect(first!.volumes.NBT).toBe(610);
  });
  it('keeps the reason when Synchro gives no result', () => {
    expect(second).toMatchObject({ node: 2, movements: [], delay: null, los: null, problems: [] });
    expect(second!.noResult).toMatch(/^HCM 7th Edition methodology supports speed limits/);
  });
});

describe('Lanes, Volumes, Timings', () => {
  const [first, second] = readReports(text('signals synchro'));
  it('reads the 95% queue with its mark, and the turn bay', () => {
    expect(first).toMatchObject({ kind: 'synchro', delay: 26, los: 'C', problems: [] });
    expect(row(first!, 'SBL')).toEqual({ name: 'SBL', delay: 91.3, los: 'F', vc: 1.08, queue95: 188, queueFlag: '#', storage: 125 });
    expect(row(first!, 'NBT')).toMatchObject({ queue95: 231, queueFlag: 'm', storage: null });
    expect(row(first!, 'NBL')).toBeUndefined();
  });
  it('matches columns by name at a skewed intersection, and notes a 95% queue below the 50% one', () => {
    expect(second!.movements.map((m) => m.name)).toEqual(['SEL', 'SET', 'NEL', 'NET']);
    expect(row(second!, 'NET')).toMatchObject({ delay: 40.5, los: 'D', queue95: 212, queueFlag: '#' });
    expect(second!.notes).toEqual(['SET: the 95% queue (85 ft) is shorter than the 50% queue (90 ft)']);
  });
  it('has no result at an unsignalized intersection', () => {
    const page = readReports(text('signals synchro').replace('Control Type: Actuated-Coordinated', 'Control Type: Unsignalized'))[0]!;
    expect(page).toMatchObject({ noResult: 'Control Type: Unsignalized', problems: [], movements: [] });
  });
});

describe('stops', () => {
  const [twoWay, allWay] = readReports(text('stops hcm'));
  it('turns the queue of a two-way stop into feet, and has no intersection LOS', () => {
    expect(twoWay).toMatchObject({ kind: 'hcm twsc', delay: 6.4, los: null, problems: [] });
    expect(twoWay!.movements).toEqual([
      { name: 'NBL', delay: 8.9, los: 'A', vc: 0.05, queue95: 5, queueFlag: '', storage: 120 },
      { name: 'EBLn1', delay: 343.4, los: 'F', vc: 0.951, queue95: 92.5, queueFlag: '', storage: null },
      { name: 'EBLn2', delay: 10.7, los: 'B', vc: 0.095, queue95: 7.5, queueFlag: '', storage: null },
    ]);
    expect(twoWay!.approaches).toEqual([{ name: 'EB', delay: 133.27, los: 'F' }, { name: 'NB', delay: 0.61, los: null }, { name: 'SB', delay: 0, los: null }]);
  });
  it('reads an all-way stop, where approaches and lanes have rows with the same label', () => {
    expect(allWay).toMatchObject({ kind: 'hcm awsc', delay: 11.4, los: 'B', problems: [] });
    expect(allWay!.approaches[0]).toEqual({ name: 'EB', delay: 12.6, los: 'B' });
    expect(row(allWay!, 'NBLn1')).toMatchObject({ delay: 9.8, los: 'A', vc: 0.201, queue95: 17.5 });
  });
});

describe('what stops a page', () => {
  const change = (name: string, from: string | RegExp, to: string) => readReports(text(name).replace(from, to))[0]!.problems;
  it('names an unreadable value and its line', () => {
    expect(change('signals hcm', '88.6 ', '88,6 ')).toEqual(['Line 11: Delay of SBL is "88,6", which is not a number', 'SBL has LOS F but no delay']);
    expect(change('stops hcm', '$ 343.4', '+')[0]).toBe('Line 26: Delay of EBLn1 is "+", which is not a number');
  });
  it('finds an LOS that does not fit its delay', () => {
    expect(change('signals synchro', /(Total Delay \(s\/veh\)\s+)46.9/, '$130.2')).toEqual(['EBL has LOS D, which does not fit a delay of 30.2 s']);
  });
  it('finds a missing row and an unknown movement', () => {
    expect(change('signals synchro', 'Queue Length 95th (ft)', 'Queue Length 95th (m) ')[0]).toBe('No row "Queue Length 95th (ft)" under Lane Group');
    expect(change('signals hcm', 'EBL  ', 'QBL  ')).toEqual(['"QBL" is not a movement this tool knows']);
  });
  it('finds a lane at a stop with a queue but no delay', () => {
    const moved = text('stops hcm').replace('HCM 95th %tile Q(veh)             \t\t\t', 'HCM 95th %tile Q(veh)             \t\t');
    expect(moved).not.toBe(text('stops hcm'));
    expect(readReports(moved)[0]!.problems.some((p) => p.endsWith('has only some of delay, LOS and 95% queue'))).toBe(true);
  });
  it('notes a growth factor in Synchro', () => {
    const page = readReports(text('signals hcm').replace(/(Future Volume[^\n]*?)420/, '$1441'))[0]!;
    expect(page.notes[0]).toMatch(/^Synchro has a growth factor on EBT/);
  });
  it('names a report it does not read, and refuses another file', () => {
    expect(change('signals hcm', 'HCM 7th Signalized', 'HCM 6th Signalized')[0]).toMatch(/^"HCM 6th Signalized Intersection Summary" is not a report/);
    expect(() => readReports('INTID,TYPE\r\n1,0')).toThrow('Line 1: this is not a Synchro .txt report');
    expect(() => readReports('')).toThrow('not a Synchro .txt report');
  });
});
