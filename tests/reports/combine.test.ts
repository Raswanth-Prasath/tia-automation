import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { combineReports, type PageOfScenario } from '../../src/reports/combine.ts';
import { readReports, type ReportPage } from '../../src/reports/report.ts';

const read = (name: string) => readReports(readFileSync(new URL(`../fixtures/reports/${name}.txt`, import.meta.url), 'utf8'));
const [hcm, hcmFails] = read('signals hcm') as [ReportPage, ReportPage];
const [lvt, lvtSkewed] = read('signals synchro') as [ReportPage, ReportPage];
const [stop] = read('stops hcm') as [ReportPage];
const at = (scenario: string, ...pages: ReportPage[]): PageOfScenario[] => pages.map((page) => ({ scenario, page: { ...page, node: 1 } }));
const both = { 'No Build': [1], Build: [1] };

describe('one method per intersection', () => {
  it('uses HCM 7th when every scenario has it, with the queue from the other report', () => {
    const [result] = combineReports([...at('No Build', hcm, lvt), ...at('Build', hcm, lvt)], both);
    expect(result).toMatchObject({ method: 'hcm', why: '', missing: [], problems: [] });
    const rows = Object.fromEntries(result!.scenarios[1]!.movements.map((m) => [m.name, m]));
    expect(rows.SBL).toMatchObject({ delay: 88.6, los: 'F', queue95: 188, queueFlag: '#', queueOf: 'SBL', storage: 125 });
    // Shared lanes: the HCM names WBL and NBR where Synchro names WBT and NBT.
    expect(rows.WBL).toMatchObject({ delay: 56.1, queue95: 44, queueOf: 'WBT' });
    expect(rows.NBR).toMatchObject({ delay: 25.2, queue95: 231, queueOf: 'NBT' });
  });
  it("uses Synchro's own results everywhere when HCM 7th fails in one scenario", () => {
    const fails = { ...hcm, movements: [], delay: null, los: null, noResult: hcmFails.noResult };
    const [result] = combineReports([...at('No Build', hcm, lvt), ...at('Build', fails, lvt)], both);
    expect(result!.method).toBe('synchro');
    expect(result!.why).toMatch(/^Build: HCM 7th Edition/);
    expect(result!.scenarios.map((s) => s.delay)).toEqual([26, 26]);
    expect(combineReports(at('Build', hcmFails, lvtSkewed), { Build: [1] })[0]).toMatchObject({ method: 'synchro' });
  });
  it('allows a stop in one scenario and a signal in another', () => {
    const [result] = combineReports([...at('No Build', stop), ...at('Build', hcm, lvt)], both);
    expect(result!.scenarios.map((s) => s.control)).toEqual(['two-way stop', 'signal']);
  });
});

describe('what is missing', () => {
  it('names each report still to export, and gives no result until then', () => {
    expect(combineReports(at('Build', hcm), both)[0]).toMatchObject({ method: null, scenarios: [], missing: ['No Build: no report', 'Build: Lanes, Volumes, Timings'] });
    expect(combineReports(at('Build', lvt), { Build: [1] })[0]).toMatchObject({ method: null, missing: ['Build: HCM 7th'] });
    expect(combineReports([], { Build: [7] })).toMatchObject([{ node: 7, missing: ['Build: no report'] }]);
  });
  it('asks for an intersection only in the scenarios that have it', () => {
    expect(combineReports(at('Build', stop), { 'No Build': [], Build: [1] })[0]).toMatchObject({ method: 'hcm', missing: [] });
  });
  it('finds two reports of one page, and reports with different volumes', () => {
    expect(combineReports(at('Build', hcm, lvt, lvt), { Build: [1] })[0]!.problems).toEqual(['Build: the Lanes, Volumes, Timings report is there 2 times']);
    const other = { ...lvt, volumes: { ...lvt.volumes, EBT: 421 } };
    expect(combineReports(at('Build', hcm, other), { Build: [1] })[0]!.problems[0]).toMatch(/different volumes on EBT/);
  });
});
