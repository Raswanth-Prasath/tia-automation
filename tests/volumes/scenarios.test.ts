import { describe, expect, it } from 'vitest';
import type { Distribution } from '../../src/volumes/distribution.ts';
import {
  applyAccessChange,
  constructionVolumes,
  roundUpTo5,
  truckPercentWithAdded,
} from '../../src/volumes/scenarios.ts';
import { addVolumes, negativeVolumes, unknownMovements } from '../../src/volumes/volumes.ts';

const at = (intersection: string, movement: string) => ({ intersection, movement });

describe('scenario volumes', () => {
  it('adds grown and development volumes without changing them', () => {
    const grown = { A: { NBT: 380, NBL: 20 } };
    expect(addVolumes(grown, { A: { NBT: 27 }, B: { SBT: 5 } })).toEqual({ A: { NBT: 407, NBL: 20 }, B: { SBT: 5 } });
    expect(grown.A.NBT).toBe(380);
  });

  it('can round up to the next 5', () => {
    expect(roundUpTo5({ A: { a: 407, b: 410, c: 0 } })).toEqual({ A: { a: 410, b: 410, c: 0 } });
  });

  it('lists negative volumes and movements the network does not have', () => {
    expect(negativeVolumes({ A: { NBT: -3, NBL: 0 } })).toEqual([{ ...at('A', 'NBT'), volume: -3 }]);
    expect(unknownMovements({ A: { NBT: 1, NBX: 1 }, B: { SBT: 1 } }, { A: ['NBT'] })).toEqual([
      at('A', 'NBX'),
      at('B', 'SBT'),
    ]);
  });
});

describe('construction', () => {
  const routes = (id: string, movement: string): Distribution => ({
    id,
    routes: [
      { id: 'in', kind: 'in', share: 1, movements: [at('A', movement)] },
      { id: 'out', kind: 'out', share: 1, movements: [] },
    ],
  });

  it('keeps workers and trucks on their own routes', () => {
    expect(
      constructionVolumes({
        workers: { in: 15, out: 2 },
        trucks: { in: 10, out: 10 },
        workerRoutes: routes('workers', 'NBT'),
        truckRoutes: routes('trucks', 'NBL'),
      }),
    ).toEqual({ workers: { A: { NBT: 15 } }, trucks: { A: { NBL: 10 } } });
  });

  it('raises the truck %', () => {
    expect(truckPercentWithAdded({ volume: 407, truckPercent: 3 }, 25, 10)).toBe(5);
    expect(truckPercentWithAdded({ volume: 0, truckPercent: 2 }, 0, 0)).toBe(2);
    expect(() => truckPercentWithAdded({ volume: 407, truckPercent: 3 }, 5, 10)).toThrow('more added trucks');
  });
});

describe('applyAccessChange', () => {
  const volumes = { D: { WBL: 12, WBR: 30, NBT: 500, SBT: 400 }, U: { NBU: 0 } };
  const path = [at('D', 'WBR'), at('U', 'NBU'), at('D', 'SBT')];

  it('moves a blocked left out through a U-turn', () => {
    expect(applyAccessChange(volumes, [{ blocked: at('D', 'WBL'), path }])).toEqual({
      D: { WBL: 0, WBR: 42, NBT: 500, SBT: 412 },
      U: { NBU: 12 },
    });
  });

  it('stops when a blocked turn has no path, no volume, or uses another blocked turn', () => {
    const reroute = { blocked: at('D', 'WBL'), path };
    expect(() => applyAccessChange(volumes, [{ ...reroute, path: [] }])).toThrow('no new path');
    expect(() => applyAccessChange(volumes, [{ ...reroute, blocked: at('D', 'EBL') }])).toThrow('no volume');
    expect(() => applyAccessChange(volumes, [reroute, { blocked: at('U', 'NBU'), path: [] }])).toThrow(
      'also blocked',
    );
  });
});
