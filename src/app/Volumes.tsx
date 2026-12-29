import { type ReactNode, useMemo, useState } from 'react';
import { findMovement, type Turn } from '../synchro/network.ts';
import { byMovement, movementName, nodeName, type Results } from '../study/results.ts';
import type { Issue, Plan, ScenarioResult } from '../study/scenarios.ts';
import type { Study } from '../study/study.ts';
import type { Volumes as VolumeTable } from '../volumes/volumes.ts';
import { ANGLE, ARROW, ARROWS, Signal, Stop } from './arrows.tsx';
import { Lanes } from './Lanes.tsx';
import { type MapView, NetworkMap, type Point, useMapHeight } from './NetworkMap.tsx';
import { Check, Issues, Segments, Title } from './parts.tsx';
import type { Go } from './place.ts';

/** How each period is written on the map. */
const MARKS: Record<string, [string, string]> = { am: ['', ''], mid: ['(', ')'], pm: ['[', ']'], sat: ['{', '}'], sun: ['<', '>'], school: ['|', '|'] };
const marked = (period: string, value: number | string) => (MARKS[period] ?? ['', '']).join(String(value));

interface Part {
  name: string;
  values: VolumeTable;
  total?: boolean;
}

/** The rows of the table: what each scenario volume is made of. */
function partsOf(s: ScenarioResult, node: string, counted: boolean): Part[] {
  const { kind } = s.scenario;
  const parts: Part[] = counted ? [{ name: 'Existing', values: s.existing }] : [];
  const row = (name: string, values: VolumeTable): Part[] => (Object.values(values[node] ?? {}).some((v) => v !== 0) ? [{ name, values }] : []);
  if (kind !== 'existing') {
    if (counted) parts.push({ name: 'Growth', values: s.growth });
    parts.push({ name: 'Other developments', values: s.others }, ...row('Rounding up to 5', s.rounding));
  }
  const build = kind === 'build' || kind === 'improved';
  if (build) parts.push({ name: 'Site in', values: s.siteParts.in }, { name: 'Site out', values: s.siteParts.out }, ...row('Pass-by', s.siteParts.passBy), ...row('Closed turns', s.rerouted));
  const rest = Object.fromEntries(Object.entries(s.volumes[node] ?? {}).map(([m, v]) => [m, v - parts.reduce((n, p) => n + (p.values[node]?.[m] ?? 0), 0)]));
  parts.push(...row('From adjacent intersections', { [node]: rest }));
  if (build && counted) {
    const at = parts.findIndex((p) => p.name === 'Site in');
    const before = parts.slice(0, at);
    const sums = Object.fromEntries(Object.keys(s.volumes[node] ?? {}).map((m) => [m, before.reduce((n, p) => n + (p.values[node]?.[m] ?? 0), 0)]));
    parts.splice(at, 0, { name: 'No Build', values: { [node]: sums }, total: true });
  }
  return [...parts, { name: { existing: 'Existing', 'no build': 'No Build', build: 'Build', improved: 'Build with improvements' }[kind], values: s.volumes, total: true }];
}

