/**
 * Numbers a player types in before using an action.
 *
 * DiceCloud libraries (Tameran's Library of Everything among them) give
 * actions like Lay on Hands an "Amount" attribute: you set it, then the action
 * spends that much from the pool and heals that much. In DiceCloud you set it
 * on the stats page and use the action somewhere else; the sheet asks for it
 * when you use the action instead.
 */
import { childrenOf } from "../dicecloud/normalize";
import type { CharacterData, CalcField, DCProp } from "../dicecloud/types";
import { referencedNames } from "../engine/expr";
import { tryParseFormula } from "../engine/parser";
import type { PropView } from "../engine/scope";

/** An attribute whose value is whatever the player sets: no formula behind it, and allowed above its total. */
export function isInputAttribute(prop: DCProp): boolean {
  if (prop.type !== "attribute" || prop.inactive || prop.overridden) return false;
  if (!prop.ignoreUpperLimit) return false;
  const base = prop.baseValue?.calculation;
  if (base === undefined || base === null) return true;
  const text = String(base).trim();
  return text === "" || /^-?\d+(\.\d+)?$/.test(text);
}

function namesIn(calc: CalcField | undefined): string[] {
  if (!calc) return [];
  const text = typeof calc.calculation === "string" ? calc.calculation : undefined;
  if (!text) return [];
  return [...referencedNames(tryParseFormula(text))];
}

/** Formulas the action itself works out: what it spends and what its own parts roll or adjust. */
function actionCalcs(char: CharacterData, action: DCProp): (CalcField | undefined)[] {
  const calcs: (CalcField | undefined)[] = [];
  for (const att of action.resources?.attributesConsumed ?? []) calcs.push(att.quantity);
  for (const item of action.resources?.itemsConsumed ?? []) calcs.push(item.quantity);
  const stack = [...childrenOf(char, action._id)];
  let guard = 0;
  while (stack.length && guard++ < 300) {
    const p = stack.shift()!;
    // Nested actions and spells have inputs of their own
    if (p.type === "action" || p.type === "spell") continue;
    if (p.type === "damage" || p.type === "adjustment") calcs.push(p.amount);
    if (p.type === "roll") calcs.push(p.roll);
    stack.unshift(...childrenOf(char, p._id));
  }
  return calcs;
}

function attributeNamed(char: CharacterData, name: string): DCProp | undefined {
  // The property DiceCloud's variables point at, else the first active one with that name
  const variable = char.variables[name] as { _id?: unknown; _propId?: unknown } | undefined;
  const id =
    variable && typeof variable === "object"
      ? typeof variable._id === "string"
        ? variable._id
        : typeof variable._propId === "string"
          ? variable._propId.split("_")[0]
          : undefined
      : undefined;
  const linked = id ? char.byId.get(id) : undefined;
  if (linked?.type === "attribute") return linked;
  return char.props.find((p) => p.type === "attribute" && p.variableName === name && !p.inactive && !p.overridden);
}

/** The attributes to ask for when using this action, as the sheet currently shows them. */
export function actionInputs(char: CharacterData, view: PropView, action: DCProp): DCProp[] {
  const consumed = new Set<string>(
    (action.resources?.attributesConsumed ?? []).map((a: { variableName?: string }) => a.variableName ?? "").filter(Boolean),
  );
  const seen = new Set<string>();
  const inputs: DCProp[] = [];
  for (const calc of actionCalcs(char, action)) {
    for (const name of namesIn(calc)) {
      if (seen.has(name) || consumed.has(name)) continue;
      seen.add(name);
      const prop = attributeNamed(char, name);
      if (prop && isInputAttribute(prop)) inputs.push(view(prop));
    }
  }
  return inputs;
}
