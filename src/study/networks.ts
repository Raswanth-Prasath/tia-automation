import { networkOf } from './results.ts';
import { linkTyped } from './scope.ts';
import type { NetworkFile, Study } from './study.ts';

/** Puts another network, or none, wherever the study uses this one. */
function swap(study: Study, id: string, next: string | null): Study {
  const other = (used: string | null) => (used === id ? next : used);
  return {
    ...study,
    existingNetwork: other(study.existingNetwork),
    routeNetwork: other(study.routeNetwork),
    futureYears: study.futureYears.map((y) => ({ ...y, network: other(y.network) })),
    improvements: study.improvements.map((m) => ({ ...m, network: other(m.network) })),
  };
}

export const setExisting = (study: Study, file: NetworkFile): Study => linkTyped({ ...study, existingNetwork: file.id }, networkOf(file));

export function addNetworks(study: Study, files: NetworkFile[]): Study {
  const all = { ...study, networks: [...study.networks, ...files] };
  // With one network there is nothing to choose. With more, the engineer says which is Existing.
  return study.existingNetwork === null && all.networks.length === 1 ? setExisting(all, all.networks[0]!) : all;
}

/** A new file for the same place. It has its own id, so what was confirmed for the old one is checked again. */
export function replaceNetwork(study: Study, id: string, file: NetworkFile): Study {
  const next = swap({ ...study, networks: study.networks.map((n) => (n.id === id ? file : n)) }, id, file.id);
  return next.existingNetwork === file.id ? linkTyped(next, networkOf(file)) : next;
}

export const removeNetwork = (study: Study, id: string): Study => swap({ ...study, networks: study.networks.filter((n) => n.id !== id) }, id, null);
