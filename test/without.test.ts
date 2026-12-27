/** The character's numbers without a buff whose effect is over, before DiceCloud has worked them out again. */
import { describe, expect, it } from "vitest";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import { without } from "../src/dicecloud/without";
import { rawFixture } from "./helpers";

type Raw = Record<string, any>;

/** What DiceCloud lists on a number for an effect that's in it. */
const listed = (_id: string, operation: string, value?: number, more: Raw = {}) => ({ _id, name: _id, operation, amount: { value }, type: "effect", ...more });

/** Thorin with a buff called "Ward" on him, as DiceCloud has worked it out. */
function warded(change: Raw = {}) {
  const raw = rawFixture();
  const root = { id: "TestCreature12345", collection: "creatures" };
  const props = raw.creatureProperties as Raw[];
  const get = (id: string) => props.find((p) => p._id.startsWith(id))!;
  const effect = (_id: string, operation: string, stats: string[], amount?: number, more: Raw = {}) => ({ _id, type: "effect", tags: [], root, parentId: "ward", operation, stats, amount: { value: amount }, left: 202, right: 203, ...more });
  props.push(
    { _id: "ward", type: "buff", name: "Ward", tags: [], root, left: 200, right: 230 },
    effect("wardBase", "base", ["armor"], 21),
    effect("wardAdd", "add", ["armor"], 2),
    effect("wardSave", "add", ["strengthSave"], 3),
    effect("wardEasy", "advantage", ["strengthSave"]),
    effect("wardWords", "conditional", ["strengthSave"], undefined, { text: "Only against magic" }),
    effect("wardHit", "add", [], 2),
  );
  Object.assign(get("p0009"), { baseValue: { calculation: "18", value: 18 }, effects: [listed("ring", "add", 1), listed("wardBase", "base", 21), listed("wardAdd", "add", 2)], total: 24, value: 24 });
  Object.assign(get("p0019"), { effects: [listed("wardSave", "add", 3), listed("wardEasy", "advantage"), listed("wardWords", "conditional")], value: 9, advantage: 1, conditionalBenefits: ["Only against magic", "On a ship"] });
  const attack = get("p0036").attackRoll;
  Object.assign(attack, { effectIds: undefined, effects: [listed("p0072xxxxxxxxxxx", "add", 1), listed("wardHit", "add", 2)], value: 9 });
  props.push({ _id: "ring", type: "effect", tags: [], root, operation: "add", stats: ["armor"], amount: { value: 1 }, left: 240, right: 241 });
  Object.assign(get("p0009"), change);
  return raw;
}
const numbers = (char: ReturnType<typeof normalizeCharacter>) => {
  const p = (id: string) => char.props.find((x) => x._id.startsWith(id))!;
  const save = p("p0019");
  return { ac: p("p0009").value, save: save.value, advantage: save.advantage ?? 0, benefits: save.conditionalBenefits, attack: p("p0036").attackRoll.value };
};

describe("the character without a buff", () => {
  it("has the numbers it had before, everywhere the buff counted", () => {
    const char = normalizeCharacter(warded());
    expect(numbers(char)).toEqual({ ac: 24, save: 9, advantage: 1, benefits: ["Only against magic", "On a ship"], attack: 9 });
    const now = without(char, ["ward"]);
    expect(numbers(now)).toEqual({ ac: 19, save: 6, advantage: 0, benefits: ["On a ship"], attack: 7 });
    expect(now.props.some((p) => p._id === "ward" || p.parentId === "ward")).toBe(false);
    // What DiceCloud says stays as it was
    expect(numbers(char).ac).toBe(24);
  });

  it("is the same one when nothing is over", () => {
    const char = normalizeCharacter(warded());
    expect(without(char, [])).toBe(char);
    expect(without(char, ["not there"])).toBe(char);
  });

  it("DiceCloud has taken the buff off, and hasn't worked the numbers out again", () => {
    const raw = warded();
    for (const p of raw.creatureProperties as Raw[]) if (p._id.startsWith("ward")) p.removed = true;
    const char = normalizeCharacter(raw);
    expect(numbers(char).ac).toBe(24);
    expect(numbers(without(char, []))).toEqual({ ac: 19, save: 6, advantage: 0, benefits: expect.anything(), attack: 7 });
  });

  it("a number that isn't what its effects come to stays as DiceCloud has it", () => {
    // (Something DiceCloud does that isn't known here)
    expect(numbers(without(normalizeCharacter(warded({ total: 30, value: 30 })), ["ward"])).ac).toBe(30);
  });
});
