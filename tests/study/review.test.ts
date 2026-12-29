import { describe, expect, it } from 'vitest';
import { calculate } from '../../src/study/results.ts';
import { findScope } from '../../src/study/scope.ts';
import type { NetworkFile, Study } from '../../src/study/study.ts';
import { findToDo } from '../../src/study/todo.ts';
import { landUse, run, site, withDriveway, year } from './build.ts';
import { countFile, networkFile, study } from './fixture.ts';

const toDo = (change: Partial<Study>) => {
  const r = run(change);
  return findToDo(r.s, r.results, r.plan, findScope(r.s, r.results, r.plan.developments), r.scenarios).map((t) => t.title);
};
/** A network file with some cells changed, by section, row, node and column. */
const edited = (file: NetworkFile, changes: [section: string, row: string, node: number, column: string, value: string][]): NetworkFile => {
  let section = '';
  let headers: string[] = [];
  const text = file.text.split('\r\n').map((line) => {
    const cells = line.split(',');
    if (cells[0]!.startsWith('[')) section = cells[0]!.slice(1, -1);
    if (cells[0] === 'RECORDNAME') headers = cells;
    for (const [s, row, node, column, value] of changes) {
      if (s === section && cells[0] === row && cells[1] === String(node)) cells[headers.indexOf(column)] = value;
    }
    return cells.join(',');
  }).join('\r\n');
  return { ...file, text };
};

describe('an hour that was left out of the peak hour search', () => {
  const without = (change: (rows: unknown[][]) => unknown[][]) => {
    const file = countFile();
    return { ...file, sheets: file.sheets.map((s, i) => (i === 0 ? { ...s, rows: change(s.rows.map((r) => [...r])) } : s)) };
  };
  it('stops the files when one count is blank', () => {
    const blank = without((rows) => { rows[4]![3] = null; return rows; });
    const { results, files } = run({ countFiles: [blank] });
    expect(results.slots.get('1|am')!.errors).toEqual(['Peak hour not certain: NBL is missing at 7:45 AM. Enter the count, or change the count times on Setup']);
    expect(results.slots.get('2|am')!.errors).toEqual([]);
    expect(files.every((f) => f.signature === '')).toBe(true);
  });
  it('stops the files when there are more trucks than vehicles, without an error in the app', () => {
    const few = without((rows) => { rows[5]![3] = 0; return rows; });
    const { results, files } = run({ countFiles: [few] });
    expect(results.slots.get('1|am')!.errors.length).toBeGreaterThan(0);
    expect(files.every((f) => f.signature === '')).toBe(true);
  });
  it('stops the files when an intersection was counted for a shorter time', () => {
    // Node 2 stops at 8:45.
    const short = without((rows) => rows.slice(0, -1));
    const { results, files } = run({ countFiles: [short] });
    expect(results.slots.get('2|am')!.errors[0]).toMatch(/^Peak hour not certain: no count at 8:45 AM/);
    expect(files.every((f) => f.signature === '')).toBe(true);
  });
  it('is noted when the peak is at the edge of the count times', () => {
    const periods = study().periods.map((p) => (p.id === 'am' ? { ...p, start: '7:30 AM' } : p));
    expect(calculate(study({ periods })).slots.get('1|am')!.peakAtEdge).toBe('first');
    expect(calculate(study()).slots.get('1|am')!.peakAtEdge).toBeNull();
  });
});

describe('volumes on a road with 0 lanes', () => {
  it('are listed with the file', () => {
    // Node 101 is the west end of the road through intersection 1, so WB leads to it.
    const closed = edited(networkFile(), [['Links', 'Lanes', 101, 'WB', '0']]);
    const { files } = run({ networks: [closed, withDriveway()] });
    const { closedLanes, bytes } = files[0]!.file;
    expect(bytes).not.toBeNull();
    expect(closedLanes.map((c) => [c.node, c.movement, c.side, c.neighbor])).toEqual([[1, 'NBL', 'leaving', 101], [1, 'SBR', 'leaving', 101], [1, 'WBT', 'leaving', 101]]);
    expect(files[1]!.file.closedLanes).toEqual([]);
  });
});

