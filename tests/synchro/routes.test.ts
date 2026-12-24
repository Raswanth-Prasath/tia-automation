import { describe, expect, it } from "vitest";
import type { Network, Turn } from "../../src/synchro/network.ts";
import { findPaths, type MatchedIntersection, pathMovements, studyMovements } from "../../src/synchro/routes.ts";
import { movement } from "../helpers.ts";

/** A made-up network from two-way roads. Nodes in `turns` have every movement except the ones listed. */
function build(roads: [number, number, number | null][], turns: Record<number, string[]>, closed: string[] = []): Network {
  const legs: Network["legs"] = roads.flatMap(([a, b, distance]) =>
    [[a, b], [b, a]].map(([neighbor, node]) => ({
      node: node!, neighbor: neighbor!, direction: "NB", street: "", speed: 30, distance,
      lanes: closed.includes(`${neighbor}>${node}`) ? 0 : 1,
    })),
  );
  const ids = [...new Set(roads.flatMap(([a, b]) => [a, b]))];
  const around = (id: number) => legs.filter((l) => l.node === id).map((l) => l.neighbor);
  return {
    units: "feet and mph",
    nodes: ids.map((id) => ({ id, type: "", x: 0, y: 0, description: "" })),
    legs,
    movements: Object.entries(turns).flatMap(([id, blocked]) =>
      around(+id).flatMap((from) =>
        around(+id)
          .filter((to) => (from !== to || blocked.includes("allow U")) && !blocked.includes(`${from}>${to}`))
          .map((to) => ({ node: +id, name: `${from}-${to}`, turn: "through" as Turn, from, to, lanes: 1, volume: 0 })),
      ),
    ),
    problems: [],
  };
}

/**
 * 101 - 1 - 2 - 3 - 103, with a longer way 1 - 4 - 5 - 3 around node 2.
 * Node 5 is a bend, and 104 is a driveway on node 2.
 */
const ROADS: [number, number, number | null][] = [
  [101, 1, 500], [1, 2, 1000], [2, 3, 1000], [3, 103, 500], [1, 4, 900], [4, 5, 800], [5, 3, 700], [2, 104, 200], [4, 105, 300],
];
const TURNS = { 1: [], 2: [], 3: [], 4: [] };
const nodes = (network: Network, picks: number[], limit?: number) => findPaths(network, picks, limit).map((p) => p.nodes);

describe("findPaths", () => {
  it("fills in the nodes between a start and an end, shortest first", () => {
    expect(findPaths(build(ROADS, TURNS), [101, 103])).toEqual([
      { nodes: [101, 1, 2, 3, 103], distance: 3000 },
      { nodes: [101, 1, 4, 5, 3, 103], distance: 3400 },
    ]);
    expect(findPaths(build(ROADS, TURNS), [101, 103], 1)).toHaveLength(1);
  });

  it("follows the picks between them", () => {
    expect(nodes(build(ROADS, TURNS), [101, 4, 103])).toEqual([[101, 1, 4, 5, 3, 103]]);
    expect(nodes(build(ROADS, TURNS), [101, 1])).toEqual([[101, 1]]);
  });

  it("keeps out of turns and directions that Synchro doesn't have", () => {
    const noLeft = build(ROADS, { ...TURNS, 2: ["1>104"] });
    expect(nodes(noLeft, [101, 104])).toEqual([[101, 1, 4, 5, 3, 2, 104]]);
    const oneWay = build(ROADS, TURNS, ["1>2"]);
    expect(nodes(oneWay, [103, 101])).toEqual([[103, 3, 2, 1, 101], [103, 3, 5, 4, 1, 101]]);
    expect(nodes(oneWay, [101, 103])).toEqual([[101, 1, 4, 5, 3, 103]]);
  });

  it("takes a U-turn only where it is picked", () => {
    const blocked = { ...TURNS, 2: ["1>104"], 4: ["1>5"] };
    expect(nodes(build(ROADS, blocked), [101, 104])).toEqual([]);
    expect(nodes(build(ROADS, blocked), [101, 3, 104])).toEqual([[101, 1, 2, 3, 2, 104]]);
    expect(nodes(build(ROADS, TURNS), [101, 1, 101])).toEqual([[101, 1, 101]]);
    // The U-turn at 3 is shorter than the way around, and passing 4 is shorter than a U-turn there.
    expect(nodes(build(ROADS, { ...TURNS, 2: ["1>104"] }), [101, 3, 104])).toEqual([[101, 1, 2, 3, 2, 104], [101, 1, 4, 5, 3, 2, 104]]);
    expect(nodes(build(ROADS, TURNS), [101, 4, 103])).toEqual([[101, 1, 4, 5, 3, 103]]);
    // Cars can't turn around at the edge of the network or at a bend, or into a closed road.
    expect(nodes(build(ROADS, TURNS), [1, 101, 1])).toEqual([]);
    expect(nodes(build(ROADS, TURNS), [4, 5, 4])).not.toContainEqual([4, 5, 4]);
    expect(nodes(build(ROADS, TURNS, ["1>101"]), [101, 1, 101])).toEqual([]);
  });

  it("counts roads when a distance is missing, and says so", () => {
    const roads = ROADS.map(([a, b, d]): [number, number, number | null] => [a, b, a === 2 && b === 3 ? null : d]);
    expect(findPaths(build(roads, TURNS), [101, 103])).toEqual([
      { nodes: [101, 1, 2, 3, 103], distance: null },
      { nodes: [101, 1, 4, 5, 3, 103], distance: 3400 },
    ]);
  });

  it("finds the shortest ways quickly in a large grid", () => {
    const size = 20;
    const id = (x: number, y: number) => 1 + x + size * y;
    const roads: [number, number, number][] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (x + 1 < size) roads.push([id(x, y), id(x + 1, y), 100]);
        if (y + 1 < size) roads.push([id(x, y), id(x, y + 1), 100]);
      }
    }
    const all = Object.fromEntries(Array.from({ length: size * size }, (_, i) => [i + 1, []]));
    const paths = findPaths(build(roads, all), [id(0, 0), id(size - 1, size - 1)]);
    expect(paths.map((p) => p.distance)).toEqual([3800, 3800, 3800, 3800]);
  });

  it("stops for picks that cannot be a route", () => {
    const network = build(ROADS, TURNS);
    expect(() => findPaths(network, [101, 999])).toThrow("There is no node 999");
    expect(() => findPaths(network, [101])).toThrow("a start and an end");
    expect(() => findPaths(network, [101, 101])).toThrow("twice in a row");
  });
});

