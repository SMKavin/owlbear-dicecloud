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
function onCharacter(char: CharacterData, prop: DCProp): boolean {
  return !prop.parentId || !char.byId.has(prop.parentId);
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
