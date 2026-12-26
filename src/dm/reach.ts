/**
 * Who a spell like Sleep reaches: it has so many hit points of creatures,
 * and takes the ones with the fewest first. Someone at 0 is out already.
 */
export function reachedBy(pool: number, hp: readonly (number | undefined)[]): boolean[] {
  const out = hp.map(() => false);
  let left = pool;
  const order = hp.flatMap((v, i) => (v !== undefined && v > 0 ? [{ v, i }] : [])).sort((a, b) => a.v - b.v);
  for (const { v, i } of order) {
    if (v > left) break;
    out[i] = true;
    left -= v;
  }
  return out;
}
