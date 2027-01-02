import { type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Network, NetworkNode } from '../synchro/network.ts';
import { Icon } from './icons.tsx';

export interface Point {
  x: number;
  y: number;
}

/** Pixels per foot, and where the network's origin is on the screen. */
interface Camera extends Point {
  zoom: number;
}

type Placed = NetworkNode & Point;

export interface Road {
  a: number;
  b: number;
  name: string;
}

export interface MapView {
  at: (node: number) => Point | undefined;
  roads: Road[];
  /** Distance on the screen to the closest other node. */
  room: (node: number) => number;
}

const placed = (network: Network): Placed[] => network.nodes.filter((n): n is Placed => n.x !== null && n.y !== null);

export function roadsOf(network: Network): Road[] {
  const roads = new Map<string, Road>();
  for (const { node, neighbor, street } of network.legs) {
    const [a, b] = [Math.min(node, neighbor), Math.max(node, neighbor)];
    const road = roads.get(`${a} ${b}`);
    if (!road) roads.set(`${a} ${b}`, { a, b, name: street.trim() });
    else road.name ||= street.trim();
  }
  return [...roads.values()];
}

/** A map height that leaves room in the window for what is under it. */
export function useMapHeight(under: number, least: number, most: number): number {
  const [inside, setWindow] = useState(window.innerHeight);
  useEffect(() => {
    const onSize = () => setWindow(window.innerHeight);
    window.addEventListener('resize', onSize);
    return () => window.removeEventListener('resize', onSize);
  }, []);
  return Math.min(Math.max(inside - under, least), most);
}

/** The Synchro network, drawn from its node positions. Drag to move, and use the mouse wheel to zoom. */
export function NetworkMap({ network, height = 520, margin = 60, focus, label, head, children }: {
  network: Network;
  height?: number;
  /** Room for labels around the network. */
  margin?: number;
  /** Moves here when it changes. */
  focus?: number | undefined;
  label: string;
  /** The row above the map, which gets the zoom buttons. */
  head: (zoom: ReactNode) => ReactNode;
  children: (view: MapView) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [camera, setCamera] = useState<Camera | null>(null);
  const shown = useRef(focus);
  const drag = useRef<{ from: Point; camera: Camera; moved: boolean } | null>(null);
  const nodes = placed(network);
  const [xs, ys] = [nodes.map((n) => n.x), nodes.map((n) => n.y)];
  const [left, right, bottom, top] = nodes.length > 0 ? [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] : [0, 1, 0, 1];
  const fit = Math.min((width - 2 * Math.min(margin + 20, width / 3)) / Math.max(right - left, 1), (height - 2 * Math.min(margin, 0.45 * height)) / Math.max(top - bottom, 1));
  /** Close enough to see this node apart from the ones around it. */
  const near = (node: Point & { id: number }, least: number): Camera => {
    const closest = Math.min(...nodes.filter((n) => n !== node).map((n) => Math.hypot(n.x - node.x, n.y - node.y)));
    const zoom = Math.max(least, Math.min(100 / Math.max(closest, 1), fit * 8));
    return { zoom, x: width / 2 - zoom * node.x, y: height / 2 + zoom * node.y };
  };
  const all: Camera = { zoom: fit, x: width / 2 - (fit * (left + right)) / 2, y: height / 2 + (fit * (top + bottom)) / 2 };
  // Starts at the picked intersection where the others would cover it.
  const first = nodes.find((n) => n.id === focus);
  const covered = first && nodes.some((n) => n !== first && fit * Math.hypot(n.x - first.x, n.y - first.y) < 30);
  const now = camera ?? (covered ? near(first, fit) : all);
  const latest = useRef(now);
  latest.current = now;

  const zoomBy = (factor: number, on: Point = { x: width / 2, y: height / 2 }) => {
    const { zoom, x, y } = latest.current;
    const next = Math.min(Math.max(zoom * factor, fit * 0.5), Math.max(4, fit * 8));
    setCamera({ zoom: next, x: on.x - ((on.x - x) * next) / zoom, y: on.y - ((on.y - y) * next) / zoom });
  };
  const wheel = useRef(zoomBy);
  wheel.current = zoomBy;

  useEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(element);
    // React listens to the wheel passively, and then the page would scroll too.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const area = element.getBoundingClientRect();
      wheel.current(Math.exp(-Math.max(-100, Math.min(100, e.deltaY * (e.deltaMode === 1 ? 33 : 1))) / 400), { x: e.clientX - area.left, y: e.clientY - area.top });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => { observer.disconnect(); element.removeEventListener('wheel', onWheel); };
  }, []);
  useEffect(() => setCamera(null), [network]);
  useEffect(() => {
    const node = nodes.find((n) => n.id === focus);
    if (!node || shown.current === focus) { shown.current = focus; return; }
    shown.current = focus;
    setCamera(near(node, latest.current.zoom));
  }, [focus]);

  const down = (e: PointerEvent) => { drag.current = { from: { x: e.clientX, y: e.clientY }, camera: now, moved: false }; };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.buttons === 0) return;
    const [dx, dy] = [e.clientX - d.from.x, e.clientY - d.from.y];
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) { d.moved = true; e.currentTarget.setPointerCapture(e.pointerId); }
    setCamera({ ...d.camera, x: d.camera.x + dx, y: d.camera.y + dy });
  };

  const points = new Map(nodes.map((n) => [n.id, { x: now.x + now.zoom * n.x, y: now.y - now.zoom * n.y }]));
  const at = (node: number) => points.get(node);
  const room = (node: number) => {
    const p = at(node);
    return p ? Math.min(...[...points].filter(([id]) => id !== node).map(([, q]) => Math.hypot(q.x - p.x, q.y - p.y))) : 0;
  };
  const hidden = network.nodes.length - nodes.length;
  const zoom = (
    <div className="row middle" role="group" aria-label="Zoom">
      <button type="button" className="square" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>−</button>
      <button type="button" className="square" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</button>
      <button type="button" onClick={() => setCamera(all)}><Icon name="maximize" />Show all</button>
    </div>
  );
  return (
    <>
      {head(zoom)}
      <div className="map">
        <div ref={box} className="canvas" style={{ height }} onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }}
          onClickCapture={(e) => { if (drag.current?.moved) e.stopPropagation(); }}>
          <svg width={width} height={height} role="group" aria-label={label}>
            {children({ at, room, roads: roadsOf(network) })}
            <North x={width - 32} />
          </svg>
        </div>
      </div>
      {hidden > 0 && <span className="muted">{hidden} nodes have no position in Synchro and are not drawn</span>}
    </>
  );
}

export const North = ({ x }: { x: number }) => (
  <g transform={`translate(${x} 14)`} aria-label="North is up">
    <rect x="-16" y="-4" width="32" height="52" rx="4" fill="var(--page)" opacity="0.8" />
    <text x="0" y="12" textAnchor="middle" fontWeight="600">N</text>
    <path d="M0 18L9 42L0 36L-9 42Z" fill="currentColor" />
  </g>
);
