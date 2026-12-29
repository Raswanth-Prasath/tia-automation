import { describe, expect, it } from 'vitest';
import { blankCells, calculate, fileHeader, fileValue, locate, readable } from '../../src/study/results.ts';
import { cellKey, type CountFile, newStudy, type Study } from '../../src/study/study.ts';
import { countFile, DATE, networkFile, study } from './fixture.ts';

const slot = (s: Study, node = 1, period = 'am') => calculate(s).slots.get(`${node}|${period}`)!;
const volume = (s: Study, name: string, node = 1) => {
  const { network } = calculate(s);
  const m = network!.movements.find((x) => x.node === node && x.name === name)!;
  return slot(s, node).volumes?.[`${m.from}>${m.to}`];
};
/** The count file with some Vehicles cells changed. Row 2 is the first count at node 1. */
const withCells = (changes: [row: number, column: number, value: unknown][], change: Partial<CountFile> = {}): CountFile => {
  const file = countFile(change);
  const rows = file.sheets[0]!.rows.map((r) => [...r]);
  for (const [row, column, value] of changes) rows[row - 1]![column] = value;
  return { ...file, sheets: [{ name: 'Vehicles', rows }, ...file.sheets.slice(1)] };
};

describe('counts to peak hour results', () => {
  it('finds the network peak hour and its volumes', () => {
    const s = slot(study());
    expect(s.errors).toEqual([]);
    expect(s.peak).toBe(450); // 7:30
    // NBL at node 1 is 20 plus 2, 3, 4, 3.
    expect(volume(study(), 'NBL')).toBe(92);
    // NBT, the second column, is one more in each quarter. Node 2 starts from 40.
    expect(volume(study(), 'NBT', 2)).toBe(4 * 41 + 12);
  });

  it('adds trucks when Vehicles excludes them', () => {
    expect(volume(study({ countFiles: [countFile({ trucksIncluded: false })] }), 'NBL')).toBe(96);
  });

  it('gives no result until the engineer says whether Vehicles includes trucks', () => {
    const s = study({ countFiles: [countFile({ trucksIncluded: null })] });
    expect(calculate(s).setupErrors).toContain('counts.xlsx: Vehicles sheet not set, includes or excludes trucks');
    expect(slot(s).volumes).toBeNull();
  });
});

describe('corrections', () => {
  const key = cellKey('c1', 'Vehicles', 5, 'NBL'); // 7:45

  it('replace the value used and leave the file as it was', () => {
    const s = study({ corrections: { [key]: { value: '30', reason: '' } } });
    expect(volume(s, 'NBL')).toBe(92 - 23 + 30);
    expect(s.countFiles[0]!.sheets[0]!.rows[4]![3]).toBe(23);
  });

  it('that are empty or not a number leave the count missing', () => {
    for (const value of ['', 'x', '-1', '2.5']) {
      const s = slot(study({ corrections: { [key]: { value, reason: '' } } }));
      expect(s.rows.Vehicles.find((r) => r.row === 5)!.values.NBL).toBeNull();
    }
  });

  it('apply to one file only', () => {
    expect(volume(study({ corrections: { [cellKey('other', 'Vehicles', 5, 'NBL')]: { value: '30', reason: '' } } }), 'NBL')).toBe(92);
  });

  it('take away the check mark of that intersection only', () => {
    const base = study();
    const { slots } = calculate(base);
    const checked = Object.fromEntries([...slots].map(([k, v]) => [k, v.signature]));
    expect(slot({ ...base, checked }).checked).toBe(true);
    const changed = { ...base, checked, corrections: { [key]: { value: '30', reason: '' } } };
    expect(slot(changed, 1).checked).toBe(false);
    expect(slot(changed, 2).checked).toBe(true);
  });
});

