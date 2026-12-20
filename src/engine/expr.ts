/**
 * Evaluator for DiceCloud calculation parse trees.
 *
 * DiceCloud sends every calculation as a JSON parse tree (`parseNode`) and a
 * compiled tree (`valueNode`). This module resolves those trees the same way
 * DiceCloud does, at three levels:
 *  - compile: substitute variables and fold constants, keep dice unrolled
 *  - roll:    roll the dice (turning `roll` nodes into `rollArray` nodes)
 *  - reduce:  collapse everything into a single constant
 *
 * The evaluation is synchronous; dice come from a synchronous DiceSource so a
 * batch of dice can be fetched up front (for example from 3D dice) and then fed
 * in.
 */

export type ConstantValue = number | string | boolean | undefined;

export interface RollValue {
  value: number;
  disabled?: boolean;
  disabledBy?: string;
  italics?: boolean;
  bold?: boolean;
}

export interface AccessorNode {
  parseType: "accessor" | "symbol";
  name: string;
  path?: (string | number)[];
  isUndefined?: boolean;
}

export type ParseNode =
  | { parseType: "constant"; valueType?: string; value: ConstantValue; isUndefined?: boolean }
  | AccessorNode
  | { parseType: "array"; values: ParseNode[] }
  | { parseType: "call"; functionName: string; args: ParseNode[] }
  | { parseType: "error"; node?: ParseNode; error: string }
  | { parseType: "if"; condition: ParseNode; consequent: ParseNode; alternative: ParseNode }
  | { parseType: "index"; array: ParseNode; index: ParseNode }
  | { parseType: "not"; right: ParseNode }
  | { parseType: "operator"; left: ParseNode; right: ParseNode; operator: string; fn?: string }
  | { parseType: "parenthesis"; content: ParseNode }
  | { parseType: "roll"; left: ParseNode; right: ParseNode }
  | { parseType: "rollArray"; values: RollValue[]; diceSize: number; diceNum: number }
  | { parseType: "unaryOperator"; operator: string; right: ParseNode };

export type ResolveLevel = "compile" | "roll" | "reduce";

type NodeOf<T extends ParseNode["parseType"]> = Extract<ParseNode, { parseType: T }>;

/** A synchronous source of dice results. */
export interface DiceSource {
  roll(number: number, diceSize: number): number[];
}

/** Looks variables up by name. Returns raw scope values (property docs, {value}, numbers...). */
export interface ScopeLike {
  get(name: string): unknown;
}

export interface RollRecord {
  number: number;
  diceSize: number;
  values: number[];
}

export class EvalContext {
  errors: string[] = [];
  rolls: RollRecord[] = [];
  doubleRolls: boolean;
  dice: DiceSource;
  constructor(opts: { dice: DiceSource; doubleRolls?: boolean }) {
    this.dice = opts.dice;
    this.doubleRolls = !!opts.doubleRolls;
  }
  error(message: string) {
    if (!this.errors.includes(message)) this.errors.push(message);
  }
}

export const MAX_DICE = 100;

// ---------------------------------------------------------------------------
// Node constructors
// ---------------------------------------------------------------------------

export function constant(value: ConstantValue, isUndefined?: boolean): NodeOf<"constant"> {
  const node: NodeOf<"constant"> = {
    parseType: "constant",
    valueType: typeof value,
    value,
  };
  if (isUndefined) node.isUndefined = true;
  return node;
}

export function isConstant(node: ParseNode | undefined): node is NodeOf<"constant"> {
  return !!node && node.parseType === "constant";
}

export function isFiniteNode(node: ParseNode | undefined): node is NodeOf<"constant"> & { value: number } {
  return (
    !!node &&
    node.parseType === "constant" &&
    typeof node.value === "number" &&
    Number.isFinite(node.value)
  );
}

function errorNode(message: string, node?: ParseNode): NodeOf<"error"> {
  return { parseType: "error", node, error: message };
}

// ---------------------------------------------------------------------------
// Value extraction from scope
// ---------------------------------------------------------------------------

function isParseNode(value: unknown): value is ParseNode {
  return !!value && typeof value === "object" && "parseType" in (value as object);
}

