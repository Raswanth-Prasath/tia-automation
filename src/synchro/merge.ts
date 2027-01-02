import type { MovementFactors } from "../counts/factors.ts";
import type { Movement } from "../model/movement.ts";
import type { Volumes } from "../volumes/volumes.ts";
import { findMovement, type Network, type NetworkMovement, readNetwork } from "./network.ts";
import { findRecord, findSection, sameName, type UtdfFile, type UtdfLine, type UtdfSection, writeUtdf } from "./utdf.ts";

/** The [Lanes] rows a merge file can hold, in the order Synchro writes them. */
export const MERGE_RECORDS = ["Volume", "Peds", "PHF", "HeavyVehicles"] as const;
export type MergeRecord = (typeof MERGE_RECORDS)[number];

export interface MergeIntersection {
  id: string;
  movements: Movement[];
  /** Whether the engineer has checked this period's count. "none" is an intersection without a count. */
  count: "checked" | "not checked" | "none";
}

/** Where a study intersection is in one network. */
export interface NodeMatch {
  node: number;
  /** The neighboring node on each leg, by leg id. */
  legs: Record<string, number>;
}

export interface MergeInput {
  /** Name of the Synchro scenario to merge into. It goes in the file name. */
  scenario: string;
  /** Short code of the period, such as AM. */
  period: string;
  /** The Synchro network of this scenario's year or alternative. */
  network: UtdfFile;
  intersections: MergeIntersection[];
  /** By intersection id. */
  matches: Record<string, NodeMatch>;
  /** This scenario's volumes in this period. */
  volumes: Volumes;
  /** The part of `volumes` that comes from counts, after growth and the same rounding. Rerouted and development trips are not in it. */
  countedVolumes: Volumes;
  /** PHF, truck % and pedestrians by intersection id. An intersection without a count has none. */
  factors: Record<string, MovementFactors[]>;
  records: readonly MergeRecord[];
}

/** One number in the file, and the study movements it comes from. */
export interface MergeValue {
  intersection: string;
  node: number;
  /** Synchro's name, such as NBL. */
  movement: string;
  record: MergeRecord;
  value: number;
  from: string[];
}

export interface MovedUturn {
  intersection: string;
  node: number;
  /** The U-turn in the study. */
  uturn: string;
  volume: number;
  /** Synchro's name of the through movement that it was added to. */
  to: string;
}

/** Vehicles on a road that Synchro has with 0 lanes in their direction. The merge can open it. */
export interface ClosedLanes {
  node: number;
  /** Synchro's name of the movement. */
  movement: string;
  volume: number;
  /** Where the 0 lanes are: on the way to the intersection, or away from it. */
  side: 'arriving' | 'leaving';
  /** The node at the other end of the closed road. */
  neighbor: number;
}

export interface MergeFile {
  fileName: string;
  /** Null when there are problems. A file is never written in part. */
  bytes: Uint8Array | null;
  problems: string[];
  values: MergeValue[];
  /** Movements with no PHF, truck % or pedestrians. They keep the value in the network file. */
  kept: { node: number; record: MergeRecord; movements: string[] }[];
  /** Counted U-turns that were added to the through movement, because the approach has no left turn lane. */
  movedUturns: MovedUturn[];
  /** The file is still written, but the engineer should know. */
  closedLanes: ClosedLanes[];
  /** Intersections in the network that the study has no volumes for. Synchro keeps what it has there. */
  nodesLeftOut: number[];
}

/** Writes every file of a study. Two files with the same name are both stopped. */
export function writeMergeFiles(inputs: MergeInput[]): MergeFile[] {
  const files = inputs.map(writeMergeFile);
  // Windows sees "a.csv" and "A.csv" as the same file.
  const key = (file: MergeFile) => file.fileName.toLowerCase();
  return files.map((file) =>
    files.filter((other) => key(other) === key(file)).length === 1
      ? file
      : { ...file, bytes: null, problems: [...file.problems, `More than one file would be named ${file.fileName}`] },
  );
}

