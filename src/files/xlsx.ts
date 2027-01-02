import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Sheet } from '../volumes/passByTable.ts';

/**
 * Reads the values of an .xlsx workbook as they are stored: dates and times stay Excel's own numbers.
 * Rows start at row 1 of the sheet. An empty cell is null, and a formula gives its last saved result.
 */
export function readXlsx(bytes: Uint8Array): Sheet[] {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error('This is an older .xls file or has a password. Save it in Excel as .xlsx without a password');
  }
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: ({ name }) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/i.test(name),
    });
  } catch {
    throw new Error('This is not an Excel .xlsx file, or it is damaged');
  }
  const names = new Map(Object.keys(files).map((name) => [name.toLowerCase(), name]));
  const text = (path: string): string | null => {
    const name = names.get(path.toLowerCase());
    return name === undefined ? null : strFromU8(files[name]!);
  };
  const workbook = text('xl/workbook.xml');
  const links = text('xl/_rels/workbook.xml.rels');
  if (workbook === null || links === null) throw new Error('This is not an Excel .xlsx file, or it is damaged');
  if (/<(?:\w+:)?workbookPr\b[^>]*\bdate1904="(?:1|true)"/.test(workbook)) {
    throw new Error('This file counts its dates from 1904. Turn off "Use 1904 date system" in Excel and save it again');
  }

  const targets = new Map(tags(links, 'Relationship').map((tag) => [tag.get('Id'), tag.get('Target') ?? '']));
  const shared = elements(text('xl/sharedStrings.xml') ?? '', 'si').map(({ body }) => plainText(body));
  return tags(workbook, 'sheet').flatMap((sheet) => {
    const target = targets.get(sheet.get('r:id') ?? [...sheet].find(([key]) => key.endsWith(':id'))?.[1]) ?? '';
    const xml = text(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    // A chart sheet has no cells.
    return xml === null ? [] : [{ name: sheet.get('name') ?? '', rows: readRows(xml, shared) }];
  });
}

function readRows(xml: string, shared: string[]): unknown[][] {
  const rows: unknown[][] = [];
  let next = 1;
  for (const { attributes, body } of elements(xml, 'row')) {
    const number = Number(attributes.get('r') ?? next);
    next = number + 1;
    const cells: unknown[] = [];
    for (const cell of elements(body, 'c')) {
      const letters = /^[A-Z]+/.exec(cell.attributes.get('r') ?? '')?.[0];
      const column = letters ? columnIndex(letters) : cells.length;
      while (cells.length < column) cells.push(null);
      cells[column] = readCell(cell.attributes.get('t') ?? 'n', cell.body, shared);
    }
    // A file with one stray cell far down should not fill the memory with empty rows.
    if (cells.every((value) => value === null)) continue;
    while (rows.length < number - 1) rows.push([]);
    rows[number - 1] = cells;
  }
  return rows;
}

function readCell(type: string, body: string, shared: string[]): unknown {
  if (type === 'inlineStr') return plainText(body);
  const value = elements(body, 'v')[0];
  if (!value) return null;
  const text = unescapeXml(value.body);
  if (type === 's') return shared[Number(text)] ?? null;
  if (type === 'b') return text === '1';
  // An error such as #N/A stays text, so it is reported as unreadable.
  if (type === 'str' || type === 'e' || type === 'd') return text;
  return text.trim() === '' || Number.isNaN(Number(text)) ? text : Number(text);
}

const columnIndex = (letters: string): number =>
  [...letters].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;

interface Element {
  attributes: Map<string, string>;
  body: string;
}

/** Elements of one name that don't contain each other, which holds for every element read here. */
function elements(xml: string, name: string): Element[] {
  const pattern = new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, 'g');
  return [...xml.matchAll(pattern)].map((m) => ({ attributes: readAttributes(m[1] ?? ''), body: m[2] ?? '' }));
}

const tags = (xml: string, name: string): Map<string, string>[] =>
  [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\s([^>]*)>`, 'g'))].map((m) => readAttributes(m[1]!));

const readAttributes = (text: string): Map<string, string> =>
  new Map([...text.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1]!, unescapeXml(m[2] ?? m[3] ?? '')]));

/** Joins formatted pieces of text. Phonetic guides (rPh) are not part of the value. */
const plainText = (xml: string): string =>
  elements(xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, ''), 't').map(({ body }) => unescapeXml(body)).join('');

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const unescapeXml = (text: string): string =>
  text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex?: string, decimal?: string, name?: string) =>
    name !== undefined ? (ENTITIES[name] ?? all) : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal)),
  );
const escapeXml = (text: string): string =>
  text.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Writes sheets with a header row each. The DATE and TIME columns of a count template are formatted for typing. */
export function writeXlsx(sheets: readonly Sheet[]): Uint8Array {
  const letter = (index: number): string =>
    index < 26 ? String.fromCharCode(65 + index) : letter(Math.floor(index / 26) - 1) + letter(index % 26);
  const sheetXml = ({ rows }: Sheet): string => {
    const headers = (rows[0] ?? []).map(String);
    const styles = headers.map((h) => (h === 'DATE' ? 1 : h === 'TIME' ? 2 : 3));
    const columns = headers.map((h, i) => {
      const style = styles[i];
      const width = style === 1 ? 12 : style === 2 ? 8 : Math.max(7, h.length + 2, ...rows.slice(1).map((r) => (typeof r[i] === 'string' ? r[i].length + 2 : 0)));
      return `<col min="${i + 1}" max="${i + 1}" width="${width}" style="${style}" customWidth="1"/>`;
    });
    const cells = headers.map((h, i) => `<c r="${letter(i)}1" s="4" t="inlineStr"><is><t>${escapeXml(h)}</t></is></c>`);
    const body = rows.slice(1).map((row, r) => {
      const values = row.map((v, i) => (typeof v === 'number' ? `<c r="${letter(i)}${r + 2}" s="${styles[i]}"><v>${v}</v></c>`
        : typeof v === 'string' && v !== '' ? `<c r="${letter(i)}${r + 2}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>` : ''));
      return `<row r="${r + 2}">${values.join('')}</row>`;
    });
    // The count template keeps its first three columns in view.
    const pane = headers.includes('TIME') ? 'xSplit="3" ySplit="1" topLeftCell="D2" activePane="bottomRight"' : 'ySplit="1" topLeftCell="A2" activePane="bottomLeft"';
    return `${HEADER}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ${pane} state="frozen"/></sheetView></sheetViews><cols>${columns.join('')}</cols><sheetData><row r="1">${cells.join('')}</row>${body.join('')}</sheetData></worksheet>`;
  };
  const format = (numberFormat: number, font = 0) =>
    `<xf numFmtId="${numberFormat}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="center"/></xf>`;
  const font = (bold: string) => `<font>${bold}<sz val="10"/><name val="Arial"/></font>`;
  const parts: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${SHEET_TYPE}.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets>${sheets.map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PACKAGE}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${OFFICE}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><fonts count="2">${font('')}${font('<b/>')}</fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>${format(14)}${format(20)}${format(0)}${format(0, 1)}</cellXfs></styleSheet>`,
  };
  sheets.forEach((sheet, i) => (parts[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(sheet)));
  return zipSync(
    Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml.startsWith('<?xml') ? xml : HEADER + xml)])),
  );
}
