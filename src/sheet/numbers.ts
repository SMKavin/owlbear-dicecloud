/** Numbers the sheet has from DiceCloud that effects need to know more about: how the AC is made up, what the character resists. */
import type { CharacterData, DCProp } from "../dicecloud/types";
import type { AcParts, Defenses } from "../engine/situation";
import { type Sheet, passiveScore } from "./model";

function isArmor(char: CharacterData, effect: DCProp): boolean {
  let at: DCProp | undefined = effect;
  for (let i = 0; at?.parentId && i < 50; i++) {
    at = char.byId.get(at.parentId);
    if (at?.type === "item") return !/shield/i.test(`${at.name ?? ""} ${(at.tags ?? []).join(" ")}`);
  }
  return false;
}

/**
 * What the Armor Class starts from (10 + Dexterity, armor, Unarmored
 * Defense) and whether that's armor. The rest of it is a shield and other
 * bonuses, which Mage Armor leaves as they are.
 */
export function acParts(char: CharacterData | undefined, sheet: Pick<Sheet, "ac" | "abilities">): AcParts {
  const dex = Number(sheet.abilities.find((a) => a.variableName === "dexterity")?.modifier);
  const out: AcParts = { dex: Number.isFinite(dex) ? dex : undefined };
  if (!char || sheet.ac === undefined) return out;
  const armor = char.props.find((p) => p.type === "attribute" && p.variableName === "armor" && !p.inactive && !p.removed && !p.overridden);
  const bases = char.props.filter((p) => p.type === "effect" && !p.inactive && !p.removed && p.operation === "base" && Array.isArray(p.stats) && p.stats.includes("armor"));
  const values = [armor?.baseValue?.value, ...bases.map((b) => b.amount?.value)].map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (values.length) out.base = Math.min(sheet.ac, Math.max(...values));
  if (bases.some((b) => isArmor(char, b))) out.armored = true;
  return out;
}

/** What the character resists by itself; with "*" only from nonmagical attacks. */
export function defensesOf(char: CharacterData | undefined): Defenses {
  const out = { resist: new Set<string>(), immune: new Set<string>(), weak: new Set<string>() };
  for (const p of char?.props ?? []) {
    if (p.type !== "damageMultiplier" || p.inactive || p.removed) continue;
    const to = p.value === 0 ? out.immune : p.value === 0.5 ? out.resist : p.value === 2 ? out.weak : undefined;
    const plain = (p.excludeTags ?? []).some((t: unknown) => /magical/i.test(String(t)));
    for (const t of p.damageTypes ?? []) to?.add(`${String(t).toLowerCase()}${plain ? "*" : ""}`);
  }
  return { resist: [...out.resist], immune: [...out.immune], weak: [...out.weak] };
}

const SIX = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];

/** The six saving throws, in the usual order, so the GM can roll one for a character. */
export function saveBonuses(sheet: Pick<Sheet, "saves" | "abilities">): number[] | undefined {
  const out = SIX.map((a) => {
    const save = sheet.saves.find((s) => s.variableName === `${a}Save` || s.ability === a);
    return Number(save?.value ?? sheet.abilities.find((x) => x.variableName === a)?.modifier);
  });
  return out.every(Number.isFinite) ? out : undefined;
}

/** The six ability modifiers, for checks. */
export function abilityModifiers(sheet: Pick<Sheet, "abilities">): number[] | undefined {
  const out = SIX.map((a) => Number(sheet.abilities.find((x) => x.variableName === a)?.modifier));
  return out.every(Number.isFinite) ? out : undefined;
}

/** The eighteen skills in words, in the order a character's token has them. */
export const SKILL_NAMES: readonly string[] = [
  "acrobatics",
  "animal handling",
  "arcana",
  "athletics",
  "deception",
  "history",
  "insight",
  "intimidation",
  "investigation",
  "medicine",
  "nature",
  "perception",
  "performance",
  "persuasion",
  "religion",
  "sleight of hand",
  "stealth",
  "survival",
];

const wordsOf = (variableName: string | undefined) => variableName?.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim().toLowerCase();
export const skillNamed = (sheet: Pick<Sheet, "skills">, name: string): DCProp | undefined => sheet.skills.find((s) => wordsOf(s.variableName) === name || s.name?.toLowerCase() === name);

/** Its skills' bonuses, so the GM can roll one for a character. Undefined if the sheet has none of the usual ones. */
export function skillBonuses(sheet: Pick<Sheet, "skills" | "abilities">): number[] | undefined {
  if (!sheet.skills.some((s) => SKILL_NAMES.includes(wordsOf(s.variableName) ?? ""))) return undefined;
  const mods = abilityModifiers(sheet);
  return SKILL_NAMES.map((n) => {
    const v = Number(skillNamed(sheet, n)?.value);
    // One the sheet doesn't have is its ability's
    return Number.isFinite(v) ? v : (mods?.[SKILL_ABILITY[n]] ?? 0);
  });
}
const SKILL_ABILITY: Readonly<Record<string, number>> = { acrobatics: 1, "animal handling": 4, arcana: 3, athletics: 0, deception: 5, history: 3, insight: 4, intimidation: 5, investigation: 3, medicine: 4, nature: 3, perception: 4, performance: 5, persuasion: 5, religion: 3, "sleight of hand": 1, stealth: 1, survival: 4 };

/** The ability a skill goes with. */
export const abilityOfSkill = (name: string) => SIX[SKILL_ABILITY[name] ?? 0] as "strength" | "dexterity" | "constitution" | "intelligence" | "wisdom" | "charisma";

/** Passive Perception, Investigation and Insight. */
export function passives(sheet: Pick<Sheet, "skills">): number[] | undefined {
  const out = ["perception", "investigation", "insight"].map((n) => {
    const skill = skillNamed(sheet, n);
    return skill ? passiveScore(skill) : NaN;
  });
  return out.every(Number.isFinite) ? out : undefined;
}

/** Levels by class, by the first word of its name: "cleric", "fighter". */
export function classLevels(sheet: Pick<Sheet, "classes">): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const c of sheet.classes) {
    const name = /[a-z]+/.exec(c.name.toLowerCase())?.[0];
    if (name && c.level > 0) out[name] = (out[name] ?? 0) + c.level;
  }
  return Object.keys(out).length ? out : undefined;
}

const num = (x: unknown) => {
  const v = Number(x);
  return x !== undefined && x !== null && x !== "" && Number.isFinite(v) ? v : undefined;
};

/**
 * The save DC and the spellcasting modifier of a spell: of the list it's on,
 * or without one, of the first list that has a DC.
 */
export function spellNumbers(sheet: Pick<Sheet, "spellGroups" | "proficiencyBonus"> | undefined, spellId?: string): { dc?: number; cast?: number } {
  const groups = sheet?.spellGroups ?? [];
  const group = (spellId ? groups.find((g) => g.list && g.spells.some((s) => s._id === spellId)) : undefined) ?? groups.find((g) => num(g.list?.dc?.value) !== undefined);
  const list = group?.list;
  const dc = num(list?.dc?.value);
  const prof = num(sheet?.proficiencyBonus);
  // Lists made by hand may not say which ability: it's what's left of the DC then
  return { dc, cast: num(list?.abilityMod) ?? (dc !== undefined && prof !== undefined ? dc - 8 - prof : undefined) };
}
