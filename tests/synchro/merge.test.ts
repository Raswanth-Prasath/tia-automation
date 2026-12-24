import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MovementFactors } from "../../src/counts/factors.ts";
import type { Movement } from "../../src/model/movement.ts";
import { MERGE_RECORDS, type MergeInput, writeMergeFile, writeMergeFiles } from "../../src/synchro/merge.ts";
import { readUtdf } from "../../src/synchro/utdf.ts";
import { movement } from "../helpers.ts";

const text = (name: string) => readFileSync(new URL(`../fixtures/synchro/${name}`, import.meta.url), "utf8");
const network = (content: string) => readUtdf(new TextEncoder().encode(content));
const decode = (bytes: Uint8Array | null) => (bytes === null ? null : new TextDecoder().decode(bytes));

const factor = (movements: string[], phf = 0.9, truckPercent: number | null = 3, pedestrians: number | null = 0): MovementFactors => ({
  movements, phf, phfRule: "approach", truckPercent, truckRule: "movement", pedestrians,
});

const LEGS = ["S", "N", "W", "E"];
const TURNS = LEGS.flatMap((from) => LEGS.filter((to) => to !== from).map((to) => movement(from, to)));

/** The left intersection of the made-up grid, with every volume different. */
function grid(change: Partial<MergeInput> = {}): MergeInput {
  return {
    scenario: "Year 1 Build",
    period: "AM",
    network: network(text("grid.csv")),
    intersections: [{ id: "First", movements: [...TURNS, movement("S", "S")], count: "checked" }],
    matches: { First: { node: 1, legs: { S: 104, N: 103, W: 101, E: 2 } } },
    volumes: {
      First: {
        "S>W": 64, "S>N": 11, "S>E": 12, "S>S": 12,
        "N>E": 21, "N>S": 22, "N>W": 23,
        "W>N": 31, "W>E": 32, "W>S": 33,
        "E>S": 41, "E>W": 42, "E>N": 43,
      },
    },
    countedVolumes: { First: { "S>S": 12 } },
    factors: { First: [factor(["S>W", "S>S"], 0.85, 4, 7), ...TURNS.filter((m) => m.id !== "S>W").map((m) => factor([m.id]))] },
    records: MERGE_RECORDS,
    ...change,
  };
}

