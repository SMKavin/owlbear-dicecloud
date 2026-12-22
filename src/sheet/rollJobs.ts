/**
 * What can be rolled from a sheet, as plain data: "the Stealth check",
 * "Fireball with this slot". A roll can then be finished by another page
 * than the one it was made on (see obr/rollKeeper.ts), and every page works
 * it out the same way.
 */
import { propTitle } from "../dicecloud/normalize";
import type { ActionExecutor, SpellCastOptions } from "../engine/executor";
import { abilityOf } from "../engine/executor";
import { rollAbilityCheck, rollDeathSave, rollFormula, rollHitDie, rollInitiative, rollSkill } from "../engine/checks";
import { ordinal } from "../engine/format";
import type { Advantage } from "../engine/rollCard";
import { ACTION_TYPE_LABELS, propFromVariable, spellSlotLevel } from "./model";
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
  | { kind: "formula"; formula: string }
  | { kind: "rest"; rest: "shortRest" | "longRest" };

/** A roll worked out for a character, ready to be made. */
export interface PlannedRoll {
  title: string;
  subtitle?: string;
  /** A plain check or save, which the GM's browser can roll in secret instead. */
  blind?: { kind: "check" | "save"; bonus: number; own: Advantage; ability?: string; autoFail?: boolean };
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
        blind: { kind: save ? "save" : "check", bonus: Number(skill.value) || 0, own: sign(skill.advantage), ability: abilityOf(skill), autoFail: Number(skill.fail) > 0 },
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
    case "formula":
      return { title: job.formula, subtitle: "Custom roll", run: async (exec) => void (await rollFormula(exec, job.formula)) };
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

export interface DeathSaveCount {
  successes: number;
  failures: number;
  maxSuccesses: number;
  maxFailures: number;
}

/** Death saves so far: DiceCloud's own count if the character tracks them there, else the one kept here. */
export function deathSaves(store: CharacterStore): DeathSaveCount {
  const own = store.sheet?.deathSaves;
  if (!own) return { ...store.state.deathSaves, maxSuccesses: 3, maxFailures: 3 };
  return {
    successes: Number(own.successes.value) || 0,
    failures: Number(own.failures.value) || 0,
    maxSuccesses: Number(own.successes.total) || 3,
    maxFailures: Number(own.failures.total) || 3,
  };
}

export function setDeathSaves(store: CharacterStore, successes: number, failures: number) {
  const own = store.sheet?.deathSaves;
  if (!own) return store.setDeathSaves(successes, failures);
  const now = deathSaves(store);
  if (successes !== now.successes) store.setAttributeValue(own.successes._id, successes);
  if (failures !== now.failures) store.setAttributeValue(own.failures._id, failures);
}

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
      if (save) await rollSkill(exec, save, chosen);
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