/** Step 15. Writes one scenario and period as a file for Synchro's Merge. */
export function writeMergeFile(input: MergeInput): MergeFile {
  const problems: string[] = [];
  const network = readNetwork(input.network);
  if (input.scenario.trim() === "" || input.period.trim() === "") problems.push("The scenario or the period has no name");
  if (input.records.length === 0) problems.push("No records are chosen");

  const values: MergeValue[] = [];
  const kept: MergeFile["kept"] = [];
  const movedUturns: MovedUturn[] = [];
  const written = new Map<number, string>();
  for (const id of Object.keys(input.volumes)) {
    if (!input.intersections.some((i) => i.id === id)) problems.push(`${id} has volumes but is not in the study`);
  }
  for (const intersection of input.intersections) {
    const { id } = intersection;
    const match = input.matches[id];
    const volumes = input.volumes[id] ?? {};
    if (!match) {
      // An intersection that opens later is not in an earlier network, which is fine while it has no traffic.
      if (Object.values(volumes).some((v) => v !== 0)) problems.push(`${id} has volumes but no node in this network`);
      continue;
    }
    const other = written.get(match.node);
    if (other !== undefined) {
      problems.push(`${other} and ${id} are both matched to node ${match.node}`);
      continue;
    }
    written.set(match.node, id);
    if (intersection.count === "not checked") problems.push(`The ${input.period} count at ${id} is not checked`);

    const counted = input.countedVolumes[id] ?? {};
    const { columns, moved } = matchMovements(network, intersection, match, volumes, counted, problems);
    movedUturns.push(...moved);
    values.push(...volumeValues(network, intersection, match, volumes, columns, problems));
    const factors = factorValues(intersection, match, input.factors[id] ?? [], columns, input.records, problems);
    values.push(...factors);
    for (const record of MERGE_RECORDS) {
      if (record === "Volume" || !input.records.includes(record)) continue;
      const movements = network.movements
        .filter((m) => m.node === match.node && !factors.some((v) => v.record === record && v.movement === m.name))
        .map((m) => m.name);
      if (movements.length > 0) kept.push({ node: match.node, record, movements });
    }
  }
  if (written.size === 0) problems.push("No intersection of the study is matched to this network");

  const chosen = values.filter((value) => input.records.includes(value.record));
  const lines = buildLines(input.network, network, chosen, problems);
  return {
    fileName: `${input.scenario} ${input.period}`.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-").trim() + ".csv",
    bytes: problems.length > 0 ? null : writeUtdf({ encoding: input.network.encoding, lines }),
    problems,
    values: chosen,
    kept,
    movedUturns,
    closedLanes: closedLanes(network, chosen),
    nodesLeftOut: [...new Set(network.movements.map((m) => m.node))].filter((node) => !written.has(node)),
  };
}

function closedLanes(network: Network, values: MergeValue[]): ClosedLanes[] {
  const lanes = (node: number, neighbor: number) => network.legs.find((l) => l.node === node && l.neighbor === neighbor)?.lanes;
  return values.filter((v) => v.record === "Volume" && v.value > 0).flatMap(({ node, movement, value: volume }) => {
    const { from, to } = network.movements.find((m) => m.node === node && m.name === movement)!;
    // A road's lanes are listed at the node they lead to.
    return [
      ...(lanes(node, from) === 0 ? [{ node, movement, volume, side: "arriving" as const, neighbor: from }] : []),
      ...(lanes(to, node) === 0 ? [{ node, movement, volume, side: "leaving" as const, neighbor: to }] : []),
    ];
  });
}

/**
 * Synchro's name for each study movement. A U-turn gets the name of the left turn from the same leg
 * if that left turn has a lane of its own. Without one, counted U-turns go to the through movement.
 * Any other U-turn, such as a rerouted trip, needs the lane.
 */
