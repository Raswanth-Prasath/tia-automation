import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findRecord, findSection, readUtdf, writeUtdf } from "../../src/synchro/utdf.ts";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/synchro/${name}`, import.meta.url)));
const bytes = (text: string) => new TextEncoder().encode(text);
const lanes = (...rows: string[]) => bytes(["[Lanes]", "Lane Group Data", "RECORDNAME,INTID,NBL,NBT", ...rows].join("\r\n"));

describe("writing an unchanged file", () => {
  it.each(["grid.csv", "skewed.csv"])("gives back every byte of %s", (name) => {
    const original = fixture(name);
    expect(writeUtdf(readUtdf(original))).toEqual(original);
  });

  it.each([
    ["no line ending at the end", "[Lanes]\r\nRECORDNAME,INTID,NBL\r\nVolume,1,5"],
    ["blank lines at the end", "[Lanes]\r\nRECORDNAME,INTID,NBL\r\n\r\n\r\n"],
    ["mixed line endings", "[Lanes]\nRECORDNAME,INTID,NBL\r\nVolume,1,5\rPHF,1,0.90\n\r"],
    ["extra commas and spaces", "[Lanes],,,\r\nRECORDNAME,INTID,NBL,\r\nVolume,1, 05 ,,\r\n"],
    ["quotes", '[Links]\r\nRECORDNAME,INTID,NB\r\nName,1,"A, ""B"" St"\r\nName,2,5" pipe\r\nName,3,"open\r\n'],
    ["a byte order mark", "\uFEFF[Lanes]\r\nRECORDNAME,INTID,NBL\r\n"],
    ["accents in UTF-8", "[Links]\r\nRECORDNAME,INTID,NB\r\nName,1,Peña Blvd\r\n"],
    ["rows this reader does not know", "[Something New]\r\nwhat,is,this\r\n"],
  ])("keeps %s", (_, text) => {
    expect(writeUtdf(readUtdf(bytes(text)))).toEqual(bytes(text));
  });

  it("keeps every possible byte of a file that is not UTF-8", () => {
    const every = Uint8Array.from({ length: 256 }, (_, i) => i);
    const original = new Uint8Array([...bytes("[Links]\r\n"), ...every]);
    const file = readUtdf(original);
    expect(file.encoding).toBe("windows-1252");
    expect(writeUtdf(file)).toEqual(original);
  });
});

describe("reading rows", () => {
  it("finds a value by its record name, node and column name", () => {
    const file = readUtdf(fixture("skewed.csv"));
    expect(file.problems).toEqual([]);
    const volume = findRecord(findSection(file, "Lanes"), "Volume", 10);
    expect(volume?.values.get("SWT")).toBe("640");
    expect(volume?.values.get("SBR2")).toBe("7");
    expect(volume?.values.get("NBL")).toBe("");
    expect(findRecord(findSection(file, "Network"), "PHF")?.values.get("DATA")).toBe("0.92");
  });

  it("follows the column names when their order changes", () => {
    const file = readUtdf(bytes("[Lanes]\r\nRECORDNAME,INTID,EBT,NBL\r\nVolume,1,700,80\r\n"));
    expect(findRecord(findSection(file, "Lanes"), "Volume", 1)?.values.get("NBL")).toBe("80");
  });

  it("reads quoted and Windows text as people see it", () => {
    const text = [...bytes('[Links]\r\nRECORDNAME,INTID,NB,SB\r\nName,1,"A, ""B"" St",Pe'), 0xf1, ...bytes("a\r\n")];
    const values = findRecord(findSection(readUtdf(new Uint8Array(text)), "Links"), "Name", 1)?.values;
    expect(values?.get("NB")).toBe('A, "B" St');
    expect(values?.get("SB")).toBe("Peña");
  });
});

describe("files that need a look", () => {
  it.each([
    ["too many cells", lanes("Volume,1,5,6,7"), 4, "Row has 5 cells but [Lanes] has 4 columns, so it was not read"],
    ["too few cells", lanes("Volume,1,5"), 4, "Row has 3 cells but [Lanes] has 4 columns, so it was not read"],
    ["a bad node number", lanes("Volume,x,5,6"), 4, 'Node number "x" is not a whole number, so this row was not read'],
    ["no record name", lanes(",1,5,6"), 4, "Row has no record name, so it was not read"],
    ["an open quote", lanes('Volume,1,"5,6'), 4, "A quote is not closed, so this row was not read"],
    ["a repeated row", lanes("Volume,1,5,6", "Volume,1,7,8"), 5, "Volume at node 1 appears more than once in [Lanes]"],
    ["text before the first section", bytes("hello\r\n[Lanes]\r\nRECORDNAME,INTID,NBL\r\n"), 1, "Text before the first section"],
    ["a repeated section", bytes("[Lanes]\r\nRECORDNAME,INTID\r\n[Lanes]\r\nRECORDNAME,INTID\r\n"), 3, "[Lanes] appears more than once"],
    ["a repeated column", bytes("[Lanes]\r\nRECORDNAME,INTID,NBL,NBL\r\n"), 2, "Column NBL appears more than once"],
    ["no column names", bytes("[Lanes]\r\nLane Group Data\r\n"), 1, "[Lanes] has no row of column names"],
  ])("reports %s", (_, original, line, message) => {
    const file = readUtdf(original);
    expect(file.problems).toEqual([{ line, message }]);
    expect(writeUtdf(file)).toEqual(original);
  });

  it.each([["an empty file", ""], ["another kind of file", "Time,NBL,NBT\r\n7:00,5,6\r\n"]])("refuses %s", (_, text) => {
    expect(() => readUtdf(bytes(text))).toThrow("not a Synchro combined CSV");
  });
});
