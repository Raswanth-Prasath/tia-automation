import { readFileSync } from 'node:fs';
import { COUNT_TEMPLATE } from '../../src/counts/template.ts';
import { type CountFile, type NetworkFile, newStudy, type Study } from '../../src/study/study.ts';

export const DATE = 47498; // Tuesday, 2030-01-15
export const NODES = [1, 2];
type Cells = unknown[];

/** Eight 15-minute rows from 7:00 for both nodes of the grid. Every movement grows until 8:00, then falls. */
export function countFile(change: Partial<CountFile> = {}): CountFile {
  const rows = (value: (node: number, quarter: number, column: number) => unknown, columns: number): Cells[] =>
    NODES.flatMap((node) =>
      Array.from({ length: 8 }, (_, q) => [
        DATE, (7 * 60 + 15 * q) / 1440, node, ...Array.from({ length: columns }, (_, c) => value(node, q, c)),
      ]),
    );
  const vehicles = rows((node, q, c) => (c < 12 ? 20 * node + c + [0, 1, 2, 3, 4, 3, 2, 1][q]! : null), 16);
  const trucks = rows((_, __, c) => (c < 12 ? 1 : null), 16);
  const pedestrians = rows(() => 2, 4);
  return {
    id: 'c1',
    name: 'counts.xlsx',
    sheets: COUNT_TEMPLATE.map((s, i) => ({ name: s.name, rows: [s.rows[0]!, ...[vehicles, trucks, pedestrians][i]!] })),
    trucksIncluded: true,
    nodes: {},
    names: {},
    ...change,
  };
}

export const networkFile = (): NetworkFile => ({
  id: 'n1',
  name: 'grid.csv',
  text: readFileSync(new URL('../fixtures/synchro/grid.csv', import.meta.url), 'utf8'),
  encoding: 'utf-8',
});

/** A study with one count file and one network. Only the AM period is used. */
export const study = (change: Partial<Study> = {}): Study => {
  const blank = newStudy();
  return {
    ...blank,
    periods: blank.periods.map((p) => ({ ...p, used: p.id === 'am' })),
    countFiles: [countFile()],
    networks: [networkFile()],
    existingNetwork: 'n1',
    ...change,
  };
};
