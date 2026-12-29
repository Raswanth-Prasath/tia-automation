import { describe, expect, it } from 'vitest';
import { calculationReport, type PageSetup } from '../../src/report/report.ts';
import type { Study } from '../../src/study/study.ts';
import { iteTrips } from '../../src/study/trips.ts';
import { generateTrips } from '../../src/volumes/tripGeneration.ts';
import { landUse, run, site, year } from '../study/build.ts';

const page: PageSetup = { paper: 'Letter', orientation: 'landscape', date: 'January 15, 2030' };
const report = (change: Partial<Study> = {}, setup = page) => {
  const { s, results, plan, scenarios, files } = run({ futureYears: [year({ rate: '1.5' })], ...change });
  return { html: calculationReport({ study: s, results, plan, scenarios, files }, setup), scenarios, files };
};
/** The tables under a heading, as rows of text. */
const tables = (html: string, title: string): string[][][] => {
  const after = html.slice(html.indexOf(`<h3>${title}</h3>`));
  return [...after.slice(0, after.indexOf('</section>')).matchAll(/<table>.*?<\/table>/gs)].map(([t]) =>
    [...t!.matchAll(/<tr.*?<\/tr>/gs)].map(([r]) => [...r!.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((c) => c[1]!)));
};
const value = (text: string) => Number(text.replace('−', '-'));

describe('the calculation report', () => {
  it('shows parts that add up to every volume in the files', () => {
    const { html, files } = report();
    let compared = 0;
    for (const node of [1, 2, 3]) {
      const title = [...html.matchAll(/<h3>([^<]*, AM)<\/h3>/g)].map((m) => m[1]!).filter((t) => t.startsWith(`${node} `)).at(-1)!;
      // The counts come first under the same heading, so the scenarios are read from the last one.
      const rows = tables(html.slice(html.indexOf('Scenario volumes</h2>')), title).flat();
      const heads = rows[0]!;
      let scenario = '';
      let sum: number[] = [];
      for (const [label, ...cells] of rows.slice(1)) {
        if (cells.length === 0) { scenario = label!; sum = heads.slice(1).map(() => 0); continue; }
        if (/^(PHF|Heavy|Pedestrians)/.test(label!)) continue;
        const values = cells.map(value);
        const isTotal = /^(Existing|No Build|Build)$/.test(label!) && !(label === 'Existing' && !scenario.endsWith('Existing'));
        if (!isTotal) { sum = sum.map((v, i) => v + values[i]!); continue; }
        if (!scenario.endsWith('Existing')) expect(values, `${scenario} ${label} at ${node}`).toEqual(sum);
        expect(values.at(-1)).toBe(values.slice(0, -1).reduce((a, b) => a + b, 0));
        if (!scenario.endsWith(label!)) continue;
        const file = files.find((f) => f.result.scenario.name === scenario)!.file;
        heads.slice(1, -1).forEach((movement, i) => {
          expect(values[i]).toBe(file.values.find((v) => v.node === node && v.record === 'Volume' && v.movement === movement)!.value);
          compared++;
        });
      }
    }
    // Two intersections with 12 movements in 3 scenarios, and the driveway with 6 in 2.
    expect(compared).toBe(2 * 12 * 3 + 6 * 2);
  });
  it('shows the counts of the peak hour', () => {
    const title = /<h3>(1 [^<]*, AM)<\/h3>/.exec(report().html)![1]!;
    const [rows] = tables(report().html, title);
    const quarters = rows!.slice(1, 5).map((r) => r.slice(1).map(Number));
    expect(rows![5]!.slice(1).map(Number)).toEqual(quarters[0]!.map((_, i) => quarters.reduce((a, q) => a + q[i]!, 0)));
  });
  it('uses the paper that was picked', () => {
    expect(report().html).toContain('@page { size: letter landscape;');
    expect(report({}, { ...page, paper: 'A4', orientation: 'portrait' }).html).toContain('@page { size: A4 portrait;');
  });
  it('is marked as a draft while a file is stopped, and lists why', () => {
    expect(report().html).not.toContain('Draft');
    const { html } = report({ developments: [site({ landUses: [landUse({ trips: {} })] })] });
    expect(html).toContain('Draft: 1 of 3 scenarios and periods are not finished');
    expect(html).toContain('AM entering or exiting trips missing');
  });
  it('lists assumptions without a source, and keeps typed text as text', () => {
    const { html } = report({ name: 'A <b> & "C"', developments: [site({ landUses: [landUse({ source: 'Study <1>' })] })] });
    const rows = tables(html, 'Assumptions')[0]!;
    expect(rows.find((r) => r[0] === 'Trips')![3]).toBe('Study &lt;1&gt;');
    expect(rows.find((r) => r[0] === 'Growth rate')!.slice(3)).toEqual(['Missing', 'Confirmed']);
    expect(html).not.toContain('<b>');
  });
  it('can be made before anything is entered', () => {
    const { html } = report({ networks: [], existingNetwork: null, countFiles: [], developments: [], futureYears: [] });
    expect(html).toContain('Draft');
  });

  it('shows the rate or equation behind trips from the ITE file', () => {
    // Made-up data sets.
    const set = { code: 990, landUse: 'Made-up depot', setting: 'Rural', subcategory: 'All Sites', unit: 'Acres', studies: 12, sizes: { from: 10, to: 90 }, entering: 0.25, averageRate: 2 };
    const table = { problems: [], dataSets: [
      { ...set, periodCode: 'LINE', period: 'Morning', curve: { form: 'linear' as const, a: 3, b: -20, r2: 0.9 } },
      { ...set, periodCode: 'LOG', period: 'Evening', curve: { form: 'log' as const, a: 1, b: 0.5, r2: 0.8 } },
      { ...set, periodCode: 'WEAK', period: 'Noon', curve: { form: 'linear' as const, a: 3, b: 5, r2: 0.4 } },
    ] };
    const row = (periodCode: string, size: number, typedIn?: string) => {
      const made = generateTrips(table, { ...set, periodCode }, size, { lowestR2: 0.75, enoughStudies: 20 });
      if (!made.found) throw new Error(made.reason);
      const from = iteTrips(made);
      const use = landUse({
        code: '990', size: String(size), unit: 'Acres', trips: { am: { in: typedIn ?? String(from.in), out: String(from.out), passBy: '0', captureIn: '', captureOut: '' } },
        ite: { code: '990', size: String(size), unit: 'Acres', setting: 'Rural', subcategory: 'All Sites', periods: { am: from } },
      });
      return tables(report({ developments: [site({ landUses: [use] })] }).html, 'Site (Build only)')[1]![1]!;
    };
    const start = ['Shops', '990 40 Acres', 'Rural, All Sites', 'AM'];
    expect(row('LINE', 40)).toEqual([...start, 'Morning', 'fitted curve', 'T = 3 × 40 − 20', '–', '0.9', '12', '25%', '100', '25', '75']);
    expect(row('LOG', 40)).toEqual([...start, 'Evening', 'fitted curve', 'ln(T) = 1 × ln(40) + 0.5', '–', '0.8', '12', '25%', '66', '17', '49']);
    expect(row('WEAK', 40)).toEqual([...start, 'Noon', 'average rate', 'T = 2 × 40', '–', '0.4', '12', '25%', '80', '20', '60']);
    expect(row('LINE', 100)[7]).toBe('The size is outside the sites studied, 10 to 90');
    expect(row('LINE', 40, '30')[7]).toBe('Trips changed by hand after this');
    expect(report().html).not.toContain('Rate or equation');
  });
});
