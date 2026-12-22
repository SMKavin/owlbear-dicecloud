/**
 * What a caster brings to an effect: the save DC of its spells, its
 * spellcasting modifier, proficiency bonus and level. From the open sheet,
 * from what a character's player shares, or from a monster's stat block.
 */
import { type Monster, abilityMod } from "../../dm/monster";
import type { TokenVitals } from "../../obr/ids";
import { ABILITIES, type EffectDef, numText } from "../../rules";
import { abilityModifiers, classLevels, spellNumbers } from "../../sheet/numbers";
import type { CharacterStore } from "../../sheet/store";

export interface Caster {
  dc?: number;
  /** Its spellcasting modifier. */
  cast?: number;
  prof?: number;
  level?: number;
  /** Its six ability modifiers. */
  mods?: readonly number[];
  /** Levels by class. */
  classes?: Readonly<Record<string, number>>;
}

/** The proficiency bonus at a level (or a challenge rating). */
const bonusAt = (level: number | undefined) => (level === undefined ? undefined : 2 + Math.floor((Math.max(1, Math.ceil(level)) - 1) / 4));

/** `spellId`: the spell that was cast, for the list it's on. */
export function casterOfSheet(store: CharacterStore | undefined, spellId?: string): Caster {
  const sheet = store?.sheet;
  if (!sheet) return {};
  return { ...spellNumbers(sheet, spellId), prof: Number(sheet.proficiencyBonus) || undefined, level: Number(sheet.level) || undefined, mods: abilityModifiers(sheet), classes: classLevels(sheet) };
}

export function casterOfVitals(v: Pick<TokenVitals, "dc" | "cast" | "lvl" | "mods" | "cls"> | undefined): Caster {
  return v ? { dc: v.dc, cast: v.cast, prof: bonusAt(v.lvl), level: v.lvl, mods: v.mods, classes: v.cls } : {};
}

const SHORT = ["str", "dex", "con", "int", "wis", "cha"] as const;

/** From "Its spellcasting ability is Wisdom (spell save DC 13, +5 to hit with spell attacks)". */
export function casterOfMonster(m: Monster | null | undefined): Caster {
  if (!m) return {};
  const mods = SHORT.map((a) => abilityMod(m.abilities[a] ?? 10));
  const out: Caster = { mods, prof: m.proficiencyBonus ?? bonusAt(m.cr), level: Math.max(1, Math.floor(m.cr)) };
  for (const a of [...(m.traits ?? []), ...(m.actions ?? []), ...(m.bonusActions ?? [])]) {
    const said = /spell save DC (\d+)/i.exec(a.desc);
    if (!said) continue;
    out.dc = Number(said[1]);
    // The last ability named before it: "using Charisma as the spellcasting ability (spell save DC 17)"
    const named = [...a.desc.slice(0, said.index).matchAll(/\b(int|wis|cha)(?:elligence|dom|risma)?\b/gi)].pop();
    if (named) out.cast = mods[SHORT.indexOf(named[1].toLowerCase() as (typeof SHORT)[number])];
    const level = /(\d+)(?:st|nd|rd|th)[- ]level spellcaster/i.exec(a.desc);
    if (level) out.level = Number(level[1]);
    break;
  }
  return out;
}

/**
 * The number an effect asks for, as this caster has it: "3", or dice to roll
 * ("1d10 + 5"). `damage`: what the spell just dealt.
 */
export function numFor(def: EffectDef | undefined, c: Caster, damage?: number): string | undefined {
  const mods = Object.fromEntries(ABILITIES.map((a, i) => [a, c.mods?.[i]]));
  return numText(def?.numFrom, { ...mods, ...c.classes, spell: c.cast, proficiency: c.prof, level: c.level, damage });
}

/** The choice that goes by its level: Rage's +3 for a 9th-level barbarian, a bard's d8. */
export function pickFor(def: EffectDef | undefined, c: Caster): string | undefined {
  const level = def?.pickAt && c.classes?.[def.pickAt.of];
  if (!def?.pickAt || !level) return undefined;
  return def.picks?.[Math.max(0, def.pickAt.levels.filter((l) => level >= l).length - 1)];
}

/** Its save DC, for a spell. */
export const dcFor = (def: EffectDef | undefined, c: Caster): number | undefined => def?.dc ?? (def?.kind === "spell" ? c.dc : undefined);
