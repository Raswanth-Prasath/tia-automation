import { byMovement } from '../../src/study/results.ts';
import { readApproaches } from '../../src/synchro/lanes.ts';
import { utdfOf, type ExportFile } from '../../src/study/scenarios.ts';
import { networkOf } from '../../src/study/results.ts';
import type { NetworkFile } from '../../src/study/study.ts';
import { findRecord, findSection, readUtdf } from '../../src/synchro/utdf.ts';

const LIMITS = { signal: [10, 20, 35, 55, 80], stop: [10, 15, 25, 35, 50] };
const los = (delay: number, kind: keyof typeof LIMITS) => 'ABCDEF'[LIMITS[kind].filter((l) => delay > l).length]!;
const TURN = { left: 'L', through: 'T', right: 'R', uturn: 'U' };

/**
 * Made-up Synchro reports for one exported file, laid out as Synchro does. Delays and queues follow a simple rule, not a
 * traffic model: they only have to be readable.
 */
export function reportsFor(file: ExportFile, network: NetworkFile, title: string, options: { noHcm?: number[]; volume?: (node: number, name: string, v: number) => number } = {}) {
  const [hcm, lvt, stops]: [string[], string[], string[]] = [[], [], []];
  const volumes = findSection(readUtdf(file.file.bytes!), 'Lanes');
  const net = networkOf(network);
  const line = (label: string, cells: (string | number)[]) => [label.padEnd(34), '', ...cells.map((c) => String(c).padEnd(6))].join('\t');
  for (const { id: node, type } of net.nodes) {
    const row = findRecord(volumes, 'Volume', node)?.values;
    if (!row || (type !== '0' && type !== '3')) continue;
    const approaches = readApproaches(utdfOf(network), net, node);
    const list = net.movements.filter((m) => m.node === node && m.turn !== 'uturn').sort((a, b) => byMovement(a.name, b.name)).map((m) => {
      const written = Number(row.get(m.name));
      const volume = options.volume?.(node, m.name, written) ?? written;
      const approach = approaches.find((a) => a.direction === m.name.slice(0, 2))!;
      const own = approach.lanes.filter((l) => TURN[l.turns[0]!] === m.name[2] || (l.turns.includes('through') && m.name[2] === 'T'));
      return { name: m.name, volume, approach, lanes: own.length, bay: own.find((l) => l.bay)?.storage ?? null };
    });
    const total = list.reduce((n, m) => n + m.volume, 0);
    const streets = [...new Set(approaches.map((a) => a.street).filter(Boolean))].join(' & ');
    const head = (report: string) => [`${report}\t${title}`, `${node}: ${streets}\t01/15/2030`, '', ''];
    const common = [line('Lane Configurations', list.map((m) => m.lanes)), line('Traffic Volume (veh/h)', list.map((m) => m.volume)), line('Future Volume (veh/h)', list.map((m) => m.volume))];
    const ends = [...new Set(list.map((m) => m.name.slice(0, 2)))];
    const first = (name: string) => list.find((m) => m.name.startsWith(name.slice(0, 2)))!.name === name;
    if (type === '0') {
      const delayOf = (m: (typeof list)[number]) => +(total / 100 + m.volume / 20 + (m.name[2] === 'L' ? 12 : 4)).toFixed(1);
      const served = list.filter((m) => m.lanes > 0);
      const mean = (of: typeof served) => +(of.reduce((n, m) => n + delayOf(m) * m.volume, 0) / Math.max(of.reduce((n, m) => n + m.volume, 0), 1)).toFixed(1);
      const byApproach = (value: (list: typeof served) => string | number) => list.map((m) => (first(m.name) ? value(served.filter((x) => x.name.slice(0, 2) === m.name.slice(0, 2))) : ''));
      const at = (value: (m: (typeof list)[number]) => string | number) => list.map((m) => (m.lanes > 0 ? value(m) : ''));
      hcm.push(...head('HCM 7th Signalized Intersection Summary'), ...(options.noHcm?.includes(node) ? ['HCM 7th Edition methodology expects strict NEMA phasing.', ''] : [
        line('Movement', list.map((m) => m.name)), ...common, line('V/C Ratio(X)', at((m) => (m.volume / (m.lanes * 900)).toFixed(2))), line('LnGrp Delay(d), s/veh', list.map((m) => (m.lanes > 0 ? delayOf(m) : '0.0'))),
        line('LnGrp LOS', at((m) => los(delayOf(m), 'signal'))), line('Approach Delay, s/veh', byApproach(mean)), line('Approach LOS', byApproach((l) => los(mean(l), 'signal'))), '',
        'Intersection Summary', line('HCM 7th Control Delay, s/veh', [mean(served)]), line('HCM 7th LOS', [los(mean(served), 'signal')]), '',
      ]));
      lvt.push(...head('Lanes, Volumes, Timings'), line('Lane Group', list.map((m) => m.name)), ...common, line('v/c Ratio', at((m) => (m.volume / (m.lanes * 900)).toFixed(2))),
        line('Total Delay (s/veh)', at((m) => delayOf(m) + 2)), line('LOS', at((m) => los(delayOf(m) + 2, 'signal'))), line('Approach Delay (s/veh)', byApproach((l) => +(mean(l) + 2).toFixed(1))), line('Approach LOS', byApproach((l) => los(mean(l) + 2, 'signal'))),
        line('Queue Length 50th (ft)', at((m) => Math.round(m.volume / m.lanes / 2))), line('Queue Length 95th (ft)', at((m) => Math.round((1.2 * m.volume) / m.lanes))), line('Turn Bay Length (ft)', list.map((m) => m.bay ?? '')), '',
        'Intersection Summary', `Intersection Signal Delay (s/veh): ${(mean(served) + 2).toFixed(1)}\t\t\t\t\tIntersection LOS: ${los(mean(served) + 2, 'signal')}`, '');
    } else {
      // The side road stops, and the left turns from the main road wait for a gap.
      const side = ends.filter((d) => list.filter((m) => m.name.startsWith(d)).every((m) => m.name[2] !== 'T'));
      const waits = list.filter((m) => side.includes(m.name.slice(0, 2)) || m.name[2] === 'L');
      const lanes = waits.map((m) => ({ ...m, lane: side.includes(m.name.slice(0, 2)) ? `${m.name.slice(0, 2)}Ln${waits.filter((x) => x.name.slice(0, 2) === m.name.slice(0, 2)).indexOf(m) + 1}` : m.name, delay: +(8 + total / 100 + m.volume / 10).toFixed(1) }));
      const worst = (d: string) => Math.max(0, ...lanes.filter((l) => l.name.startsWith(d)).map((l) => l.delay));
      stops.push(...head('HCM 7th TWSC'), line('Intersection', []), line('Int Delay, s/veh', [2.1]), '', line('Movement', list.map((m) => m.name)), ...common, line('Storage Length', list.map((m) => m.bay ?? '-')), '',
        line('Approach', ends), line('HCM Ctrl Dly, s/v', ends.map(worst)), line('HCM LOS', ends.map((d) => (side.includes(d) ? los(worst(d), 'stop') : ''))), '',
        line('Minor Lane/Major Mvmt', lanes.map((l) => l.lane)), line('HCM Lane V/C Ratio', lanes.map((l) => (l.volume / 600).toFixed(3))), line('HCM Ctrl Dly (s/v)', lanes.map((l) => l.delay)),
        line('HCM Lane LOS', lanes.map((l) => los(l.delay, 'stop'))), line('HCM 95th %tile Q(veh)', lanes.map((l) => (l.volume / 100).toFixed(1))), '');
    }
  }
  const text = (lines: string[]) => `\uFEFF${lines.join('\r\n')}`;
  return { hcm: text(hcm), lvt: text(lvt), stops: stops.length > 0 ? text(stops) : null };
}
