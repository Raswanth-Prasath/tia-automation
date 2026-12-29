import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const APP = new URL('../../src/app/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, APP), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const styles = read('styles.css');
const screens = readdirSync(APP).filter((f) => f.endsWith('.tsx'));
const names = new Set([...read('tokens.css').matchAll(/(--[\w-]+):/g)].map((m) => m[1]));

const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/gi;
/** Sizes that must come from tokens.css. Widths are free. */
const SIZED = /^(?:padding|margin|gap|row-gap|column-gap|border|outline|font|font-size|min-height|height)$|^(?:padding|margin|border)-/;
/** What a size may hold besides a token. A whole window (100vh) is allowed. */
const sizes = (value: string) => value.replace(/var\([^)]*\)/g, '').match(/\d*\.?\d+(?:px|rem|em|pt)\b/g) ?? [];

describe('design rules', () => {
  it('styles.css takes every size and color from tokens.css', () => {
    const wrong = [...styles.matchAll(/([a-z-]+):\s*([^;{}]+);/g)]
      .filter(([, property, value]) => value!.match(COLOR) || (SIZED.test(property!) && sizes(value!).length > 0))
      .map((m) => m[0]);
    expect(wrong).toEqual([]);
  });

  it.each(screens)('%s has no color or text size of its own', (file) => {
    const code = read(file);
    expect(code.match(COLOR) ?? []).toEqual([]);
    expect(code.match(/fontSize=(?!"var\()[^\s>]+|fontSize:\s*[^,}]+|borderRadius:\s*[^,}]+/g) ?? []).toEqual([]);
  });

  it('every name used is in tokens.css', () => {
    const used = [styles, ...screens.map(read)].flatMap((text) => [...text.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
    expect([...new Set(used)].filter((name) => !names.has(name))).toEqual([]);
    expect([...names].filter((name) => !used.includes(name!))).toEqual([]);
  });
});
