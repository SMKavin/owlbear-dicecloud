import { describe, expect, it } from "vitest";
import { parseFormula } from "../src/engine/parser";
import { EvalContext, resolve, toString, isFiniteNode } from "../src/engine/expr";
import { FixedDice, PoolDice, requestsToNotation } from "../src/engine/dice";
import { expandKeepNotation } from "../src/engine/checks";
import { parseCharacterId } from "../src/dicecloud/normalize";
import { d20Result } from "../src/engine/executor";

const scope = (vars: Record<string, unknown>) => ({ get: (n: string) => vars[n] });

function evaluate(formula: string, vars: Record<string, unknown> = {}, dice: number[] = [1]) {
  const node = parseFormula(formula);
  const ctx = new EvalContext({ dice: new FixedDice(dice) });
  return resolve("reduce", node, scope(vars), ctx);
}

describe("parser + evaluator", () => {
  it("does arithmetic with the right precedence", () => {
    const r = evaluate("1 + 2 * 3 - 4 / 2");
    expect(isFiniteNode(r) && r.value).toBe(5);
  });

  it("rolls dice and adds variables", () => {
    const r = evaluate("2d6 + strength.modifier", { strength: { value: 16, modifier: 3 } }, [4, 5]);
    expect(isFiniteNode(r) && r.value).toBe(12);
  });

  it("treats unknown variables as 0", () => {
    const r = evaluate("missing + 2");
    expect(isFiniteNode(r) && r.value).toBe(2);
  });

  it("handles conditionals and functions", () => {
    expect((evaluate("level >= 5 ? 2 : 1", { level: { value: 7 } }) as any).value).toBe(2);
    expect((evaluate("max(1, floor(level / 2))", { level: { value: 7 } }) as any).value).toBe(3);
    expect((evaluate("tableLookup([5, 11, 17], level)", { level: { value: 11 } }) as any).value).toBe(2);
  });

  it("keeps dice when compiling and prints like DiceCloud", () => {
    const node = parseFormula("1d8 + strength.modifier");
    const compiled = resolve("compile", node, scope({ strength: { modifier: 3 } }), new EvalContext({ dice: new FixedDice([1]) }));
    expect(toString(compiled)).toBe("d8 + 3");
    const rolled = resolve("roll", compiled, scope({}), new EvalContext({ dice: new FixedDice([6]) }));
    expect(toString(rolled)).toBe("1d8 [6] + 3");
  });

  it("doubles dice on a critical hit", () => {
    const node = parseFormula("2d6 + 3");
    const ctx = new EvalContext({ dice: new FixedDice([1, 2, 3, 4]), doubleRolls: true });
    const rolled = resolve("roll", node, scope({}), ctx);
    expect(toString(rolled)).toBe("2d6 [1, 2, 3, 4] + 3");
    expect((resolve("reduce", rolled, scope({}), ctx) as any).value).toBe(13);
  });

  it("drops dice for advantage-style formulas", () => {
    const r = evaluate(expandKeepNotation("4d6kh3"), {}, [1, 4, 5, 6]);
    expect((r as any).value).toBe(15);
    expect(expandKeepNotation("2d20kl1")).toBe("dropHighest(2d20, 1)");
  });

  it("never mutates the input tree", () => {
    const node = parseFormula("dropLowest(4d6, 1)");
    const before = JSON.stringify(node);
    evaluate("dropLowest(4d6, 1)", {}, [1, 2, 3, 4]);
    resolve("reduce", node, scope({}), new EvalContext({ dice: new FixedDice([1, 2, 3, 4]) }));
    expect(JSON.stringify(node)).toBe(before);
  });

  it("rejects malformed formulas", () => {
    expect(() => parseFormula("1 +")).toThrow();
    expect(() => parseFormula("(2")).toThrow();
    expect(() => parseFormula("")).toThrow();
  });
});

describe("dice helpers", () => {
  it("hands out pooled values by die size and falls back to random", () => {
    const pool = new PoolDice([{ diceSize: 20, values: [17, 4] }, { diceSize: 6, values: [3] }]);
    expect(pool.roll(2, 20)).toEqual([17, 4]);
    expect(pool.roll(1, 6)).toEqual([3]);
    const extra = pool.roll(1, 6)[0];
    expect(extra).toBeGreaterThanOrEqual(1);
    expect(extra).toBeLessThanOrEqual(6);
    expect(pool.usedFallback).toBe(true);
  });

  it("builds dice notation", () => {
    expect(requestsToNotation([{ number: 1, diceSize: 8 }, { number: 2, diceSize: 6 }, { number: 1, diceSize: 8 }])).toBe("2d8+2d6");
  });

  it("keeps the right d20 for advantage and disadvantage", () => {
    expect(d20Result([5, 17], 1, 4)).toMatchObject({ natural: 17, total: 21, breakdown: "1d20 [ ~~5~~, 17 ] + 4" });
    expect(d20Result([5, 17], -1, 4)).toMatchObject({ natural: 5, total: 9, breakdown: "1d20 [ 5, ~~17~~ ] + 4" });
    expect(d20Result([12], 0, -1)).toMatchObject({ natural: 12, total: 11, breakdown: "1d20 [12] − 1" });
  });
});

describe("character ids", () => {
  it("reads IDs from sheet links, API links and bare IDs", () => {
    expect(parseCharacterId("https://dicecloud.com/character/AbCdEf123456789xy/Thorin")).toBe("AbCdEf123456789xy");
    expect(parseCharacterId("https://dicecloud.com/api/creature/AbCdEf123456789xy")).toBe("AbCdEf123456789xy");
    expect(parseCharacterId("  AbCdEf123456789xy ")).toBe("AbCdEf123456789xy");
    expect(parseCharacterId("not a link")).toBeUndefined();
  });
});
