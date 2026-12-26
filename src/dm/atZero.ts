/** Damage a character takes with no hit points left, by the 2014 rules, as its sheet is told of it (sheet/store.ts counts it). */
export interface Struck {
  note: { n: number; crit?: boolean };
  /** How many death saves that fails. */
  failed: number;
  text: string;
}

/** `was`: what it had before this. Undefined: it isn't hurt below 0. */
export function struckAtZero(was: { hp?: number; maxHp?: number; tempHp?: number }, damage: number, crit = false): Struck | undefined {
  const hp = was.hp ?? 0;
  const over = damage - hp - (was.tempHp ?? 0);
  if (over <= 0) return undefined;
  const outright = !!was.maxHp && over >= was.maxHp;
  // Dropping to 0 is all that happens, unless it's as much again as the maximum
  if (hp > 0 && !outright) return undefined;
  const failed = outright ? 3 : crit ? 2 : 1;
  return { note: { n: over, ...(crit ? { crit } : {}) }, failed, text: outright ? "as much damage as its maximum: killed outright" : failed > 1 ? "two failed death saves" : "a failed death save" };
}