/**
 * Turn whatever is stored in the scope into a parse node, the way DiceCloud's
 * accessor node does: follow the path, then unwrap `valueNode`/`value` until a
 * primitive, array or parse node is reached.
 */
export function scopeValueToNode(
  raw: unknown,
  path: (string | number)[] | undefined,
): ParseNode | undefined {
  let value: any = raw;
  if (path) {
    for (const segment of path) {
      if (segment === "isUndefined") {
        value = value === undefined;
        continue;
      }
      if (value === undefined || value === null) continue;
      value = value[segment];
    }
  }
  let guard = 0;
  while (value && typeof value === "object" && !Array.isArray(value) && !isParseNode(value)) {
    if (guard++ > 20) break;
    if (value.valueNode) value = value.valueNode;
    else value = value.value;
  }
  if (value === null) value = undefined;
  if (isParseNode(value)) return value;
  const t = typeof value;
  if (t === "string" || t === "number" || t === "boolean") return constant(value);
  if (Array.isArray(value)) {
    if (value.length && isParseNode(value[0])) {
      return { parseType: "array", values: value as ParseNode[] };
    }
    return {
      parseType: "array",
      values: value.map((v: unknown) => {
        const vt = typeof v;
        if (vt === "string" || vt === "number" || vt === "boolean") return constant(v as ConstantValue);
        return constant(0, true);
      }),
    };
  }
  if (value === undefined) return undefined;
  return undefined;
}

// ---------------------------------------------------------------------------
// Functions
// ---------------------------------------------------------------------------

type ArgType = "number" | "string" | "boolean" | "array" | "rollArray" | "parseNode";

interface ParserFunction {
  args: ArgType[];
  anyLength?: boolean;
  minArgs?: number;
  maxArgs?: number;
  maxResolveLevels?: ResolveLevel[];
  fn: (this: { scope: ScopeLike; ctx: EvalContext }, ...args: any[]) => any;
}

const functions: Record<string, ParserFunction> = {
  abs: { args: ["number"], fn: Math.abs },
  sqrt: { args: ["number"], fn: Math.sqrt },
  max: { args: ["number"], anyLength: true, fn: Math.max },
  min: { args: ["number"], anyLength: true, fn: Math.min },
  round: { args: ["number"], fn: Math.round },
  floor: { args: ["number"], fn: Math.floor },
  ceil: { args: ["number"], fn: Math.ceil },
  trunc: { args: ["number"], fn: Math.trunc },
  sign: { args: ["number"], fn: Math.sign },
  tableLookup: {
    args: ["array", "number"],
    fn(arrayNode: NodeOf<"array">, number: number) {
      for (let i = 0; i < arrayNode.values.length; i++) {
        const node = arrayNode.values[i] as any;
        if (node.value > number) return i;
      }
      return arrayNode.values.length;
    },
  },
  resolve: {
    args: ["parseNode"],
    fn(node: ParseNode) {
      return resolveNode("reduce", node, this.scope, this.ctx);
    },
  },
  dropLowest: {
    args: ["rollArray", "number"],
    minArgs: 1,
    maxArgs: 2,
    maxResolveLevels: ["roll", "reduce"],
    fn(rollArray: NodeOf<"rollArray">, numberToDrop = 1) {
      const sorted = [...rollArray.values].sort((a, b) => a.value - b.value);
      for (let i = 0; i < numberToDrop && i < sorted.length; i++) {
        sorted[i].disabled = true;
        sorted[i].disabledBy = "dropLowest";
      }
      return rollArray;
    },
  },
  dropHighest: {
    args: ["rollArray", "number"],
    minArgs: 1,
    maxArgs: 2,
    maxResolveLevels: ["roll", "reduce"],
    fn(rollArray: NodeOf<"rollArray">, numberToDrop = 1) {
      const sorted = [...rollArray.values].sort((a, b) => b.value - a.value);
      for (let i = 0; i < numberToDrop && i < sorted.length; i++) {
        sorted[i].disabled = true;
        sorted[i].disabledBy = "dropHighest";
      }
      return rollArray;
    },
  },
  reroll: {
    args: ["rollArray", "number", "boolean"],
    minArgs: 1,
    maxArgs: 3,
    maxResolveLevels: ["roll", "reduce"],
    fn(rollArray: NodeOf<"rollArray">, numberToReroll = 1, keepNewRoll = false) {
      const values = rollArray.values;
      for (let i = 0; i < values.length; i++) {
        if (values[i].value <= numberToReroll) {
          values[i].disabled = true;
          values[i].disabledBy = "reroll";
          values.splice(i + 1, 0, { value: this.ctx.dice.roll(1, rollArray.diceSize)[0] });
          if (keepNewRoll) i += 1;
        }
        if (i >= MAX_DICE) {
          this.ctx.error(`Can't roll more than ${MAX_DICE} dice at once`);
          return rollArray;
        }
      }
      return rollArray;
    },
  },
  explode: {
    args: ["rollArray", "number", "number"],
    minArgs: 1,
    maxArgs: 3,
    maxResolveLevels: ["roll", "reduce", "reduce"],
    fn(rollArray: NodeOf<"rollArray">, depth = 1, numberToReroll?: number) {
      const threshold = numberToReroll ?? rollArray.diceSize;
      if (depth > 99) depth = 99;
      const values = rollArray.values;
      let overflow = false;
      for (let i = 0; i < values.length; i++) {
        if (values[i].value >= threshold) {
          values[i].bold = true;
          let explodeDepth = 1;
          let explodeRoll: number;
          do {
            if (values.length >= MAX_DICE) {
              if (!overflow) this.ctx.error(`Can't roll more than ${MAX_DICE} dice at once`);
              overflow = true;
              break;
            }
            explodeDepth += 1;
            explodeRoll = this.ctx.dice.roll(1, rollArray.diceSize)[0];
            values.splice(i + 1, 0, { value: explodeRoll, italics: true });
            i += 1;
          } while (explodeDepth <= depth && explodeRoll >= threshold);
        }
      }
      return rollArray;
    },
  },
};

