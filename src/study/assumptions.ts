import { movementName, nodeName, type Results } from './results.ts';
import { endNodes, show } from './routing.ts';
import type { Plan, Step } from './scenarios.ts';
import { type DevelopmentEntry, type RestrictionEntry, slotKey, type Study } from './study.ts';

/** A value the engineer chose, which the report has to give a source for. */
export interface Assumption {
  key: string;
  name: string;
  /** What it is used for, such as a year or a land use. */
  where: string;
  value: string;
  source: string;
  confirmed: boolean;
  /** The step where the value itself is typed. */
  step: Step;
  setSource: (study: Study, text: string) => Study;
  /** Null while the value is missing or can't be used, so there is nothing to confirm. */
  confirm: ((study: Study, on: boolean) => Study) | null;
}

/** Every assumption of the study with its source, in the order of the steps. A source that is missing is empty, and never filled in. */
export function findAssumptions(study: Study, results: Results, plan: Plan): Assumption[] {
  const list: Assumption[] = [];
  /** The source and the confirmation are kept together, unless the study already has a place for one of them. */
  const add = (a: Pick<Assumption, 'key' | 'name' | 'where' | 'value' | 'step'>, own: Partial<Pick<Assumption, 'source' | 'confirmed' | 'setSource' | 'confirm'>> = {}) => {
    const { key, value } = a;
    const entry = study.sources[key] ?? { text: '', confirmed: '' };
    const set = (change: Partial<typeof entry>) => (s: Study): Study => ({ ...s, sources: { ...s.sources, [key]: { text: '', confirmed: '', ...s.sources[key], ...change } } });
    list.push({
      ...a, source: entry.text, confirmed: value !== '' && entry.confirmed === value,
      setSource: (s, text) => set({ text })(s),
      confirm: value === '' ? null : (s, on) => set({ confirmed: on ? value : '' })(s),
      ...own,
    });
  };
  const { periods, slots, network, future } = results;

  for (const { entry: d, landUses } of plan.developments) {
    const name = d.name.trim() || 'Development';
    for (const { entry: u, reduced, errors } of landUses) {
      add({
        key: `trips|${u.id}`, name: 'Trips', where: `${name}, ${u.name.trim() || 'land use'}`, step: 'trips',
        value: errors.length > 0 ? '' : periods.map((p) => {
          const t = u.trips[p.id]!;
          const capture = d.capture && !u.net ? `, internal capture ${t.captureIn.trim()}% in and ${t.captureOut.trim()}% out` : '';
          const passBy = reduced[p.id]!.passByCars > 0 ? `, pass-by ${t.passBy.trim()}${u.passByInput === 'percent' ? '%' : ''}` : '';
          return `${p.name} ${t.in.trim()} in and ${t.out.trim()} out${capture}${passBy}${u.net ? ', already reduced' : ''}`;
        }).join('; '),
      }, {
        source: u.source,
        setSource: (s, source) => ({ ...s, developments: s.developments.map((x) => (x.id === d.id ? { ...x, landUses: x.landUses.map((l) => (l.id === u.id ? { ...l, source } : l)) } : x)) }),
      });
    }
  }

  add({ key: 'peakHour', name: 'Peak hour', where: periods.map((p) => p.name).join(', '), value: study.peakHour === 'common' ? 'One hour for all intersections' : 'Its own hour at each intersection', step: 'setup' });
  const typed = results.nodes.flatMap((node) => periods.flatMap((p) => {
    const slot = slots.get(slotKey(node, p.id));
    const percent = study.truckPercents[slotKey(node, p.id)]?.trim() ?? '';
    return slot?.date && !slot.trucksCounted ? [{ node, period: p.name, percent }] : [];
  }));
  if (typed.length > 0) {
    add({
      key: 'trucks', name: 'Heavy vehicle % where trucks were not counted', where: typed.length === 1 ? nodeName(network, typed[0]!.node) : `${typed.length} counts`, step: 'counts',
      value: typed.some((t) => t.percent === '') ? '' : typed.map((t) => `${t.node} ${t.period} ${t.percent}%`).join(', '),
    }, { source: study.truckSource, setSource: (s, truckSource) => ({ ...s, truckSource }) });
  }

  for (const y of future.years) {
    const { entry } = y;
    const change = (value: Partial<typeof entry>) => (s: Study): Study => ({ ...s, futureYears: s.futureYears.map((x) => (x.id === entry.id ? { ...x, ...value } : x)) });
    add({ key: `growth|${entry.id}`, name: 'Growth rate', where: entry.year.trim() || 'New year', value: y.factor === null ? '' : `${entry.rate.trim()}% a year, ${entry.method}`, step: 'growth' }, {
      source: entry.source, confirmed: y.confirmed, setSource: (s, source) => change({ source })(s),
      confirm: y.factor === null ? null : (s, on) => change({ confirmed: on ? y.signature : '' })(s),
    });
  }
  // These three are confirmed together on Growth and PHF.
  const settings = { confirmed: future.settingsConfirmed, confirm: (s: Study, on: boolean): Study => ({ ...s, settingsConfirmed: on ? future.settingsSignature : '' }) };
  add({ key: 'phf', name: 'PHF and heavy vehicle %', where: 'Counted intersections', value: `By ${study.phfMethod}. Under ${study.cutoff.trim()} vph, from the larger group`, step: 'growth' }, settings);
  add({ key: 'defaultTrucks', name: 'Heavy vehicle % with no vehicles', where: 'Counted intersections', value: `${study.defaultTruckPercent.trim()}%`, step: 'growth' }, settings);
  if (plan.area.intersections.some((i) => !i.counted)) {
    add({ key: 'uncounted', name: 'PHF and heavy vehicle % without a count', where: 'New driveways and streets', value: `${study.uncountedPhf.trim()} and ${study.uncountedTrucks.trim()}%`, step: 'growth' }, settings);
  }
  if (study.heldNode !== null) add({ key: 'balance', name: 'Volumes balanced', where: 'Counted intersections', value: `Intersection ${study.heldNode} keeps its count`, step: 'growth' });
  if (study.roundUp) add({ key: 'round', name: 'Rounding', where: 'Future volumes', value: 'Up to the next 5', step: 'growth' });

  for (const r of plan.routing) {
    const where = r.development.name.trim() || 'Development';
    const usable = r.errors.length === 0;
    add({ key: `distribution|${r.development.id}`, name: 'Trip distribution', where, value: usable ? distributionText(r.development, plan) : '', step: 'distribution' });
    const passBy = Object.entries(r.development.passBy).filter(([, v]) => v.trim() !== '' && Number(v) !== 0);
    if (r.distribution.routes.some((x) => x.kind === 'passBy')) {
      add({ key: `passBy|${r.development.id}`, name: 'Pass-by by direction', where, value: usable ? passBy.map(([d, v]) => `${d} ${v.trim()}%`).join(', ') : '', step: 'distribution' });
    }
  }
  for (const { entry, path } of plan.restrictions) {
    const from = study.futureYears.find((y) => y.id === entry.year)?.year.trim();
    add({
      key: `closed|${entry.id}`, name: 'Closed turn', where: `Intersection ${entry.node || '–'}`, step: 'distribution',
      value: typeof path === 'string' ? '' : `${turnName(entry, plan)}, U-turn at ${entry.uturn}${entry.year === '' ? '' : `, from ${from ?? '–'}`}`,
    });
  }
  return list;
}

