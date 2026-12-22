/**
 * Rolls that aren't actions: ability checks, skills, saving throws,
 * initiative, death saves, hit dice and free-form formulas.
 */
import type { DCProp } from "../dicecloud/types";
import { propTitle } from "../dicecloud/normalize";
import { EvalContext, isFiniteNode, resolve, toPrimitiveOrString, toString } from "./expr";
import { RandomDice } from "./dice";
import { ActionExecutor, abilityOf, skillWords } from "./executor";
import { parseFormula } from "./parser";
import type { Advantage } from "./rollCard";

function conditionalTexts(exec: ActionExecutor, prop: DCProp): string[] {
  const texts: string[] = [];
  for (const t of prop.conditionalBenefits ?? []) if (t) texts.push(String(t));
  for (const id of prop.effectIds ?? []) {
    const effect = exec.char.byId.get(id);
    if (effect && !effect.inactive && effect.operation === "conditional" && effect.text) {
      if (!texts.includes(effect.text)) texts.push(effect.text);
    }
  }
  return texts;
}

function own(prop: DCProp | undefined): Advantage {
  const a = Number(prop?.advantage) || 0;
  return a > 0 ? 1 : a < 0 ? -1 : 0;
}

/** `chosen`: the advantage the player asked for. Otherwise the sheet's, and what the fight adds. */
async function d20Check(
  exec: ActionExecutor,
  opts: { label: string; bonus: number; chosen: Advantage; kind: "check" | "save"; prop?: DCProp; own?: Advantage; ability?: string; skill?: string },
) {
  // DiceCloud fires "Roll check" triggers around checks, e.g. Guidance ends itself after one
  if (opts.prop) await exec.fireEventTriggers("check", "before", opts.prop);
  const r = await exec.rollD20({
    label: opts.label,
    bonus: opts.bonus,
    kind: opts.kind,
    ability: opts.ability ?? abilityOf(opts.prop),
    skill: opts.skill,
    own: opts.own ?? own(opts.prop),
    chosen: opts.chosen,
  });
  exec.entries.push({
    kind: opts.kind,
    label: r.advantage === 1 ? "Advantage" : r.advantage === -1 ? "Disadvantage" : undefined,
    breakdown: r.breakdown,
    total: r.total,
    advantage: r.advantage,
    natural: r.natural,
    crit: r.natural === 20,
    fumble: r.natural === 1,
  });
  exec.explainD20(r);
  if (opts.prop) {
    if (Number(opts.prop.fail) > 0) {
      exec.entries.push({ kind: "error", text: "An effect makes this roll fail automatically." });
    }
    const conditionals = conditionalTexts(exec, opts.prop);
    if (conditionals.length) exec.entries.push({ kind: "note", label: "Conditional", text: conditionals.join("\n\n") });
    await exec.fireEventTriggers("check", "after", opts.prop);
  }
  return r;
}

/** Ability check (d20 + ability modifier). */
export async function rollAbilityCheck(exec: ActionExecutor, ability: DCProp, chosen: Advantage = 0) {
  return d20Check(exec, {
    label: `${propTitle(ability)} check`,
    bonus: Number(ability.modifier) || 0,
    chosen,
    kind: "check",
    prop: ability,
  });
}

/** Skill check, saving throw or tool check (d20 + the skill's total bonus). */
export async function rollSkill(exec: ActionExecutor, skill: DCProp, chosen: Advantage = 0, what?: string) {
  const isSave = skill.skillType === "save";
  return d20Check(exec, {
    label: isSave ? `${propTitle(skill)}` : `${propTitle(skill)} check`,
    bonus: Number(skill.value) || 0,
    chosen,
    kind: isSave ? "save" : "check",
    prop: skill,
    skill: what ?? (isSave ? undefined : skillWords(skill.variableName)),
  });
}

/** Initiative is a Dexterity check: what counts for those counts for it. */
export async function rollInitiative(exec: ActionExecutor, bonus: number, chosen: Advantage = 0, sheetAdvantage: Advantage = 0) {
  return d20Check(exec, { label: "Initiative", bonus, chosen, own: sheetAdvantage, kind: "check", ability: "dexterity", skill: "initiative" });
}

