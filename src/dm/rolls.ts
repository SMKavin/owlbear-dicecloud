/**
 * Monster rolls: checks, saves, attacks with their damage, saving-throw
 * actions, recharges and typed formulas, as roll cards for the log.
 */
import { RandomDice } from "../engine/dice";
import { EvalContext, isFiniteNode, resolve, toString } from "../engine/expr";
import { parseFormula } from "../engine/parser";
import { d20Result } from "../engine/executor";
import { expandKeepNotation } from "../engine/checks";
import { type Situation, combineAdvantage, d20Mods, damageMods, describeMods, failNote, renameMods, situationKey } from "../engine/situation";
import type { Advantage, Reveal, RollCard, RollEntry, Visibility } from "../engine/rollCard";
import { newCardId } from "../engine/rollCard";
import { hintsFor } from "../engine/against";
import type { AttackTarget } from "../engine/executor";
import type { AttackKind } from "../rules";
import type { PlayerInfo } from "../obr/env";
import { ABILITY_NAMES, Ability, Attack, SKILLS, Damage, Monster, MonsterAction, proficiencyForCr, saveBonus, skillBonus, skillName, abilityMod, textRolls, initiativeBonus } from "./monster";
import type { MonsterInstance } from "./instances";

const NO_VARIABLES = { get: () => undefined };

/**
 * Roll dice like "2d6 + 4". A critical hit doubles the dice. Totals don't go
 * below `min` (damage can't be negative); null lets them.
 */
export function rollDice(formula: string, crit = false, dice = new RandomDice(), min: number | null = 0): { total: number; breakdown: string } | undefined {
  // Dice and arithmetic only: a word would be read as a (missing) variable
  if (!/\d/.test(formula) || !/^[\d\s+\-−*/().dkhl]+$/i.test(formula)) return undefined;
  try {
    const node = parseFormula(expandKeepNotation(formula.replace(/−/g, "-")));
    const ctx = new EvalContext({ dice, doubleRolls: crit });
    const compiled = resolve("compile", node, NO_VARIABLES, ctx);
    const rolled = resolve("roll", compiled, NO_VARIABLES, ctx);
    const reduced = resolve("reduce", rolled, NO_VARIABLES, ctx);
    if (!isFiniteNode(reduced)) return undefined;
    const total = Math.floor(reduced.value);
    return { total: min === null ? total : Math.max(min, total), breakdown: toString(rolled) };
  } catch {
    return undefined;
  }
}

export interface Roller {
  inst: Pick<MonsterInstance, "id" | "name">;
  player: PlayerInfo;
  visibility: Visibility;
  /** What players get of a public roll. */
  reveal?: Reveal;
  /** What's on it in the fight (Bless, Poisoned): it counts for d20 rolls. */
  situation?: Situation;
  /** Those of them only the DM knows of: a roll players see doesn't name them. */
  secret?: readonly string[];
}

export function cardOf(r: Roller, title: string, entries: RollEntry[], subtitle?: string): RollCard {
  return {
    v: 1,
    id: newCardId(),
    time: Date.now(),
    title,
    subtitle,
    character: { id: `monster:${r.inst.id}`, name: r.inst.name, color: "#c0504d" },
    player: { id: r.player.id, name: r.player.name, color: r.player.color },
    visibility: r.visibility,
    reveal: r.reveal,
    entries,
  };
}

const ABILITY_WORD: Record<Ability, string> = { str: "strength", dex: "dexterity", con: "constitution", int: "intelligence", wis: "wisdom", cha: "charisma" };

/** A monster's d20 roll: what it's with, for what counts for it. */
export interface MonsterRoll {
  kind: "check" | "save" | "attack";
  ability?: Ability;
  /** "stealth", "initiative", "concentration" */
  skill?: string;
  attack?: readonly AttackKind[];
  /** What the target of an attack does to it: restrained, invisible. */
  against?: readonly { adv: 1 | -1; title: string }[];
}

/** A d20 roll's entry, with what the fight does to it; then what that was. `chosen`: the DM's own choice of advantage, which wins. */
export function d20Entries(r: Roller, roll: MonsterRoll, chosen: Advantage, bonus: number, label?: (advantage: Advantage) => string): RollEntry[] {
  const mods = d20Mods(r.situation, { kind: roll.kind, ability: roll.ability && ABILITY_WORD[roll.ability], skill: roll.skill, attack: roll.attack });
  for (const a of roll.against ?? []) (a.adv > 0 ? mods.gives : mods.takes).push(a.title);
  const advantage = chosen || combineAdvantage(0, mods);
  const dice = new RandomDice();
  const d = d20Result(
    dice.roll(advantage === 0 ? 1 : 2, 20),
    advantage,
    bonus,
    mods.dice.map((x) => ({ ...x, value: dice.roll(1, x.size)[0] })),
    mods.bonus.map((x) => x.value),
    mods.least?.value,
  );
  const entry: RollEntry = {
    kind: roll.kind,
    label: label ? label(advantage) : advantage === 1 ? "Advantage" : advantage === -1 ? "Disadvantage" : undefined,
    breakdown: d.breakdown,
    total: d.total,
    advantage,
    natural: d.natural,
    crit: d.natural === 20,
    fumble: d.natural === 1,
  };
  const hidden = new Set(r.visibility === "self" ? [] : (r.secret ?? []).map(situationKey));
  const shown = hidden.size ? renameMods(mods, (n) => (hidden.has(situationKey(n)) ? "Something secret" : n)) : mods;
  const out = [entry];
  const fails = failNote(shown, roll.kind);
  if (fails) {
    entry.success = false;
    out.push({ kind: "error", text: fails });
  }
  const note = describeMods(shown, 0, advantage, d.natural);
  if (note) out.push({ kind: "info", text: note, why: true });
  return out;
}