export function isSupportedFunction(name: string) {
  return name in functions;
}

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------

function applyOperator(op: string, left: any, right: any): ConstantValue {
  if (left === undefined) left = 0;
  if (right === undefined) right = 0;
  switch (op) {
    case "+": return left + right;
    case "-": return left - right;
    case "*": return left * right;
    case "/": return left / right;
    case "^": return Math.pow(left, right);
    case "%": return left % right;
    case "&":
    case "&&": return left && right;
    case "|":
    case "||": return left || right;
    case "=":
    case "==": return left == right; // DiceCloud compares loosely
    case "===": return left === right;
    case "!=": return left != right; // DiceCloud compares loosely
    case "!==": return left !== right;
    case ">": return left > right;
    case "<": return left < right;
    case ">=": return left >= right;
    case "<=": return left <= right;
  }
  return undefined;
}

const commutative = ["+", "*"];

function reorderCommutative(op: string, leftNode: ParseNode, rightNode: ParseNode): ParseNode | undefined {
  if (!commutative.includes(op)) return;
  if (leftNode.parseType === "constant" && rightNode.parseType === "constant") return;
  let constantNode: NodeOf<"constant">;
  let operatorNode: NodeOf<"operator">;
  if (rightNode.parseType === "constant" && leftNode.parseType === "operator" && leftNode.operator === op) {
    constantNode = rightNode;
    operatorNode = leftNode;
  } else if (leftNode.parseType === "constant" && rightNode.parseType === "operator" && rightNode.operator === op) {
    constantNode = leftNode;
    operatorNode = rightNode;
  } else {
    return;
  }
  let opConstant: NodeOf<"constant">;
  let opOther: ParseNode;
  if (operatorNode.left.parseType === "constant") {
    opConstant = operatorNode.left;
    opOther = operatorNode.right;
  } else if (operatorNode.right.parseType === "constant") {
    opConstant = operatorNode.right;
    opOther = operatorNode.left;
  } else {
    return;
  }
  return {
    parseType: "operator",
    left: opOther,
    right: constant(applyOperator(op, constantNode.value, opConstant.value)),
    operator: op,
  };
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

function clone<T>(node: T): T {
  return JSON.parse(JSON.stringify(node));
}

/**
 * Resolve a parse tree to the given level. The input tree is never mutated.
 */
export function resolve(
  level: ResolveLevel,
  node: ParseNode,
  scope: ScopeLike,
  ctx: EvalContext,
): ParseNode {
  return resolveNode(level, clone(node), scope, ctx);
}

function resolveNode(level: ResolveLevel, node: ParseNode, scope: ScopeLike, ctx: EvalContext): ParseNode {
  if (!node) return constant(0, true);
  switch (node.parseType) {
    case "constant":
      return node;
    case "error":
      return node;
    case "accessor":
    case "symbol":
      return resolveAccessor(node, scope, ctx);
    case "array":
      return { parseType: "array", values: node.values.map((v) => resolveNode(level, v, scope, ctx)) };
    case "call":
      return resolveCall(level, node, scope, ctx);
    case "if": {
      const condition = resolveNode(level, node.condition, scope, ctx);
      if (condition.parseType === "constant") {
        return resolveNode(level, condition.value ? node.consequent : node.alternative, scope, ctx);
      }
      return { parseType: "if", condition, consequent: node.consequent, alternative: node.alternative };
    }
    case "index": {
      const index = resolveNode(level, node.index, scope, ctx);
      const array = resolveNode(level, node.array, scope, ctx);
      if (isFiniteNode(index) && Number.isInteger(index.value) && array.parseType === "array") {
        if (index.value < 1 || index.value > array.values.length) {
          ctx.error(`Index of ${index.value} is out of range for an array of length ${array.values.length}`);
        }
        const selection = array.values[index.value - 1];
        if (selection) return resolveNode(level, selection, scope, ctx);
      } else if (level === "reduce") {
        if (array.parseType !== "array") {
          const message = `Can not get the index of a non-array node: ${toString(node.array)} = ${toString(array)}`;
          ctx.error(message);
          return errorNode(message, node);
        } else if (!isFiniteNode(index) || !Number.isInteger(index.value)) {
          const message = `${toString(array)} is not an integer index of the array`;
          ctx.error(message);
          return errorNode(message, node);
        }
      }
      return { parseType: "index", array, index };
    }
    case "not": {
      const right = resolveNode(level, node.right, scope, ctx);
      if (right.parseType !== "constant") return { parseType: "not", right };
      return constant(!right.value);
    }
    case "operator": {
      const leftNode = resolveNode(level, node.left, scope, ctx);
      const rightNode = resolveNode(level, node.right, scope, ctx);
      const reordered = reorderCommutative(node.operator, leftNode, rightNode);
      if (reordered) return reordered;
      if (leftNode.parseType !== "constant" || rightNode.parseType !== "constant") {
        return { parseType: "operator", left: leftNode, right: rightNode, operator: node.operator };
      }
      return constant(applyOperator(node.operator, leftNode.value, rightNode.value));
    }
    case "parenthesis": {
      const content = resolveNode(level, node.content, scope, ctx);
      if (level === "reduce" || content.parseType === "constant" || content.parseType === "error") {
        return content;
      }
      return { parseType: "parenthesis", content };
    }
    case "roll":
      return resolveRoll(level, node, scope, ctx);
    case "rollArray":
      if (level === "reduce") {
        const total = node.values.reduce((sum, v) => (v.disabled ? sum : sum + v.value), 0);
        return constant(total);
      }
      return node;
    case "unaryOperator": {
      const right = resolveNode(level, node.right, scope, ctx);
      if (right.parseType !== "constant" || typeof right.value !== "number") {
        return { parseType: "unaryOperator", operator: node.operator, right };
      }
      return constant(node.operator === "-" ? -right.value : +right.value);
    }
    default: {
      const unknown = node as { parseType?: string };
      const message = `Unsupported calculation part: ${unknown.parseType}`;
      ctx.error(message);
      return errorNode(message);
    }
  }
}

function resolveAccessor(node: AccessorNode, scope: ScopeLike, ctx: EvalContext): ParseNode {
  const raw = scope.get(node.name);
  if (raw === undefined && !node.path?.length) {
    return constant(0, true);
  }
  const result = scopeValueToNode(raw, node.path);
  if (result === undefined) return constant(0, true);
  if (result.parseType === "error") {
    ctx.error(result.error);
  }
  return result;
}

function resolveRoll(level: ResolveLevel, node: NodeOf<"roll">, scope: ScopeLike, ctx: EvalContext): ParseNode {
  if (level === "compile") {
    return {
      parseType: "roll",
      left: resolveNode("compile", node.left, scope, ctx),
      right: resolveNode("compile", node.right, scope, ctx),
    };
  }
  const left = resolveNode("reduce", node.left, scope, ctx);
  const right = resolveNode("reduce", node.right, scope, ctx);
  if (left.parseType !== "constant" || typeof left.value !== "number" || !Number.isInteger(left.value)) {
    const message = "Number of dice is not an integer";
    ctx.error(message);
    return errorNode(message, node);
  }
  if (right.parseType !== "constant" || typeof right.value !== "number" || !Number.isInteger(right.value)) {
    const message = "Dice size is not an integer";
    ctx.error(message);
    return errorNode(message, node);
  }
  let number = left.value;
  if (ctx.doubleRolls) number *= 2;
  if (number > MAX_DICE) {
    const message = `Can't roll more than ${MAX_DICE} dice at once`;
    ctx.error(message);
    return errorNode(message, node);
  }
  const diceSize = right.value;
  const values = number > 0 && diceSize > 0 ? ctx.dice.roll(number, diceSize) : [];
  ctx.rolls.push({ number, diceSize, values });
  const rollArray: NodeOf<"rollArray"> = {
    parseType: "rollArray",
    values: values.map((value) => ({ value })),
    diceSize,
    diceNum: left.value,
  };
  if (level === "reduce") return resolveNode("reduce", rollArray, scope, ctx);
  return rollArray;
}

function argMatches(node: ParseNode, expected: ArgType): boolean {
  if (expected === "parseNode") return true;
  return node.parseType === expected || (node.parseType === "constant" && node.valueType === expected);
}

function resolveCall(level: ResolveLevel, node: NodeOf<"call">, scope: ScopeLike, ctx: EvalContext): ParseNode {
  const func = functions[node.functionName];
  if (!func) {
    const message = `${node.functionName} is not a supported function`;
    ctx.error(message);
    return errorNode(message, node);
  }
  const resolvedArgs = node.args.map((arg, i) => {
    const maxLevel = func.maxResolveLevels?.[i] ?? "reduce";
    let argLevel: ResolveLevel = "reduce";
    if (level === "compile" || maxLevel === "compile") argLevel = "compile";
    else if (level === "roll" || maxLevel === "roll") argLevel = "roll";
    // 'parseNode' arguments are passed through unresolved so the function can
    // resolve them itself (e.g. resolve()).
    if (func.args[0] === "parseNode") return arg;
    return resolveNode(argLevel, arg, scope, ctx);
  });

  // Argument checks
  const count = resolvedArgs.length;
  const expectedCount = func.args.length;
  const tooMany = !func.anyLength && count > (func.maxArgs ?? expectedCount);
  const tooFew = count < (func.minArgs ?? (func.anyLength ? 1 : expectedCount));
  let failed = tooMany || tooFew;
  if (failed) {
    ctx.error(`Incorrect number of arguments to ${node.functionName} function, expected ${expectedCount} got ${count}`);
  } else {
    resolvedArgs.forEach((arg, i) => {
      const expected = func.anyLength ? func.args[0] : func.args[i];
      if (!argMatches(arg, expected)) failed = true;
    });
  }
  if (failed) {
    if (level === "reduce") {
      const message = `Invalid arguments to ${node.functionName} function`;
      ctx.error(message);
      return errorNode(message, node);
    }
    return { parseType: "call", functionName: node.functionName, args: resolvedArgs };
  }

  const mappedArgs = resolvedArgs.map((arg, i) => {
    const expected = func.anyLength ? func.args[0] : func.args[i];
    if (arg.parseType === "constant" && expected !== "parseNode") return arg.value;
    return arg;
  });
  try {
    const value = func.fn.apply({ scope, ctx }, mappedArgs);
    const t = typeof value;
    if (t === "number" || t === "string" || t === "boolean") return constant(value);
    return resolveNode(level, value as ParseNode, scope, ctx);
  } catch (err) {
    const message = `Internal error: ${(err as Error)?.message || err}`;
    ctx.error(message);
    return errorNode(message, node);
  }
}

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

function rollValuesToString(values: RollValue[]) {
  return values
    .map((v) => {
      let text = `${v.value}`;
      if (v.disabled) text = `~~${text}~~`;
      if (v.italics) text = `*${text}*`;
      if (v.bold) text = `**${text}**`;
      return text;
    })
    .join(", ");
}

/** Prints a parse tree the way DiceCloud does (with markdown markers for dice). */
export function toString(node: ParseNode | undefined): string {
  if (!node) return "";
  switch (node.parseType) {
    case "constant":
      return `${node.value}`;
    case "accessor":
    case "symbol":
      return node.path?.length ? `${node.name}.${node.path.join(".")}` : node.name;
    case "array":
      return `[${node.values.map(toString).join(", ")}]`;
    case "call":
      return `${node.functionName}(${node.args.map(toString).join(", ")})`;
    case "error":
      return node.error;
    case "if":
      return `${toString(node.condition)} ? ${toString(node.consequent)} : ${toString(node.alternative)}`;
    case "index":
      return `${toString(node.array)}[${toString(node.index)}]`;
    case "not":
      return `!${toString(node.right)}`;
    case "operator":
      if (node.operator === "+" && isFiniteNode(node.right) && node.right.value < 0) {
        return `${toString(node.left)} - ${-node.right.value}`;
      }
      return `${toString(node.left)} ${node.operator} ${toString(node.right)}`;
    case "parenthesis":
      return `(${toString(node.content)})`;
    case "roll":
      if (node.left.parseType === "constant" && node.left.value === 1) return `d${toString(node.right)}`;
      return `${toString(node.left)}d${toString(node.right)}`;
    case "rollArray":
      return `${node.diceNum || ""}d${node.diceSize} [${rollValuesToString(node.values)}]`;
    case "unaryOperator":
      return `${node.operator}${toString(node.right)}`;
  }
  return "";
}

/** Primitive value of a node, or its string form. */
export function toPrimitiveOrString(node: ParseNode | undefined): ConstantValue {
  if (!node) return "";
  if (node.parseType === "constant") return node.value;
  if (node.parseType === "error") return undefined;
  return toString(node);
}

/** Visit every node in a tree. */
export function traverse(node: ParseNode | undefined, fn: (node: ParseNode) => void) {
  if (!node) return;
  fn(node);
  switch (node.parseType) {
    case "array":
      node.values.forEach((v) => traverse(v, fn));
      break;
    case "call":
      node.args.forEach((v) => traverse(v, fn));
      break;
    case "if":
      traverse(node.condition, fn);
      traverse(node.consequent, fn);
      traverse(node.alternative, fn);
      break;
    case "index":
      traverse(node.array, fn);
      traverse(node.index, fn);
      break;
    case "not":
    case "unaryOperator":
      traverse(node.right, fn);
      break;
    case "operator":
    case "roll":
      traverse(node.left, fn);
      traverse(node.right, fn);
      break;
    case "parenthesis":
      traverse(node.content, fn);
      break;
    case "error":
      break;
    default:
      break;
  }
}

/** Names of all variables a tree reads. */
export function referencedNames(node: ParseNode | undefined): Set<string> {
  const names = new Set<string>();
  traverse(node, (n) => {
    if (n.parseType === "accessor" || n.parseType === "symbol") names.add(n.name);
  });
  return names;
}

/** True if the tree still contains dice that need rolling. */
export function hasDice(node: ParseNode | undefined): boolean {
  let found = false;
  traverse(node, (n) => {
    if (n.parseType === "roll") found = true;
  });
  return found;
}