describe("writing a merge file", () => {
  it("writes only the chosen rows, under the network's own column names", () => {
    const file = writeMergeFile(grid());
    expect(file.problems).toEqual([]);
    expect(file.fileName).toBe("Year 1 Build AM.csv");
    expect(decode(file.bytes)?.split(/\r?\n/)).toEqual([
      "[Network]",
      "Network Settings",
      "RECORDNAME,DATA",
      "UTDFVERSION,8",
      "Metric,0",
      "",
      "[Lanes]",
      "Lane Group Data",
      "RECORDNAME,INTID,NBL,NBT,NBR,SBL,SBT,SBR,EBL,EBT,EBR,WBL,WBT,WBR,PED,HOLD",
      "Volume,1,76,11,12,21,22,23,31,32,33,41,42,43,,",
      "Peds,1,7,0,0,0,0,0,0,0,0,0,0,0,,",
      "PHF,1,0.85,0.90,0.90,0.90,0.90,0.90,0.90,0.90,0.90,0.90,0.90,0.90,,",
      "HeavyVehicles,1,4,3,3,3,3,3,3,3,3,3,3,3,,",
      "",
    ]);
  });

  it("adds the U-turn to the left turn and shows where the number came from", () => {
    const value = writeMergeFile(grid()).values.find((v) => v.record === "Volume" && v.movement === "NBL");
    expect(value).toEqual({
      intersection: "First", node: 1, movement: "NBL", record: "Volume", value: 76, from: ["S>W", "S>S"],
    });
  });

  it("can leave records out", () => {
    const file = writeMergeFile(grid({ records: ["Volume"], factors: { First: [factor(["S>W"], 0.9, null)] } }));
    expect(decode(file.bytes)).toContain("Volume,1,76");
    expect(decode(file.bytes)).not.toMatch(/PHF|HeavyVehicles|Peds/);
    expect(file.kept).toEqual([]);
  });

  it("lists what Synchro keeps", () => {
    const factors = { First: grid().factors.First!.map((f) => (f.movements[0] === "S>N" ? { ...f, pedestrians: null } : f)) };
    const file = writeMergeFile(grid({ factors }));
    expect(file.problems).toEqual([]);
    expect(file.kept).toEqual([{ node: 1, record: "Peds", movements: ["NBT"] }]);
    expect(file.nodesLeftOut).toEqual([2]);
  });

  it("writes no PHF, truck % or pedestrian row at an intersection without a count", () => {
    const intersections = [{ ...grid().intersections[0]!, count: "none" as const }];
    const file = writeMergeFile(grid({ intersections, factors: {} }));
    expect(decode(file.bytes)).not.toMatch(/PHF|HeavyVehicles|Peds/);
    expect(file.kept.map((k) => [k.record, k.movements.length])).toEqual([["Peds", 12], ["PHF", 12], ["HeavyVehicles", 12]]);
  });

  it("follows the column order of the network", () => {
    const swapped = text("grid.csv").replace("INTID,NBL,NBT,NBR,SBL", "INTID,SBL,NBT,NBR,NBL")
      .replace("Up Node,1,104,104,104,103", "Up Node,1,103,104,104,104")
      .replace("Dest Node,1,101,103,2,2", "Dest Node,1,2,103,2,101");
    expect(decode(writeMergeFile(grid({ network: network(swapped) })).bytes)).toContain("Volume,1,21,11,12,76,22");
  });

  it("names movements by their nodes at a skewed intersection", () => {
    const go = (from: string, to: string, turn: Movement["turn"]): Movement => ({ id: `${from}>${to}`, from, to, turn });
    // Legs: A = 11 (south-west), B = 12 (north-east), C = 13 (east), D = 14 (north), F = 15 (west, one way out).
    const movements = [
      go("D", "B", "left"), go("D", "C", "left"), go("D", "A", "right"), go("D", "F", "right"),
      go("C", "A", "left"), go("C", "F", "through"), go("C", "D", "right"),
      go("A", "D", "left"), go("A", "B", "through"), go("A", "C", "right"),
      go("B", "C", "left"), go("B", "A", "through"), go("B", "D", "right"),
      go("C", "C", "uturn"),
    ];
    const input = (uturn: Movement[]) => grid({
      network: network(text("skewed.csv")),
      intersections: [{ id: "First", movements: [...movements, ...uturn], count: "checked" }],
      matches: { First: { node: 10, legs: { A: 11, B: 12, C: 13, D: 14, F: 15 } } },
      volumes: { First: Object.fromEntries([...movements, ...uturn].map((m, i) => [m.id, i + 1])) },
      records: ["Volume"],
    });
    const file = writeMergeFile(input([]));
    expect(file.problems).toEqual([]);
    // WBL is C>A (5) plus the U-turn (14).
    expect(decode(file.bytes)).toContain("\nVolume,10,,,,1,2,3,4,,,,,19,6,7,8,9,10,,,,,,,11,12,13,,");
    // Both left turns from D share the through lane.
    expect(writeMergeFile(input([go("D", "D", "uturn")])).problems).toContain(
      "D>D at First has U-turns (15), but node 10 has no left turn lane there in Synchro, and 15 of them were not counted, so they can't move to the through movement",
    );
  });
});

describe("U-turns", () => {
  const noLeftLane = network(text("grid.csv").replace("Lanes,1,1,1,0,", "Lanes,1,0,1,0,"));
  const withoutUturns = { First: { ...grid().volumes.First!, "S>S": 0 } };

  it("moves counted U-turns to the through movement when the left turn has no lane, and lists them", () => {
    const file = writeMergeFile(grid({ network: noLeftLane }));
    expect(file.problems).toEqual([]);
    expect(decode(file.bytes)).toContain("Volume,1,64,23,12,");
    expect(file.movedUturns).toEqual([{ intersection: "First", node: 1, uturn: "S>S", volume: 12, to: "NBT" }]);
    expect(file.values.find((v) => v.movement === "NBT")?.from).toEqual(["S>N", "S>S"]);
    expect(writeMergeFile(grid()).movedUturns).toEqual([]);
  });

  it("stops when some of the U-turns were not counted", () => {
    const file = writeMergeFile(grid({ network: noLeftLane, countedVolumes: { First: { "S>S": 2 } } }));
    expect(file.problems).toEqual([
      "S>S at First has U-turns (12), but node 1 has no left turn lane there in Synchro, and 10 of them were not counted, so they can't move to the through movement",
    ]);
    expect(file.bytes).toBeNull();
    expect(file.movedUturns).toEqual([]);
  });

  it("stops when the approach has no through movement", () => {
    const { "S>N": _, ...volumes } = grid().volumes.First!;
    const file = writeMergeFile(grid({
      network: noLeftLane,
      intersections: [{ id: "First", movements: [...TURNS.filter((m) => m.id !== "S>N"), movement("S", "S")], count: "checked" }],
      volumes: { First: volumes },
    }));
    expect(file.problems).toContain(
      "S>S at First has U-turns (12), but node 1 has no left turn lane there in Synchro, and there is no single through movement to add them to",
    );
  });

  it("stops when two left turns have a lane, because either could take it", () => {
    const uturn = { id: "S>S", from: "S", to: "S", turn: "uturn" as const };
    const movements = [...TURNS.map((m) => (m.id === "S>N" ? { ...m, turn: "left" as const } : m)), uturn];
    const twoLefts = text("grid.csv").replace("INTID,NBL,NBT,NBR,", "INTID,NBL2,NBL,NBR,");
    const file = writeMergeFile(grid({
      network: network(twoLefts),
      intersections: [{ id: "First", movements, count: "checked" }],
    }));
    expect(file.problems).toContain("S>S at First is a U-turn that could join more than one left turn lane");
  });

  it("does not need a lane when there are no U-turns", () => {
    const file = writeMergeFile(grid({ network: noLeftLane, volumes: withoutUturns }));
    expect(file.problems).toEqual([]);
    expect(decode(file.bytes)).toContain("Volume,1,64,11,12,");
  });
});

