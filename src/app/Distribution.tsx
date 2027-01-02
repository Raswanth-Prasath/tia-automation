import { type ReactNode, useState } from 'react';
import type { Network } from '../synchro/network.ts';
import { percent } from '../study/future.ts';
import { byMovement, movementName, nodeName, type Results } from '../study/results.ts';
import { endNodes, pathsBetween, type RouteResult, routeNetworkId, sharesOf, show, tabOf } from '../study/routing.ts';
import type { Plan } from '../study/scenarios.ts';
import type { DevelopmentEntry, Period, RestrictionEntry, RouteEntry, Study } from '../study/study.ts';
import { type CellAt, gridKeys, gridPaste } from './grid.ts';
import { type MapView, NetworkMap, useMapHeight } from './NetworkMap.tsx';
import { Chip, Cross, Field, Segments, Title, VIEWS } from './parts.tsx';
import type { Go } from './place.ts';
import type { Edit } from './useStudy.ts';
import { Icon, type IconName } from './icons.tsx';

type Tab = 'roads' | 'passBy' | 'closed';

interface Props {
  study: Study;
  results: Results;
  plan: Plan;
  edit: Edit;
  go: Go;
  picked: string | null;
  start: Tab;
  say: (message: string) => void;
}

const DIRECTIONS: Record<string, string> = {
  NB: 'Northbound', SB: 'Southbound', EB: 'Eastbound', WB: 'Westbound', NE: 'Northeastbound', NW: 'Northwestbound', SE: 'Southeastbound', SW: 'Southwestbound',
};

/** The turns of a path in order, such as "NBL at 1; EBR at 3; through 2". */
function turnsOf(network: Network, nodes: number[]): string {
  const passed = nodes.slice(1, -1).flatMap((node, i) =>
    (network.movements.some((m) => m.node === node) ? [{ node, name: movementName(network, node, nodes[i]!, nodes[i + 2]!) ?? '?' }] : []));
  return describe(passed);
}

function describe(passed: { node: number; name: string }[]): string {
  const turns = passed.filter((p) => p.name[2] !== 'T').map((p) => `${p.name} at ${p.node}`);
  const through = passed.filter((p) => p.name[2] === 'T').map((p) => p.node);
  return [...turns, ...(through.length > 0 ? [`through ${through.join(', ')}`] : [])].join('; ');
}

type Kind = 'in' | 'out';
type View = 'map' | 'both' | 'table';

