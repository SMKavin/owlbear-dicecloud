/** Short ways to write the library's entries. */
import type { Ability, Again, AttackKind, EffectDef, Hit, Many, RollMod } from "./types";

export const ROUND = 1;
export const MIN = 10;
export const TEN = 100;
export const HOUR = 600;
export const HOURS = (n: number) => n * HOUR;
export const DAY = 24 * HOUR;
/** Until it's dispelled, cured or removed. */
export const LASTS = undefined;

export const STR = "strength", DEX = "dexterity", CON = "constitution", INT = "intelligence", WIS = "wisdom", CHA = "charisma";

/** Advantage, disadvantage: on everything of its kind, or only with these abilities or skills. */
export const adv = (...of: string[]): RollMod => (of.length ? { adv: 1, of } : { adv: 1 });
export const dis = (...of: string[]): RollMod => (of.length ? { adv: -1, of } : { adv: -1 });
/** The same for attacks of a kind. */
export const advBy = (...by: AttackKind[]): RollMod => ({ adv: 1, by });
export const disBy = (...by: AttackKind[]): RollMod => ({ adv: -1, by });
export const plus = (bonus: number, ...of: string[]): RollMod => (of.length ? { bonus, of } : { bonus });
export const fails = (...of: string[]): RollMod => ({ fail: true, of });
export const die = (size: number): RollMod => ({ die: size });
export const say = (text: string, ...of: string[]): RollMod => (of.length ? { say: text, of } : { say: text });

export const eachEnd = (save: Ability): Again => ({ save, at: "end" });
export const byAction = (check: Ability): Again => ({ check, at: "action" });

/** Everyone in an area, or as many as fit. */
export const upTo = (n: number, more = 1, from = 1) => (level: number) => n + Math.max(0, level - from) * more;

export const BPS = ["bludgeoning", "piercing", "slashing"] as const;
/** Bludgeoning, piercing and slashing damage from attacks that aren't magical. */
export const PLAIN = ["bludgeoning*", "piercing*", "slashing*"] as const;
export const DAMAGE_TYPES = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"] as const;

export const list = <T>(x: Many<T> | undefined): readonly T[] => (x === undefined ? [] : Array.isArray(x) ? (x as readonly T[]) : [x as T]);

/** Until the end of the next turn of whoever does it, on their own turn: the end of this one counts too. */
export const NEXT_END = 2;

type Rest = Omit<EffectDef, "name" | "kind" | "lv" | "rounds" | "on">;

/** A spell: its name, level, how long it lasts, who it's for. */
export function spell(name: string, lv: number, rounds: EffectDef["rounds"], on: EffectDef["on"], rest: Rest = {}): EffectDef {
  return { name, kind: "spell", lv, rounds, on, ...rest };
}

/** The same, and it needs concentration. */
export function conc(name: string, lv: number, rounds: EffectDef["rounds"], on: EffectDef["on"], rest: Rest = {}): EffectDef {
  return { name, kind: "spell", lv, rounds, conc: true, on, ...rest };
}

/** A spell that's over at once: damage, healing, or something that leaves nothing on anyone. */
export function instant(name: string, lv: number, rest: Rest | string): EffectDef {
  return { name, kind: "spell", lv, rounds: 0, on: "none", ...(typeof rest === "string" ? { note: rest } : rest) };
}

/** Damage with a save for half. */
export const blast = (dice: string, type: string, save: Ability, up?: string, more: Partial<Hit> = {}): Hit => ({ dice, type, save, half: true, up, ...more });
/** Damage a save avoids. */
export const dodge = (dice: string, type: string, save: Ability, up?: string, more: Partial<Hit> = {}): Hit => ({ dice, type, save, up, ...more });
/** Damage from a spell attack. */
export const ray = (dice: string, type: string, attack: "melee" | "ranged" = "ranged", up?: string, more: Partial<Hit> = {}): Hit => ({ dice, type, attack, up, ...more });
export const cure = (dice: string, up?: string): Hit => ({ dice, heal: true, up });

/** A class feature: whose it is, how long it lasts, who it's for. */
export function feature(name: string, from: string, rounds: EffectDef["rounds"], on: EffectDef["on"], rest: Omit<EffectDef, "name" | "kind" | "from" | "rounds" | "on"> = {}): EffectDef {
  return { name, kind: "feature", from, rounds, on, ...rest };
}

export function item(name: string, from: string, rounds: EffectDef["rounds"], on: EffectDef["on"], rest: Omit<EffectDef, "name" | "kind" | "from" | "rounds" | "on"> = {}): EffectDef {
  return { name, kind: "item", from, rounds, on, ...rest };
}
