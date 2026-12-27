/**
 * Effects (DiceCloud buffs) on the character.
 *
 * An action holds a buff as a template: using the action makes DiceCloud copy
 * it onto the character itself. Using it again adds another copy, which in
 * play is nearly always a mistake (two Rage buffs give the bonus twice, and
 * 5e doesn't stack the same effect), so the sheet looks for a copy first.
 */
import type { CharacterData, DCProp } from "./types";

function tagKey(prop: DCProp): string {
  return [...(Array.isArray(prop.tags) ? prop.tags : [])].map(String).sort().join("\u0000");
}

/** Whether two buffs are the same effect: same name and tags. */
export function sameEffect(a: DCProp, b: DCProp): boolean {
  return a.type === "buff" && b.type === "buff" && (a.name ?? "") === (b.name ?? "") && tagKey(a) === tagKey(b);
}

/** Applied buffs sit on the character itself, not inside a feature or action. */
export function onCharacter(char: CharacterData, prop: DCProp): boolean {
  return !prop.parentId || !char.byId.has(prop.parentId);
}

const NUMBERS = new Set(["effect", "damageMultiplier", "proficiency", "attribute", "skill"]);
/** What's in these only comes when they're used. */
const TO_USE = new Set(["action", "spell", "trigger", "buff"]);

/**
 * Whether a buff (or a switch) changes numbers on the sheet, rather than only
 * describing something: libraries have plenty that are just a reminder. What
 * waits behind a switch that's off doesn't (Guidance, until it's used).
 */
export function changesTheSheet(char: CharacterData, prop: DCProp): boolean {
  const inside = [prop._id];
  for (let i = 0; i < inside.length && i < 500; i++) {
    for (const p of char.props) {
      // (All of a buff that isn't on is inactive)
      if (p.parentId !== inside[i] || p.removed || p.deactivatedBySelf || (p.inactive && !prop.inactive)) continue;
      if (NUMBERS.has(p.type) && !(p.type === "effect" && p.operation === "conditional")) return true;
      if (!TO_USE.has(p.type)) inside.push(p._id);
    }
  }
  return false;
}

/**
 * Whether something that's there all the time (a cloak that's worn, an aura)
 * changes numbers now. What only waits inside it to be used doesn't count.
 */
export function countsNow(char: CharacterData, prop: DCProp): boolean {
  if (prop.inactive || prop.removed) return false;
  const inside = [prop._id];
  for (let i = 0; i < inside.length && i < 200; i++) {
    for (const p of char.props) {
      if (p.parentId !== inside[i] || p.removed || p.inactive) continue;
      if (p.type === "damageMultiplier" || p.type === "proficiency" || (p.type === "effect" && p.operation !== "conditional")) return true;
      inside.push(p._id);
    }
  }
  return false;
}

/** Copies of this effect that are on the character now, oldest first. */
export function activeCopies(char: CharacterData, effect: DCProp): DCProp[] {
  return char.props.filter(
    (p) => p.type === "buff" && !p.inactive && !p.removed && onCharacter(char, p) && sameEffect(p, effect),
  );
}

/** Effects on the character grouped by effect, for showing one chip per effect. */
export function groupEffects(buffs: DCProp[]): DCProp[][] {
  const groups: DCProp[][] = [];
  for (const buff of buffs) {
    const group = groups.find((g) => sameEffect(g[0], buff));
    if (group) group.push(buff);
    else groups.push([buff]);
  }
  return groups;
}
