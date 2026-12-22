/**
 * What's on someone in the fight (Bless, Haste, Poisoned) and what it does
 * to their rolls, AC and speed.
 */
import { describe, expect, it } from "vitest";
import { loadFixture, makeExecutor, propByName } from "./helpers";
import { rollAbilityCheck, rollDeathSave, rollInitiative, rollSkill } from "../src/engine/checks";
import {
  acWith,
  changesNumbers,
  combineAdvantage,
  d20Mods,
  describeMods,
  failNote,
  renameMods,
  situationKey,
  situationText,
  speedWith,
  uniqueSituation,
  withoutThose,
} from "../src/engine/situation";

describe("names", () => {
  it("knows one thing by its many names", () => {
    expect(situationKey("Blessed")).toBe("bless");
    expect(situationKey("Hunter’s Mark")).toBe(situationKey("hunters mark"));
    expect(situationKey("Enlarge/Reduce")).toBe("enlarge reduce");
    expect(situationKey(" HASTENED ")).toBe("haste");
    // Not things from JavaScript's own objects
    expect(situationText("constructor")).toBeUndefined();
    expect(changesNumbers("toString")).toBe(false);
  });

  it("tells what changes numbers from what's only said", () => {
    for (const n of ["Bless", "Haste", "Poisoned", "Grappled", "Mage Armor", "Stunned", "Longstrider"]) expect(changesNumbers(n), n).toBe(true);
    for (const n of ["Guidance", "Hex", "Charmed", "Bardic Inspiration", "Marked by the king"]) expect(changesNumbers(n), n).toBe(false);
  });

  it("lists each thing once, and leaves out what the sheet has already", () => {
    expect(uniqueSituation(["Bless", "blessed", "Prone", "BLESS", ""])).toEqual(["Bless", "Prone"]);
    expect(withoutThose(["Haste", "Prone", "Blessed"], ["bless", "Hastened"])).toEqual(["Prone"]);
  });
});

describe("a d20 roll", () => {
  it("takes what counts for that kind of roll and that ability", () => {
    const on = ["Bless", "Haste", "Poisoned"];
    expect(d20Mods(on, { kind: "save", ability: "dexterity" })).toMatchObject({ gives: ["Haste"], takes: [], dice: [{ name: "Bless", size: 4, sign: 1 }] });
    expect(d20Mods(on, { kind: "save", ability: "wisdom" })).toMatchObject({ gives: [], dice: [{ size: 4 }] });
    expect(d20Mods(on, { kind: "check", ability: "strength" })).toMatchObject({ gives: [], takes: ["Poisoned"], dice: [] });
    expect(d20Mods(on, { kind: "attack" })).toMatchObject({ takes: ["Poisoned"], dice: [{ name: "Bless" }] });
    // The same spell twice counts once
    expect(d20Mods(["Bless", "Blessed"], { kind: "attack" }).dice).toHaveLength(1);
  });

  it("advantage and disadvantage cancel out, however many of each", () => {
    const both = d20Mods(["Poisoned", "Prone", "Invisible"], { kind: "attack" });
    expect(both.takes).toHaveLength(2);
    expect(combineAdvantage(0, both)).toBe(0);
    expect(combineAdvantage(1, d20Mods(["Poisoned"], { kind: "attack" }))).toBe(0);
    expect(combineAdvantage(-1, d20Mods([], { kind: "attack" }))).toBe(-1);
    expect(combineAdvantage(0, d20Mods(["Prone"], { kind: "attack" }))).toBe(-1);
  });

  it("says what it did", () => {
    const m = d20Mods(["Bless", "Poisoned"], { kind: "attack" });
    expect(describeMods(m, 0, -1)).toBe("Bless: +1d4. Poisoned: disadvantage.");
    expect(describeMods(m, 1, 0)).toBe("Bless: +1d4. The sheet: advantage. Poisoned: disadvantage. They cancel out.");
    expect(describeMods(m, 0, 1)).toBe("Bless: +1d4. Advantage as chosen (Poisoned: disadvantage).");
    expect(describeMods(d20Mods(["Guidance"], { kind: "check" }), 0, 0)).toBe("Guidance: you can add 1d4 to one check, and then it ends.");
    expect(describeMods(d20Mods(["Charmed"], { kind: "check" }), 0, 0)).toBeUndefined();
  });

  it("fails outright when paralyzed, for Strength and Dexterity saves only", () => {
    expect(failNote(d20Mods(["Paralyzed"], { kind: "save", ability: "dexterity" }), "save")).toBe("Paralyzed: this save fails, whatever the dice say.");
    expect(failNote(d20Mods(["Paralyzed"], { kind: "save", ability: "wisdom" }), "save")).toBeUndefined();
  });

  it("can be told without naming what only the GM knows of", () => {
    const m = renameMods(d20Mods(["Bless", "Bane"], { kind: "save" }), (n) => (n === "Bane" ? "Something secret" : n));
    expect(describeMods(m, 0, 0)).toBe("Bless: +1d4. Something secret: −1d4.");
  });
});