export function Volumes({ study, results, plan, scenarios, lanes, goTo, go }: {
  study: Study; results: Results; plan: Plan; scenarios: ScenarioResult[];
  /** Shows the lanes of one intersection instead of the map and the table. */
  lanes: boolean;
  goTo: (issue: Issue, period: string) => void; go: Go;
}) {
  const [view, setView] = useState<'map' | 'both' | 'table'>('both');
  const [legend, setLegend] = useState(false);
  const [name, setName] = useState('');
  const [periodId, setPeriod] = useState('');
  const [node, setNode] = useState('');
  const [movement, setMovement] = useState('');
  const [focus, setFocus] = useState<number>();
  const [off, setOff] = useState<string[]>([]);
  const shown = results.periods.filter((p) => !off.includes(p.id));
  // Tall enough for the labels above and below the picked intersection.
  const height = useMapHeight(view === 'map' ? 260 : 500, Math.min(68 * shown.length + 150, 440), view === 'map' ? 900 : 440);
  const names = [...new Set(scenarios.map((s) => s.scenario.name))];
  const picked = names.includes(name) ? name : names.at(-1);
  const here = scenarios.filter((s) => s.scenario.name === picked);
  const period = results.periods.find((p) => p.id === periodId) ?? results.periods[0];
  const s = here.find((x) => x.period === period) ?? here[0];
  const area = s && plan.area.networks.get(s.networkId);

  if (!s || !area || !period) {
    return <main className="screen"><div className="content"><Title text={lanes ? 'Lanes' : 'Turning movement volumes'} step="volumes" go={go} /><span className="notice">No scenarios yet. Add the study years on Scope and the counts on Setup.</span></div></main>;
  }
  const { network, matches, intersections } = area;
  const at = intersections.find((i) => i.id === node) ?? intersections[0];
  const nameOf = (n: string, id: string) => {
    const [a, b] = id.split('>').map((leg) => matches[n]!.legs[leg]!);
    return movementName(network, Number(n), a!, b!) ?? id;
  };
  const listOf = (n: string) => {
    const i = intersections.find((x) => x.id === n)!;
    // A U-turn is only listed when a period has one.
    return i.movements.filter((m) => m.turn !== 'uturn' || here.some((x) => (x.volumes[n]?.[m.id] ?? 0) !== 0))
      .map((m) => ({ ...m, name: nameOf(n, m.id) })).sort((a, b) => byMovement(a.name, b.name));
  };
  const list = at ? listOf(at.id) : [];
  const parts = at ? partsOf(s, at.id, at.counted) : [];
  const on = list.find((m) => m.id === movement);
  const signed = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${-v}` : '0');
  const formula = on && parts.filter((p) => !p.total && (p.values[at!.id]?.[on.id] ?? 0) !== 0)
    .map((p, i) => { const v = p.values[at!.id]![on.id]!; return `${i === 0 ? (v < 0 ? '−' : '') : v < 0 ? '− ' : '+ '}${Math.abs(v)} ${p.name.toLowerCase()}`; }).join(' ');

  const textOf = (n: string, m: string) => shown.map((q) => marked(q.id, here.find((x) => x.period.id === q.id)?.volumes[n]?.[m] ?? '–')).join(' ');
  const tools = (zoom: ReactNode, marks = zoom !== null) => (
    <div className="row middle">
      <select className="pickwide" aria-label="Scenario" value={picked} onChange={(e) => setName(e.target.value)}>{names.map((n) => <option key={n}>{n}</option>)}</select>
      {marks && <div className="checks" role="group" aria-label="Periods on the map">
        {results.periods.map((p) => (
          <Check key={p.id} on={!off.includes(p.id)} set={(yes) => setOff(yes ? off.filter((x) => x !== p.id) : [...off, p.id])}>{p.name} <strong>{marked(p.id, 'XX')}</strong></Check>
        ))}
      </div>}
      <span className="fill" />
      {zoom && <button type="button" aria-expanded={legend} onClick={() => setLegend(!legend)}>Legend</button>}
      {zoom}
    </div>
  );

  const pickRow = (
    <div className="row middle">
      <select className="pickwide" aria-label="Intersection" value={at?.id} onChange={(e) => { setNode(e.target.value); setMovement(''); setFocus(Number(e.target.value)); }}>
        {intersections.map((i) => <option key={i.id} value={i.id}>{i.id}  {nodeName(network, Number(i.id))}{i.counted ? '' : ' (no count)'}</option>)}
      </select>
      <Segments label="Period" value={period.id} onPick={setPeriod} options={results.periods.map((p) => ({ id: p.id, text: p.name }))} />
      <div className="bar grow" role="group" aria-label="Selected movement">
        <strong>{on ? on.name : 'No movement selected'}</strong>
        <span role="status">{on && s.volumes[at!.id] && `= ${formula || '0'} = ${s.volumes[at!.id]![on.id]}`}</span>
      </div>
    </div>
  );
  const file = study.networks.find((n) => n.id === s.networkId);
  if (lanes && at && file) {
    return (
      <main className="screen">
        <div className="content tight">
          <Title text="Lanes" step="volumes" go={go} />
          {tools(null, true)}
          {pickRow}
          <Lanes file={file} network={network} node={Number(at.id)} movement={movement} pick={setMovement}
            list={list.map((m) => ({ ...m, neighbor: matches[at.id]!.legs[m.from]!, text: textOf(at.id, m.id) }))} />
        </div>
      </main>
    );
  }

  return (
    <main className="screen">
      <div className="content tight">
        <Title text="Turning movement volumes" step="volumes" go={go}>
          <Segments label="View" value={view} onPick={setView} options={[{ id: 'map', text: 'Map' }, { id: 'both', text: 'Both' }, { id: 'table', text: 'Table' }]} />
        </Title>
        {view === 'table' ? tools(null) : (
          <div className="overmap">
            <NetworkMap network={network} height={height} margin={34 * shown.length + 50} focus={focus ?? Number(at?.id)} label={`Volumes, ${picked}`} head={tools}>
              {(map) => <MapVolumes {...{ map, area, listOf, shown, movement }} scenarios={here} node={at?.id ?? ''}
                pick={(n, m) => { setNode(n); setMovement(m); }} />}
            </NetworkMap>
            {legend && (
              <div className="legend" role="group" aria-label="Legend">
                <strong>Legend</strong>
                <span>{shown.map((p) => marked(p.id, p.name)).join(' ') || 'No period selected'}</span>
                <Key text="Volume, vph"><path d={ARROWS.through} transform="translate(12 12)" {...ARROW} /></Key>
                <Key text="Intersection number"><circle cx="12" cy="12" r="10" fill="var(--page)" stroke="var(--ink)" strokeWidth="1.5" /><text x="12" y="16" textAnchor="middle" fontSize="var(--text-note)" fontWeight="600">1</text></Key>
                <Key text="Selected movement"><rect x="0" y="4" width="24" height="16" rx="2" fill="var(--ready-back)" /></Key>
                <Key text="Signal"><Signal x={12} y={12} /></Key>
                <Key text="Stop sign"><Stop x={12} y={12} /></Key>
                <Key text="No volume"><text x="12" y="16" textAnchor="middle" fontWeight="600">–</text></Key>
              </div>
            )}
          </div>
        )}
        {pickRow}
        {view !== 'map' && (
          <div className="scroll">
            <table className="grid parts" style={{ minWidth: 232 + 52 * list.length }}>
              <thead><tr><th scope="col" aria-label="Part" />{list.map((m) => <th key={m.id} scope="col" className={m.id === movement ? 'on' : ''}>{m.name}</th>)}</tr></thead>
              <tbody>
                {parts.map((p, i) => (
                  <tr key={`${p.name} ${i}`} className={p.total ? 'sum' : ''}>
                    <th scope="row">{p.name}</th>
                    {list.map((m) => {
                      const v = s.volumes[at!.id] ? p.values[at!.id]?.[m.id] ?? 0 : null;
                      return <td key={m.id} className={m.id === movement ? 'on' : ''} onClick={() => setMovement(m.id)}>{v === null ? '–' : p.total || p.name === 'Existing' ? v : signed(v)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {s.errors.length > 0 && <Issues issues={s.errors} go={(issue) => goTo(issue, period.id)} />}
        {plan.area.leftOut.length > 0 && <span className="muted">No volumes at {plan.area.leftOut.join(', ')}: not counted, and their volumes can't be found from adjacent intersections</span>}
      </div>
    </main>
  );
}

const Key = ({ text, children }: { text: string; children: React.ReactNode }) => (
  <span className="key"><svg width="24" height="28" viewBox="0 -2 24 28" aria-hidden="true">{children}</svg>{text}</span>
);
const SIDES = ['W', 'N', 'E', 'S'] as const;
type Side = (typeof SIDES)[number];
const SIDE_AT: Record<Side, Point> = { W: { x: -1, y: 0 }, N: { x: 0, y: -1 }, E: { x: 1, y: 0 }, S: { x: 0, y: 1 } };
const DRIVER_ORDER: Turn[] = ['uturn', 'left', 'through', 'right'];

/** Gives every leg its own side of the intersection, as close as possible to where it is. */
function sidesOf(legs: { id: string; at: Point }[]): Map<string, Side> {
  let best: { score: number; sides: Map<string, Side> } = { score: -Infinity, sides: new Map() };
  const place = (i: number, free: readonly Side[], score: number, sides: Map<string, Side>): void => {
    const leg = legs[i];
    if (!leg) { if (score > best.score) best = { score, sides }; return; }
    // With more than four legs, the last ones share a side.
    for (const side of free.length > 0 ? free : SIDES) {
      place(i + 1, free.filter((f) => f !== side), score + leg.at.x * SIDE_AT[side].x + leg.at.y * SIDE_AT[side].y, new Map(sides).set(leg.id, side));
    }
  };
  place(0, SIDES, 0, new Map());
  return best.sides;
}

function MapVolumes({ map, area, scenarios, listOf, shown, node, movement, pick }: {
  map: MapView; area: NonNullable<ReturnType<Plan['area']['networks']['get']>>; scenarios: ScenarioResult[];
  listOf: (node: string) => { id: string; from: string; to: string; turn: Turn; name: string }[];
  shown: Results['periods']; node: string; movement: string; pick: (node: string, movement: string) => void;
}) {
  const { network, matches, intersections } = area;
  const sides = useMemo(() => new Map(intersections.map((i) => {
    const from = network.nodes.find((n) => n.id === Number(i.id));
    const legs = Object.entries(matches[i.id]!.legs).flatMap(([id, neighbor]) => {
      const to = network.nodes.find((n) => n.id === neighbor);
      if (!from || !to || from.x === null || from.y === null || to.x === null || to.y === null) return [];
      const [dx, dy] = [to.x - from.x, from.y - to.y];
      const length = Math.hypot(dx, dy) || 1;
      return [{ id, at: { x: dx / length, y: dy / length } }];
    });
    return [i.id, sidesOf(legs)] as const;
  })), [network, matches, intersections]);
  const width = 34 * shown.length + 40;

  const labels = (id: string) => {
    const p = map.at(Number(id))!;
    const list = listOf(id);
    const used = new Map<Side, number>();
    const directionOf = (leg: string) => network.legs.find((l) => l.node === Number(id) && l.neighbor === matches[id]!.legs[leg])!.direction;
    // A diagonal leg goes outside a straight one.
    const order = [...sides.get(id)!].sort(([a], [b]) => (ANGLE[directionOf(a)] % 90) - (ANGLE[directionOf(b)] % 90));
    return order.flatMap(([leg, side]) => {
      const rows = list.filter((m) => m.from === leg).sort((a, b) => DRIVER_ORDER.indexOf(a.turn) - DRIVER_ORDER.indexOf(b.turn) || byMovement(a.name, b.name));
      const direction = directionOf(leg);
      const [gap, step] = [20, 22];
      // A second leg on this side goes beyond the first, with one row between them.
      const before = used.get(side) ?? 0;
      used.set(side, before + rows.length + 1);
      return rows.map((m, i) => {
        // Seen by the driver, the left turn is closest to the middle of the road.
        const off = 22 + step * (before + i);
        const [x, y] = { W: [p.x - gap, p.y + off], E: [p.x + gap, p.y - off], S: [p.x + off + 10, p.y + gap], N: [p.x - off, p.y - gap] }[side] as [number, number];
        const text = shown.map((q) => marked(q.id, scenarios.find((s) => s.period.id === q.id)?.volumes[id]?.[m.id] ?? '–')).join(' ');
        const turned = { W: '', E: '', S: 'rotate(90)', N: 'rotate(-90)' }[side];
        const toLeft = side === 'W';
        return (
          <g key={m.id} transform={`translate(${x} ${y})`} className="pick" onClick={() => pick(id, m.id)}>
            <title>{`${m.name} at ${id}`}</title>
            <g transform={turned}>
              {id === node && m.id === movement && <rect x={toLeft ? -width : -4} y="-10" width={width + 4} height="20" fill="var(--ready-back)" />}
              <text x={toLeft ? -22 : 22} y="4.5" textAnchor={toLeft ? 'end' : 'start'} fontSize="var(--text-note)" className="halo">{text}</text>
            </g>
            <path d={ARROWS[m.turn]} {...ARROW} transform={`translate(${{ W: '-9 0', E: '9 0', S: '0 9', N: '0 -9' }[side]}) rotate(${ANGLE[direction]})`} />
          </g>
        );
      });
    });
  };
  const visible = intersections.filter((i) => map.at(Number(i.id)));
  return (
    <>
      {map.roads.map((r) => {
        const [p, q] = [map.at(r.a), map.at(r.b)];
        if (!p || !q) return null;
        const length = Math.hypot(q.x - p.x, q.y - p.y);
        const flat = Math.abs(Math.atan2(q.y - p.y, q.x - p.x)) > Math.PI / 2 ? 180 : 0;
        return (
          <g key={`${r.a} ${r.b}`}>
            <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="var(--road)" strokeWidth="18" strokeLinecap="round" />
            {r.name && length > 2 * width + 8 * r.name.length && (
              <text transform={`translate(${(p.x + q.x) / 2} ${(p.y + q.y) / 2}) rotate(${(Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI + flat})`} y="4.5" textAnchor="middle" fontSize="var(--text-note)" fontWeight="600">{r.name}</text>
            )}
          </g>
        );
      })}
      {visible.map((i) => {
        const p = map.at(Number(i.id))!;
        const [room, on] = [map.room(Number(i.id)), i.id === node];
        const small = room < 30 && !on;
        const type = network.nodes.find((n) => n.id === Number(i.id))!.type;
        return (
          <g key={i.id}>
            {!small && room > 60 && (type === '0' ? <Signal x={p.x + 13} y={p.y + 24} /> : type === '3' ? <Stop x={p.x + 20} y={p.y + 20} /> : null)}
            <g className="pick" onClick={() => pick(i.id, '')}>
              <title>{`${i.id} ${nodeName(network, Number(i.id))}`}</title>
              <circle cx={p.x} cy={p.y} r={small ? 6 : 14} fill={on ? 'var(--ready-back)' : 'var(--page)'} stroke="var(--ink)" strokeWidth="1.5" />
              {!small && <text x={p.x} y={p.y + 4.5} textAnchor="middle" fontSize="var(--text-note)" fontWeight="600">{i.id}</text>}
            </g>
          </g>
        );
      })}
      {visible.filter((i) => i.id === node || map.room(Number(i.id)) > width + 60).map((i) => <g key={i.id}>{labels(i.id)}</g>)}
    </>
  );
}
