/**
 * What can be rolled from a sheet, as plain data: "the Stealth check",
 * "Fireball with this slot". A roll can then be finished by another page
 * than the one it was made on (see obr/rollKeeper.ts), and every page works
 * it out the same way.
 */
import { propTitle } from "../dicecloud/normalize";
import type { ActionExecutor, SpellCastOptions } from "../engine/executor";
import { abilityOf, skillWords } from "../engine/executor";
import { rollAbilityCheck, rollDeathSave, rollFormula, rollHitDie, rollInitiative, rollSkill } from "../engine/checks";
import { ordinal } from "../engine/format";
import type { Advantage } from "../engine/rollCard";
import type { AttackKind } from "../rules";
import { ACTION_TYPE_LABELS, propFromVariable, spellSlotLevel } from "./model";
import { skillNamed } from "./numbers";
import type { DeathSaveCount } from "./state";
import type { CharacterStore } from "./store";

export type RollJob =
  /** An ability check (Strength). */
  | { kind: "check"; propId: string }
  /** A skill, a saving throw or a tool. */
  | { kind: "skill"; propId: string }
  /** An action, or an event on the sheet. */
  | { kind: "action"; propId: string }
  | { kind: "cast"; propId: string; options: SpellCastOptions }
  | { kind: "hitDie"; propId: string }
  | { kind: "initiative" }
  | { kind: "deathSave" }
  /** The Constitution save damage asks for while concentrating. */
  | { kind: "concentration"; dc: number; name: string }
  /** A save (or a check) against an effect on the character. */
  | { kind: "against"; ability: string; check?: boolean; dc?: number; name: string; adv?: 1 | -1; /** A check with this skill: "sleight of hand". */ skill?: string; /** ...or this one, if it's better. */ or?: string; /** The DM asked for it: it isn't against anything. */ plain?: boolean }
  | { kind: "formula"; formula: string }
  /** Added to a roll made a moment ago (Guidance's 1d4, Hex's damage), or a spell's dice the sheet doesn't have. */
  | { kind: "extra"; title: string; subtitle?: string; parts: ExtraPart[]; /** It's known already who it's for. */ aimed?: boolean }
  | { kind: "rest"; rest: "shortRest" | "longRest" };

export interface ExtraPart {
  /** "1d6", "-1d4", "8d6 + 3". */
  dice?: string;
  label?: string;
  as: "damage" | "healing" | "roll";
  /** The kind of damage. */
  type?: string;
  crit?: boolean;
  /** The d20 roll it's added to. */
  to?: { total: number; natural?: number; kind: "attack" | "check" | "save"; dc?: number };
  /** Another d20 for that roll, keeping the better (1) or the worse (-1). */
  adv?: 1 | -1;
  /** The save against the damage. */
  save?: { dc?: number; ability: string; half?: boolean };
  /** A spell attack before its dice: a critical hit doubles them. */
  attack?: { bonus: number; by: AttackKind[] };
}

/** A roll worked out for a character, ready to be made. */
export interface PlannedRoll {
  title: string;
  subtitle?: string;
  /** A plain check or save, which the GM's browser can roll in secret instead. */
  blind?: { kind: "check" | "save"; bonus: number; own: Advantage; ability?: string; skill?: string; autoFail?: boolean };
  /** `chosen`: the advantage the player asked for, or 0. */
  run(exec: ActionExecutor, chosen: Advantage): Promise<void>;
  /** What it changes on the sheet besides the changes the roll itself worked out. */
  settle?(): void;
}