describe("stopping a merge file", () => {
  const first = grid().intersections[0]!;
  const volumes = grid().volumes.First!;
  const withVolume = (id: string, value: number) => ({ volumes: { First: { ...volumes, [id]: value } } });
  const { "W>E": _, ...missing } = volumes;
  const file = text("grid.csv");

  it.each<[string, Partial<MergeInput>, string]>([
    ["an unchecked count", { intersections: [{ ...first, count: "not checked" }] }, "The AM count at First is not checked"],
    ["a negative volume", withVolume("S>N", -3), "The volume of S>N at First is -3"],
    ["a volume that is not whole", withVolume("S>N", 3.5), "The volume of S>N at First is 3.5"],
    ["a missing volume", { volumes: { First: missing } }, "W>E at First has no volume"],
    ["an unknown movement", withVolume("S>X", 1), "S>X at First has a volume but is not a movement of the study"],
    ["an unknown intersection", { volumes: { First: volumes, Other: {} } }, "Other has volumes but is not in the study"],
    ["an intersection that is not in the network", { matches: {} }, "First has volumes but no node in this network"],
    [
      "a Synchro movement the study leaves out",
      { intersections: [{ ...first, movements: first.movements.filter((m) => m.id !== "S>W") }] },
      "NBL at node 1 (node 104 to node 101) is in Synchro, but the study has no volume for it",
    ],
    [
      "traffic on a movement Synchro doesn't have",
      { matches: { First: { node: 1, legs: { S: 104, N: 103, W: 101, E: 105 } } } },
      "S>E at First has 12 vehicles, but node 1 has no such movement in Synchro",
    ],
    [
      "legs matched the wrong way round",
      { matches: { First: { node: 1, legs: { S: 104, N: 103, W: 2, E: 101 } } } },
      "S>W at First is a left turn, but Synchro has it as NBR. Check which node is on each leg",
    ],
    ["a missing truck %", { factors: { First: [factor(["S>W"], 0.9, null)] } }, "S>W at First has no truck %. Enter one"],
    ["an impossible PHF", { factors: { First: [factor(["S>W"], 1.2)] } }, "PHF of S>W at First is 1.2"],
    ["no records", { records: [] }, "No records are chosen"],
    ["no scenario name", { scenario: " " }, "The scenario or the period has no name"],
    ["no units", { network: network(file.replace("Metric,0", "Other,0")) }, "The network file has no [Lanes] section, UTDF version or units"],
  ])("stops for %s", (_name, change, message) => {
    const result = writeMergeFile(grid(change));
    expect(result.problems).toContain(message);
    expect(result.bytes).toBeNull();
  });

  it("stops when two intersections use one node", () => {
    const { matches } = grid();
    const result = writeMergeFile(grid({
      intersections: [first, { ...first, id: "Second" }],
      matches: { ...matches, Second: matches.First! },
    }));
    expect(result.problems).toContain("First and Second are both matched to node 1");
  });

  it("allows an intersection that is not in this network yet, while it has no traffic", () => {
    const later = { ...first, id: "Later", count: "none" as const };
    expect(writeMergeFile(grid({ intersections: [first, later] })).problems).toEqual([]);
  });

  it("ignores a movement with no traffic that Synchro doesn't have", () => {
    const extra = { ...first, movements: [...first.movements, movement("N", "N"), { id: "S>X", from: "S", to: "X", turn: "right" as const }] };
    const result = writeMergeFile(grid({ intersections: [extra], volumes: { First: { ...volumes, "N>N": 0, "S>X": 0 } } }));
    expect(result.problems).toEqual([]);
  });

  it("stops both files when two have the same name", () => {
    const files = writeMergeFiles([grid(), grid({ scenario: "year 1 build" }), grid({ period: "PM" })]);
    expect(files.map((f) => f.bytes === null)).toEqual([true, true, false]);
  });
});