function matchMovements(
  network: Network,
  { id, movements }: MergeIntersection,
  { node, legs }: NodeMatch,
  volumes: Record<string, number>,
  counted: Record<string, number>,
  problems: string[],
): { columns: Map<string, string>; moved: MovedUturn[] } {
  const moved: MovedUturn[] = [];
  const neighbors = Object.values(legs);
  if (new Set(neighbors).size < neighbors.length) problems.push(`Two legs of ${id} are matched to the same node`);

  const find = (movement: Movement): NetworkMovement | undefined => {
    const from = legs[movement.from];
    const to = legs[movement.to];
    return from === undefined || to === undefined ? undefined : findMovement(network, node, from, to);
  };
  const columns = new Map<string, string>();
  for (const movement of movements) {
    let found: NetworkMovement | undefined;
    if (movement.turn === "uturn") {
      // The study's left turn comes first, because an approach can have two lefts in Synchro, such as EBL and EBL2.
      const studyLefts = movements.filter((m) => m.from === movement.from && m.turn === "left").map(find);
      const synchroLefts = network.movements.filter(
        (m) => m.node === node && m.from === legs[movement.from] && m.turn === "left",
      );
      const lefts = studyLefts.some((m) => m) ? studyLefts.filter((m) => m) : synchroLefts;
      const withLane = lefts.filter((m) => m?.turn === "left" && m.lanes);
      const volume = volumes[movement.id] ?? 0;
      if (volume > 0 && withLane.length > 1) {
        problems.push(`${movement.id} at ${id} is a U-turn that could join more than one left turn lane`);
        continue;
      }
      found = withLane[0] ?? lefts[0];
      if (volume > 0 && withLane.length === 0) {
        const notCounted = volume - (counted[movement.id] ?? 0);
        const throughs = movements.filter((m) => m.from === movement.from && m.turn === "through").map(find);
        const through = throughs.length === 1 ? throughs[0] : undefined;
        if (notCounted > 0 || !through) {
          const reason = notCounted > 0
            ? `${notCounted} of them were not counted, so they can't move to the through movement`
            : "there is no single through movement to add them to";
          problems.push(`${movement.id} at ${id} has U-turns (${volume}), but node ${node} has no left turn lane there in Synchro, and ${reason}`);
          continue;
        }
        found = through;
        moved.push({ intersection: id, node, uturn: movement.id, volume, to: through.name });
      }
    } else {
      found = find(movement);
      const turns = [movement.turn, found?.turn];
      if (turns.includes("left") && turns.includes("right")) {
        problems.push(`${movement.id} at ${id} is a ${movement.turn} turn, but Synchro has it as ${found?.name}. Check which node is on each leg`);
      }
    }
    if (found) columns.set(movement.id, found.name);
  }
  return { columns, moved };
}

function volumeValues(
  network: Network,
  { id, movements }: MergeIntersection,
  { node }: NodeMatch,
  volumes: Record<string, number>,
  columns: Map<string, string>,
  problems: string[],
): MergeValue[] {
  const sums = new Map<string, { value: number; from: string[] }>();
  for (const [movement, volume] of Object.entries(volumes)) {
    if (!movements.some((m) => m.id === movement)) {
      problems.push(`${movement} at ${id} has a volume but is not a movement of the study`);
      continue;
    }
    if (!Number.isInteger(volume) || volume < 0) {
      problems.push(`The volume of ${movement} at ${id} is ${volume}`);
      continue;
    }
    const column = columns.get(movement);
    if (column === undefined) {
      // matchMovements already reports a U-turn that has nowhere to go.
      const isUturn = movements.some((m) => m.id === movement && m.turn === "uturn");
      if (volume > 0 && !isUturn) problems.push(`${movement} at ${id} has ${volume} vehicles, but node ${node} has no such movement in Synchro`);
      continue;
    }
    const sum = sums.get(column) ?? { value: 0, from: [] };
    sums.set(column, { value: sum.value + volume, from: [...sum.from, movement] });
  }
  // A movement of the study that has no volume must not disappear into another one's sum.
  for (const { id: movement } of movements) {
    if (columns.has(movement) && volumes[movement] === undefined) problems.push(`${movement} at ${id} has no volume`);
  }
  // Without this check Synchro would keep an old volume, perhaps from another scenario.
  const known = new Set(movements.filter((m) => m.turn !== "uturn").map((m) => columns.get(m.id)));
  for (const m of network.movements) {
    if (m.node === node && !known.has(m.name)) {
      problems.push(`${m.name} at node ${node} (node ${m.from} to node ${m.to}) is in Synchro, but the study has no volume for it`);
    }
  }
  return [...sums].map(([movement, sum]) => ({ intersection: id, node, movement, record: "Volume", ...sum }));
}