describe('land uses that add nothing, or too little', () => {
  it('are on the to-do list, and the files are still written', () => {
    expect(toDo({ developments: [site()] })).toEqual([]);
    expect(toDo({ developments: [site({ landUses: [landUse({ openingYear: '2041' })] })] })).toEqual(['Opens in 2041, after the last study year 2040. Not added to Build']);
    expect(toDo({ developments: [site({ landUses: [landUse({ openingYear: '2029' })] })] })).toEqual(['Opens in 2029, before the count year 2030. Not added to Build']);
    expect(run({ developments: [site({ landUses: [landUse({ openingYear: '2041' })] })] }).files.every((f) => f.signature !== '')).toBe(true);
  });
  const trips = (captureIn: string, captureOut: string) => ({ am: { in: '200', out: '200', passBy: '0', captureIn, captureOut } });
  const two = (a: [string, string], b: [string, string], opens = '2035') => [site({ capture: true, landUses: [
    landUse({ id: 'a', name: 'Homes', trips: trips(...a) }), landUse({ id: 'b', name: 'Shops', openingYear: opens, trips: trips(...b) }),
  ] })];
  it('with internal capture before the other land use opens', () => {
    expect(toDo({ developments: two(['20', '20'], ['20', '20'], '2045'), futureYears: [year(), year({ id: 'y2', year: '2050' })] }))
      .toEqual(['Internal capture is taken off in full in 2040, before Shops opens']);
  });
  it('with internal capture on one side only', () => {
    expect(toDo({ developments: two(['20', '10'], ['10', '20']) })).toEqual([]);
    expect(toDo({ developments: two(['50', '0'], ['0', '0']) })).toEqual(['AM internal capture is 100 trips in and 0 out. Both should be about the same']);
  });
  it('need pass-by to be typed, 0 for none', () => {
    expect(run({ developments: [site({ landUses: [landUse({ trips: { am: { in: '1', out: '1', passBy: '', captureIn: '', captureOut: '' } } })] })] }).plan.tripErrors)
      .toEqual(['Site, Shops: AM pass-by missing. Enter 0 for none']);
  });
});

describe('pass-by at driveways on two roads', () => {
  it('uses the driveways on the way of each direction', () => {
    // Driveway 107 is on the east-west road. 102 is east of intersection 2, so its driveway is on the north-south road.
    const corner = site({ driveways: { 107: '50', 102: '50' }, gateways: { 101: '100' }, passBy: { EB: '40', WB: '10', NB: '30', SB: '20' } });
    const { plan } = run({ developments: [corner] });
    expect(plan.routeErrors).toEqual([]);
    const passBy = plan.routing[0]!.distribution.routes.filter((r) => r.kind === 'passBy');
    expect(Object.fromEntries(passBy.map((r) => [r.id, +r.share.toFixed(4)]))).toEqual({
      'pass-by 107 EB': 0.4, 'pass-by 107 WB': 0.1, 'pass-by 102 NB': 0.3, 'pass-by 102 SB': 0.2,
    });
  });
});

describe('a leg that opens later at a counted intersection', () => {
  const gone = ['NB', 'NBL', 'NBT', 'NBR', 'SBT', 'EBR', 'WBL', 'South leg'];
  /** The file as it was before the south leg of node 2 (node 106) was built. */
  const before = (file: NetworkFile): NetworkFile => {
    let headers: string[] = [];
    return { ...file, text: file.text.split('\r\n').map((line) => {
      const cells = line.split(',');
      if (cells[0] === 'RECORDNAME') headers = cells;
      return cells[1] === '2' ? cells.map((c, i) => (gone.includes(headers[i]!) ? '' : c)).join(',') : line;
    }).join('\r\n') };
  };
  it('gets PHF and truck % from its approach, or from the settings for intersections without a count', () => {
    const file = countFile();
    const sheets = file.sheets.map((s) => ({ ...s, rows: s.rows.map((r) => (r[2] === 2 ? r.map((v, i) => (gone.includes(String(s.rows[0]![i])) ? null : v)) : r)) }));
    const { at } = run({ countFiles: [{ ...file, sheets }], networks: [before(networkFile()), withDriveway()] });
    const noBuild = at('no build');
    expect(noBuild.errors).toEqual([]);
    const of = (movement: string) => noBuild.factors['2']!.find((f) => f.movements[0] === movement);
    // SBT is new on a counted approach. A movement with few vehicles has the PHF of the approach too.
    expect(of('105>106')!.phf).toBe(of('105>102')!.phf);
    expect(of('105>106')!.truckPercent).toBeGreaterThan(0);
    expect(of('106>105')).toMatchObject({ phf: 0.92, truckPercent: 2, pedestrians: null });
    expect(at('existing', 2030).factors['2']!.some((f) => f.movements[0]!.includes('106'))).toBe(false);
  });
});
