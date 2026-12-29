import { type Approach, type Lane, readApproaches } from '../synchro/lanes.ts';
import type { Network, Turn } from '../synchro/network.ts';
import { utdfOf } from '../study/scenarios.ts';
import type { NetworkFile } from '../study/study.ts';
import { ANGLE, ARROW, ARROWS, Signal, Stop } from './arrows.tsx';
import { North, type Point } from './NetworkMap.tsx';

/** A movement with its volumes, as on the map. */
interface Item {
  id: string;
  name: string;
  turn: Turn;
  neighbor: number;
  text: string;
}

const [WIDTH, HEIGHT, LANE, BAY] = [1160, 640, 22, 110];
const TURNS: Record<Turn, string> = { uturn: 'U-turn', left: 'left', through: 'through', right: 'right' };
const CONTROL = { signal: 'Signal', stop: 'Stop', free: 'Free', roundabout: 'Roundabout' };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Painted arrows of a lane, for a driver going up. */
const PAINT: Record<Turn, string> = {
  through: 'M0 12V-12M-4 -7L0 -12L4 -7', left: 'M0 12V-1H-7M-3 -5L-7 -1L-3 3', right: 'M0 12V-1H7M3 -5L7 -1L3 3', uturn: 'M3 12V-6H-4V2M-7 -2L-4 2L-1 -2',
};

interface Arm {
  approach: Approach;
  /** From the intersection outward. */
  out: Point;
  /** To the driver's right. */
  right: Point;
  leaving: number;
  /** The width of the lanes toward the intersection. */
  width: number;
}

/** Where the edges of two roads next to each other meet, measured along each road. */
function cornerAt(a: Arm, b: Arm): [number, number] {
  // The driver's right edge on one road, and the leaving side of the next.
  const [p, q] = [{ x: a.right.x * a.width, y: a.right.y * a.width }, { x: -b.right.x * b.leaving * LANE, y: -b.right.y * b.leaving * LANE }];
  const cross = a.out.x * b.out.y - a.out.y * b.out.x;
  if (Math.abs(cross) < 0.2) return [0, 0];
  const [dx, dy] = [q.x - p.x, q.y - p.y];
  return [(dx * b.out.y - dy * b.out.x) / cross, (dx * a.out.y - dy * a.out.x) / cross];
}

function armsOf(approaches: Approach[], network: Network, node: number): Arm[] {
  const center = network.nodes.find((n) => n.id === node);
  return approaches.flatMap((approach) => {
    const end = network.nodes.find((n) => n.id === approach.neighbor);
    if (!center || !end || center.x === null || center.y === null || end.x === null || end.y === null) return [];
    const length = Math.hypot(end.x - center.x, end.y - center.y) || 1;
    const out = { x: (end.x - center.x) / length, y: (center.y - end.y) / length };
    return [{ approach, out, right: { x: out.y, y: -out.x }, leaving: approach.leaving ?? 0, width: approach.lanes.length * LANE }];
  });
}

