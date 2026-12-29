import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readApproaches } from '../../src/synchro/lanes.ts';
import { readNetwork } from '../../src/synchro/network.ts';
import { readUtdf } from '../../src/synchro/utdf.ts';

const text = readFileSync(new URL('../fixtures/synchro/driveway.csv', import.meta.url), 'utf8');
function read(node: number, change: [string, string][] = []) {
  const file = readUtdf(new TextEncoder().encode(change.reduce((t, [a, b]) => {
    expect(t).toContain(a);
    return t.replace(a, b);
  }, text)));
  return Object.fromEntries(readApproaches(file, readNetwork(file), node).map((a) => [a.direction, a]));
}
const turns = (a: { lanes: { turns: string[] }[] }) => a.lanes.map((l) => l.turns.join('+'));

describe('lanes of an intersection', () => {
  it('come left to right, with the shared ones', () => {
    const { NB, EB } = read(1);
    expect(turns(NB!)).toEqual(['left', 'through+right']);
    expect(turns(EB!)).toEqual(['left', 'through', 'through+right']);
    expect(EB!.lanes[0]).toEqual({ turns: ['left'], bay: true, storage: 150, taper: 25 });
    expect(EB).toMatchObject({ speed: 40, control: 'signal', leaving: 2, noLane: [], problems: [] });
  });

  it('share the only lane of a side road', () => {
    const { NB } = read(3, [['Lanes,3,1,,1,', 'Shared,3,2,,,,,,,,,,,,,\nLanes,3,1,,0,']]);
    expect(turns(NB!)).toEqual(['left+right']);
  });

  it('share a through lane with both sides', () => {
    const { NB } = read(1, [['Lanes,1,1,1,0,1,1,0,', 'Lanes,1,0,1,0,1,1,0,'], ['Shared,1,0,2,', 'Shared,1,0,3,'], ['StLanes,1,1,', 'StLanes,1,,']]);
    expect(turns(NB!)).toEqual(['left+through+right']);
  });

  it('list a movement without a lane instead of adding one', () => {
    const { NB } = read(1, [['Shared,1,0,2,', 'Shared,1,0,0,']]);
    expect(turns(NB!)).toEqual(['left', 'through']);
    expect(NB!.noLane).toEqual(['NBR']);
  });

  it('flag a bay without a length, and a stop or free approach that the file does not name', () => {
    expect(read(1, [['Storage,1,150,', 'Storage,1,,']]).NB!.problems).toEqual(['NBL storage missing']);
    expect(read(3).NB).toMatchObject({ control: null, problems: ['NB control missing'] });
    expect(read(3, [['Volume,3,', 'SignControl,3,1,,,,,,,0,,,0,,,\nVolume,3,']]).NB!.control).toBe('stop');
    expect(read(3, [['Volume,3,', 'SignControl,3,1,,,,,,,0,,,0,,,\nVolume,3,']]).EB!.control).toBe('free');
  });
});
