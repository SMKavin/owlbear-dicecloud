/**
 * Parser for DiceCloud's calculation language, producing the same parse tree
 * shapes as DiceCloud's own (nearley) grammar. Used for formulas typed into the
 * extension's roller and as a fallback when the API sends no parse tree.
 *
 * Precedence, lowest first:
 *   a ? b : c      (right associative)
 *   | ||
 *   & &&
 *   = == === != !==
 *   > < >= <=
 *   + -
 *   %
 *   * /
 *   NdM, dM        (dice)
 *   ^              (right associative)
 *   unary + - and !
 *   calls f(x), indexes a[i], arrays [..], (..), accessors a.b.c, values
 */
import type { ParseNode } from "./expr";
import { constant } from "./expr";

type TokenType =
  | "number"
  | "string"
  | "name"
  | "keyword"
  | "dice"
  | "separator"
  | "period"
  | "if"
  | "else"
  | "mul"
  | "exp"
  | "add"
  | "mod"
  | "and"
  | "or"
  | "eq"
  | "not"
  | "rel"
  | "bracket";

interface Token {
  type: TokenType;
  value: string;
  pos: number;
  spaceBefore: boolean;
}

export class ParseError extends Error {
  constructor(message: string, public position: number) {
    super(message);
  }
}

const NAME_RE = /^[~#]?[a-zA-Z]*[a-ce-zA-Z][a-zA-Z0-9_]*/;
const NUMBER_RE = /^[0-9]+(?:\.[0-9]+)?/;
const STRING_RE = /^(?:'[^']*'|"[^"]*")/;

const LITERALS: [TokenType, string[]][] = [
  ["separator", [",", ";"]],
  ["period", ["."]],
  ["if", ["?"]],
  ["else", [":"]],
  ["mul", ["*", "/"]],
  ["exp", ["^"]],
  ["add", ["+", "-"]],
  ["mod", ["%"]],
  ["and", ["&&", "&"]],
  ["or", ["||", "|"]],
  ["eq", ["===", "!==", "==", "!=", "="]],
  ["not", ["!"]],
  ["rel", [">=", "<=", ">", "<"]],
  ["bracket", ["(", ")", "{", "}", "[", "]"]],
];

export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let spaceBefore = false;
  while (i < input.length) {
    const rest = input.slice(i);
    let m: RegExpMatchArray | null;
    if ((m = rest.match(NUMBER_RE))) {
      tokens.push({ type: "number", value: m[0], pos: i, spaceBefore });
      i += m[0].length;
    } else if ((m = rest.match(STRING_RE))) {
      tokens.push({ type: "string", value: m[0].slice(1, -1).replace("\\n", "\n"), pos: i, spaceBefore });
      i += m[0].length;
    } else if ((m = rest.match(NAME_RE))) {
      const value = m[0];
      tokens.push({
        type: value === "true" || value === "false" ? "keyword" : "name",
        value,
        pos: i,
        spaceBefore,
      });
      i += value.length;
    } else if ((m = rest.match(/^\s+/))) {
      i += m[0].length;
      spaceBefore = true;
      continue;
    } else if (rest[0] === "d") {
      tokens.push({ type: "dice", value: "d", pos: i, spaceBefore });
      i += 1;
    } else {
      let matched = false;
      for (const [type, literals] of LITERALS) {
        const lit = literals.find((l) => rest.startsWith(l));
        if (lit) {
          tokens.push({ type, value: lit, pos: i, spaceBefore });
          i += lit.length;
          matched = true;
          break;
        }
      }
      if (!matched) throw new ParseError(`Unexpected character "${rest[0]}"`, i);
    }
    spaceBefore = false;
  }
  return tokens;
}

