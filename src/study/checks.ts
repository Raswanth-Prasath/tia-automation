import type { MergeFile } from '../synchro/merge.ts';
import { GAP_LIMIT } from './future.ts';
import { movementName, type Results } from './results.ts';
import type { ExportFile, Plan, ScenarioResult } from './scenarios.ts';

/** Cars that leave one intersection and arrive at the next one on the road, in one scenario and period. */
export interface RoadCheck {
  from: number;
  to: number;
  sent: number;
  arriving: number;
  /** Intersections on the way that have no volumes, where cars can turn off. */
  between: number[];
  /** Over both limits, so worth a look. Driveways and streets that nobody counted are the usual reason. */
  over: boolean;
}

export interface ScenarioCheck {
  result: ScenarioResult;
  /** The Synchro file that the volumes were checked against. */
  network: string;
  roads: RoadCheck[];
  /** Turns onto or off a road with 0 lanes in this network. */
  closedLanes: MergeFile['closedLanes'];
  /** Build volumes that are lower than No Build in the same year. */
  lower: { node: number; movement: string; noBuild: number; build: number }[];
}

/** Checks the volumes of every scenario against its own network, never against the one of today. Scenarios without volumes are left out. */
export function findChecks(results: Results, plan: Plan, scenarios: ScenarioResult[], files: ExportFile[], networkName: (id: string) => string): ScenarioCheck[] {
  return scenarios.flatMap((result): ScenarioCheck[] => {
    const here = plan.area.networks.get(result.networkId);
    const { volumes, scenario, period } = result;
    if (!here || Object.keys(volumes).length === 0) return [];
    const total = (id: string, leg: string, side: 'from' | 'to') =>
      here.intersections.find((i) => i.id === id)!.movements.filter((m) => m[side] === leg).reduce((sum, m) => sum + (volumes[id]?.[m.id] ?? 0), 0);
    const roads = here.roads.flatMap(({ a, b, between }) => [[a, b, between] as const, [b, a, [...between].reverse()] as const]).map(([from, to, between]): RoadCheck => {
      const [sent, arriving] = [total(from.intersection, from.leg, 'to'), total(to.intersection, to.leg, 'from')];
      const difference = Math.abs(sent - arriving);
      return {
        from: Number(from.intersection), to: Number(to.intersection), sent, arriving, between,
        over: difference > GAP_LIMIT.vehicles && difference > (GAP_LIMIT.percent / 100) * sent,
      };
    });
    const before = scenario.kind === 'build' || scenario.kind === 'improved'
      ? scenarios.find((s) => s.scenario.kind === 'no build' && s.scenario.year === scenario.year && s.period.id === period.id)?.volumes ?? {} : {};
    const lower = here.intersections.flatMap(({ id, movements }) => movements.flatMap((m) => {
      const [noBuild, build] = [before[id]?.[m.id], volumes[id]?.[m.id]];
      if (noBuild === undefined || build === undefined || build >= noBuild) return [];
      const { node, legs } = here.matches[id]!;
      return [{ node, movement: movementName(here.network, node, legs[m.from]!, legs[m.to]!) ?? m.id, noBuild, build }];
    }));
    return [{ result, network: networkName(result.networkId), roads, closedLanes: files.find((f) => f.result === result)?.file.closedLanes ?? [], lower }];
  });
}