describe('missing counts', () => {
  const blank = withCells([[5, 3, null]]); // node 1, NBL at 7:45

  it('are listed with the place to correct them, and their hours are not compared', () => {
    const results = calculate(study({ countFiles: [blank] }));
    const [file] = results.files;
    expect(file!.problems).toHaveLength(1);
    expect(locate(results, file!, file!.problems[0]!)).toEqual({ node: 1, period: 'am', header: 'NBL' });
    const s = results.slots.get('1|am')!;
    // 8:00 is the only hour without the blank.
    expect(s.peak).toBe(480);
    expect(s.skipped).toHaveLength(4);
    expect(s.skipped[0]).toBe('7:00 AM: intersection 1, NBL is missing at 7:45 AM');
  });

  it('for a whole movement can be set to 0', () => {
    const empty = withCells(Array.from({ length: 8 }, (_, i) => [i + 2, 3, null]));
    const before = calculate(study({ countFiles: [empty] }));
    expect(before.files[0]!.problems.map((p) => p.message)).toContain('NBL has no counts at intersection 1. Type 0 if no one used it');
    const cells = blankCells(before.files[0]!, 1, 'NBL');
    expect(cells).toHaveLength(8);
    const zero = Object.fromEntries(cells.map((c) => [c, { value: '0', reason: 'Not used' }]));
    // A truck is still counted there, and the tool says so.
    const after = calculate(study({ countFiles: [empty], corrections: zero }));
    expect(after.files[0]!.problems.every((p) => p.sheet === 'Trucks' && /more trucks than vehicles/.test(p.message))).toBe(true);
  });

  it('of trucks need a typed percent', () => {
    const file = countFile();
    const noTrucks = { ...file, sheets: file.sheets.map((s) => (s.name === 'Trucks' ? { ...s, rows: s.rows.slice(0, 1) } : s)) };
    const s = study({ countFiles: [noTrucks] });
    expect(slot(s).errors).toEqual(['No truck counts. Enter heavy vehicle %']);
    const typed = slot({ ...s, truckPercents: { '1|am': '3' } });
    expect(typed.errors).toEqual([]);
    expect(typed.factors!.every((f) => f.truckPercent === 3 && f.truckRule === 'entered')).toBe(true);
    for (const wrong of ['300', '2.5']) {
      expect(slot({ ...s, truckPercents: { '1|am': wrong } }).errors[0]).toBe('Heavy vehicle % must be a whole number from 0 to 100, as in Synchro');
    }
    const excluded = study({ countFiles: [{ ...noTrucks, trucksIncluded: false }], truckPercents: { '1|am': '3' } });
    expect(slot(excluded).errors).toEqual(['No truck counts, and Vehicles excludes trucks, so the total is not known']);
  });

  it('of trucks in one period only need a typed percent for the other', () => {
    const file = countFile();
    // Trucks are counted from 7:00 to 8:00 only.
    const oneHour = { ...file, sheets: file.sheets.map((s) => (s.name === 'Trucks' ? { ...s, rows: s.rows.filter((r, i) => i === 0 || Number(r[1]) < 8 / 24) } : s)) };
    const blank = newStudy();
    const periods = blank.periods.map((p) => (p.id === 'am' ? { ...p, used: true, start: '7:00 AM', end: '8:00 AM' } : { ...p, used: p.id === 'pm', start: '8:00 AM', end: '9:00 AM' }));
    const s = study({ countFiles: [oneHour], periods, truckPercents: { '1|pm': '4' } });
    const { slots } = calculate(s);
    expect(slots.get('1|am')!.trucksCounted).toBe(true);
    expect(slots.get('1|pm')!.factors!.every((f) => f.truckPercent === 4)).toBe(true);
    expect(slots.get('2|pm')!.errors).toEqual(['No truck counts. Enter heavy vehicle %']);
  });
});

describe('count locations and days', () => {
  it('leave out intersections of the template that were not counted', () => {
    const file = countFile();
    const sheets = file.sheets.map((s) => ({ ...s, rows: s.rows.map((r) => (r[2] === 2 ? r.map((v, i) => (i < 3 ? v : null)) : r)) }));
    const { files, nodes, uncounted } = calculate(study({ countFiles: [{ ...file, sheets }] }));
    expect([files[0]!.intids, nodes, uncounted, files[0]!.problems]).toEqual([[1], [1], [2], []]);
  });

  it('match an INTID to another node when the engineer says so', () => {
    const file = countFile();
    const renamed = { ...file, sheets: file.sheets.map((s) => ({ ...s, rows: s.rows.map((r) => (r[2] === 1 ? r.map((v, i) => (i === 2 ? 77 : v)) : r)) })) };
    const lost = calculate(study({ countFiles: [renamed] }));
    expect(lost.nodes).toEqual([2]);
    expect(lost.uncounted).toEqual([1]);
    expect(volume(study({ countFiles: [{ ...renamed, nodes: { 77: 1 } }] }), 'NBL')).toBe(92);
  });

  it('must be confirmed again when they change', () => {
    const s = study();
    const confirmed = { ...s, locationsConfirmed: calculate(s).locations };
    expect(calculate(confirmed).setupErrors).toEqual([]);
    expect(calculate({ ...confirmed, countFiles: [countFile({ nodes: { 1: 2 } })] }).setupErrors).toContain('Count locations not confirmed');
  });

  it('use Saturday counts for a Saturday period only', () => {
    const periods = study().periods.map((p) => (p.id === 'sat' ? { ...p, used: true, start: '7:00 AM', end: '9:00 AM' } : p));
    expect(slot(study({ periods }), 1, 'sat').errors).toEqual(['No saturday count from 7:00 AM to 9:00 AM']);
    const file = countFile();
    const saturday = { ...file, sheets: file.sheets.map((s) => ({ ...s, rows: s.rows.map((r, i) => (i ? [DATE + 4, ...r.slice(1)] : r)) })) };
    expect(slot(study({ periods, countFiles: [saturday] }), 1, 'sat').peak).toBe(450);
  });

  it('ask which day to use when there are two', () => {
    const file = countFile();
    const twoDays = { ...file, sheets: file.sheets.map((s) => ({ ...s, rows: [...s.rows, ...s.rows.slice(1).map((r) => [DATE + 1, ...r.slice(1)])] })) };
    const s = study({ countFiles: [twoDays], peakHour: 'own' });
    expect(slot(s).errors).toEqual(['2 count dates. Select one']);
    expect(slot({ ...s, dates: { '1|am': '2030-01-16' } }).peak).toBe(450);
  });

  it('report the same count in two files', () => {
    const s = study({ countFiles: [countFile(), countFile({ id: 'c2', name: 'again.xlsx' })] });
    expect(slot(s).errors[0]).toBe('2030-01-15 is in 2 files: counts.xlsx, again.xlsx');
  });
});

