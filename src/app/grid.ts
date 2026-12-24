import type { ClipboardEvent, KeyboardEvent } from 'react';

export interface CellAt {
  row: number;
  column: number;
}

const at = (target: EventTarget): CellAt | null => {
  const { row, column } = (target as HTMLElement).dataset;
  return row === undefined || column === undefined ? null : { row: Number(row), column: Number(column) };
};

const focusCell = (from: HTMLElement, { row, column }: CellAt): boolean => {
  const box = from.closest('table')?.querySelector<HTMLInputElement>(`input[data-row="${row}"][data-column="${column}"]`);
  box?.focus();
  return box != null;
};

/** Excel keys in a table of boxes: arrows and Enter move, and Ctrl+D copies the cell above. */
export function gridKeys(e: KeyboardEvent<HTMLElement>, copyDown: (cell: CellAt) => void): void {
  const cell = at(e.target);
  if (!cell) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    copyDown(cell);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const box = e.target as HTMLInputElement;
  const all = box.selectionStart === 0 && box.selectionEnd === box.value.length;
  const move: Record<string, [number, number] | false> = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    Enter: [e.shiftKey ? -1 : 1, 0],
    ArrowLeft: (all || box.selectionEnd === 0) && [0, -1],
    ArrowRight: (all || box.selectionStart === box.value.length) && [0, 1],
  };
  const step = move[e.key];
  if (!step || (e.shiftKey && e.key !== 'Enter')) return;
  e.preventDefault();
  focusCell(box, { row: cell.row + step[0], column: cell.column + step[1] });
}

/** A block copied from Excel, as rows of cells. Thousands commas are taken out. */
export const parseBlock = (text: string): string[][] =>
  text
    .replace(/\r?\n$/, '')
    .split(/\r?\n/)
    .map((line) => line.split('\t').map((v) => v.trim().replace(/^\d{1,3}(,\d{3})+$/, (n) => n.replaceAll(',', ''))));

export function gridPaste(e: ClipboardEvent<HTMLElement>, paste: (cell: CellAt, block: string[][]) => void): void {
  const cell = at(e.target);
  if (!cell) return;
  e.preventDefault();
  paste(cell, parseBlock(e.clipboardData.getData('text')));
}