/** Death saving throw: 10+ succeeds, natural 20 regains 1 HP, natural 1 counts twice. */
export async function rollDeathSave(exec: ActionExecutor, bonus = 0, chosen: Advantage = 0) {
  const r = await exec.rollD20({ label: "Death save", bonus, chosen, kind: "save", ability: "death" });
  const success = r.natural !== 1 && (r.natural === 20 || r.total >= 10);
  let outcome: string;
  if (r.natural === 20) outcome = "Natural 20: you regain 1 hit point!";
  else if (r.natural === 1) outcome = "Natural 1: two failures";
  else outcome = success ? "Success" : "Failure";
  exec.entries.push({
    kind: "save",
    label: outcome,
    breakdown: r.breakdown,
    total: r.total,
    natural: r.natural,
    success,
    crit: r.natural === 20,
    fumble: r.natural === 1,
    advantage: r.advantage,
  });
  exec.explainD20(r);
  return { ...r, success };
}

/** Spend one hit die: roll it, add the Constitution modifier and heal. */
export async function rollHitDie(exec: ActionExecutor, hitDie: DCProp, conMod: number) {
  const size = Number(String(hitDie.hitDiceSize || "d8").replace(/^d/, "")) || 8;
  const formula = `1d${size} + ${conMod}`;
  const node = parseFormula(formula.replace("+ -", "- "));
  const { rolled, reduced } = await exec.rollTree(node, exec.scope, { label: `Hit die (d${size})` });
  const total = isFiniteNode(reduced) ? Math.max(0, Math.floor(reduced.value)) : 0;
  exec.changes.push({ kind: "attribute", propId: hitDie._id, operation: "increment", value: 1, title: propTitle(hitDie) });
  if (total > 0) exec.changes.push({ kind: "health", amount: -total, damageType: "healing" });
  exec.entries.push({
    kind: "healing",
    label: "Hit die",
    breakdown: toString(rolled),
    total,
    text: `Regained ${total} HP`,
  });
  return total;
}

/**
 * Roll a typed formula. Supports DiceCloud syntax, including character
 * variables like `strength.modifier`, and the common kh/kl shorthand for
 * advantage (`2d20kh1`).
 */
export async function rollFormula(exec: ActionExecutor, formula: string, label?: string) {
  const prepared = expandKeepNotation(formula);
  const node = parseFormula(prepared);
  const compiled = resolve("compile", node, exec.scope, new EvalContext({ dice: new RandomDice() }));
  const { rolled, reduced, errors } = await exec.rollTree(compiled, exec.scope, { label: label || formula });
  for (const e of errors) exec.entries.push({ kind: "error", text: e });
  exec.entries.push({
    kind: "roll",
    label: label || formula,
    breakdown: rolled.parseType !== "constant" ? toString(rolled) : undefined,
    total: isFiniteNode(reduced) ? reduced.value : (toPrimitiveOrString(reduced) as string),
  });
  return reduced;
}

/** Turn "4d6kh3" / "2d20kl1" into DiceCloud's dropLowest/dropHighest calls. */
export function expandKeepNotation(formula: string): string {
  return formula.replace(/(\d*)d(\d+)\s*(kh|kl|dh|dl)(\d*)/gi, (_m, count: string, size: string, op: string, nStr: string) => {
    const dice = Number(count || 1);
    const n = Number(nStr || 1);
    const roll = `${dice}d${size}`;
    switch (op.toLowerCase()) {
      case "kh":
        return dice - n > 0 ? `dropLowest(${roll}, ${dice - n})` : roll;
      case "kl":
        return dice - n > 0 ? `dropHighest(${roll}, ${dice - n})` : roll;
      case "dl":
        return `dropLowest(${roll}, ${n})`;
      case "dh":
        return `dropHighest(${roll}, ${n})`;
    }
    return roll;
  });
}
