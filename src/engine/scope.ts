import type { CalcField, CharacterData, DCProp } from "../dicecloud/types";
import { ancestors } from "../dicecloud/normalize";
import {
  EvalContext,
  ParseNode,
  ResolveLevel,
  ScopeLike,
  constant,
  referencedNames,
  resolve,
} from "./expr";
import { tryParseFormula } from "./parser";

/** Maps a property to its effective version (e.g. with locally tracked damage applied). */
export type PropView = (prop: DCProp) => DCProp;

const identity: PropView = (p) => p;

/**
 * Variables that only exist while an action is being applied
 * (slotLevel, ~attackHit, roll results...). Push/pop semantics like DiceCloud.
 */
export class ActionScope {
  private stacks = new Map<string, unknown[]>();
  push(key: string, value: unknown) {
    const stack = this.stacks.get(key);
    if (stack) stack.push(value);
    else this.stacks.set(key, [value]);
  }
  pop(key: string) {
    this.stacks.get(key)?.pop();
  }
  set(key: string, value: unknown) {
    const stack = this.stacks.get(key);
    if (stack && stack.length) stack[stack.length - 1] = value;
    else this.stacks.set(key, [value]);
  }
  has(key: string): boolean {
    const stack = this.stacks.get(key);
    return !!stack && stack.length > 0;
  }
  get(key: string): unknown {
    const stack = this.stacks.get(key);
    return stack && stack.length ? stack[stack.length - 1] : undefined;
  }
  keys(): string[] {
    return [...this.stacks.keys()].filter((k) => this.has(k));
  }
}

/**
 * Variable lookup for a character: action scope first, then `#type`
 * ancestor references, then the creature's variables.
 */
export class CharacterScope implements ScopeLike {
  constructor(
    public char: CharacterData,
    public view: PropView = identity,
    public action?: ActionScope,
    public forProp?: DCProp,
  ) {}

  withProp(prop: DCProp | undefined): CharacterScope {
    return new CharacterScope(this.char, this.view, this.action, prop);
  }

  /**
   * True if the calculation reads a property changed in Owlbear that
   * DiceCloud hasn't recomputed yet: its stored result is then out of date
   * (e.g. Lay on Hands' Amount set a moment ago).
   */
  readsLocalChanges(calc: CalcField | undefined): boolean {
    if (this.view === identity) return false;
    const node = calcParseNode(calc);
    if (!node) return false;
    for (const name of referencedNames(node)) {
      const raw: any = this.char.variables[name];
      if (!raw || typeof raw !== "object") continue;
      const id = typeof raw._id === "string" ? raw._id : typeof raw._propId === "string" ? raw._propId.split("_")[0] : undefined;
      const prop = id ? this.char.byId.get(id) : undefined;
      if (prop && this.view(prop) !== prop) return true;
    }
    return false;
  }

  get(name: string): unknown {
    if (this.action?.has(name)) {
      return this.unlink(this.action.get(name));
    }
    if (name === "~target") return this.selfAsTarget();
    if (name.startsWith("#") && this.forProp) {
      const type = name.slice(1);
      const ancestor = ancestors(this.char, this.forProp).find((p) => p.type === type);
      if (ancestor) return this.view(ancestor);
      return undefined;
    }
    const raw = this.char.variables[name];
    // DiceCloud stores {} for names it couldn't find
    if (raw === undefined || isEmptyPlaceholder(raw)) return undefined;
    return this.unlink(raw);
  }

  /**
   * No targets are picked in Owlbear, so `~target.x` means the acting creature:
   * libraries use it for cantrip scaling (`~target.level`) and to read back a
   * roll made earlier in the same action (`~target.tollTheDeadDamage`).
   */
  private selfAsTarget(): unknown {
    const scope = this;
    return new Proxy(
      {},
      {
        get(_target, key) {
          return typeof key === "string" && key !== "~target" ? scope.get(key) : undefined;
        },
      },
    );
  }

  /** Follow {_propId} links and prefer the live property over stale copies. */
  private unlink(raw: any): unknown {
    if (raw && typeof raw === "object") {
      if (typeof raw._propId === "string") {
        const [propId, rowIdentifier, rowNumber] = raw._propId.split("_");
        const prop = this.char.byId.get(propId);
        if (!prop) return undefined;
        if (rowIdentifier === "row" && prop.type === "pointBuy") {
          return prop.values?.[Number(rowNumber)];
        }
        return this.view(prop);
      }
      if (typeof raw._id === "string" && raw.type && this.char.byId.has(raw._id)) {
        return mergeVariableCopy(raw, this.view(this.char.byId.get(raw._id)!));
      }
    }
    return raw;
  }
}

function isEmptyPlaceholder(raw: unknown): boolean {
  return !!raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw as object).length === 0;
}