function factorValues(
  { id, movements }: MergeIntersection,
  { node }: NodeMatch,
  factors: MovementFactors[],
  columns: Map<string, string>,
  records: readonly MergeRecord[],
  problems: string[],
): MergeValue[] {
  const values: MergeValue[] = [];
  for (const { movements: from, phf, truckPercent, pedestrians } of factors) {
    const movement = columns.get(from[0] ?? "");
    // A movement that Synchro doesn't have was already listed if it has traffic.
    if (movement === undefined) continue;
    // A U-turn that was not counted with a left turn gives way to the movement it joins.
    const isUturn = (m: string | undefined) => movements.some(({ id, turn }) => id === m && turn === "uturn");
    if (isUturn(from[0]) && [...columns].some(([m, column]) => column === movement && !isUturn(m))) continue;
    const add = (record: MergeRecord, value: number | null, valid: (value: number) => boolean) => {
      if (!records.includes(record) || value === null) return;
      if (!valid(value)) problems.push(`${record} of ${from[0]} at ${id} is ${value}`);
      values.push({ intersection: id, node, movement, record, value, from });
    };
    add("PHF", phf, (v) => v >= 0.25 && v <= 1);
    add("Peds", pedestrians, (v) => Number.isInteger(v) && v >= 0);
    add("HeavyVehicles", truckPercent, (v) => Number.isInteger(v) && v >= 0 && v <= 100);
    if (truckPercent === null && records.includes("HeavyVehicles")) {
      problems.push(`${from[0]} at ${id} has no truck %. Enter one`);
    }
  }
  return values;
}

/** The version lines of [Network], and the chosen rows of [Lanes] under the network's own column names. */
function buildLines(file: UtdfFile, network: Network, values: MergeValue[], problems: string[]): UtdfLine[] {
  const settings = findSection(file, "Network");
  const lanes = findSection(file, "Lanes");
  // Synchro needs both to read the file.
  const version = findRecord(settings, "UTDFVERSION");
  const metric = findRecord(settings, "Metric");
  if (!settings || !lanes || !version || !metric) {
    problems.push("The network file has no [Lanes] section, UTDF version or units");
    return [];
  }
  const copy = (line: number) => file.lines[line - 1]?.cells ?? [];
  const rows = [...heading(file, settings), copy(version.line), copy(metric.line), [""], ...heading(file, lanes)];

  for (const node of new Set(network.movements.map((m) => m.node))) {
    for (const record of MERGE_RECORDS) {
      const row = values.filter((v) => v.node === node && v.record === record);
      if (row.length === 0) continue;
      const existing = findRecord(lanes, record, node);
      const cells = existing ? [...copy(existing.line)] : lanes.columns.map(() => "");
      cells[lanes.columns.findIndex((c) => sameName(c, "RECORDNAME"))] = record;
      cells[lanes.columns.findIndex((c) => sameName(c, "INTID"))] = String(node);
      for (const { movement, value } of row) {
        cells[lanes.columns.indexOf(movement)] = record === "PHF" ? value.toFixed(2) : String(value);
      }
      rows.push(cells);
    }
  }
  const ending = file.lines[0]?.ending || "\r\n";
  return rows.map((cells) => ({ cells, ending }));
}

/** From the section name down to its column names, as the network file has them. */
function heading(file: UtdfFile, section: UtdfSection): string[][] {
  const lines = file.lines.slice(section.line - 1).map((line) => line.cells);
  return lines.slice(0, lines.findIndex((cells) => /^"?RECORDNAME"?$/i.test((cells[0] ?? "").trim())) + 1);
}
