import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { COUNT_TEMPLATE, fillCountTemplate } from '../../src/counts/template.ts';
import { readXlsx, writeTemplateXlsx } from '../../src/files/xlsx.ts';

const workbook = (sheet: string, extra: Record<string, string> = {}): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries({
    'xl/workbook.xml': '<workbook><sheets><sheet name="A &amp; B" sheetId="1" r:id="rId7"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId7" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
    ...extra,
  }).map(([name, xml]) => [name, strToU8(xml)])));

describe('reading an .xlsx file', () => {
  it('gives each kind of cell as stored', () => {
    const [sheet] = readXlsx(workbook(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>x &lt; y</t></is></c><c r="C1" s="3"><v>0.2916666666666667</v></c><c r="D1" t="b"><v>1</v></c><c r="E1" t="e"><v>#N/A</v></c><c r="F1"><f>A2+1</f><v>7</v></c><c r="G1"><f>A2</f></c></row>',
      { 'xl/sharedStrings.xml': '<sst><si><r><t>DA</t></r><r><t>TE</t></r><rPh sb="0" eb="1"><t>no</t></rPh></si></sst>' },
    ));
    expect(sheet).toEqual({ name: 'A & B', rows: [['DATE', 'x < y', 0.2916666666666667, true, '#N/A', 7, null]] });
  });

  it('keeps empty rows and columns in place', () => {
    const [sheet] = readXlsx(workbook('<row r="2"><c r="B2"/><c r="AB2"><v>5</v></c></row><row r="4"><c r="A4"><v>1</v></c></row><row r="900000"><c r="A900000" s="1"/></row>'));
    expect(sheet!.rows).toHaveLength(4);
    expect(sheet!.rows[0]).toEqual([]);
    expect(sheet!.rows[1]).toHaveLength(28);
    expect(sheet!.rows[1]![27]).toBe(5);
    expect(sheet!.rows[3]).toEqual([1]);
  });

  it('reads the default prefix some programs write', () => {
    const [sheet] = readXlsx(workbook('', {
      'xl/worksheets/sheet1.xml': '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1"><x:v>3</x:v></x:c></x:row></x:sheetData></x:worksheet>',
    }));
    expect(sheet!.rows).toEqual([[3]]);
  });

  it('refuses files it would misread', () => {
    expect(() => readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toThrow('older .xls file or has a password');
    expect(() => readXlsx(strToU8('a,b'))).toThrow('not an Excel .xlsx file');
    expect(() => readXlsx(zipSync({ 'a.txt': strToU8('a') }))).toThrow('not an Excel .xlsx file');
    const mac = workbook('', { 'xl/workbook.xml': '<workbook><workbookPr date1904="1"/><sheets/></workbook>' });
    expect(() => readXlsx(mac)).toThrow('dates from 1904');
  });
});

it('writes a blank template that reads back the same', () => {
  const bytes = writeTemplateXlsx(COUNT_TEMPLATE);
  expect(readXlsx(bytes)).toEqual(COUNT_TEMPLATE);
  expect(Object.keys(unzipSync(bytes))).toContain('xl/styles.xml');
});

it('writes the dates and times of a template filled in ahead', () => {
  const filled = fillCountTemplate({ dates: ['2030-01-15'], periods: [{ start: 0, end: 1440 }], nodes: [1, 2] });
  expect(readXlsx(writeTemplateXlsx(filled))).toEqual(filled);
});