/** Effects a roll uses up: what's good for one roll only (Helped, Mind Sliver). */
export function usedBy(situation: Situation | undefined, roll: Omit<MonsterRoll, "against">): string[] {
  const mods = d20Mods(situation, { kind: roll.kind, ability: roll.ability && ABILITY_WORD[roll.ability], skill: roll.skill, attack: roll.attack });
  const damage = roll.kind === "attack" ? damageMods(situation, roll.attack).uses : [];
  return [...new Set([...mods.uses, ...damage].map((u) => u.id))];
}

export function checkCard(r: Roller, m: Monster, ability: Ability, chosen: Advantage): RollCard {
  return cardOf(r, `${ABILITY_NAMES[ability]} check`, d20Entries(r, { kind: "check", ability }, chosen, abilityMod(m.abilities[ability] ?? 10)));
}

export function saveCard(r: Roller, m: Monster, ability: Ability, chosen: Advantage): RollCard {
  return cardOf(r, `${ABILITY_NAMES[ability]} save`, d20Entries(r, { kind: "save", ability }, chosen, saveBonus(m, ability)));
}

export function skillCard(r: Roller, m: Monster, skill: string, chosen: Advantage): RollCard {
  return cardOf(r, `${skillName(skill)} check`, d20Entries(r, { kind: "check", ability: SKILLS[skill], skill: skill.replace(/_/g, " ") }, chosen, skillBonus(m, skill)));
}

export function initiativeCard(r: Roller, m: Monster | undefined, chosen: Advantage): RollCard {
  return cardOf(r, "Initiative", d20Entries(r, { kind: "check", ability: "dex", skill: "initiative" }, chosen, m ? initiativeBonus(m) : 0));
}

/** A Constitution save to keep concentrating, against the DC the damage set. */
export function concentrationCard(r: Roller, m: Monster | undefined, dc: number, spell: string, chosen: Advantage = 0): RollCard {
  const entries = d20Entries(r, { kind: "save", ability: "con", skill: "concentration" }, chosen, m ? saveBonus(m, "con") : 0);
  const [entry] = entries;
  const success = typeof entry.total === "number" && entry.total >= dc && entry.success !== false;
  entry.dc = dc;
  entry.success = success;
  entry.label = success ? "Keeps concentrating" : "Loses concentration";
  return cardOf(r, "Concentration", entries, spell);
}

function damageEntries(damage: Damage[], crit: boolean): RollEntry[] {
  const out: RollEntry[] = [];
  for (const d of damage) {
    const rolled = rollDice(d.dice, crit);
    if (!rolled) continue;
    out.push({ kind: "damage", breakdown: rolled.breakdown, total: rolled.total, damageType: d.type, crit });
  }
  return out;
}

/** What kind of attack one from a stat block is, for what counts for it: a melee weapon attack with Strength. */
export function attackKindsOf(m: Monster | undefined, action: Pick<MonsterAction, "desc">, attack: Attack): AttackKind[] {
  const said = /\b(melee or ranged|melee|ranged)\s+(weapon|spell)?\s*attack/i.exec(action.desc);
  const spell = attack.spell || said?.[2]?.toLowerCase() === "spell";
  const ranged = attack.reach === undefined && (attack.range !== undefined || said?.[1].toLowerCase() === "ranged");
  const kinds: AttackKind[] = [ranged ? "ranged" : "melee", spell ? "spell" : "weapon"];
  // The ability shows in the bonus, once the proficiency is taken off
  const mod = m && attack.toHit !== undefined ? attack.toHit - (m.proficiencyBonus ?? proficiencyForCr(m.cr)) : undefined;
  const with_ = spell ? (["cha", "wis", "int"] as const) : ranged ? (["dex", "str"] as const) : (["str", "dex"] as const);
  const ability = m && mod !== undefined ? with_.find((a) => abilityMod(m.abilities[a] ?? 10) === mod) : undefined;
  if (ability) kinds.push(ABILITY_WORD[ability] as AttackKind);
  return kinds;
}

const abilityScoresOf = (m: Monster | undefined) => (m ? Object.fromEntries((Object.keys(ABILITY_WORD) as Ability[]).map((a) => [ABILITY_WORD[a], m.abilities[a] ?? 10])) : undefined);

