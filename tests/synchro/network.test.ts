import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findMovement, readNetwork } from "../../src/synchro/network.ts";
import { readUtdf } from "../../src/synchro/utdf.ts";

const text = (name: string) => readFileSync(new URL(`../fixtures/synchro/${name}`, import.meta.url), "utf8");
const read = (content: string) => readNetwork(readUtdf(new TextEncoder().encode(content)));

/** Changes one piece of a made-up file, and fails if that piece is not there. */
function change(name: string, from: string, to: string): string {
  const original = text(name);
  if (!original.includes(from)) throw new Error(`${name} does not contain ${from}`);
  return original.replace(from, to);
}

describe("reading a network", () => {
  it("reads nodes, roads and movements", () => {
    const network = read(text("grid.csv"));
    expect(network.problems).toEqual([]);
    expect(network.units).toBe("feet and mph");
    expect(network.nodes).toHaveLength(8);
    expect(network.nodes[1]).toEqual({ id: 2, type: "0", x: 1000, y: 0, description: "" });
    expect(network.legs).toHaveLength(14);
    expect(network.legs[2]).toEqual({
      node: 1, direction: "EB", neighbor: 101, street: "Main St", lanes: 2, speed: 40, distance: 1000,
    });
    expect(network.movements).toHaveLength(24);
    expect(findMovement(network, 1, 101, 2)).toEqual({
      node: 1, name: "EBT", turn: "through", from: 101, to: 2, lanes: 2, volume: 700,
    });
  });

  it("finds movements by their two neighbors at a skewed intersection", () => {
    const network = read(text("skewed.csv"));
    expect(network.problems).toEqual([]);
    expect(findMovement(network, 10, 12, 11)?.name).toBe("SWT");
    expect(findMovement(network, 10, 14, 11)?.name).toBe("SBR");
    expect(findMovement(network, 10, 14, 15)).toMatchObject({ name: "SBR2", turn: "right", volume: 7 });
    expect(findMovement(network, 10, 11, 11)).toBeUndefined();
  });

  it("reads the closed end of a one-way road as 0 lanes", () => {
    const network = read(text("skewed.csv"));
    expect(network.legs.find((leg) => leg.node === 10 && leg.neighbor === 15)?.lanes).toBe(0);
  });

  it("keeps a missing value empty and lists it", () => {
    const network = read(change("skewed.csv", "Speed,10,,30", "Speed,10,,"));
    expect(network.legs.find((leg) => leg.node === 10 && leg.direction === "SB")?.speed).toBeNull();
    expect(network.problems.map((p) => p.message)).toEqual(["Speed for SB at node 10 is missing"]);
  });

  it("keeps a real zero as zero", () => {
    const network = read(change("grid.csv", "Volume,1,80,", "Volume,1,0,"));
    expect(findMovement(network, 1, 104, 101)?.volume).toBe(0);
    expect(network.problems).toEqual([]);
  });

  it.each([
    ["an unreadable volume", "Volume,1,80,", "Volume,1,8O,", 'Volume for NBL at node 1 is "8O", which is not a number'],
    ["a missing volume row", "Volume,2,", "Other,2,", "Volume for NBL at node 2 is missing"],
    ["a neighbor that does not exist", "Dest Node,1,101,", "Dest Node,1,999,", "Dest Node for NBL at node 1 is 999, which is not in [Nodes]"],
    ["a different neighbor in [Links]", "Up Node,1,104,", "Up Node,1,103,", "NBL at node 1 comes from node 103 in [Lanes] but node 104 in [Links]"],
    ["two movements with the same path", "Dest Node,1,101,103,", "Dest Node,1,101,101,", "NBL and NBT at node 1 both go from node 104 to node 101"],
    ["a value with no movement", "Up Node,1,104,", "Up Node,1,,", "Dest Node has a value for NBL at node 1, which has no Up Node"],
    ["another UTDF version", "UTDFVERSION,8", "UTDFVERSION,7", 'UTDF version is "7". This reader was only checked with version 8'],
    ["unknown units", "Metric,0", "Metric,", "The file does not say if its units are feet or metric"],
    ["an unknown movement", "INTID,NBL,", "INTID,XXL,", "Column XXL in [Lanes] is not a movement this reader knows"],
    ["a road listed at one end only", "Up ID,103,1,", "Up ID,103,2,", "SB at node 1 comes from node 103, but node 103 has no road from node 1"],
    ["a missing section", "[Links]", "[Roads]", "The file has no [Links] section"],
  ])("reports %s", (_, from, to, message) => {
    expect(read(change("grid.csv", from, to)).problems.map((p) => p.message)).toContain(message);
  });
});
