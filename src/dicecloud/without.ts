/**
 * The character without some of its buffs. Once an effect is over its buff
 * shouldn't count any more, but DiceCloud takes a moment to hear of it and to
 * work its numbers out again, and can't at all while it doesn't answer. With
 * each number it says which effects are in it, so what a buff added can be
 * left out here. (It takes the buff off first and counts after that: a number
 * may still have effects in it that aren't there any more.)
 *
 * (Only the numbers the buff changes itself. What follows from them, such as
 * a skill from an ability score, comes with DiceCloud's next answer.)
 */
import { descendants, treeOf } from "./normalize";
import type { CharacterData, DCProp } from "./types";

/** An effect on a number: as DiceCloud lists it there, or (its newer format) the effect itself. */
interface OnIt {
  _id?: string;
  operation?: string;
  amount?: { value?: unknown };
  text?: string;
}

/** The effects DiceCloud has counted in an attribute, a skill or a calculation. */
function effectsOn(x: unknown, char: CharacterData): OnIt[] {
  if (!x || typeof x !== "object") return [];
  const { effects, effectIds } = x as { effects?: unknown; effectIds?: unknown };
  if (Array.isArray(effects)) return effects.filter((e) => e && typeof e === "object");
  return Array.isArray(effectIds) ? effectIds.flatMap((id) => char.byId.get(id) ?? []) : [];
}

const amounts = (list: readonly OnIt[], operation: string): number[] =>
  list.flatMap((e) => (e.operation === operation && typeof e.amount?.value === "number" ? [e.amount.value] : []));
const sum = (list: readonly OnIt[], operation: string) => amounts(list, operation).reduce((a, b) => a + b, 0);
const some = (list: readonly OnIt[], ...operations: string[]) => list.some((e) => operations.includes(e.operation ?? ""));
/** Advantage and disadvantage cancel each other out, however many there are. */
const lean = (list: readonly OnIt[]) => (some(list, "advantage") ? 1 : 0) - (some(list, "disadvantage") ? 1 : 0);

/** An attribute's total, as DiceCloud works it out from its base value and the effects on it. */
export function totalOf(prop: DCProp, list: readonly OnIt[]): number {
  const own = prop.baseValue?.value;
  const base = [...(typeof own === "number" ? [own] : []), ...amounts(list, "base")];
  let total = (base.length ? Math.max(...base) : 0) + sum(list, "add");
  for (const times of amounts(list, "mul")) total *= times;
  total = Math.max(total, ...amounts(list, "min"));
  total = Math.min(total, ...amounts(list, "max"));
  if (some(list, "set")) total = Math.max(...amounts(list, "set"));
  return prop.decimal ? total : Math.floor(total);
}

/** The character without these buffs and what's in them. The same one, if nothing is different. */
export function without(char: CharacterData, buffs: readonly string[]): CharacterData {
  const gone = new Set<string>();
  for (const id of buffs) {
    if (!char.byId.has(id)) continue;
    gone.add(id);
    for (const p of descendants(char, id)) gone.add(p._id);
  }
  const kept = <T extends OnIt>(list: T[]) => list.filter((e) => !e._id || (char.byId.has(e._id) && !gone.has(e._id)));
  /** The list itself, in whichever way DiceCloud keeps it. */
  const lists = (x: any) => ({ ...(Array.isArray(x.effects) ? { effects: kept(x.effects) } : {}), ...(Array.isArray(x.effectIds) ? { effectIds: x.effectIds.filter((id: string) => !gone.has(id)) } : {}) });
  /** A number DiceCloud has worked out in a way that can't be followed here stays as it is. */
  const recount = (prop: DCProp): DCProp => {
    let out = prop;
    const all = effectsOn(prop, char);
    const left = kept(all);
    if (left.length < all.length) {
      out = { ...prop, ...lists(prop) };
      if (prop.type === "attribute" && totalOf(prop, all) === prop.total) {
        out.total = totalOf(prop, left);
        out.value = out.total - (Number(prop.damage) || 0);
        if (typeof prop.modifier === "number") out.modifier = Math.floor((out.value - 10) / 2);
      }
      if (prop.type === "skill" && typeof prop.value === "number" && !some(all, "base", "mul", "min", "max", "set")) out.value = prop.value - sum(all, "add") + sum(left, "add");
      if (some(all, "advantage", "disadvantage") && lean(all) === (Number(prop.advantage) || 0)) out.advantage = lean(left);
      if (some(all, "fail") && !some(left, "fail")) out.fail = 0;
      if (some(all, "passiveAdd") && sum(all, "passiveAdd") === prop.passiveBonus) out.passiveBonus = sum(left, "passiveAdd");
      if (Array.isArray(prop.conditionalBenefits)) {
        const words = all.filter((e) => !left.includes(e)).map((e) => e.text ?? char.byId.get(e._id!)?.text);
        out.conditionalBenefits = prop.conditionalBenefits.filter((text) => !words.includes(text));
      }
    }
    // An attack bonus, damage: what's calculated has a list of its own
    for (const [key, calc] of Object.entries(prop)) {
      const was = key === "effects" ? [] : effectsOn(calc, char);
      const now = kept(was);
      if (now.length === was.length) continue;
      const { valueNode: _result, value, ...rest } = calc;
      // (Without its result it's worked out again when it's used)
      const less = typeof value !== "number" ? value : was.every((e) => e.operation === "add") ? value - sum(was, "add") + sum(now, "add") : undefined;
      out = { ...out, [key]: { ...rest, ...lists(calc), value: less } };
    }
    return out;
  };
  const left = char.props.filter((p) => !gone.has(p._id));
  const now = left.map(recount);
  return !gone.size && now.every((p, i) => p === left[i]) ? char : { ...char, ...treeOf(now) };
}
