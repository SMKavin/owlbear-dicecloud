/**
 * What kind of attack something on a DiceCloud sheet is: a weapon's or a
 * spell's, melee or ranged, and the ability it uses. Effects ask for it:
 * Rage adds damage to melee weapon attacks with Strength, Magic Weapon to
 * weapon attacks, Hex to any.
 *
 * Libraries tag their attacks ("weaponAttack", "strengthAttack"). For those
 * that don't, it's told from the formula, the range and the name.
 */
import type { CharacterData, DCProp } from "../dicecloud/types";
import { ABILITIES, type Ability, type AttackKind } from "../rules";

const TAGS: Record<string, readonly AttackKind[]> = {
  weaponattack: ["weapon"],
  spellattack: ["spell"],
  meleeattack: ["melee"],
  meleeweaponattack: ["melee", "weapon"],
  meleespellattack: ["melee", "spell"],
  rangedattack: ["ranged"],
  rangedweaponattack: ["ranged", "weapon"],
  rangedspellattack: ["ranged", "spell"],
  // (A thrown weapon is a ranged attack with it)
  thrownattack: ["ranged"],
  thrownweaponattack: ["ranged", "weapon"],
  unarmedattack: ["unarmed", "weapon", "melee"],
  unarmedstrike: ["unarmed", "weapon", "melee"],
  ...Object.fromEntries(ABILITIES.map((a) => [`${a}attack`, [a]])),
};

const RANGED_NAME = /\b(long|short|cross)?-?bows?\b|crossbow|\bsling\b|\bdarts?\b|blowgun|\bnet\b|pistol|musket|rifle|revolver|shotgun|boomerang|\bthrown?\b|\bthrowing\b/i;

const words = (...parts: unknown[]) => parts.filter((x) => typeof x === "string").join(" ");

function ancestors(char: CharacterData, prop: DCProp): DCProp[] {
  const out: DCProp[] = [];
  let at: DCProp | undefined = prop;
  while (at?.parentId && out.length < 50) {
    at = char.byId.get(at.parentId);
    if (at) out.push(at);
  }
  return out;
}

/** The ability scores of a character, as its sheet has them. */
export function abilityScores(char: CharacterData): Partial<Record<Ability, number>> {
  const out: Partial<Record<Ability, number>> = {};
  for (const a of ABILITIES) {
    const v = char.variables[a] as { value?: unknown } | undefined;
    const n = Number(v && typeof v === "object" ? v.value : v);
    if (v !== undefined && Number.isFinite(n) && n > 0) out[a] = n;
  }
  return out;
}

/** What kind of attack an action or a spell is. */
export function attackKinds(char: CharacterData, prop: DCProp): AttackKind[] {
  const kinds = new Set<AttackKind>();
  for (const tag of prop.tags ?? []) for (const k of TAGS[String(tag).toLowerCase().replace(/[^a-z]/g, "")] ?? []) kinds.add(k);
  const above = ancestors(char, prop);
  const text = words(prop.summary?.value, prop.summary?.text, prop.description?.value, prop.description?.text);
  const formula = words(prop.attackRoll?.calculation);

  if (!kinds.has("weapon") && !kinds.has("spell")) {
    const spell = prop.type === "spell" || above.some((p) => p.type === "spell" || p.type === "spellList") || /spell/i.test(formula) || /(melee|ranged) spell attack/i.test(text);
    kinds.add(spell ? "spell" : "weapon");
  }
  if (!kinds.has("melee") && !kinds.has("ranged")) {
    const range = words(prop.range);
    const ranged = kinds.has("spell")
      ? /ranged/i.test(text) || (!/melee|touch/i.test(`${text} ${range}`) && !/^\s*(self|touch|melee|5 ?f)/i.test(range || "60 ft"))
      : /ranged (weapon )?attack/i.test(text) || RANGED_NAME.test(prop.name ?? "") || /^\s*(ranged|\d{2,}\s*\/)/i.test(range);
    kinds.add(ranged ? "ranged" : "melee");
  }
  if (/unarmed|\bfists?\b/i.test(prop.name ?? "")) kinds.add("unarmed");

  if (!ABILITIES.some((a) => kinds.has(a))) {
    const named = ABILITIES.filter((a) => new RegExp(`\\b${a}\\b`, "i").test(formula));
    const list = above.find((p) => p.type === "spellList");
    const scores = abilityScores(char);
    if (named.length) kinds.add(named.reduce((best, a) => ((scores[a] ?? 0) > (scores[best] ?? 0) ? a : best)));
    else if (kinds.has("spell")) {
      const ability = String(list?.ability ?? "") as Ability;
      if (ABILITIES.includes(ability)) kinds.add(ability);
    } else {
      // A melee weapon goes by Strength and a ranged one by Dexterity, unless it's finesse and the other is better
      const finesse = [prop, ...above].some((p) => (p.tags ?? []).some((t: unknown) => /finesse/i.test(String(t)))) || /finesse|rapier|dagger|shortsword|scimitar|whip/i.test(`${prop.name ?? ""} ${text}`);
      const dex = (scores.dexterity ?? 0) > (scores.strength ?? 0);
      kinds.add(kinds.has("ranged") ? "dexterity" : finesse && dex ? "dexterity" : "strength");
    }
  }
  return [...kinds];
}