function sign(n: unknown): Advantage {
  const v = Number(n) || 0;
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

/** Work out a roll. Undefined when the character doesn't have it (any more). */
export function planRoll(store: CharacterStore, job: RollJob): PlannedRoll | undefined {
  const { char, sheet } = store;
  if (!char || !sheet) return undefined;
  switch (job.kind) {
    case "check": {
      const ability = store.prop(job.propId);
      if (!ability) return undefined;
      return {
        title: `${propTitle(ability)} check`,
        blind: { kind: "check", bonus: Number(ability.modifier) || 0, own: sign(ability.advantage), ability: abilityOf(ability), autoFail: Number(ability.fail) > 0 },
        run: async (exec, chosen) => void (await rollAbilityCheck(exec, ability, chosen)),
      };
    }
    case "skill": {
      const skill = store.prop(job.propId);
      if (!skill) return undefined;
      const save = skill.skillType === "save";
      return {
        title: save ? propTitle(skill) : `${propTitle(skill)} check`,
        blind: { kind: save ? "save" : "check", bonus: Number(skill.value) || 0, own: sign(skill.advantage), ability: abilityOf(skill), skill: save ? undefined : skillWords(skill.variableName), autoFail: Number(skill.fail) > 0 },
        run: async (exec, chosen) => void (await rollSkill(exec, skill, chosen)),
      };
    }
    case "action": {
      const action = store.prop(job.propId);
      if (!action) return undefined;
      return {
        title: propTitle(action),
        subtitle: ACTION_TYPE_LABELS[action.actionType]?.replace(/s$/, ""),
        run: (exec) => exec.useAction(action),
      };
    }
    case "cast": {
      const spell = store.prop(job.propId);
      if (!spell) return undefined;
      const { options } = job;
      const level = spell.level ?? 0;
      let subtitle = level === 0 ? "Cantrip" : `${ordinal(level)}-level spell`;
      if (options.slotId) {
        const slot = store.prop(options.slotId);
        const slotLevel = slot ? spellSlotLevel(slot) : level;
        if (slotLevel > level) subtitle = `Cast at ${ordinal(slotLevel)} level`;
      } else if (options.ritual) subtitle = "Ritual";
      return { title: propTitle(spell), subtitle, run: (exec) => exec.castSpell(spell, options) };
    }
    case "hitDie": {
      const die = store.prop(job.propId);
      if (!die) return undefined;
      const con = Number(propFromVariable(char, store.view, "constitution")?.modifier) || 0;
      return { title: `Hit die (${die.hitDiceSize})`, run: async (exec) => void (await rollHitDie(exec, die, con)) };
    }
    case "initiative": {
      const init = sheet.initiative;
      if (!init) return undefined;
      return { title: "Initiative", run: async (exec, chosen) => void (await rollInitiative(exec, init.bonus, chosen, sign(init.advantage))) };
    }
    case "deathSave":
      return planDeathSave(store);
    case "concentration":
      return planConcentration(store, job.dc, job.name);
    case "against":
      return planAgainst(store, job);
    case "formula":
      return { title: job.formula, subtitle: "Custom roll", run: async (exec) => void (await rollFormula(exec, job.formula)) };
    case "extra":
      return { title: job.title, subtitle: job.subtitle, run: (exec) => runExtra(exec, job.title, job.parts) };
    case "rest": {
      const long = job.rest === "longRest";
      return {
        title: long ? "Long rest" : "Short rest",
        run: async (exec) => {
          exec.entries.push({
            kind: "info",
            text: long
              ? "Takes a long rest: hit points, spell slots and long-rest abilities restored, half of the hit dice regained."
              : "Takes a short rest: short-rest abilities restored. Spend hit dice under Resources to heal.",
          });
        },
        settle: () => store.rest(job.rest),
      };
    }
  }
}

/** Death saves so far: DiceCloud's own count if the character tracks them there, else the one kept here. */
export const deathSaves = (store: CharacterStore): DeathSaveCount => store.deathCount();
export const setDeathSaves = (store: CharacterStore, successes: number, failures: number) => store.setDeathCount(successes, failures);

function planDeathSave(store: CharacterStore): PlannedRoll {
  const action = store.sheet?.deathSaves?.action;
  // The character's own Death Save action keeps DiceCloud's count right
  if (action) return { title: "Death saving throw", subtitle: propTitle(action), run: (exec) => exec.useAction(action) };
  let rolled: { natural: number; success: boolean } | undefined;
  return {
    title: "Death saving throw",
    run: async (exec, chosen) => {
      rolled = await rollDeathSave(exec, 0, chosen);
    },
    settle: () => {
      if (!rolled) return;
      const now = deathSaves(store);
      if (rolled.natural === 20) {
        // Back on their feet
        setDeathSaves(store, 0, 0);
        store.changeHealth(-1);
      } else if (rolled.success) {
        setDeathSaves(store, Math.min(now.maxSuccesses, now.successes + 1), now.failures);
      } else {
        setDeathSaves(store, now.successes, Math.min(now.maxFailures, now.failures + (rolled.natural === 1 ? 2 : 1)));
      }
    },
  };
}

function planConcentration(store: CharacterStore, dc: number, name: string): PlannedRoll {
  const sheet = store.sheet!;
  const save = sheet.saves.find((p) => p.variableName === "constitutionSave" || p.ability === "constitution");
  const con = sheet.abilities.find((p) => p.variableName === "constitution");
  let kept: boolean | undefined;
  return {
    title: `Concentration (${name})`,
    subtitle: `DC ${dc} Constitution save`,
    run: async (exec, chosen) => {
      if (save) await rollSkill(exec, save, chosen, "concentration");
      else if (con) await rollAbilityCheck(exec, con, chosen);
      else await rollFormula(exec, "1d20", "Constitution save");
      const entry = exec.entries.find((x) => x.kind === "save" || x.kind === "check" || x.kind === "roll");
      if (!entry || typeof entry.total !== "number") return;
      kept = entry.total >= dc;
      entry.dc = dc;
      entry.success = kept;
      exec.entries.push({ kind: kept ? "info" : "error", text: kept ? `Keeps concentrating on ${name}` : `Loses concentration on ${name}` });
    },
    settle: () => {
      if (kept !== undefined) store.resolveConcentrationCheck(kept);
    },
  };
}

/** Twice the dice, once what's added: a critical hit's. */
export const doubled = (dice: string) => dice.replace(/(\d+)d/g, (_m, n: string) => `${Number(n) * 2}d`);

async function runExtra(exec: ActionExecutor, title: string, parts: readonly ExtraPart[]) {
  const words = { attack: "To hit", check: "Check", save: "Save" } as const;
  /** The attack whose damage is being rolled: what's on the character adds to it (Hex's 1d6). */
  let hit: { by: AttackKind[]; from: number; crit: boolean } | undefined;
  const more = async () => {
    if (hit) await exec.addToDamage(title, hit.by, hit.from, hit.crit);
    hit = undefined;
  };
  for (const given of parts) {
    let part = given;
    if (part.attack) {
      await more();
      const r = await exec.rollD20({ label: "Spell attack", bonus: part.attack.bonus, kind: "attack", attack: part.attack.by });
      exec.attacked = true;
      const [crit, fumble] = [r.natural === 20, r.natural === 1];
      exec.entries.push({ kind: "attack", label: crit ? "Critical Hit!" : fumble ? "Critical Miss!" : "To Hit", breakdown: r.breakdown, total: r.total, natural: r.natural, advantage: r.advantage, crit, fumble });
      exec.explainD20(r);
      if (crit) part = { ...part, crit, dice: part.dice && doubled(part.dice) };
      hit = { by: part.attack!.by, from: exec.entries.length, crit };
    } else if (hit?.crit && part.as === "damage") part = { ...part, crit: true, dice: part.dice && doubled(part.dice) };
    const at = exec.entries.length;
    const { to } = part;
    await rollFormula(exec, part.adv ? "1d20" : to ? `${to.total} ${part.dice?.startsWith("-") ? `- ${part.dice.slice(1)}` : `+ ${part.dice}`}` : (part.dice ?? "0"), part.label);
    const entry = exec.entries.slice(at).find((e) => e.kind === "roll");
    if (!entry || typeof entry.total !== "number") continue;
    if (part.adv && to?.natural !== undefined) {
      const d20 = entry.total;
      const kept = part.adv > 0 ? Math.max(to.natural, d20) : Math.min(to.natural, d20);
      entry.breakdown = `1d20 [${d20}]${kept === to.natural ? `: the ${to.natural} stays` : ` instead of the ${to.natural}`}`;
      entry.total = to.total - to.natural + kept;
      entry.natural = kept;
      entry.crit = kept === 20;
      entry.fumble = kept === 1;
    }
    if (to) {
      entry.kind = to.kind;
      entry.label = `${words[to.kind]} now`;
      if (to.dc !== undefined) {
        entry.dc = to.dc;
        entry.success = entry.total >= to.dc;
      }
      continue;
    }
    entry.kind = part.as;
    entry.label = part.label;
    entry.damageType = part.type;
    entry.crit = part.crit;
    if (part.save) {
      entry.dc = part.save.dc;
      entry.stat = part.save.ability.replace(/^./, (c) => c.toUpperCase());
      entry.saveNote = part.save.half ? "half on a success" : "none on a success";
    }
  }
  await more();
}

function planAgainst(store: CharacterStore, job: Extract<RollJob, { kind: "against" }>): PlannedRoll {
  const sheet = store.sheet!;
  const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
  const first = job.skill ? skillNamed(sheet, job.skill) : undefined;
  const other = job.or ? skillNamed(sheet, job.or) : undefined;
  const better = !!other && (Number(other.value) || 0) > (Number(first?.value) || 0);
  const skill = better ? other : first;
  const words = job.skill ? `${cap(better ? job.or! : job.skill)} check` : `${cap(job.ability)} ${job.check ? "check" : "save"}`;
  const save = job.check ? undefined : sheet.saves.find((p) => p.variableName === `${job.ability}Save` || p.ability === job.ability);
  const ability = sheet.abilities.find((p) => p.variableName === job.ability);
  return {
    title: job.plain ? words : job.name,
    subtitle: job.plain ? `The GM asked for it${job.dc !== undefined ? `, DC ${job.dc}` : ""}` : `${job.dc !== undefined ? `DC ${job.dc} ` : ""}${words}`,
    run: async (exec, chosen) => {
      const adv = chosen || job.adv || 0;
      if (skill) await rollSkill(exec, skill, adv);
      else if (save) await rollSkill(exec, save, adv);
      else if (ability) await rollAbilityCheck(exec, ability, adv);
      else await rollFormula(exec, "1d20", words);
      const entry = exec.entries.find((x) => x.kind === "save" || x.kind === "check" || x.kind === "roll");
      if (!entry || typeof entry.total !== "number") return;
      const fails = exec.entries.some((x) => x.kind === "error" && /\bfails?\b/.test(x.text ?? ""));
      if (fails) entry.success = false;
      if (job.dc === undefined) return;
      entry.dc = job.dc;
      entry.success = entry.total >= job.dc && !fails;
      if (!job.plain) exec.entries.push({ kind: entry.success ? "info" : "error", text: job.or ? (entry.success ? `Held out against ${job.name}` : `${job.name} works`) : entry.success ? `Saved against ${job.name}` : `Failed against ${job.name}` });
    },
  };
}

/** What a save or a check came to; `ok` is undefined when nobody knows the DC. */
export function resultOf(card: { entries: readonly { kind: string; total?: number | string; success?: boolean }[] } | undefined): { total: number; ok?: boolean } | undefined {
  const entry = card?.entries.find((x) => x.kind === "save" || x.kind === "check" || x.kind === "roll");
  return entry && typeof entry.total === "number" ? { total: entry.total, ok: entry.success } : undefined;
}