describe('the network peak hour', () => {
  it('waits for every intersection, and each intersection’s own peak hour does not', () => {
    const file = countFile();
    const late = { ...file, sheets: file.sheets.map((s) => ({ ...s, rows: s.rows.map((r) => (r[2] === 2 ? [DATE + 4, ...r.slice(1)] : r)) })) };
    expect(slot(study({ countFiles: [late] })).errors).toEqual(['Network peak hour needs intersection 2']);
    expect(slot(study({ countFiles: [late], peakHour: 'own' })).peak).toBe(450);
  });

  it('names the counts in the way when no hour is complete', () => {
    // 7:45 and 8:00 at node 1: every hour from 7:00 to 9:00 has one of them.
    const s = study({ countFiles: [withCells([[5, 3, null], [6, 3, null]])] });
    expect(slot(s).peak).toBeNull();
    expect(slot(s).errors.join()).toContain('intersection 1, NBL is missing at 7:45 AM');
  });

  it('is found when a U-turn column is 0 all day', () => {
    const zeros = Array.from({ length: 8 }, (_, i): [number, number, unknown] => [i + 2, 15, 0]);
    expect(slot(study({ countFiles: [withCells(zeros)] })).volumes).toEqual(slot(study()).volumes);
  });

  it('needs count times it can use', () => {
    const periods = study().periods.map((p) => (p.id === 'am' ? { ...p, end: '7:30 AM' } : p));
    expect(calculate(study({ periods })).setupErrors).toContain('AM: count end must be at least 1 hour after count start');
  });
});

