export function limits(values: number[]) {
  let min = Infinity, max = -Infinity;
  for (const n of values) {
    if (!Number.isFinite(n)) continue;
    min = Math.min(min, n);
    max = Math.max(max, n);
  }
  return min <= max ? [min, max] : [];
}