/** The lanes of one intersection from its Synchro file. Drawn only, never edited. */
export function Lanes({ file, network, node, list, movement, pick }: {
  file: NetworkFile; network: Network; node: number; list: Item[]; movement: string; pick: (id: string) => void;
}) {
  const approaches = readApproaches(utdfOf(file), network, node);
  const arms = armsOf(approaches, network, node).sort((a, b) => Math.atan2(a.out.y, a.out.x) - Math.atan2(b.out.y, b.out.x));
  // Every road stops where the widest neighbor ends.
  const stops = arms.map(() => 30);
  arms.forEach((arm, i) => arms.forEach((other, j) => {
    if (i === j) return;
    const [mine, theirs] = cornerAt(arm, other);
    stops[i] = Math.max(stops[i]!, Math.min(mine, 150) + 6);
    stops[j] = Math.max(stops[j]!, Math.min(theirs, 150) + 6);
  }));
  const units = network.units === 'metric' ? { length: 'm', speed: 'km/h' } : { length: 'ft', speed: 'mph' };
  const type = network.nodes.find((n) => n.id === node)?.type;
  const point = (arm: Arm, along: number, across: number): Point => ({ x: arm.out.x * along + arm.right.x * across, y: arm.out.y * along + arm.right.y * across });
  const corners = arms.flatMap((arm, i) => [point(arm, stops[i]!, -arm.leaving * LANE), point(arm, stops[i]!, arm.width)])
    .sort((a, b) => Math.atan2(a.y, a.x) - Math.atan2(b.y, b.x));
  const bays = (arm: Arm, pickOne: (lane: Lane) => number | null, unit: string) => {
    const of = arm.approach.lanes.filter((l) => l.bay);
    return [...new Set(of.map((l) => `${capital(l.turns.map((t) => TURNS[t]).join(' and '))} ${pickOne(l) === null ? 'missing' : `${pickOne(l)} ${unit}`}`))].join(', ');
  };
  return (
    <>
      <div className="map"><svg role="group" aria-label="Lanes" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} style={{ width: '100%', background: 'var(--gray)' }}>
        <g transform={`translate(${WIDTH / 2} ${HEIGHT / 2})`}>
          <polygon points={corners.map((p) => `${p.x},${p.y}`).join(' ')} fill="var(--pavement)" />
          {arms.map((arm, i) => <Road key={arm.approach.neighbor} arm={arm} stop={stops[i]!} />)}
          {type === '0' && <Signal x={0} y={0} />}
          {arms.map((arm, i) => <Labels key={arm.approach.neighbor} arm={arm} others={arms.filter((o) => o !== arm)} stop={stops[i]!} items={list.filter((m) => m.neighbor === arm.approach.neighbor)} movement={movement} pick={pick} />)}
        </g>
        <North x={WIDTH - 32} />
      </svg></div>
      <span className="muted">Not to scale</span>
      <section className="section">
        <div className="heading"><h2>Lane data</h2><span className="muted">{file.name}</span></div>
        <div className="scroll">
          <table>
            <thead><tr><th>Approach</th><th>Lanes, left to right</th><th>Storage</th><th>Taper</th><th>Speed</th><th>Control</th></tr></thead>
            <tbody>
              {arms.map((arm) => {
                const { approach: a } = arm;
                const text = a.lanes.map((l) => l.turns.map((t) => TURNS[t]).join(' and ')).join(', ');
                const [storage, taper] = [bays(arm, (l) => l.storage, units.length), bays(arm, (l) => l.taper, units.length)];
                return (
                  <tr key={a.neighbor}>
                    <th scope="row">{a.direction}{a.street && ` ${a.street}`}</th>
                    <td className="wrap">{capital(text) || 'None'}{a.noLane.length > 0 && <span className="muted">. No lane in Synchro: {a.noLane.join(', ')}</span>}</td>
                    <td className={/missing/.test(storage) ? 'bad' : ''}>{storage}</td>
                    <td className={/missing/.test(taper) ? 'bad' : ''}>{taper}</td>
                    <td className={a.speed === null ? 'bad' : ''}>{a.speed === null ? 'Missing' : `${a.speed} ${units.speed}`}</td>
                    <td className={a.control === null ? 'bad' : ''}>{a.control === null ? 'Missing' : CONTROL[a.control]}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

/** One road, drawn for a driver going up to the intersection. */
function Road({ arm, stop }: { arm: Arm; stop: number }) {
  const { approach, leaving, width } = arm;
  const end = 700;
  const turn = (Math.atan2(arm.out.y, arm.out.x) * 180) / Math.PI - 90;
  const { lanes } = approach;
  // Lanes beside a bay go on to the end of the road.
  const leftBays = lanes.findIndex((l) => !l.bay) < 0 ? lanes.length : lanes.findIndex((l) => !l.bay);
  const rightBays = leftBays === lanes.length ? 0 : lanes.length - 1 - lanes.findLastIndex((l) => !l.bay);
  const taper = 28;
  const outer = width - rightBays * LANE;
  return (
    <g transform={`rotate(${turn})`}>
      <path fill="var(--pavement)" d={`M${-leaving * LANE} ${stop - 1}H${width}V${stop + BAY}${rightBays ? `L${outer} ${stop + BAY + taper}` : ''}V${end}H${-leaving * LANE}Z`} />
      <g fill="none" stroke="var(--page)" strokeWidth="1.5">
        {lanes.slice(1).map((lane, k) => {
          const x = (k + 1) * LANE;
          return lane.bay || lanes[k]!.bay
            ? <path key={x} d={`M${x} ${stop}V${stop + BAY}`} />
            : <path key={x} d={`M${x} ${stop}V${end}`} strokeDasharray="10 8" />;
        })}
        {Array.from({ length: Math.max(leaving - 1, 0) }, (_, k) => <path key={k} d={`M${-(k + 1) * LANE} ${stop}V${end}`} strokeDasharray="10 8" />)}
        {(approach.control === 'signal' || approach.control === 'stop') && width > 0 && <path d={`M0 ${stop}H${width}`} strokeWidth="4" />}
      </g>
      {/* The median, and where a left turn bay opens out of it. */}
      <g fill="none" stroke="var(--median)" strokeWidth="2">
        {leaving > 0 && width > 0 && <path d={`M0 ${stop}V${end}`} />}
        {leftBays > 0 && leftBays < lanes.length && <path d={`M0 ${stop + BAY + taper}L${leftBays * LANE} ${stop + BAY}M${leftBays * LANE} ${stop + BAY + taper}V${end}`} />}
      </g>
      <g fill="none" stroke="var(--page)" strokeWidth="1.8">
        {lanes.map((lane, k) => lane.turns.map((t) => <path key={`${k} ${t}`} d={PAINT[t]} transform={`translate(${(k + 0.5) * LANE} ${stop + 28})`} />))}
      </g>
    </g>
  );
}

/** The volumes of one road, to the driver's right of it, and the name of the street. */
function Labels({ arm, others, stop, items, movement, pick }: { arm: Arm; others: Arm[]; stop: number; items: Item[]; movement: string; pick: (id: string) => void }) {
  const { approach, out, right, width } = arm;
  const step = 24;
  const chars = Math.max(...items.map((m) => m.text.length), 1);
  const wide = chars * 6.6 + 34;
  const [halfX, halfY] = [wide / 2, (items.length * step) / 2];
  // Just clear of the road, whatever its angle.
  const reach = Math.abs(right.x) * halfX + Math.abs(right.y) * halfY + 14;
  const place = (along: number) => ({ x: out.x * along + right.x * (width + reach), y: out.y * along + right.y * (width + reach) });
  const onRoad = (p: Point) => others.some((o) => {
    const [away, across] = [p.x * o.out.x + p.y * o.out.y, p.x * o.right.x + p.y * o.right.y];
    return away > 0 && across > -o.leaving * LANE - 6 && across < o.width + 6;
  });
  // Beside a road at a sharp angle, the volumes move outward until they are clear of it.
  let along = Math.max(stop + Math.abs(out.x) * halfX + Math.abs(out.y) * halfY, 150);
  const clear = () => [-1, -0.5, 0, 0.5, 1].every((i) => [-1, 0, 1].every((j) => !onRoad({ x: place(along).x + i * halfX, y: place(along).y + j * halfY })));
  while (!clear() && Math.abs(place(along + 8).x) + halfX < WIDTH / 2 && Math.abs(place(along + 8).y) + halfY < HEIGHT / 2) along += 8;
  const at = place(along);
  const toLeft = right.x < -0.3 || (Math.abs(right.x) <= 0.3 && out.x < 0);
  // The street name, as far out as it fits in the drawing.
  const side = arm.leaving * LANE + 12;
  const anchor = right.x < -0.3 || (right.x <= 0.3 && out.x < 0) ? 'start' : 'end';
  const long = approach.street.length * 7.5;
  const nameAt = (away: number) => ({ x: out.x * away - right.x * side, y: out.y * away - right.y * side });
  const fits = ({ x, y }: Point) => Math.abs(y) < HEIGHT / 2 - 16 && Math.min(x, anchor === 'end' ? x - long : x) > 16 - WIDTH / 2 && Math.max(x, anchor === 'start' ? x + long : x) < WIDTH / 2 - 56;
  let away = 620;
  while (away > stop + 60 && !fits(nameAt(away))) away -= 8;
  const name = nameAt(away);
  return (
    <g>
      {approach.control === 'stop' && <Stop x={out.x * (stop + 2) + right.x * (width + 12)} y={out.y * (stop + 2) + right.y * (width + 12)} />}
      {approach.street && <text x={name.x} y={name.y + 4} textAnchor={anchor} fontSize="var(--text-body)" fontWeight="600" className="halo">{approach.street}</text>}
      {items.map((m, i) => (
        <g key={m.id} className="pick" onClick={() => pick(m.id)} transform={`translate(${at.x + (toLeft ? halfX : -halfX)} ${at.y - halfY + step * (i + 0.5)})`}>
          <title>{m.name}</title>
          <rect x={toLeft ? -wide : 0} y={-step / 2} width={wide} height={step} rx="4" fill={m.id === movement ? 'var(--ready-back)' : 'transparent'} />
          <path d={ARROWS[m.turn]} {...ARROW} transform={`translate(${toLeft ? -12 : 12} 0) rotate(${ANGLE[approach.direction]})`} />
          <text x={toLeft ? -28 : 28} y="4.5" textAnchor={toLeft ? 'end' : 'start'} fontSize="var(--text-note)" className="halo">{m.text}</text>
        </g>
      ))}
    </g>
  );
}