describe('approaches with another name in Synchro', () => {
  // The same counts, with node 1 counted as NE and SW where Synchro has NB and SB.
  const skewed = (names: Record<string, string>): CountFile => {
    const file = countFile({ names });
    const sheets = file.sheets.map((s) => {
      const [headers, ...rows] = s.rows;
      const from = headers!.flatMap((h, i) => (/^[NS]B|^(North|South)/.test(String(h)) ? [i] : []));
      const other = from.map((i) => String(headers![i]).replace('NB', 'NE').replace('SB', 'SW').replace('South leg', 'SW leg').replace('North leg', 'NE leg'));
      return {
        name: s.name,
        rows: [[...headers!, ...other], ...rows.map((r) => (r[2] === 1
          ? [...r.map((v, i) => (from.includes(i) ? null : v)), ...from.map((i) => r[i])]
          : [...r, ...from.map(() => null)]))],
      };
    });
    return { ...file, sheets };
  };

  // An approach with the same name can be another road, so EB and WB are picked too.
  const MATCHED = { '1|NE': 'NB', '1|SW': 'SB', '1|EB': 'EB', '1|WB': 'WB' };
  it('are asked for, and nothing is calculated there until they are matched', () => {
    const { files, slots } = calculate(study({ countFiles: [skewed({})] }));
    expect(files[0]!.names.map((n) => [n.intid, n.column, n.value, [...n.options].sort()])).toEqual([
      [1, 'EB', null, ['EB', 'NB', 'SB', 'WB']],
      [1, 'WB', null, ['EB', 'NB', 'SB', 'WB']],
      [1, 'NE', null, ['EB', 'NB', 'SB', 'WB']],
      [1, 'SW', null, ['EB', 'NB', 'SB', 'WB']],
    ]);
    expect(files[0]!.problems.map((p) => p.message)).toEqual(['EB, WB, NE, SW at intersection 1 have no Synchro name yet. Match under Count locations']);
    expect(slots.get('1|am')!.volumes).toBeNull();
  });

  it('give the same results as counts with Synchro’s names once matched', () => {
    const plain = calculate(study());
    const matched = calculate(study({ countFiles: [skewed(MATCHED)] }));
    expect(matched.files[0]!.problems).toEqual([]);
    for (const [key, s] of plain.slots) {
      expect(matched.slots.get(key)!.volumes).toEqual(s.volumes);
      expect(matched.slots.get(key)!.factors).toEqual(s.factors);
    }
  });

  it('can be one movement only', () => {
    const named = (names: Record<string, string>) => {
      const file = countFile({ names });
      return { ...file, sheets: file.sheets.map((s) => ({ ...s, rows: [s.rows[0]!.map((h) => (h === 'NBT' ? 'NBT2' : h)), ...s.rows.slice(1)] })) };
    };
    const [one] = calculate(study({ countFiles: [named({})] })).files[0]!.names;
    expect([one!.intid, one!.column, one!.value, one!.options]).toEqual([1, 'NBT2', null, ['NBT']]);
    const matched = study({ countFiles: [named({ '1|NBT2': 'NBT', '2|NBT2': 'NBT' })] });
    expect(slot(matched).volumes).toEqual(slot(study()).volumes);
  });

  it('keep corrections on the column of the file', () => {
    const file = skewed(MATCHED);
    expect(fileHeader(file, 'Vehicles', 5, 'NBL')).toBe('NEL');
    expect(fileHeader(file, 'Vehicles', 12, 'NBL')).toBe('NBL'); // node 2 keeps its names
    expect(fileValue(file, 'Vehicles', 5, 'NEL')).toBe(23);
    expect(volume(study({ countFiles: [file], corrections: { [cellKey('c1', 'Vehicles', 5, 'NEL')]: { value: '30', reason: '' } } }), 'NBL')).toBe(99);
  });

  it('report two columns for one movement', () => {
    const file = countFile({ names: { '1|SB': 'NB' } });
    expect(calculate(study({ countFiles: [file] })).files[0]!.problems[0]!.message).toBe('NBL has counts in two columns');
  });
});

describe('an approach with two left turns in Synchro', () => {
  // Node 1 of the grid with its NBL called NBL2 and its NBT called NBL, as where the road ahead bends left.
  const network = () => {
    const file = networkFile();
    const lines = file.text.split('\r\n');
    const header = lines.findIndex((l) => l.startsWith('RECORDNAME,INTID,NBL'));
    lines[header] = lines[header]!.replace('NBL,NBT', 'NBL2,NBL');
    return { ...file, text: lines.join('\r\n') };
  };
  const ask = { networks: [network()] };

  it('is not matched by name alone', () => {
    const { files, slots } = calculate(study({ ...ask, countFiles: [countFile()] }));
    expect(files[0]!.names.filter((n) => n.intid === 1).map((n) => [n.column, n.value, n.options, n.required])).toEqual([
      ['NBL', null, ['NBL2', 'NBL', 'NBR'], true],
      ['NBT', null, ['NBL2', 'NBL', 'NBR'], true],
      ['NBR', null, ['NBL2', 'NBL', 'NBR'], true],
    ]);
    expect(slots.get('1|am')!.volumes).toBeNull();
    expect(slots.get('1|am')!.errors).toContain('Synchro names not matched (Setup, Count locations)');
  });

  it('gives each count to the movement the engineer picked', () => {
    const names = Object.fromEntries([1, 2].flatMap((n) => [[`${n}|NBL`, 'NBL2'], [`${n}|NBT`, 'NBL'], [`${n}|NBR`, 'NBR']]));
    const s = study({ ...ask, countFiles: [countFile({ names })] });
    expect(calculate(s).files[0]!.problems).toEqual([]);
    expect(slot(s).volumes).toEqual(slot(study()).volumes);
  });

  it('never offers to clear counts that belong to another movement', () => {
    const file = calculate(study({ ...ask, countFiles: [countFile({ names: { '1|NBL': 'NBL2' } })] })).files[0]!;
    expect(blankCells(file, 1, 'NBL')).toEqual([]);
  });
});

it('names movements in messages', () => {
  const { network } = calculate(study());
  expect(readable(network, 1, '104>101 is missing at 16:45')).toBe('NBL is missing at 4:45 PM');
});