/**
 * DiceCloud's variables document holds copies of properties with their
 * computed fields. Some of those (a constant's value, for example) never reach
 * the property itself, so keep them unless the live property has its own.
 */
export function mergeVariableCopy(copy: any, live: DCProp): DCProp {
  const merged: any = { ...copy };
  for (const [key, value] of Object.entries(live)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged as DCProp;
}

/** Parse tree for a calculation, parsing the raw text if the API didn't send one. */
export function calcParseNode(calc: CalcField | undefined): ParseNode | undefined {
  if (!calc) return undefined;
  if (calc.parseNode) return calc.parseNode;
  if (typeof calc.calculation === "string" && calc.calculation.trim()) {
    const parsed = tryParseFormula(calc.calculation);
    if (parsed) {
      calc.parseNode = parsed;
      return parsed;
    }
  }
  return undefined;
}

/** True if the calculation reads variables that only exist during an action. */
export function needsActionScope(calc: CalcField | undefined, scope: CharacterScope): boolean {
  const node = calcParseNode(calc);
  if (!node) return false;
  const names = referencedNames(node);
  for (const name of names) {
    if (name.startsWith("~")) return true;
    if (scope.action?.has(name)) return true;
    if (name === "slotLevel") return true;
  }
  return false;
}

/**
 * Apply `effect` properties (add/mul/min/max/set...) to a calculation the way
 * DiceCloud aggregates them.
 */
export function aggregateEffects(node: ParseNode, calc: CalcField, char: CharacterData): ParseNode {
  const ids = calc.effectIds;
  if (!ids?.length) return node;
  const agg: Record<string, ParseNode[]> = {};
  for (const id of ids) {
    const effect = char.byId.get(id);
    if (!effect || effect.inactive) continue;
    const op = effect.operation;
    switch (op) {
      case "base":
      case "add":
      case "mul":
      case "min":
      case "max":
      case "set": {
        const amountNode: ParseNode | undefined =
          effect.amount?.valueNode ??
          (effect.amount?.value !== undefined ? constant(effect.amount.value) : undefined);
        if (!amountNode) break;
        (agg[op] ??= []).push(amountNode);
        break;
      }
      default:
        break;
    }
  }
  return combineEffects(node, agg);
}

/** Add the best proficiency bonus that targets this calculation. */
export function aggregateProficiencies(
  node: ParseNode,
  calc: CalcField,
  char: CharacterData,
  profBonus: number,
): ParseNode {
  const ids = calc.proficiencyIds;
  if (!ids?.length) return node;
  let best = 0;
  for (const id of ids) {
    const prof = char.byId.get(id);
    if (!prof || prof.inactive) continue;
    let value = 0;
    if (prof.type === "proficiency") {
      const multiplier = prof.value || 0;
      value = multiplier === 0.49 ? Math.floor(profBonus * 0.5) : Math.ceil(profBonus * multiplier);
    } else if (prof.type === "skill") {
      value = prof.value || 0;
    }
    if (value > best) best = value;
  }
  return { parseType: "operator", left: node, right: constant(best), operator: "+" };
}

export function proficiencyBonus(scope: CharacterScope): number {
  const pb: any = scope.get("proficiencyBonus");
  const v = typeof pb === "number" ? pb : pb?.value;
  return typeof v === "number" ? v : 0;
}

/**
 * Re-resolve a calculation in the current scope (DiceCloud's
 * recalculateCalculation): resolve, apply effects and proficiencies, resolve
 * again.
 */
export function recalculate(
  calc: CalcField | undefined,
  scope: CharacterScope,
  level: ResolveLevel,
  ctx: EvalContext,
): ParseNode | undefined {
  if (!calc) return undefined;
  const parseNode = calcParseNode(calc);
  if (!parseNode) {
    if (calc.valueNode) return resolve(level, calc.valueNode, scope, ctx);
    if (calc.value !== undefined) return constant(calc.value);
    return undefined;
  }
  let node = resolve(level, parseNode, scope, ctx);
  node = aggregateEffects(node, calc, scope.char);
  node = aggregateInlineEffects(node, calc);
  node = aggregateProficiencies(node, calc, scope.char, proficiencyBonus(scope));
  node = aggregateInlineProficiency(node, calc);
  return resolve(level, node, scope, ctx);
}

interface InlineEffect {
  operation?: string;
  amount?: { value?: unknown; calculation?: string };
}

function inlineAmountNode(effect: InlineEffect): ParseNode | undefined {
  const value = effect.amount?.value;
  if (typeof value === "number" || typeof value === "boolean") return constant(value);
  if (typeof value === "string" && value.trim()) return tryParseFormula(value) ?? constant(value);
  if (typeof effect.amount?.calculation === "string") return tryParseFormula(effect.amount.calculation);
  return undefined;
}

/**
 * Effects listed inside the calculation itself, the format dicecloud.com
 * sends (`effects: [{operation, amount: {value}}]`). DiceCloud folds them into
 * numeric values but adds them again whenever it rolls, so do the same.
 */
export function aggregateInlineEffects(node: ParseNode, calc: CalcField): ParseNode {
  const effects = (calc as { effects?: InlineEffect[] }).effects;
  if (!Array.isArray(effects) || !effects.length || calc.effectIds?.length) return node;
  const agg: Record<string, ParseNode[]> = {};
  for (const effect of effects) {
    const op = effect?.operation;
    if (op !== "base" && op !== "add" && op !== "mul" && op !== "min" && op !== "max" && op !== "set") continue;
    // Adding 0 or multiplying by 1 changes nothing, and would show up as "+ 0"
    const raw = effect.amount?.value;
    if ((op === "add" && raw === 0) || (op === "mul" && raw === 1)) continue;
    const amountNode = inlineAmountNode(effect);
    if (amountNode) (agg[op] ??= []).push(amountNode);
  }
  return combineEffects(node, agg);
}

/** The proficiency bonus DiceCloud already worked out for this calculation. */
export function aggregateInlineProficiency(node: ParseNode, calc: CalcField): ParseNode {
  if (calc.proficiencyIds?.length) return node;
  const bonus = Number((calc as { proficiencyBonus?: unknown }).proficiencyBonus);
  if (!Number.isFinite(bonus) || bonus === 0) return node;
  return { parseType: "operator", left: node, right: constant(bonus), operator: "+" };
}

function combineEffects(node: ParseNode, agg: Record<string, ParseNode[]>): ParseNode {
  if (agg.set) return agg.set[agg.set.length - 1];
  let value = node;
  if (agg.base) value = { parseType: "call", functionName: "max", args: [value, ...agg.base] };
  for (const add of agg.add ?? []) value = { parseType: "operator", left: value, right: add, operator: "+" };
  if (agg.mul) {
    if (value.parseType === "operator") value = { parseType: "parenthesis", content: value };
    for (const mul of agg.mul) value = { parseType: "operator", left: value, right: mul, operator: "*" };
  }
  if (agg.min) value = { parseType: "call", functionName: "max", args: [value, ...agg.min] };
  if (agg.max) value = { parseType: "call", functionName: "min", args: [value, ...agg.max] };
  return value;
}

/**
 * The compiled tree to roll for a calculation: DiceCloud's precomputed
 * `valueNode` when nothing action-specific is involved, otherwise a fresh
 * recalculation.
 */
export function compiledCalc(
  calc: CalcField | undefined,
  scope: CharacterScope,
  ctx: EvalContext,
): ParseNode | undefined {
  if (!calc) return undefined;
  const stored = !needsActionScope(calc, scope) && !scope.readsLocalChanges(calc);
  if (stored && calc.valueNode) {
    return resolve("compile", calc.valueNode, scope, ctx);
  }
  if (stored && !calcParseNode(calc) && calc.value !== undefined) {
    if (typeof calc.value === "string") {
      const parsed = tryParseFormula(calc.value);
      if (parsed) return resolve("compile", parsed, scope, ctx);
    }
    return constant(calc.value);
  }
  return recalculate(calc, scope, "compile", ctx);
}

/** Number value of a calculation (rolling any dice), or undefined. */
export function numberFromCalc(
  calc: CalcField | undefined,
  scope: CharacterScope,
  ctx: EvalContext,
): number | undefined {
  if (!calc) return undefined;
  if (typeof calc.value === "number" && !needsActionScope(calc, scope) && !scope.readsLocalChanges(calc)) return calc.value;
  const node = recalculate(calc, scope, "reduce", ctx);
  if (node?.parseType === "constant" && typeof node.value === "number" && Number.isFinite(node.value)) {
    return node.value;
  }
  if (node?.parseType === "constant" && typeof node.value === "boolean") return node.value ? 1 : 0;
  return undefined;
}

/** Truthiness of a calculation (for toggles and branch conditions). */
export function truthyCalc(calc: CalcField | undefined, scope: CharacterScope, ctx: EvalContext): boolean {
  if (!calc) return false;
  if (calc.value !== undefined && typeof calc.value !== "string" && !needsActionScope(calc, scope) && !scope.readsLocalChanges(calc)) {
    return !!calc.value;
  }
  const node = recalculate(calc, scope, "reduce", ctx);
  return node?.parseType === "constant" ? !!node.value : false;
}

export function referencesAny(calc: CalcField | undefined, names: string[]): boolean {
  const node = calcParseNode(calc);
  if (!node) return false;
  const refs = referencedNames(node);
  return names.some((n) => refs.has(n));
}
