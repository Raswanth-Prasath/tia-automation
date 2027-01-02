import { readXlsx } from '../files/xlsx.ts';
import { networkOf } from '../study/results.ts';
import type { CountFile, NetworkFile } from '../study/study.ts';
import { decodeBytes } from '../synchro/encoding.ts';

export type Upload = { count: CountFile } | { network: NetworkFile };

/** Reads one dropped file, or throws the reason it can't be used. */
export async function readUpload(file: File): Promise<Upload> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const base = { id: crypto.randomUUID(), name: file.name };
  if (/\.xlsx$/i.test(file.name)) {
    const sheets = readXlsx(bytes);
    if (!sheets.some((s) => s.name.trim().toLowerCase() === 'vehicles')) throw new Error('No Vehicles sheet. Use the count template');
    return { count: { ...base, sheets, trucksIncluded: null, nodes: {}, names: {} } };
  }
  if (/\.csv$/i.test(file.name)) {
    const network: NetworkFile = { ...base, ...decodeBytes(bytes) };
    if (networkOf(network).nodes.length === 0) throw new Error('No [Nodes] section. Save a combined UTDF CSV from Synchro');
    return { network };
  }
  if (/\.xls$/i.test(file.name)) throw new Error('Not a count template. Copy the counts into the template (.xlsx)');
  throw new Error('Not a count template (.xlsx) or a Synchro network (.csv)');
}