class Parser {
  private i = 0;
  constructor(private tokens: Token[], private source: string) {}

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.i + offset];
  }
  private next(): Token {
    const t = this.tokens[this.i++];
    if (!t) throw new ParseError("Unexpected end of input", this.source.length);
    return t;
  }
  private is(type: TokenType, value?: string, offset = 0): boolean {
    const t = this.peek(offset);
    return !!t && t.type === type && (value === undefined || t.value === value);
  }
  private expect(type: TokenType, value?: string): Token {
    const t = this.peek();
    if (!t) throw new ParseError(`Expected "${value ?? type}" but the formula ended`, this.source.length);
    if (t.type !== type || (value !== undefined && t.value !== value)) {
      throw new ParseError(`Expected "${value ?? type}" but found "${t.value}"`, t.pos);
    }
    this.i++;
    return t;
  }

  parse(): ParseNode {
    const node = this.parseIf();
    if (this.i < this.tokens.length) {
      const t = this.tokens[this.i];
      throw new ParseError(`Unexpected "${t.value}"`, t.pos);
    }
    return node;
  }

  private parseIf(): ParseNode {
    const condition = this.parseOr();
    if (this.is("if")) {
      this.next();
      const consequent = this.parseOr();
      this.expect("else");
      const alternative = this.parseIf();
      return { parseType: "if", condition, consequent, alternative };
    }
    return condition;
  }

  private binary(next: () => ParseNode, type: TokenType): ParseNode {
    let left = next();
    while (this.is(type)) {
      const op = this.next().value;
      const right = next();
      left = { parseType: "operator", left, right, operator: op };
    }
    return left;
  }

  private parseOr = (): ParseNode => this.binary(this.parseAnd, "or");
  private parseAnd = (): ParseNode => this.binary(this.parseEquality, "and");
  private parseEquality = (): ParseNode => this.binary(this.parseRelational, "eq");
  private parseRelational = (): ParseNode => this.binary(this.parseAdditive, "rel");
  private parseAdditive = (): ParseNode => this.binary(this.parseRemainder, "add");
  private parseRemainder = (): ParseNode => this.binary(this.parseMultiplicative, "mod");
  private parseMultiplicative = (): ParseNode => this.binary(this.parseRoll, "mul");

  private parseRoll = (): ParseNode => {
    let left = this.parseSingleRoll();
    while (this.is("dice")) {
      this.next();
      const right = this.parseExponent();
      left = { parseType: "roll", left, right };
    }
    return left;
  };

  private parseSingleRoll(): ParseNode {
    if (this.is("dice")) {
      this.next();
      const right = this.parseSingleRoll();
      return { parseType: "roll", left: constant(1), right };
    }
    return this.parseExponent();
  }

  private parseExponent = (): ParseNode => {
    if (this.is("add") || this.is("not")) return this.parseUnary();
    const left = this.parseCall();
    if (this.is("exp")) {
      this.next();
      const right = this.parseExponent();
      return { parseType: "operator", left, right, operator: "^" };
    }
    return left;
  };

  private parseUnary(): ParseNode {
    if (this.is("add")) {
      const op = this.next().value;
      const right = this.parseUnary();
      return { parseType: "unaryOperator", operator: op, right };
    }
    return this.parseNot();
  }

  private parseNot(): ParseNode {
    if (this.is("not")) {
      this.next();
      return { parseType: "not", right: this.parseNot() };
    }
    return this.parseCall();
  }

  private parseCall(): ParseNode {
    if (this.is("name") && this.is("bracket", "(", 1)) {
      const name = this.next().value;
      this.next(); // (
      const args: ParseNode[] = [];
      if (!this.is("bracket", ")")) {
        args.push(this.parseIf());
        while (this.is("separator")) {
          this.next();
          args.push(this.parseIf());
        }
      }
      this.expect("bracket", ")");
      return { parseType: "call", functionName: name, args };
    }
    return this.parseIndex();
  }

  private parseIndex(): ParseNode {
    let node = this.parseArray();
    while (this.is("bracket", "[") && !this.peek()!.spaceBefore) {
      this.next();
      const index = this.parseIf();
      this.expect("bracket", "]");
      node = { parseType: "index", array: node, index };
    }
    return node;
  }

  private parseArray(): ParseNode {
    if (this.is("bracket", "[")) {
      this.next();
      const values: ParseNode[] = [];
      if (!this.is("bracket", "]")) {
        values.push(this.parseIf());
        while (this.is("separator")) {
          this.next();
          values.push(this.parseIf());
        }
      }
      this.expect("bracket", "]");
      return { parseType: "array", values };
    }
    return this.parseParenthesis();
  }

  private parseParenthesis(): ParseNode {
    if (this.is("bracket", "(")) {
      this.next();
      const content = this.parseIf();
      this.expect("bracket", ")");
      return { parseType: "parenthesis", content };
    }
    return this.parseAccessor();
  }

  private parseAccessor(): ParseNode {
    if (this.is("name") && this.is("period", undefined, 1)) {
      const name = this.next().value;
      const path: (string | number)[] = [];
      while (this.is("period")) {
        this.next();
        const key = this.next();
        if (key.type === "name" || key.type === "keyword") path.push(key.value);
        else if (key.type === "number") path.push(Number(key.value));
        else throw new ParseError(`Unexpected "${key.value}" after "."`, key.pos);
      }
      return { parseType: "accessor", name, path };
    }
    return this.parseValue();
  }

  private parseValue(): ParseNode {
    const t = this.next();
    switch (t.type) {
      case "name":
        return { parseType: "accessor", name: t.value };
      case "number":
        return constant(Number(t.value));
      case "string":
        return constant(t.value);
      case "keyword":
        return constant(t.value === "true");
      default:
        throw new ParseError(`Unexpected "${t.value}"`, t.pos);
    }
  }
}

export function parseFormula(source: string): ParseNode {
  const tokens = tokenize(source);
  if (!tokens.length) throw new ParseError("The formula is empty", 0);
  return new Parser(tokens, source).parse();
}

/** Parse, returning undefined instead of throwing. */
export function tryParseFormula(source: string): ParseNode | undefined {
  try {
    return parseFormula(source);
  } catch {
    return undefined;
  }
}
