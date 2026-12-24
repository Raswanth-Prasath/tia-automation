import { useState } from 'react';
import type { Network } from '../synchro/network.ts';
import { number } from '../study/future.ts';
import { byMovement, movementName, nodeName, type Results } from '../study/results.ts';
import { endNodes, pathsBetween, type RouteResult, routeNetworkId, show } from '../study/routing.ts';
import type { Plan } from '../study/scenarios.ts';
import type { DevelopmentEntry, RestrictionEntry, RouteEntry, Study } from '../study/study.ts';
import { type CellAt, gridKeys, gridPaste } from './grid.ts';
import { type MapView, NetworkMap } from './NetworkMap.tsx';
import { Chip, Cross, Field, Segments } from './parts.tsx';
import { Picker } from './Trips.tsx';
import type { Edit } from './useStudy.ts';

interface Props {
  study: Study;
  results: Results;
  plan: Plan;
  edit: Edit;
  picked: string | null;
  setPicked: (id: string) => void;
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

export function Distribution({ study, results, plan, edit, picked, setPicked }: Props) {
  const [kind, setKind] = useState<'in' | 'out'>('in');
  const development = study.developments.find((d) => d.id === picked) ?? study.developments[0];
  const network = plan.routes?.network;
  if (!development || !network) {
    return (
      <main className="screen"><div className="content">
        <h1>Trip distribution</h1>
        <span className="notice">{network ? 'Add a development on Trip generation.' : 'Add the Existing Synchro network on Setup.'}</span>
        {network && <Restrictions study={study} plan={plan} edit={edit} network={network} />}
      </div></main>
    );
  }
  const routing = plan.routing.find((r) => r.development.id === development.id);
  const change = (value: Partial<DevelopmentEntry>, key?: string) =>
    edit((s) => ({ ...s, developments: s.developments.map((d) => (d.id === development.id ? { ...d, ...value } : d)) }), key && `${development.id} ${key}`);
  const ends = endNodes(network);
  const name = (node: number | undefined) => (node === undefined ? 'Outside the network' : ends.find((e) => e.node === node)?.name ?? `Node ${node}`);
  const routes = routing?.routes.filter((r) => r.kind === kind) ?? [];
  const byHand = development.routing === 'routes';
  const setMode = (mode: DevelopmentEntry['routing']) => change({
    routing: mode,
    // Drawing starts from the routes that the percentages gave.
    ...(mode === 'routes' && development.routes.length === 0 && routing
      ? { routes: routing.routes.map((r): RouteEntry => ({ id: crypto.randomUUID(), kind: r.kind, nodes: r.nodes, share: String(+(100 * r.share).toFixed(6)) })) } : {}),
  });
  const setRoute = (id: string, share: string) => change({ routes: development.routes.map((r) => (r.id === id ? { ...r, share } : r)) }, `share ${id}`);
  const copyReversed = () => {
    const other = kind === 'in' ? 'out' : 'in';
    change({ routes: [
      ...development.routes.filter((r) => r.kind !== other),
      ...development.routes.filter((r) => r.kind === kind).map((r): RouteEntry => {
        const back = [...r.nodes].reverse();
        return { id: crypto.randomUUID(), kind: other, share: r.share, nodes: back };
      }),
    ] });
    setKind(other);
  };
  const total = (k: 'in' | 'out') => 100 * (routing?.routes.filter((r) => r.kind === k).reduce((n, r) => n + r.share, 0) ?? 0);
  const tag = (percent: number) => <Chip good={Math.abs(percent - 100) < 1e-6}>{show(percent)}</Chip>;
  const hasPassBy = plan.developments.find((d) => d.entry.id === development.id)?.hasPassBy ?? false;
  const usedId = routeNetworkId(study, results) ?? '';

  return (
    <main className="screen">
      <div className="content">
        <h1>Trip distribution</h1>
        <div className="row">
          <Picker label="Development" list={study.developments.map((d) => ({ id: d.id, text: d.name.trim() || 'No name' }))} value={development.id} onPick={setPicked} />
          <Segments label="Routes" value={development.routing} onPick={setMode} options={[{ id: 'percent', text: '% by road' }, { id: 'routes', text: 'Pick on map' }]} />
          {study.networks.length > 1 && (
            <Field label="Routes on network" width={300}>
              <select value={usedId} onChange={(e) => edit((s) => ({ ...s, routeNetwork: e.target.value }))}>
                {study.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        {(routing?.errors.length ?? 0) > 0 && <ul className="problems">{routing!.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        {!byHand && <Percents key={development.id} study={study} development={development} ends={ends} change={change} />}

        <div className="row between">
          <h2>Routes</h2>
          <Segments label="Direction" value={kind} onPick={setKind} options={[{ id: 'in', text: <>Inbound {tag(total('in'))}</> }, { id: 'out', text: <>Outbound {tag(total('out'))}</> }]} />
        </div>
        <RouteMap key={`${development.id} ${kind}`} network={network} routes={routes} kind={kind} name={name}
          add={byHand ? (nodes, share) => change({ routes: [...development.routes, { id: crypto.randomUUID(), kind, nodes, share }] }) : null} />
        {routes.length > 0 && (
          <div className="scroll">
            <table>
              <thead><tr><th>From</th><th>To</th><th>Turns</th><th className="num">Share, %</th>{byHand && <th />}</tr></thead>
              <tbody>
                {routes.map((r, i) => (
                  <tr key={r.entry?.id ?? i}>
                    <th scope="row">{name(r.nodes[0])}</th>
                    <td>{r.nodes.length === 0 ? '–' : name(r.nodes.at(-1))}</td>
                    <td className="wrap">{turnsOf(network, r.nodes) || '–'}</td>
                    <td className="num">{r.entry
                      ? <input type="text" inputMode="decimal" className="short" aria-label={`Share of ${name(r.nodes[0])} to ${name(r.nodes.at(-1))}`} value={development.routes.find((x) => x.id === r.entry!.id)?.share ?? ''} onChange={(e) => setRoute(r.entry!.id, e.target.value)} />
                      : show(100 * r.share)}</td>
                    {byHand && <td><button type="button" className="icon" aria-label="Remove route" onClick={() => change({ routes: development.routes.filter((x) => x.id !== r.entry!.id) })}><Cross /></button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {byHand && routes.length > 0 && (
          <div className="row"><button type="button" onClick={copyReversed}>Copy reversed to {kind === 'in' ? 'outbound' : 'inbound'}</button></div>
        )}
        {hasPassBy && routing && (
          <>
            <div className="row middle"><h2>Pass-by trips</h2>{tag(routing.passByDirections.reduce((n, d) => n + (number(development.passBy[d] ?? '') ?? 0), 0))}</div>
            {routing.passByDirections.length === 0 ? <span className="notice">No road passes the site driveways.</span> : (
              <div className="lines">
                {routing.passByDirections.map((d) => (
                  <div key={d}>
                    <span className="grow">{DIRECTIONS[d] ?? d}</span>
                    <input type="text" inputMode="decimal" aria-label={`Pass-by ${DIRECTIONS[d] ?? d}, %`} value={development.passBy[d] ?? ''} onChange={(e) => change({ passBy: { ...development.passBy, [d]: e.target.value } }, `pass-by ${d}`)} />
                    <span>%</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        <Restrictions study={study} plan={plan} edit={edit} network={network} />
      </div>
      <aside><Assignment plan={plan} id={development.id} results={results} /></aside>
    </main>
  );
}

function Percents({ study, development, ends, change }: { study: Study; development: DevelopmentEntry; ends: ReturnType<typeof endNodes>; change: (value: Partial<DevelopmentEntry>, key?: string) => void }) {
  const others = study.developments.filter((d) => d.id !== development.id && Object.values(d.gateways).some((v) => v.trim() !== ''));
  const sum = (values: Record<string, string>) => Object.values(values).reduce((n, v) => n + (number(v) ?? 0), 0);
  const columns = ['gateways', 'driveways'] as const;
  const set = (cells: { row: number; column: number; value: string }[], key?: string) => {
    const next = { gateways: { ...development.gateways }, driveways: { ...development.driveways } };
    for (const { row, column, value } of cells) {
      const [end, at] = [ends[row], columns[column]];
      if (end && at) next[at][end.node] = value;
    }
    change(next, key);
  };
  const paste = ({ row, column }: CellAt, block: string[][]) => set(block.flatMap((line, i) => line.map((value, j) => ({ row: row + i, column: column + j, value }))));
  const copyDown = ({ row, column }: CellAt) => { const above = ends[row - 1]; if (above) set([{ row, column, value: development[columns[column]!][above.node] ?? '' }]); };
  const trips = sum(development.gateways) + (number(development.outside) ?? 0);
  const atSite = sum(development.driveways);
  return (
    <>
      <div className="row between">
        <h2>Distribution, inbound and outbound</h2>
        {others.length > 0 && (
          <select className="auto" aria-label="Copy trips by road from" value="" onChange={(e) => { const from = others.find((d) => d.id === e.target.value); if (from) change({ gateways: { ...from.gateways }, outside: from.outside }); }}>
            <option value="">Copy trips by road from</option>{others.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
      </div>
      <div className="scroll tall">
        <table onKeyDown={(e) => gridKeys(e, copyDown)} onPaste={(e) => gridPaste(e, paste)}>
          <thead><tr><th>Road end or driveway</th><th className="num">Intersection</th><th className="num">Trips by road <Chip good={Math.abs(trips - 100) < 1e-6}>{show(trips)}</Chip></th><th className="num">Site driveway <Chip good={Math.abs(atSite - 100) < 1e-6}>{show(atSite)}</Chip></th></tr></thead>
          <tbody>
            {ends.map((end, i) => (
              <tr key={end.node}>
                <th scope="row">{end.name}</th>
                <td className="num">{end.inside}</td>
                {columns.map((c, j) => (
                  <td key={c} className="num">
                    <input type="text" inputMode="decimal" className="short" data-row={i} data-column={j} aria-label={`${end.name}, ${c === 'gateways' ? 'trips by road' : 'site driveway'}, %`}
                      value={development[c][end.node] ?? ''} onFocus={(e) => e.target.select()} onChange={(e) => set([{ row: i, column: j, value: e.target.value }], `${c} ${end.node}`)} />
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row">Outside the network</th><td />
              <td className="num"><input type="text" inputMode="decimal" className="short" aria-label="Trips outside the network, %" value={development.outside} onChange={(e) => change({ outside: e.target.value }, 'outside')} /></td><td />
            </tr>
          </tbody>
        </table>
      </div>
      <span className="muted">Shortest route from each road to each site driveway. For another route, use Pick on map. Ctrl+V paste range, Ctrl+D fill down</span>
    </>
  );
}

/** The network with the routes on it. With `add`, the engineer picks the nodes of a new route. */
function RouteMap({ network, routes, kind, name, add }: {
  network: Network; routes: RouteResult[]; kind: 'in' | 'out'; name: (node: number | undefined) => string; add: ((nodes: number[], share: string) => void) | null;
}) {
  const [picks, setPicks] = useState<number[]>([]);
  const [way, setWay] = useState(0);
  const [share, setShare] = useState('');
  const paths = add && picks.length > 1 ? pathsBetween(network, picks) : [];
  const path = paths[way] ?? paths[0];
  const pick = (node: number) => { if (add && picks.at(-1) !== node) { setPicks([...picks, node]); setWay(0); } };
  const flow = new Map<string, number>();
  for (const r of routes) r.nodes.slice(1).forEach((n, i) => flow.set(`${r.nodes[i]}>${n}`, (flow.get(`${r.nodes[i]}>${n}`) ?? 0) + 100 * r.share));
  const ends = new Set(endNodes(network).map((e) => e.node));
  const atEnd = new Map<number, number>();
  for (const r of routes) for (const n of [r.nodes[0], r.nodes.at(-1)]) if (n !== undefined) atEnd.set(n, (atEnd.get(n) ?? 0) + 100 * r.share);
  const done = () => { setPicks([]); setShare(''); setWay(0); };

  const line = ({ at }: MapView, from: number, to: number, side: number) => {
    const [p, q] = [at(from), at(to)];
    if (!p || !q) return null;
    const length = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const [dx, dy] = [(-(q.y - p.y) / length) * side, ((q.x - p.x) / length) * side];
    return { x1: p.x + dx, y1: p.y + dy, x2: q.x + dx, y2: q.y + dy };
  };
  return (
    <>
      {add && (
        <div className="card pad stack">
          <strong role="status">{picks.length === 0 ? (kind === 'in' ? 'Select where the trips start' : 'Select the site driveway')
            : picks.length === 1 ? `From ${name(picks[0])}. Select the end, or a node on the way`
              : path ? `${name(path.nodes[0])} to ${name(path.nodes.at(-1))}: ${turnsOf(network, path.nodes) || 'no turns'}` : `No route from ${name(picks[0])} to ${name(picks.at(-1))}`}</strong>
          <div className="row">
            {paths.length > 1 && <Segments label="Route option" value={String(Math.min(way, paths.length - 1))} onPick={(i) => setWay(Number(i))}
              options={paths.map((p, i) => ({ id: String(i), text: `Route ${i + 1}${p.distance === null ? '' : `, ${Math.round(p.distance).toLocaleString('en-US')} ${network.units === 'metric' ? 'm' : 'ft'}`}` }))} />}
            <Field label="Share, %" width={100}><input type="text" inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} /></Field>
            <button type="button" className="primary" disabled={!path || number(share) === null} onClick={() => { add(path!.nodes, share.trim()); done(); }}>Add route</button>
            <button type="button" disabled={picks.length === 0} onClick={() => { setPicks(picks.slice(0, -1)); setWay(0); }}>Undo pick</button>
            <button type="button" disabled={number(share) === null || picks.length > 0} onClick={() => { add([], share.trim()); done(); }}>Add as outside the network</button>
          </div>
        </div>
      )}
      <NetworkMap network={network} label="Routes">
        {(view) => (
          <>
            {view.roads.map((r) => { const l = line(view, r.a, r.b, 0); return l && <line key={`${r.a} ${r.b}`} {...l} stroke="var(--road)" strokeWidth="12" strokeLinecap="round" />; })}
            {[...flow].map(([key, percent]) => {
              const [a, b] = key.split('>').map(Number) as [number, number];
              const l = line(view, a, b, flow.has(`${b}>${a}`) ? 4 : 0);
              return l && <line key={key} {...l} stroke="var(--blue)" strokeWidth={2 + percent / 12} opacity="0.75"><title>{`${a} to ${b}: ${show(percent)}`}</title></line>;
            })}
            {path && path.nodes.slice(1).map((n, i) => { const l = line(view, path.nodes[i]!, n, 4); return l && <line key={i} {...l} stroke="var(--picked)" strokeWidth="5" strokeLinecap="round" />; })}
            {network.nodes.map(({ id }) => {
              const p = view.at(id);
              if (!p) return null;
              const [isEnd, percent, on] = [ends.has(id), atEnd.get(id), picks.includes(id)];
              const small = view.room(id) < 30;
              const text = percent !== undefined ? `${name(id)}  ${show(percent)}` : isEnd && view.room(id) > 70 ? name(id) : '';
              return (
                <g key={id} transform={`translate(${p.x} ${p.y})`} className={add ? 'pick' : ''} role={add ? 'button' : undefined} tabIndex={add ? 0 : undefined}
                  aria-label={isEnd ? name(id) : `Node ${id}`} onClick={() => pick(id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id); } }}>
                  <title>{isEnd ? name(id) : `Node ${id}`}</title>
                  {isEnd
                    ? <rect x="-7" y="-7" width="14" height="14" rx="2" fill={on ? 'var(--picked)' : percent ? 'var(--blue)' : 'var(--page)'} stroke="var(--blue)" strokeWidth="2" />
                    : <circle r={small ? 7 : 13} fill={on ? 'var(--picked)' : 'var(--page)'} stroke="var(--ink)" strokeWidth="1.5" />}
                  {!isEnd && !small && <text textAnchor="middle" y="4.5" fontSize="var(--text-note)" fontWeight="600" fill={on ? 'var(--page)' : 'currentColor'}>{id}</text>}
                  {text && <text x={/west$/.test(name(id)) ? -12 : 12} textAnchor={/west$/.test(name(id)) ? 'end' : 'start'} y="4.5" fontSize="var(--text-note)" className="halo">{text}</text>}
                </g>
              );
            })}
          </>
        )}
      </NetworkMap>
    </>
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
      <h2>Blocked turns in Build</h2>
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
              <div key={r.id} className="card pad stack tight">
                <div className="row">
                  <Field label="Intersection" width={260}>
                    <select className={r.node ? '' : 'missing'} value={r.node} onChange={(e) => change(r.id, { node: e.target.value, movement: '' })}>
                      <option value="">Select</option>{nodes.map((n) => <option key={n} value={n}>{label(n)}</option>)}
                    </select>
                  </Field>
                  <Field label="Blocked turn" width={130}>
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
                  <button type="button" className="icon" aria-label="Remove blocked turn" onClick={() => edit((s) => ({ ...s, restrictions: s.restrictions.filter((x) => x.id !== r.id) }))}><Cross /></button>
                </div>
                {text && <span className="muted">New route: {text}</span>}
              </div>
            );
          })}
        </div>
      )}
      <div><button type="button" onClick={() => edit((s) => ({ ...s, restrictions: [...s.restrictions, { id: crypto.randomUUID(), node: s.restrictions.at(-1)?.node ?? '', movement: '', uturn: '', year: s.restrictions.at(-1)?.year ?? '' }] }))}>Add blocked turn</button></div>
    </>
  );
}

function Assignment({ plan, id, results }: { plan: Plan; id: string; results: Results }) {
  const [node, setNode] = useState('');
  const shares = plan.routing.find((r) => r.development.id === id)?.shares;
  const { network, matches, intersections } = plan.routes!;
  if (!shares) return <div className="side"><h2>Trip assignment by movement</h2><span className="muted">Available when routes add up to 100%</span></div>;
  const used = intersections.filter((i) => (['in', 'out', 'passBy'] as const).some((k) => Object.values(shares[k][i.id] ?? {}).some((v) => v !== 0)));
  const at = used.find((i) => i.id === node) ?? used[0];
  const rows = at ? at.movements.map((m) => ({
    name: movementName(network, Number(at.id), matches[at.id]!.legs[m.from]!, matches[at.id]!.legs[m.to]!) ?? m.id,
    values: (['in', 'out', 'passBy'] as const).map((k) => shares[k][at.id]?.[m.id] ?? 0),
  })).filter((r) => r.values.some((v) => v !== 0)).sort((a, b) => byMovement(a.name, b.name)) : [];
  return (
    <div className="side">
      <h2>Trip assignment by movement</h2>
      {at ? (
        <>
          <select aria-label="Intersection" value={at.id} onChange={(e) => setNode(e.target.value)}>
            {used.map((i) => <option key={i.id} value={i.id}>{i.id}  {nodeName(network, Number(i.id)) || nodeName(results.network, Number(i.id))}</option>)}
          </select>
          <table className="trips">
            <thead><tr><th>Movement</th><th className="num">In</th><th className="num">Out</th><th className="num">Pass-by</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.name}><th scope="row">{r.name}</th>{r.values.map((v, i) => <td key={i} className="num">{v === 0 ? '–' : show(100 * v)}</td>)}</tr>)}</tbody>
          </table>
        </>
      ) : <span className="muted">No trips at the study intersections</span>}
    </div>
  );
}
