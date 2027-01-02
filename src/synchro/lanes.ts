import type { Direction, Network, Turn } from "./network.ts";
import { findRecord, findSection, type UtdfFile } from "./utdf.ts";

export interface Lane {
  /** The turns made from this lane, left to right. */
  turns: Turn[];
  /** True for a turn lane that starts on the way to the intersection. */
  bay: boolean;
  /** Of a bay. Null when the file has none. */
  storage: number | null;
  taper: number | null;
}

/** One road into an intersection, as Synchro has it. */
export interface Approach {
  direction: Direction;
  neighbor: number;
  street: string;
  /** Left to right, as the driver sees them. */
  lanes: Lane[];
  /** Lanes going away on the same road. Null when the file doesn't say. */
  leaving: number | null;
  speed: number | null;
  control: "signal" | "stop" | "free" | "roundabout" | null;
  /** Movements without a lane of their own or a shared one. */
  noLane: string[];
  /** Values the file should have but doesn't. */
  problems: string[];
}

const ORDER = ["U", "L2", "L", "T", "T2", "R", "R2"];
const TURN: Record<string, Turn> = { U: "uturn", L: "left", T: "through", R: "right" };

/** The lanes of one intersection. Values come from the file or are null and listed in `problems`. */
export function readApproaches(file: UtdfFile, network: Network, node: number): Approach[] {
  const section = findSection(file, "Lanes");
  const value = (record: string, column: string): number | null => {
    const text = findRecord(section, record, node)?.values.get(column) ?? "";
    return /^\d+(\.\d+)?$/.test(text) ? Number(text) : null;
  };
  const type = network.nodes.find((n) => n.id === node)?.type;
  return network.legs.filter((leg) => leg.node === node).map((leg): Approach => {
    const problems: string[] = [];
    // An approach can have two turns to the same side, such as SBR and SBR2.
    const movements = network.movements
      .filter((m) => m.node === node && m.name.slice(0, 2) === leg.direction)
      .map((m) => ({ ...m, side: m.name.slice(2), turns: [TURN[m.name[2]!]!] }))
      .sort((a, b) => ORDER.indexOf(a.side) - ORDER.indexOf(b.side));
    const lanes: Lane[] = [];
    const served = new Set<string>();
    movements.forEach((m, i) => {
      if (m.lanes === null) { problems.push(`${m.name} lanes missing`); return; }
      if (m.lanes === 0) return;
      served.add(m.name);
      const bays = value("StLanes", m.name) ?? 0;
      const own = Array.from({ length: m.lanes }, (): Turn[] => [...m.turns]);
      // Shared: 1 with the turn to the left, 2 with the turn to the right, 3 with both.
      const shared = value("Shared", m.name) ?? 0;
      const left = movements.slice(0, i).findLast((x) => x.lanes === 0);
      const right = movements.slice(i + 1).find((x) => x.lanes === 0);
      if ((shared === 1 || shared === 3) && left) { own[0]!.unshift(...left.turns); served.add(left.name); }
      if ((shared === 2 || shared === 3) && right) { own.at(-1)!.push(...right.turns); served.add(right.name); }
      const storage = value("Storage", m.name);
      if (bays > 0 && !storage) problems.push(`${m.name} storage missing`);
      own.forEach((turns, k) => {
        // The bays of a left turn are its lanes nearest the median, and those of a right turn nearest the curb.
        const bay = m.turn === "right" ? k >= own.length - bays : m.turn !== "through" && k < bays;
        lanes.push({ turns: [...new Set(turns)], bay, storage: bay ? storage || null : null, taper: bay ? value("Taper", m.name) : null });
      });
    });
    const signs = movements.map((m) => value("SignControl", m.name)).filter((v) => v !== null);
    const control = type === "0" ? "signal" : type === "4" ? "roundabout" : signs[0] === 0 ? "free" : signs[0] === 1 ? "stop" : null;
    if (control === null) problems.push(`${leg.direction} control ${signs.length > 0 ? "not known" : "missing"}`);
    if (leg.speed === null) problems.push(`${leg.direction} speed missing`);
    return {
      direction: leg.direction, neighbor: leg.neighbor, street: leg.street, lanes, speed: leg.speed, control, problems,
      leaving: network.legs.find((l) => l.node === leg.neighbor && l.neighbor === node)?.lanes ?? null,
      noLane: movements.filter((m) => m.lanes === 0 && !served.has(m.name)).map((m) => m.name),
    };
  });
}
