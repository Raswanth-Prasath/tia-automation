/**
 * Rounds halves away from zero, as Excel's ROUND does.
 * The small nudge stops a value such as 1.005 from rounding down only because
 * a computer stores it as 1.00499999.
 */
export function round(value: number, decimals = 0): number {
  if (!Number.isFinite(value)) throw new Error(`Cannot round ${value}`);
  const scale = 10 ** decimals;
  const size = Math.floor(Math.abs(value) * scale + 0.5 + 1e-9) / scale;
  return size === 0 ? 0 : Math.sign(value) * size;
}

/**
 * Rounds a list of volumes to whole vehicles so that they add up to `total` exactly.
 * The vehicles left over go to the volumes with the largest decimals.
 * In a tie the smaller volume gets one first, because one vehicle matters more there.
 */
export function roundToTotal(values: readonly number[], total: number): number[] {
  const sum = values.reduce((a, b) => a + b, 0);
  if (!Number.isInteger(total) || Math.abs(sum - total) > 1e-6) {
    throw new Error(`The values add up to ${sum}, not to a whole total of ${total}`);
  }
  if (values.some((v) => v < 0)) throw new Error('A volume cannot be negative');
  const whole = values.map((v) => Math.floor(v + 1e-9));
  const left = total - whole.reduce((a, b) => a + b, 0);
  values
    .map((v, i) => ({ i, decimals: v - whole[i]! }))
    .sort((a, b) =>
      Math.abs(a.decimals - b.decimals) > 1e-9 ? b.decimals - a.decimals : values[a.i]! - values[b.i]! || a.i - b.i,
    )
    .slice(0, left)
    .forEach(({ i }) => (whole[i]! += 1));
  return whole;
}