describe("path movements", () => {
  const network = build(ROADS, TURNS);

  it("names one movement per intersection and none at a bend", () => {
    expect(pathMovements(network, [101, 1, 4, 5, 3, 103]).map((m) => `${m.node}: ${m.name}`)).toEqual([
      "1: 101-4", "4: 1-5", "3: 5-103",
    ]);
    expect(() => pathMovements(network, [1, 101, 1])).toThrow("Node 101 has no movement from node 1 to node 1");
    expect(() => pathMovements(network, [101, 1, 3])).toThrow("Node 1 has no movement from node 101 to node 3");
  });

  const study: MatchedIntersection[] = [
    { id: "A", node: 1, legs: { W: 101, E: 2, S: 4 }, movements: [movement("W", "E"), movement("W", "S")] },
    { id: "B", node: 3, legs: { W: 2, S: 5, E: 103 }, movements: [movement("W", "E")] },
  ];

  it("gives the study movements for a route", () => {
    expect(studyMovements(network, [101, 1, 2, 3, 103], study)).toEqual({
      movements: [{ intersection: "A", movement: "W>E" }, { intersection: "B", movement: "W>E" }],
      newUturns: [],
      outside: [2],
      problems: [],
    });
  });

  it("reports a movement that the study doesn't have", () => {
    const { movements, problems } = studyMovements(network, [101, 1, 4, 5, 3, 103], study);
    expect(movements).toEqual([{ intersection: "A", movement: "W>S" }]);
    expect(problems).toEqual(["B has no movement for 5-103 at node 3"]);
  });

  it("gives a U-turn where the approach has a left turn lane, and names one that has none", () => {
    const withLeft = (lanes: number): Network => ({
      ...network,
      movements: network.movements.map((m) => (m.node === 3 && m.from === 2 && m.to === 5 ? { ...m, turn: "left", lanes } : m)),
    });
    const uturn = { id: "W>W", from: "W", to: "W", turn: "uturn" as Turn };
    const path = [101, 1, 2, 3, 2, 104];
    const used = [{ intersection: "A", movement: "W>E" }, { intersection: "B", movement: "W>W" }];
    expect(studyMovements(withLeft(1), path, study)).toEqual({
      movements: used, newUturns: [{ intersection: "B", movement: uturn }], outside: [2, 2], problems: [],
    });
    const counted = study.map((i) => (i.id === "B" ? { ...i, movements: [...i.movements, uturn] } : i));
    expect(studyMovements(withLeft(1), path, counted)).toMatchObject({ movements: used, newUturns: [] });
    expect(studyMovements(withLeft(0), path, counted)).toMatchObject({
      movements: [used[0]], problems: ["Node 3 has no left turn lane from node 2 in Synchro, so cars can't make a U-turn there"],
    });
  });
});