/** Damage with what's on the attacker: Divine Favor's 1d4 more, half while enfeebled. `kinds` undefined: only the attack's own. */
function attackDamage(r: Roller, damage: Damage[], crit: boolean, kinds: readonly AttackKind[] | undefined, m: Monster | undefined): RollEntry[] {
  const out = damageEntries(damage, crit);
  if (!kinds || !out.length) return out;
  const mods = damageMods(r.situation, kinds, abilityScoresOf(m));
  const hidden = new Set(r.visibility === "self" ? [] : (r.secret ?? []).map(situationKey));
  const named = (title: string) => (hidden.has(situationKey(title)) ? "Something secret" : title);
  for (const x of mods.extra) {
    const dice = [x.dice, x.bonus ? String(x.bonus) : ""].filter(Boolean).join(" + ").replace("+ -", "- ");
    const rolled = rollDice(dice, crit, undefined, null);
    if (rolled) out.push({ kind: "damage", label: named(x.title), breakdown: rolled.breakdown, total: rolled.total, damageType: x.type ?? damage[0]?.type, crit });
  }
  if (mods.half.length) {
    for (const e of out) if (typeof e.total === "number") e.total = Math.floor(e.total / 2);
    out.push({ kind: "info", text: `${mods.half.map(named).join(" and ")}: half damage.`, why: true });
  }
  for (const o of mods.offers) out.push({ kind: "info", text: `${named(o.title)}: +${o.dice}${o.damage ? ` ${o.damage}` : ""}${o.when ? ` ${o.when}` : ""}, if it's used.`, why: true });
  return out;
}

/** Attack roll and its damage; a natural 20 doubles the damage dice. `target`: who it's aimed at, and what that does to it. */
export function attackCard(r: Roller, action: MonsterAction, attack: Attack, chosen: Advantage, m?: Monster, target?: AttackTarget): RollCard {
  const kinds = attackKindsOf(m, action, attack);
  const theirs = hintsFor(target?.hints, kinds, target?.name);
  const entries = d20Entries(r, { kind: "attack", attack: kinds, against: theirs.counts }, chosen, attack.toHit ?? 0, (a) => (a === 1 ? "To hit (advantage)" : a === -1 ? "To hit (disadvantage)" : "To hit"));
  const [hit] = entries;
  if (hit.fumble) entries.push({ kind: "info", text: "Natural 1: a miss." });
  if (theirs.maybe.length) entries.push({ kind: "info", text: `Against ${target!.name}: ${theirs.maybe.join(", ")}.`, why: true });
  entries.push(...attackDamage(r, attack.damage, !!hit.crit, kinds, m));
  const how = attack.label && !/^(?:melee|ranged)$/.test(attack.label) ? attack.label : "";
  const far = attack.reach ? `reach ${attack.reach} ft.` : attack.range ? `range ${attack.range}${attack.longRange ? "/" + attack.longRange : ""} ft.` : "";
  return cardOf(r, action.name, entries, [how, far].filter(Boolean).join(", ") || undefined);
}

export function damageCard(r: Roller, title: string, damage: Damage[], crit = false): RollCard {
  return cardOf(r, title, damageEntries(damage, crit), crit ? "critical hit" : undefined);
}

/** An action with a saving throw in its text: the DC and the damage on a failed save. */
export function saveActionCard(r: Roller, action: MonsterAction): RollCard {
  const found = textRolls(action.desc);
  const entries: RollEntry[] = [];
  if (found.dc) entries.push({ kind: "dc", dc: found.dc.value, stat: found.dc.ability ? ABILITY_NAMES[found.dc.ability] : undefined });
  entries.push(...damageEntries(found.damage, false));
  if (found.damage.length && /half/i.test(action.desc)) entries.push({ kind: "info", text: "Half damage on a successful save." });
  return cardOf(r, action.name, entries);
}

/** Recharge X–6: roll a d6 at the start of the monster's turn. */
export function rechargeCard(r: Roller, action: MonsterAction): { card: RollCard; recharged: boolean } {
  const need = action.uses?.recharge ?? 6;
  const value = new RandomDice().roll(1, 6)[0];
  const recharged = value >= need;
  return {
    recharged,
    card: cardOf(r, `Recharge ${action.name}`, [
      { kind: "roll", label: `needs ${need === 6 ? "6" : `${need}–6`}`, breakdown: `1d6 [${value}]`, total: value, success: recharged },
      { kind: "info", text: recharged ? `${action.name} is ready again.` : `${action.name} is still spent.` },
    ]),
  };
}

export function formulaCard(r: Roller, formula: string): RollCard | undefined {
  // A typed roll is whatever it comes to (1d20 - 5 can be below 0)
  const rolled = rollDice(formula, false, undefined, null);
  if (!rolled) return undefined;
  return cardOf(r, formula, [{ kind: "roll", label: formula, breakdown: rolled.breakdown, total: rolled.total }]);
}
