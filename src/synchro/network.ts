import { findRecord, findSection, type Problem, type UtdfFile, type UtdfRecord } from "./utdf.ts";

/** Direction of travel toward the intersection, as Synchro names it. */
export type Direction = "NB" | "SB" | "EB" | "WB" | "NE" | "NW" | "SE" | "SW";

export type Turn = "left" | "through" | "right" | "uturn";

export interface NetworkNode {
  id: number;
  /** TYPE as Synchro wrote it. */
  type: string;
  x: number | null;
  y: number | null;
  description: string;
}

/** A road coming into a node. Null means the file has no readable value. */
export interface NetworkLeg {
  node: number;
  direction: Direction;
  /** The node at the other end of the road. */
  neighbor: number;
  /** Blank when the road has no name in Synchro. */
  street: string;
  lanes: number | null;
  speed: number | null;
  distance: number | null;
}

export interface NetworkMovement {
  node: number;
  /** Synchro's name in this network, such as NBL or SWT. */
  name: string;
  /** The turn in Synchro's name. Use `from` and `to` to say which movement it is. */
  turn: Turn;
  /** Neighbor the movement comes from (Up Node). */
  from: number;
  /** Neighbor the movement goes to (Dest Node). */
  to: number;
  lanes: number | null;
  volume: number | null;
}

export interface Network {
  /** Units of the speeds and distances. Null when the file does not say. */
  units: "feet and mph" | "metric" | null;
  nodes: NetworkNode[];
  legs: NetworkLeg[];
  movements: NetworkMovement[];
  /** Problems with the network, after those found while reading the file. */
  problems: Problem[];
}

const DIRECTION = /^(NB|SB|EB|WB|NE|NW|SE|SW)$/;
// Synchro adds a 2, as in SBR2, when an approach has two turns to the same side.
const MOVEMENT = /^(?:NB|SB|EB|WB|NE|NW|SE|SW)([LTRU])2?$/;
const TURNS: Record<string, Turn> = { L: "left", T: "through", R: "right", U: "uturn" };

/** The nodes, roads and movements in a file. Values come from the file or are null and listed in `problems`. */
export function readNetwork(file: UtdfFile): Network {
  const problems = [...file.problems];
  for (const name of ["Network", "Nodes", "Links", "Lanes"]) {
    if (!findSection(file, name)) problems.push({ line: file.lines.length, message: `The file has no [${name}] section` });
  }
  const units = readUnits(file, problems);
  const nodes = readNodes(file, problems);
  const nodeIds = new Set(nodes.map((node) => node.id));
  const legs = readLegs(file, nodeIds, problems);
  const movements = readMovements(file, nodeIds, legs, problems);
  return { units, nodes, legs, movements, problems };
}

/** Synchro's movement from one neighbor to another. The same turn can have another name in another network. */
export function findMovement(
  network: Network,
  node: number,
  from: number,
  to: number,
): NetworkMovement | undefined {
  return network.movements.find((m) => m.node === node && m.from === from && m.to === to);
}

function readUnits(file: UtdfFile, problems: Problem[]): Network["units"] {
  const section = findSection(file, "Network");
  if (!section) return null;
  const version = findRecord(section, "UTDFVERSION");
  if (version?.values.get("DATA") !== "8") {
    problems.push({
      line: version?.line ?? section.line,
      message: `UTDF version is "${version?.values.get("DATA") ?? ""}". This reader was only checked with version 8`,
    });
  }
  const metric = findRecord(section, "Metric");
  const value = metric?.values.get("DATA");
  if (value === "0") return "feet and mph";
  if (value === "1") return "metric";
  problems.push({ line: metric?.line ?? section.line, message: "The file does not say if its units are feet or metric" });
  return null;
}

function readNodes(file: UtdfFile, problems: Problem[]): NetworkNode[] {
  return byNode(file, "Nodes").map(([id, records]) => {
    const record = records[0];
    const at = `node ${id}`;
    const type = record?.values.get("TYPE") ?? "";
    if (type === "") problems.push({ line: record?.line ?? 0, message: `TYPE is missing at ${at}` });
    return {
      id,
      type,
      x: readNumber(record, "X", `X at ${at}`, problems),
      y: readNumber(record, "Y", `Y at ${at}`, problems),
      description: record?.values.get("DESCRIPTION") ?? "",
    };
  });
}

