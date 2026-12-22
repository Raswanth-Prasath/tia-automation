import { decodeBytes, encodeText, type TextEncodingName } from "./encoding.ts";

/** Something in the file that a person needs to look at. Nothing is corrected or filled in. */
export interface Problem {
  /** Line in the file, counted from 1. */
  line: number;
  message: string;
}

export interface UtdfLine {
  /** Cells exactly as the file has them, including quotes and spaces. */
  cells: string[];
  /** Line ending as the file has it. Empty on a last line that has none. */
  ending: string;
}

export interface UtdfRecord {
  line: number;
  /** RECORDNAME, such as "Volume". Null in [Nodes], which has one row per node. */
  name: string | null;
  /** INTID. Null in [Network], which has settings for the whole file. */
  node: number | null;
  /** Every other cell by its column header. Blank cells stay as "". */
  values: Map<string, string>;
}

export interface UtdfSection {
  /** Such as "Lanes", without the brackets. */
  name: string;
  line: number;
  columns: string[];
  records: UtdfRecord[];
}

export interface UtdfFile {
  encoding: TextEncodingName;
  /** The whole file. writeUtdf uses only this and the encoding. */
  lines: UtdfLine[];
  sections: UtdfSection[];
  problems: Problem[];
}

/** Reads a combined UTDF CSV. Throws only when the file is not one at all. */
export function readUtdf(bytes: Uint8Array): UtdfFile {
  const { text, encoding } = decodeBytes(bytes);
  const lines = splitLines(text);
  const problems: Problem[] = [];
  const sections = readSections(lines, problems);
  if (sections.length === 0) {
    throw new Error("This is not a Synchro combined CSV: it has no section such as [Network] or [Lanes]");
  }
  return { encoding, lines, sections, problems };
}

/** Writes the file back. A file that was not changed comes back byte for byte. */
export function writeUtdf(file: Pick<UtdfFile, "encoding" | "lines">): Uint8Array {
  const text = file.lines.map((line) => line.cells.join(",") + line.ending).join("");
  return encodeText(text, file.encoding);
}

export function findSection(file: UtdfFile, name: string): UtdfSection | undefined {
  return file.sections.find((section) => sameName(section.name, name));
}

/** The row for one record name, at one node or, in [Network], for the whole file. */
export function findRecord(
  section: UtdfSection | undefined,
  name: string,
  node: number | null = null,
): UtdfRecord | undefined {
  return section?.records.find(
    (record) => record.node === node && record.name !== null && sameName(record.name, name),
  );
}

export function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function splitLines(text: string): UtdfLine[] {
  const lines: UtdfLine[] = [];
  for (const match of text.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)) {
    const [whole, content = "", ending = ""] = match;
    // The pattern also matches the empty end of the text, which is not a line.
    if (whole !== "") lines.push({ cells: splitCells(content), ending });
  }
  return lines;
}

/** Splits at commas, except inside a cell that starts with a quote. */
function splitCells(content: string): string[] {
  const cells: string[] = [];
  let start = 0;
  let quoted = content.startsWith('"');
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '"' && quoted && i > start) {
      if (content[i + 1] === '"') i++;
      else quoted = false;
    } else if (content[i] === "," && !quoted) {
      cells.push(content.slice(start, i));
      start = i + 1;
      quoted = content[start] === '"';
    }
  }
  cells.push(content.slice(start));
  return cells;
}

function cellValue(raw: string): string {
  const quoted = /^"((?:[^"]|"")*)"$/.exec(raw);
  return (quoted?.[1]?.replaceAll('""', '"') ?? raw).trim();
}

function readSections(lines: UtdfLine[], problems: Problem[]): UtdfSection[] {
  const sections: UtdfSection[] = [];
  let section: UtdfSection | undefined;
  let seen = new Set<string>();

  lines.forEach(({ cells }, index) => {
    const line = index + 1;
    const values = cells.map(cellValue);
    if (index === 0) values[0] = (values[0] ?? "").replace(/^\uFEFF/, "").trim();
    if (values.every((value) => value === "")) return;

    const heading = /^\[(.+)\]$/.exec(values[0] ?? "")?.[1];
    if (heading !== undefined && values.slice(1).every((value) => value === "")) {
      if (sections.some((other) => sameName(other.name, heading))) {
        problems.push({ line, message: `[${heading}] appears more than once` });
      }
      section = { name: heading, line, columns: [], records: [] };
      seen = new Set();
      sections.push(section);
      return;
    }
    if (!section) {
      problems.push({ line, message: "Text before the first section" });
      return;
    }
    if (section.columns.length === 0) {
      if (/^(RECORDNAME|INTID)$/i.test(values[0] ?? "")) section.columns = readColumns(values, line, problems);
      else if (values.slice(1).some((value) => value !== "")) {
        problems.push({ line, message: `Row in [${section.name}] comes before its column names, so it was not read` });
      }
      return;
    }
    if (cells.some((cell) => cell.startsWith('"') && !/^"(?:[^"]|"")*"$/.test(cell))) {
      problems.push({ line, message: "A quote is not closed, so this row was not read" });
      return;
    }
    const record = readRecord(section, values, line, problems);
    if (!record) return;

    const key = `${record.name?.toLowerCase()}|${record.node}`;
    if (seen.has(key)) problems.push({ line, message: `${describe(record)} appears more than once in [${section.name}]` });
    seen.add(key);
    section.records.push(record);
  });

  for (const { name, line, columns } of sections) {
    if (columns.length === 0) problems.push({ line, message: `[${name}] has no row of column names` });
  }
  return sections;
}

function readColumns(values: string[], line: number, problems: Problem[]): string[] {
  const columns = [...values];
  while (columns.at(-1) === "") columns.pop();
  columns.forEach((column, i) => {
    if (column === "") problems.push({ line, message: `Column ${i + 1} has no name` });
    else if (columns.indexOf(column) !== i) problems.push({ line, message: `Column ${column} appears more than once` });
  });
  return columns;
}

function readRecord(
  section: UtdfSection,
  cells: string[],
  line: number,
  problems: Problem[],
): UtdfRecord | undefined {
  const { columns } = section;
  // An extra comma, such as one in a street name, moves every value after it to the wrong movement.
  if (cells.length < columns.length || cells.slice(columns.length).some((cell) => cell !== "")) {
    problems.push({
      line,
      message: `Row has ${cells.length} cells but [${section.name}] has ${columns.length} columns, so it was not read`,
    });
    return undefined;
  }

  const record: UtdfRecord = { line, name: null, node: null, values: new Map() };
  for (const [i, column] of columns.entries()) {
    const value = cells[i] ?? "";
    if (sameName(column, "RECORDNAME")) record.name = value;
    else if (!sameName(column, "INTID")) {
      if (!record.values.has(column)) record.values.set(column, value);
    } else if (/^\d+$/.test(value)) record.node = Number(value);
    else {
      problems.push({ line, message: `Node number "${value}" is not a whole number, so this row was not read` });
      return undefined;
    }
  }
  if (record.name === "") {
    problems.push({ line, message: "Row has no record name, so it was not read" });
    return undefined;
  }
  return record;
}

function describe(record: UtdfRecord): string {
  const node = record.node === null ? "" : `node ${record.node}`;
  return record.name === null ? `N${node.slice(1)}` : [record.name, node].filter(Boolean).join(" at ");
}