function turnName({ node, movement }: RestrictionEntry, plan: Plan): string {
  const { network, matches } = plan.routes!;
  const [from, to] = movement.split('>').map((leg) => matches[node]!.legs[leg]!);
  return movementName(network, matches[node]!.node, from!, to!) ?? movement;
}

function distributionText(d: DevelopmentEntry, plan: Plan): string {
  const ends = plan.routes ? endNodes(plan.routes.network) : [];
  const nameOf = (node: string | number) => ends.find((e) => e.node === Number(node))?.name ?? `node ${node}`;
  const text = (typed: Record<string, string>) => Object.entries(typed).filter(([, v]) => v.trim() !== '' && Number(v) !== 0).map(([n, v]) => `${nameOf(n)} ${v.trim()}%`);
  if (d.routing === 'percent') return `${[...text(d.gateways), ...(d.outside.trim() ? [`outside the network ${d.outside.trim()}%`] : [])].join(', ')}. Driveways: ${text(d.driveways).join(', ')}`;
  const routes = plan.routing.find((r) => r.development === d)?.routes ?? [];
  return routes.map((r) => `${r.kind} ${r.nodes.length === 0 ? 'outside the network' : `${nameOf(r.nodes[0]!)} to ${nameOf(r.nodes.at(-1)!)}`} ${show(100 * r.share)}`).join(', ');
}