function readLegs(file: UtdfFile, nodeIds: Set<number>, problems: Problem[]): NetworkLeg[] {
  const section = findSection(file, "Links");
  const legs: NetworkLeg[] = [];
  const upIdLines = new Map<number, number>();
  for (const [node, records] of byNode(file, "Links")) {
    const line = records[0]?.line ?? 0;
    if (!nodeIds.has(node)) problems.push({ line, message: `Node ${node} is in [Links] but not in [Nodes]` });
    const upId = findRecord(section, "Up ID", node);
    if (!upId) {
      problems.push({ line, message: `Node ${node} has no Up ID row in [Links], so its roads were not read` });
      continue;
    }
    for (const [column, value] of upId.values) {
      if (!DIRECTION.test(column)) {
        if (value !== "") problems.push({ line: upId.line, message: `Column ${column} in [Links] is not a direction this reader knows` });
        continue;
      }
      if (value === "") {
        reportStray(records, column, `${column} at node ${node}`, "Up ID", problems);
        continue;
      }
      const at = `${column} at node ${node}`;
      const neighbor = readNodeId(upId, column, `Up ID for ${at}`, nodeIds, problems);
      if (neighbor === null) continue;
      const number = (name: string) =>
        readNumber(findRecord(section, name, node), column, `${name} for ${at}`, problems, upId.line);
      legs.push({
        node,
        direction: column as Direction,
        neighbor,
        street: findRecord(section, "Name", node)?.values.get(column) ?? "",
        lanes: number("Lanes"),
        speed: number("Speed"),
        distance: number("Distance"),
      });
      upIdLines.set(node, upId.line);
    }
  }
  // Synchro lists a road at both ends, with 0 lanes at the closed end of a one-way road.
  for (const { node, neighbor, direction } of legs) {
    if (legs.some((leg) => leg.node === neighbor && leg.neighbor === node)) continue;
    problems.push({
      line: upIdLines.get(node) ?? 0,
      message: `${direction} at node ${node} comes from node ${neighbor}, but node ${neighbor} has no road from node ${node}`,
    });
  }
  return legs;
}

function readMovements(
  file: UtdfFile,
  nodeIds: Set<number>,
  legs: NetworkLeg[],
  problems: Problem[],
): NetworkMovement[] {
  const section = findSection(file, "Lanes");
  const movements: NetworkMovement[] = [];
  for (const [node, records] of byNode(file, "Lanes")) {
    const line = records[0]?.line ?? 0;
    if (!nodeIds.has(node)) problems.push({ line, message: `Node ${node} is in [Lanes] but not in [Nodes]` });
    const upNode = findRecord(section, "Up Node", node);
    const destNode = findRecord(section, "Dest Node", node);
    if (!upNode || !destNode) {
      problems.push({ line, message: `Node ${node} has no ${upNode ? "Dest Node" : "Up Node"} row, so its movements were not read` });
      continue;
    }
    const seen = new Map<string, string>();
    for (const [column, value] of upNode.values) {
      const at = `${column} at node ${node}`;
      const turn = TURNS[MOVEMENT.exec(column)?.[1] ?? ""];
      if (!turn) {
        // PED and HOLD are not movements, so they have no Up Node.
        if (value !== "") problems.push({ line: upNode.line, message: `Column ${column} in [Lanes] is not a movement this reader knows` });
        continue;
      }
      if (value === "") {
        reportStray(records, column, at, "Up Node", problems);
        continue;
      }
      const from = readNodeId(upNode, column, `Up Node for ${at}`, nodeIds, problems);
      const to = readNodeId(destNode, column, `Dest Node for ${at}`, nodeIds, problems);
      if (from === null || to === null) continue;

      const leg = legs.find((l) => l.node === node && l.direction === column.slice(0, 2));
      if (leg?.neighbor !== from) {
        problems.push({
          line: upNode.line,
          message: `${at} comes from node ${from} in [Lanes] but ${leg ? `node ${leg.neighbor}` : "no road"} in [Links]`,
        });
      }
      const other = seen.get(`${from}>${to}`);
      if (other) problems.push({ line: destNode.line, message: `${other} and ${at} both go from node ${from} to node ${to}` });
      seen.set(`${from}>${to}`, column);

      const number = (name: string) =>
        readNumber(findRecord(section, name, node), column, `${name} for ${at}`, problems, upNode.line);
      movements.push({ node, name: column, turn, from, to, lanes: number("Lanes"), volume: number("Volume") });
    }
  }
  return movements;
}

/** The rows of a section, grouped by node in file order. */
function byNode(file: UtdfFile, sectionName: string): [number, UtdfRecord[]][] {
  const groups = new Map<number, UtdfRecord[]>();
  for (const record of findSection(file, sectionName)?.records ?? []) {
    if (record.node === null) continue;
    const group = groups.get(record.node);
    if (group) group.push(record);
    else groups.set(record.node, [record]);
  }
  return [...groups];
}

/** Values in a column with no road or movement usually mean the row has slipped sideways. */
function reportStray(records: UtdfRecord[], column: string, at: string, missing: string, problems: Problem[]): void {
  const stray = records.find((record) => (record.values.get(column) ?? "") !== "");
  if (stray) problems.push({ line: stray.line, message: `${stray.name} has a value for ${at}, which has no ${missing}` });
}

function readNodeId(
  record: UtdfRecord,
  column: string,
  what: string,
  nodeIds: Set<number>,
  problems: Problem[],
): number | null {
  const id = readNumber(record, column, what, problems);
  if (id === null || nodeIds.has(id)) return id;
  problems.push({ line: record.line, message: `${what} is ${id}, which is not in [Nodes]` });
  return null;
}

function readNumber(
  record: UtdfRecord | undefined,
  column: string,
  what: string,
  problems: Problem[],
  fallbackLine = 0,
): number | null {
  const value = record?.values.get(column) ?? "";
  if (/^-?(\d+\.?\d*|\.\d+)$/.test(value)) return Number(value);
  problems.push({
    line: record?.line ?? fallbackLine,
    message: value === "" ? `${what} is missing` : `${what} is "${value}", which is not a number`,
  });
  return null;
}