export function Distribution({ study, results, plan, edit, go, picked, start, say }: Props) {
  const [kind, setKind] = useState<Kind>('in');
  const [tab, setTab] = useState<Tab>(start);
  const [view, setView] = useState<View>('both');
  const height = useMapHeight(view === 'map' ? 280 : 540, 320, view === 'map' ? 900 : 360);
  const at = Math.max(study.developments.findIndex((d) => d.id === picked), 0);
  const development = study.developments[at];
  const network = plan.routes?.network;
  if (!development || !network) {
    return (
      <main className="screen"><div className="content">
        <Title text="Trip distribution" step="distribution" go={go} />
        <span className="notice">{network ? 'No development. Add one on Trip generation.' : 'No Synchro network. Add it on Scope.'}</span>
      </div></main>
    );
  }
  const routing = plan.routing.find((r) => r.development.id === development.id);
  const change = (value: Partial<DevelopmentEntry>, key?: string) =>
    edit((s) => ({ ...s, developments: s.developments.map((d) => (d.id === development.id ? { ...d, ...value } : d)) }), key && `${development.id} ${key}`);
  const ends = endNodes(network);
  const drives = new Set(development.routing === 'percent'
    ? Object.entries(development.driveways).filter(([, v]) => (percent(v) ?? 0) > 0).map(([n]) => Number(n))
    : development.routes.flatMap((r) => (r.nodes.length === 0 ? [] : [r.kind === 'in' ? r.nodes.at(-1)! : r.nodes[0]!])));
  const name = (node: number | undefined) => (node === undefined ? 'Outside study area' : ends.find((e) => e.node === node)?.name ?? `Node ${node}`);
  const routes = routing?.routes.filter((r) => r.kind === kind) ?? [];
  const byHand = development.routing === 'routes';
  const setMode = (mode: DevelopmentEntry['routing']) => {
    if (mode === development.routing) return;
    if (mode === 'percent') return change({ routing: mode, routesFrom: sharesOf(development) });
    // Drawing starts from the routes that the percentages give. Routes drawn before stay while the percentages are the same.
    const again = routing && routing.routes.length > 0 && development.routesFrom !== sharesOf(development);
    change({
      routing: mode,
      ...(again ? { routes: routing.routes.map((r): RouteEntry => ({ id: crypto.randomUUID(), kind: r.kind, nodes: r.nodes, share: String(+(100 * r.share).toFixed(6)) })) } : {}),
    });
    if (again && development.routes.length > 0) say('Routes made again from the percentages by road. Ctrl+Z brings the old ones back');
  };
  const copyReversed = () => {
    const other = kind === 'in' ? 'out' : 'in';
    change({ routes: [
      ...development.routes.filter((r) => r.kind !== other),
      ...development.routes.filter((r) => r.kind === kind).map((r): RouteEntry => ({ id: crypto.randomUUID(), kind: other, share: r.share, nodes: [...r.nodes].reverse() })),
    ] });
    setKind(other);
  };
  const total = (k: Kind) => 100 * (routing?.routes.filter((r) => r.kind === k).reduce((n, r) => n + r.share, 0) ?? 0);
  const next = study.developments[at + 1];
  const title = development.name.trim() || 'No name';
  const tools = (zoom: ReactNode) => (
    <div className="row middle">
      <Segments label="Direction" value={kind} onPick={setKind} options={[{ id: 'in', icon: 'log-in', text: <>Inbound {tag(total('in'))}</> }, { id: 'out', icon: 'log-out', text: <>Outbound {tag(total('out'))}</> }]} />
      <Segments label="Routes" value={development.routing} onPick={setMode} options={[{ id: 'percent', text: '% by road' }, { id: 'routes', text: 'Pick on map' }]} />
      {study.networks.length > 1 && (
        <select className="auto" aria-label="Routes on network" value={routeNetworkId(study, results) ?? ''} onChange={(e) => edit((s) => ({ ...s, routeNetwork: e.target.value }))}>
          {study.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      )}
      <span className="fill" />{zoom}
    </div>
  );
  const errors = (routing?.errors ?? []).filter((e) => tabOf(e) === tab);
  const flag = (of: Tab, text: string, icon: IconName) => {
    const n = of === 'closed' ? plan.routeErrors.filter((e) => tabOf(e) === of).length : (routing?.errors ?? []).filter((e) => tabOf(e) === of).length;
    return { id: of, icon, text: n === 0 ? text : <>{text} <span className="count" aria-label={`${n} pending`}>{n}</span></> };
  };

  return (
    <main className="screen">
      <div className="content tight">
        <Title text={`Trip distribution: ${title}`} step="distribution" go={go} next={next && { text: next.name.trim() || 'No name', go: () => go('distribution', { development: next.id }) }}>
          <Segments label="Section" value={tab} onPick={setTab} options={[flag('roads', 'Roads', 'route'), flag('passBy', 'Pass-by', 'repeat'), flag('closed', 'Closed turns', 'ban')]} />
          <Segments label="View" value={view} onPick={setView} options={VIEWS} />
        </Title>
        {view === 'table' ? tools(null) : (
          <RouteMap key={`${development.id} ${kind} ${development.routing}`} network={network} routes={routes} kind={kind} name={name} title={title} drives={drives} height={height} head={tools}
            add={byHand ? (nodes, share) => change({ routes: [...development.routes, { id: crypto.randomUUID(), kind, nodes, share }] }) : null}
            left={+(100 - total(kind)).toFixed(4)} />
        )}
        {errors.length > 0 && <ul className="problems">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        {view !== 'map' && (tab === 'roads'
          ? <Roads {...{ study, plan, development, network, ends, kind, name, change, drives }} periods={results.periods} routes={routes} copyReversed={copyReversed} say={say} />
          : tab === 'passBy' ? <PassBy plan={plan} development={development} change={change} />
            : <Restrictions study={study} plan={plan} edit={edit} network={network} />)}
      </div>
    </main>
  );
}

const tag = (percent: number) => <Chip good={Math.abs(percent - 100) < 1e-6}>{show(percent)}</Chip>;
/** The intersections on the way, such as "1 → 3". */
const way = (network: Network, nodes: number[]) => nodes.slice(1, -1).filter((n) => network.movements.some((m) => m.node === n)).join(' → ');

/** Every road as a row, with its share, its route and its trips. */
function Roads({ study, plan, development, network, ends, periods, routes, kind, name, change, copyReversed, drives, say }: {
  study: Study; plan: Plan; development: DevelopmentEntry; network: Network; ends: ReturnType<typeof endNodes>; periods: Period[]; routes: RouteResult[]; kind: Kind;
  name: (node: number | undefined) => string; change: (value: Partial<DevelopmentEntry>, key?: string) => void; copyReversed: () => void; drives: Set<number>; say: (message: string) => void;
}) {
  const byHand = development.routing === 'routes';
  const landUses = plan.developments.find((d) => d.entry.id === development.id)?.landUses ?? [];
  /** New trips of every phase. Null while one is missing. */
  const trips = (p: Period, k: Kind) => (landUses.some((u) => !u.reduced[p.id]) ? null : landUses.reduce((n, u) => n + u.reduced[p.id]!.newTrips[k], 0));
  const cells = (share: number, only?: Kind) => periods.flatMap((p) => (['in', 'out'] as const).filter((k) => !only || k === only).map((k) => {
    const all = trips(p, k);
    return <td key={`${p.id} ${k}`} className="num">{all === null ? '–' : Math.round(all * share)}</td>;
  }));
  const others = study.developments.filter((d) => d.id !== development.id && Object.values(d.gateways).some((v) => v.trim() !== ''));
  const sum = (values: Record<string, string>) => Object.values(values).reduce((n, v) => n + (percent(v) ?? 0), 0);
  const columns = ['gateways', 'driveways'] as const;
  const set = (list: { row: number; column: number; value: string }[], key?: string) => {
    const next = { gateways: { ...development.gateways }, driveways: { ...development.driveways } };
    for (const { row, column, value } of list) {
      const [end, at] = [ends[row], columns[column]];
      if (end && at) next[at][end.node] = value;
    }
    change(next, key);
  };
  const paste = ({ row, column }: CellAt, block: string[][]) => {
    const cells = block.flatMap((line, i) => line.map((value, j) => ({ row: row + i, column: column + j, value })));
    const outside = cells.filter((c) => c.value !== '' && (!ends[c.row] || !columns[c.column])).length;
    set(cells);
    if (outside > 0) say(`${outside} ${outside === 1 ? 'value' : 'values'} outside the table, not pasted`);
  };
  const copyDown = ({ row, column }: CellAt) => { const above = ends[row - 1]; if (above) set([{ row, column, value: development[columns[column]!][above.node] ?? '' }]); };
  const setRoute = (id: string, share: string) => change({ routes: development.routes.map((r) => (r.id === id ? { ...r, share } : r)) }, `share ${id}`);
  const both = !byHand;
  const head = (first: ReactNode) => (
    <thead>
      <tr>{first}{periods.map((p) => <th key={p.id} colSpan={both ? 2 : 1} className="center" scope="colgroup">{p.name}</th>)}{byHand && <th rowSpan={2} aria-label="Remove" className="last" />}</tr>
      <tr>{periods.flatMap((p) => (both ? ['In', 'Out'] : [kind === 'in' ? 'In' : 'Out']).map((t) => <th key={`${p.id} ${t}`} className="num">{t}</th>))}</tr>
    </thead>
  );
  const [open, setOpen] = useState<number | null>(null);
  const gateway = (r: RouteResult) => (r.kind === 'in' ? r.nodes[0] : r.nodes.at(-1));

  if (byHand) {
    // From what is typed, so a row stays while its share is empty.
    const drawn = development.routes.filter((r) => r.kind === kind);
    const total = drawn.reduce((n, r) => n + (percent(r.share) ?? 0), 0) / 100;
    return (
      <>
        <div className="scroll">
          <table>
            {head(<><th rowSpan={2}>From</th><th rowSpan={2}>To</th><th rowSpan={2} className="num">Share, %</th><th rowSpan={2}>Route</th><th rowSpan={2}>Turns</th></>)}
            <tbody>
              {drawn.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{name(r.nodes[0])}</th>
                  <td>{r.nodes.length === 0 ? '' : name(r.nodes.at(-1))}</td>
                  <td className={percent(r.share) === null ? 'num bad' : 'num'}><input type="text" inputMode="decimal" aria-label={`Share of ${name(r.nodes[0])} to ${name(r.nodes.at(-1))}`} value={r.share} onChange={(e) => setRoute(r.id, e.target.value)} /></td>
                  <td>{way(network, r.nodes)}</td>
                  <td className="wrap">{turnsOf(network, r.nodes)}</td>
                  {cells((percent(r.share) ?? 0) / 100, kind)}
                  <td><button type="button" className="icon" aria-label="Remove route" onClick={() => change({ routes: development.routes.filter((x) => x.id !== r.id) })}><Cross /></button></td>
                </tr>
              ))}
              <tr className="sum"><th scope="row" colSpan={2}>Total</th><td className={Math.abs(total - 1) < 1e-8 ? 'num' : 'num bad'}>{show(100 * total)}</td><td /><td />{cells(total, kind)}<td /></tr>
            </tbody>
          </table>
        </div>
        {drawn.length > 0 && <div className="row"><button type="button" onClick={copyReversed}><Icon name="arrow-left-right" />Copy reversed to {kind === 'in' ? 'outbound' : 'inbound'}</button></div>}
      </>
    );
  }

  const byRoad = sum(development.gateways) + (percent(development.outside) ?? 0);
  const atSite = sum(development.driveways);
  const outside = (percent(development.outside) ?? 0) / 100;
  return (
    <>
      <div className="scroll tall">
        <table onKeyDown={(e) => gridKeys(e, copyDown)} onPaste={(e) => gridPaste(e, paste)}>
          {head(<><th rowSpan={2}>From</th><th rowSpan={2} className="num">Share, %</th><th rowSpan={2} className="num">Site driveway, %</th><th rowSpan={2}>Route</th><th rowSpan={2}>Turns</th></>)}
          <tbody>
            {ends.map((end, i) => {
              const mine = routes.filter((r) => gateway(r) === end.node);
              const share = (percent(development.gateways[end.node] ?? '') ?? 0) / 100;
              return [
                <tr key={end.node}>
                  <th scope="row">{end.name}</th>
                  {columns.map((c, j) => (
                    <td key={c} className="num">
                      <input type="text" inputMode="decimal" data-row={i} data-column={j} aria-label={`${end.name}, ${c === 'gateways' ? 'share' : 'site driveway'}, %`}
                        value={development[c][end.node] ?? ''} onFocus={(e) => e.target.select()} onChange={(e) => set([{ row: i, column: j, value: e.target.value }], `${c} ${end.node}`)} />
                    </td>
                  ))}
                  <td>{drives.has(end.node) ? <span className="muted">Site driveway</span>
                    : mine.length > 1 ? <button type="button" className="link flush" aria-expanded={open === end.node} onClick={() => setOpen(open === end.node ? null : end.node)}>{mine.length} routes</button>
                      : mine.map((r) => way(network, r.nodes))}</td>
                  <td className="wrap">{mine.length > 1 ? '' : mine.map((r) => turnsOf(network, r.nodes))}</td>
                  {drives.has(end.node) ? periods.flatMap((p) => [<td key={`${p.id} a`} />, <td key={`${p.id} b`} />]) : cells(share)}
                </tr>,
                ...(open === end.node ? mine : []).map((r, k) => (
                  <tr key={`${end.node} ${k}`} className="on">
                    <td>{name(r.kind === 'in' ? r.nodes.at(-1) : r.nodes[0])}</td>
                    <td className="num">{show(100 * r.share)}</td><td />
                    <td className="wrap">{way(network, r.nodes)}</td><td className="wrap">{turnsOf(network, r.nodes)}</td>
                    <td colSpan={2 * periods.length} />
                  </tr>
                )),
              ];
            })}
            <tr>
              <th scope="row">Outside study area</th>
              <td className="num"><input type="text" inputMode="decimal" aria-label="Trips outside the study area, %" value={development.outside} onChange={(e) => change({ outside: e.target.value }, 'outside')} /></td>
              <td /><td /><td />{cells(outside)}
            </tr>
          </tbody>
          <tfoot>
            <tr className="sum"><th scope="row">Total</th><td className={Math.abs(byRoad - 100) < 1e-6 ? 'num' : 'num bad'}>{show(byRoad)}</td><td className={Math.abs(atSite - 100) < 1e-6 ? 'num' : 'num bad'}>{show(atSite)}</td><td /><td />{cells(byRoad / 100)}</tr>
          </tfoot>
        </table>
      </div>
      {atSite === 0 && <span className="notice">Site driveway not in the list? Add it in Synchro, then load the file on Setup.</span>}
      <div className="row middle">
        {others.length > 0 && (
          <select className="auto" aria-label="Copy shares from" value="" onChange={(e) => { const from = others.find((d) => d.id === e.target.value); if (from) change({ gateways: { ...from.gateways }, outside: from.outside }); }}>
            <option value="">Copy shares from</option>{others.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
        <span className="muted">Shortest route. For another one, use Pick on map. Ctrl+V paste range, Ctrl+D fill down</span>
      </div>
    </>
  );
}

function PassBy({ plan, development, change }: { plan: Plan; development: DevelopmentEntry; change: (value: Partial<DevelopmentEntry>, key?: string) => void }) {
  const routing = plan.routing.find((r) => r.development.id === development.id);
  const hasPassBy = plan.developments.find((d) => d.entry.id === development.id)?.hasPassBy ?? false;
  if (!hasPassBy) return <span>No pass-by trips</span>;
  if (!routing || routing.passByDirections.length === 0) return <span className="notice">No road passes the site driveways.</span>;
  const total = routing.passByDirections.reduce((n, d) => n + (percent(development.passBy[d] ?? '') ?? 0), 0);
  return (
    <div className="scroll">
      <table className="narrow">
        <thead><tr><th>Direction of travel</th><th className="num">Share, %</th></tr></thead>
        <tbody>
          {routing.passByDirections.map((d) => (
            <tr key={d}>
              <th scope="row">{DIRECTIONS[d] ?? d}</th>
              <td className="num"><input type="text" inputMode="decimal" aria-label={`Pass-by ${DIRECTIONS[d] ?? d}, %`} value={development.passBy[d] ?? ''} onChange={(e) => change({ passBy: { ...development.passBy, [d]: e.target.value } }, `pass-by ${d}`)} /></td>
            </tr>
          ))}
          <tr className="sum"><th scope="row">Total</th><td className={Math.abs(total - 100) < 1e-6 ? 'num' : 'num bad'}>{show(total)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

/** A long name on two lines. */
function halves(text: string): string[] {
  const spaces = [...text.matchAll(/ /g)].map((m) => m.index);
  if (text.length < 14 || spaces.length === 0) return [text];
  const cut = spaces.reduce((a, b) => (Math.abs(b - text.length / 2) < Math.abs(a - text.length / 2) ? b : a));
  return [text.slice(0, cut), text.slice(cut + 1)];
}

/** The network with the routes on it. With `add`, the engineer picks the nodes of a new route. */
function RouteMap({ network, routes, kind, name, title, drives, height, head, add, left }: {
  network: Network; routes: RouteResult[]; kind: Kind; name: (node: number | undefined) => string; title: string; drives: Set<number>; height: number;
  head: (zoom: ReactNode) => ReactNode; add: ((nodes: number[], share: string) => void) | null;
  /** Percent without a route yet. */
  left: number;
}) {
  const [picks, setPicks] = useState<number[]>([]);
  const [option, setOption] = useState(0);
  const [share, setShare] = useState('');
  const paths = add && picks.length > 1 ? pathsBetween(network, picks) : [];
  const path = paths[option] ?? paths[0];
  const pick = (node: number) => { if (add && picks.at(-1) !== node) { setPicks([...picks, node]); setOption(0); } };
  const flow = new Map<string, number>();
  for (const r of routes) r.nodes.slice(1).forEach((n, i) => flow.set(`${r.nodes[i]}>${n}`, (flow.get(`${r.nodes[i]}>${n}`) ?? 0) + 100 * r.share));
  const ends = new Set(endNodes(network).map((e) => e.node));
  const atEnd = new Map<number, number>();
  for (const r of routes) for (const n of [r.nodes[0], r.nodes.at(-1)]) if (n !== undefined) atEnd.set(n, (atEnd.get(n) ?? 0) + 100 * r.share);
  const done = () => { setPicks([]); setShare(''); setOption(0); };

  const line = ({ at }: MapView, from: number, to: number, side: number) => {
    const [p, q] = [at(from), at(to)];
    if (!p || !q) return null;
    const length = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const [dx, dy] = [(-(q.y - p.y) / length) * side, ((q.x - p.x) / length) * side];
    return { x1: p.x + dx, y1: p.y + dy, x2: q.x + dx, y2: q.y + dy };
  };
  const picker = add && (
    <div className="row middle">
      <strong role="status">{picks.length === 0 ? (kind === 'in' ? 'Select origin' : 'Select site driveway')
        : picks.length === 1 ? `${name(picks[0])}: select the end, or a node on the way`
          : path ? [name(path.nodes[0]), way(network, path.nodes), name(path.nodes.at(-1))].filter(Boolean).join(' → ') : `No route from ${name(picks[0])} to ${name(picks.at(-1))}`}</strong>
      {path && <span className="muted">Turns: {turnsOf(network, path.nodes) || 'none'}</span>}
      <span className="fill" />
      {paths.length > 1 && <Segments label="Route option" value={String(Math.min(option, paths.length - 1))} onPick={(i) => setOption(Number(i))}
        options={paths.map((p, i) => ({ id: String(i), text: `Route ${i + 1}${p.distance === null ? '' : `, ${Math.round(p.distance).toLocaleString('en-US')} ${network.units === 'metric' ? 'm' : 'ft'}`}` }))} />}
      <label className="check">Share, %<input type="text" inputMode="decimal" className="short" value={share} onChange={(e) => setShare(e.target.value)} /></label>
      {left > 0 && <button type="button" onClick={() => setShare(String(left))}><Icon name="equal" />Use remaining {show(left)}</button>}
      <button type="button" disabled={picks.length === 0} onClick={() => { setPicks(picks.slice(0, -1)); setOption(0); }}><Icon name="undo-2" />Undo pick</button>
      <button type="button" disabled={percent(share) === null || picks.length > 0} onClick={() => { add([], share.trim()); done(); }}><Icon name="plus" />Add as outside</button>
      <button type="button" className="primary" disabled={!path || percent(share) === null} onClick={() => { add(path!.nodes, share.trim()); done(); }}><Icon name="plus" />Add route</button>
    </div>
  );
  // A small arrow in the middle of a road, in the direction of the cars.
  const chevron = (l: { x1: number; y1: number; x2: number; y2: number }) => (Math.hypot(l.x2 - l.x1, l.y2 - l.y1) < 60 ? null : (
    <path d="M-4 -6L4 0L-4 6" fill="none" stroke="var(--page)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
      transform={`translate(${(l.x1 + l.x2) / 2} ${(l.y1 + l.y2) / 2}) rotate(${(Math.atan2(l.y2 - l.y1, l.x2 - l.x1) * 180) / Math.PI})`} />
  ));
  const box = (id: number) => {
    const [percent, site] = [atEnd.get(id), drives.has(id)];
    const label = site ? title : name(id);
    const lines = site && (percent === undefined || drives.size === 1) ? halves(label) : percent === undefined ? [label] : [label, show(percent)];
    return { lines, width: 7.2 * Math.max(...lines.map((l) => l.length), 6) + 16 };
  };
  /** The road ends with a name on the map. Where names would overlap, the site and the largest shares get theirs. */
  const boxes = (view: MapView): Set<number> => {
    const rank = (id: number) => (picks.includes(id) ? 2000 : 0) + (drives.has(id) ? 1000 : 0) + (atEnd.get(id) ?? 0);
    const kept: { id: number; x: number; y: number; width: number }[] = [];
    for (const id of [...ends].sort((a, b) => rank(b) - rank(a))) {
      const p = view.at(id);
      if (!p || (rank(id) === 0 && view.room(id) <= 90)) continue;
      const { width } = box(id);
      if (kept.every((k) => Math.abs(k.x - p.x) >= (k.width + width) / 2 + 4 || Math.abs(k.y - p.y) >= 40)) kept.push({ id, x: p.x, y: p.y, width });
    }
    return new Set(kept.map((k) => k.id));
  };
  return (
    <NetworkMap network={network} label="Routes" height={height} margin={56} head={(zoom) => <>{head(zoom)}{picker}</>}>
      {(view) => {
        const named = boxes(view);
        return <>
          {view.roads.map((r) => { const l = line(view, r.a, r.b, 0); return l && <line key={`${r.a} ${r.b}`} {...l} stroke="var(--road)" strokeWidth="18" strokeLinecap="round" />; })}
          {[...flow].map(([key, percent]) => {
            const [a, b] = key.split('>').map(Number) as [number, number];
            const l = line(view, a, b, flow.has(`${b}>${a}`) ? 5 : 0);
            return l && <g key={key}><title>{`${a} to ${b}: ${show(percent)}`}</title><line {...l} stroke="var(--blue)" strokeWidth={4 + percent / 9} opacity="0.75" />{chevron(l)}</g>;
          })}
          {path && path.nodes.slice(1).map((n, i) => { const l = line(view, path.nodes[i]!, n, 0); return l && <g key={i}><line {...l} stroke="var(--picked)" strokeWidth="8" strokeLinecap="round" />{chevron(l)}</g>; })}
          {[...network.nodes].sort((a, b) => Number(named.has(a.id)) - Number(named.has(b.id))).map(({ id }) => {
            const p = view.at(id);
            if (!p) return null;
            const [isEnd, percent, on, site] = [ends.has(id), atEnd.get(id), picks.includes(id), drives.has(id)];
            const small = view.room(id) < 30;
            const boxed = named.has(id);
            const { lines, width } = box(id);
            const [back, front] = on ? ['var(--picked)', 'var(--page)'] : site ? ['var(--blue)', 'var(--page)'] : ['var(--page)', 'currentColor'];
            return (
              <g key={id} transform={`translate(${p.x} ${p.y})`} className={add ? 'pick' : ''} role={add ? 'button' : undefined} tabIndex={add ? 0 : undefined}
                aria-label={isEnd ? name(id) : `Node ${id}`} onClick={() => pick(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id); } }}>
                <title>{isEnd ? name(id) : `Node ${id}`}</title>
                {boxed ? (
                  <>
                    <rect x={-width / 2} y="-18" width={width} height="36" rx="4" fill={back} stroke={on ? 'var(--picked)' : percent || site ? 'var(--blue)' : 'var(--box-line)'} strokeWidth="2" strokeDasharray={percent || site || on ? undefined : '5 4'} />
                    <g textAnchor="middle" fontSize="var(--text-note)" fill={front}>
                      {lines.map((l, i) => <text key={i} y={lines.length === 1 ? 4.5 : i === 0 ? -3 : 12} fontWeight={i === 0 || !l.endsWith('%') ? 600 : 400}>{l}</text>)}
                    </g>
                  </>
                ) : isEnd ? <rect x="-6" y="-6" width="12" height="12" rx="2" fill={back} stroke="var(--box-line)" strokeWidth="2" />
                  : (
                    <>
                      <circle r={small ? 7 : 16} fill={on ? 'var(--picked)' : 'var(--page)'} stroke={on ? 'var(--picked)' : 'var(--box-line)'} strokeWidth="2" />
                      {!small && <text textAnchor="middle" y="4.5" fontSize="var(--text-note)" fontWeight="600" fill={on ? 'var(--page)' : 'currentColor'}>{id}</text>}
                    </>
                  )}
              </g>
            );
          })}
        </>;
      }}
    </NetworkMap>
  );
}

function Restrictions({ study, plan, edit, network }: { study: Study; plan: Plan; edit: Edit; network: Network }) {
  const nodes = plan.routes!.intersections.map((i) => Number(i.id));
  const legs = (node: string) => plan.routes!.matches[node]?.legs;
  const years = plan.area && study.futureYears.map((y) => y.year.trim()).filter(Boolean);
  const change = (id: string, value: Partial<RestrictionEntry>) => edit((s) => ({ ...s, restrictions: s.restrictions.map((r) => (r.id === id ? { ...r, ...value } : r)) }));
  const label = (n: number) => `${n}  ${nodeName(network, n)}`;
  return (
    <>
      <div className="heading"><h2>Closed turns</h2><span className="muted">Applied in Build only</span></div>
      {study.restrictions.length > 0 && (
        <div className="stack">
          {study.restrictions.map((r) => {
            const at = legs(r.node);
            const turns = at ? plan.routes!.intersections.find((i) => i.id === r.node)!.movements.filter((m) => m.turn !== 'uturn')
              .map((m) => ({ id: m.id, name: movementName(network, Number(r.node), at[m.from]!, at[m.to]!) ?? m.id })).sort((a, b) => byMovement(a.name, b.name)) : [];
            const path = plan.restrictions.find((x) => x.entry.id === r.id)?.path;
            const text = Array.isArray(path)
              ? describe(path.map(({ intersection, movement }) => {
                const [a, b] = movement.split('>') as [string, string];
                const l = legs(intersection)!;
                return { node: Number(intersection), name: movementName(network, Number(intersection), l[a]!, l[b]!) ?? movement };
              }).filter((x) => x.name[2] !== 'T'))
              : path;
            return (
              <div key={r.id} className="card pad">
                <div className="row">
                  <Field label="Intersection" width={260}>
                    <select className={r.node ? '' : 'missing'} value={r.node} onChange={(e) => change(r.id, { node: e.target.value, movement: '' })}>
                      <option value="">Select</option>{nodes.map((n) => <option key={n} value={n}>{label(n)}</option>)}
                    </select>
                  </Field>
                  <Field label="Closed turn" width={130}>
                    <select className={r.movement ? '' : 'missing'} value={r.movement} onChange={(e) => change(r.id, { movement: e.target.value })}>
                      <option value="">Select</option>{turns.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </Field>
                  <Field label="U-turn at" width={260}>
                    <select className={r.uturn ? '' : 'missing'} value={r.uturn} onChange={(e) => change(r.id, { uturn: e.target.value })}>
                      <option value="">Select</option>{nodes.filter((n) => String(n) !== r.node).map((n) => <option key={n} value={n}>{label(n)}</option>)}
                    </select>
                  </Field>
                  <Field label="From year" width={130}>
                    <select value={r.year} onChange={(e) => change(r.id, { year: e.target.value })}>
                      <option value="">All</option>{[...new Set([...years, ...(r.year ? [r.year] : [])])].map((y) => <option key={y}>{y}</option>)}
                    </select>
                  </Field>
                  <button type="button" className="icon" aria-label="Remove closed turn" onClick={() => edit((s) => ({ ...s, restrictions: s.restrictions.filter((x) => x.id !== r.id) }))}><Cross /></button>
                </div>
                {text && <span className="muted">New route: {text}</span>}
              </div>
            );
          })}
        </div>
      )}
      <div><button type="button" onClick={() => edit((s) => ({ ...s, restrictions: [...s.restrictions, { id: crypto.randomUUID(), node: s.restrictions.at(-1)?.node ?? '', movement: '', uturn: '', year: s.restrictions.at(-1)?.year ?? '' }] }))}><Icon name="plus" />Add closed turn</button></div>
    </>
  );
}