describe("AC and speed", () => {
  it("adds what helps, each once, and says why", () => {
    expect(acWith(["Haste", "Shield of Faith", "Hastened"], 15)).toEqual({ value: 19, because: ["Haste +2", "Shield of Faith +2"] });
    expect(acWith(["Slow"], 15)).toEqual({ value: 13, because: ["Slow −2"] });
    expect(acWith(["Prone"], 15)).toEqual({ value: 15, because: [] });
    expect(acWith(undefined, 12).value).toBe(12);
  });

  it("Mage Armor and Barkskin only when they're better", () => {
    expect(acWith(["Mage Armor"], 12, 2)).toEqual({ value: 15, because: ["Mage Armor: 13 + 2"] });
    expect(acWith(["Mage Armor"], 17, 2).value).toBe(17);
    // Without the Dexterity modifier there's nothing to go by
    expect(acWith(["Mage Armor"], 12).value).toBe(12);
    expect(acWith(["Barkskin"], 13).value).toBe(16);
    expect(acWith(["Barkskin", "Shield"], 13)).toEqual({ value: 18, because: ["Shield +5"] });
  });

  it("doubles, halves and stops speed", () => {
    expect(speedWith(["Haste"], 30).value).toBe(60);
    expect(speedWith(["Longstrider", "Haste"], 30).value).toBe(80);
    expect(speedWith(["Slow"], 25).value).toBe(12);
    expect(speedWith(["Haste", "Restrained"], 30)).toEqual({ value: 0, because: ["Restrained: can't move"] });
  });
});

describe("on the character's own rolls", () => {
  const char = loadFixture();
  const rolling = (on: string[], faces: Record<number, number[]>, advantage?: -1 | 0 | 1) => makeExecutor(char, faces, { situation: on, advantage });

  it("Bless adds its die to an attack and a save, not to a check", async () => {
    const attack = rolling(["Bless"], { 20: [14], 4: [3], 8: [6] }).exec;
    await attack.useAction(propByName(char, "Longsword", "action"));
    expect(attack.entries.find((e) => e.kind === "attack")).toMatchObject({ total: 14 + 7 + 3, breakdown: "1d20 [14] + 7 + 1d4 [3]", natural: 14 });
    expect(attack.entries.some((e) => e.kind === "info" && e.why && e.text === "Bless: +1d4.")).toBe(true);

    const save = rolling(["Blessed"], { 20: [10], 4: [2] }).exec;
    expect((await rollSkill(save, propByName(char, "Wisdom Save"))).total).toBe(12);

    const { exec: check, roller } = rolling(["Bless"], { 20: [10] });
    expect((await rollSkill(check, propByName(char, "Athletics"))).total).toBe(16);
    expect(roller.calls).toHaveLength(1);
    expect(roller.calls[0]).toHaveLength(1);
  });

  it("Bane takes its die off", async () => {
    const { exec } = rolling(["Bane"], { 20: [10], 4: [4] });
    const r = await rollSkill(exec, propByName(char, "Constitution Save"));
    expect(r.total).toBe(10 + 5 - 4);
    expect(r.breakdown).toBe("1d20 [10] + 5 − 1d4 [4]");
  });

  it("the dice of one roll are asked for together", async () => {
    const { exec, roller } = rolling(["Bless"], { 20: [4, 15], 4: [1] }, 1);
    await exec.useAction(propByName(char, "Longsword", "action"));
    expect(roller.calls[0].map((r) => [r.number, r.diceSize])).toEqual([
      [2, 20],
      [1, 4],
    ]);
  });

  it("a natural 20 or 1 is the d20's alone", async () => {
    const one = rolling(["Bless"], { 20: [1], 4: [4] }).exec;
    await one.useAction(propByName(char, "Longsword", "action"));
    expect(one.entries.find((e) => e.kind === "attack")!.fumble).toBe(true);
    const death = rolling(["Bless"], { 20: [1], 4: [4] }).exec;
    expect((await rollDeathSave(death)).success).toBe(false);
    const saved = rolling(["Bless"], { 20: [8], 4: [2] }).exec;
    expect((await rollDeathSave(saved)).success).toBe(true);
  });

  it("conditions give disadvantage, and the sheet's own advantage cancels it", async () => {
    const { exec } = rolling(["Poisoned"], { 20: [15, 4] });
    const r = await rollAbilityCheck(exec, propByName(char, "Strength"));
    expect(r).toMatchObject({ advantage: -1, natural: 4 });
    // Stealth has disadvantage on the sheet (armor): Poisoned makes it no worse, and choosing advantage wins
    const chosen = rolling(["Poisoned"], { 20: [15, 4] }).exec;
    expect(await rollSkill(chosen, propByName(char, "Stealth"), 1)).toMatchObject({ advantage: 1, natural: 15 });
  });

  it("initiative is a Dexterity check", async () => {
    const { exec } = rolling(["Cat's Grace", "Bull's Strength"], { 20: [5, 12] });
    expect(await rollInitiative(exec, 2)).toMatchObject({ advantage: 1, total: 14 });
  });

  it("a save that fails says so", async () => {
    const { exec } = rolling(["Stunned"], { 20: [19] });
    await rollSkill(exec, propByName(char, "Dexterity Save"));
    expect(exec.entries.some((e) => e.text?.includes("Stunned: this save fails"))).toBe(true);
  });
});
