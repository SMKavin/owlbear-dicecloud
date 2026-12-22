/**
 * What's on someone in the fight (Bless, Haste, Poisoned) and what it does
 * to their rolls, AC and speed.
 */
import { describe, expect, it } from "vitest";
import { loadFixture, makeExecutor, propByName } from "./helpers";
import { rollAbilityCheck, rollDeathSave, rollInitiative, rollSkill } from "../src/engine/checks";
import {
  type On,
  acWith,
  attacksAgainst,
  cannot,
  changesNumbers,
  combineAdvantage,
  d20Mods,
  damageMods,
  damageTaken,
  describeMods,
  extraText,
  failNote,
  maxHpWith,
  renameMods,
  scoreWith,
  situationKey,
  situationLines,
  situationText,
  speedWith,
  suppressed,
  thingsOn,
  titleOn,
  turnsFrom,
  uniqueSituation,
  waysToMove,
  withoutThose,
} from "../src/engine/situation";

describe("names", () => {
  it("knows one thing by its many names", () => {
    expect(situationKey("Blessed")).toBe("bless");
    expect(situationKey("Hunter’s Mark")).toBe(situationKey("hunters mark"));
    expect(situationKey("Enlarge/Reduce")).toBe("enlarge reduce");
    // Two different choices of one spell are two things; how strong it is doesn't make another
    expect(situationKey({ name: "Enhance Ability", pick: "Cat's Grace" })).toBe(situationKey("cats grace"));
    expect(situationKey("Cat's Grace")).not.toBe(situationKey("Bull's Strength"));
    expect(situationKey({ name: "Rage", pick: "+2" })).toBe(situationKey("Raging"));
    expect(situationKey(" HASTENED ")).toBe("haste");
    // Not things from JavaScript's own objects
    expect(situationText("constructor")).toBeUndefined();
    expect(changesNumbers("toString")).toBe(false);
  });

  it("tells what changes numbers from what's only said", () => {
    for (const n of ["Bless", "Haste", "Poisoned", "Grappled", "Mage Armor", "Stunned", "Longstrider", "Divine Favor", "Stoneskin", "Fly"]) expect(changesNumbers(n), n).toBe(true);
    for (const n of ["Guidance", "Charmed", "Bardic Inspiration", "Marked by the king"]) expect(changesNumbers(n), n).toBe(false);
    // Invisibility is only its condition: on a token that's there by itself, on a sheet it comes with it
    expect(changesNumbers("Invisibility")).toBe(false);
    expect(changesNumbers({ name: "Invisibility" })).toBe(true);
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
    // Guidance is the player's to use, after the roll
    expect(describeMods(d20Mods(["Guidance"], { kind: "check" }), 0, 0)).toBeUndefined();
    expect(describeMods(d20Mods(["Charmed"], { kind: "check" }), 0, 0)).toBeUndefined();
    expect(describeMods(d20Mods(["Deafened"], { kind: "check" }), 0, 0)).toBe("Deafened: a check that needs hearing fails.");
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

describe("choices, offers and what's used up", () => {
  const guidance: On = { name: "Guidance", id: "g1" };

  it("goes by the choice made", () => {
    const hex: On[] = [{ name: "Hex", pick: "Wisdom" }];
    expect(d20Mods(hex, { kind: "check", ability: "wisdom", skill: "perception" }).takes).toEqual(["Hex (Wisdom)"]);
    expect(d20Mods(hex, { kind: "check", ability: "strength" }).takes).toEqual([]);
    expect(d20Mods([{ name: "Enhance Ability", pick: "Eagle's Splendor" }], { kind: "check", ability: "charisma" }).gives).toEqual(["Eagle's Splendor"]);
    // Nobody said which: it's said, not counted
    expect(d20Mods(["Hex"], { kind: "check", ability: "wisdom" })).toMatchObject({ takes: [], says: [{ name: "Hex" }] });
  });

  it("skills count for skills: Pass without Trace for Stealth alone", () => {
    expect(d20Mods(["Pass without Trace"], { kind: "check", ability: "dexterity", skill: "stealth" }).bonus).toEqual([{ name: "Pass without Trace", value: 10 }]);
    expect(d20Mods(["Pass without Trace"], { kind: "check", ability: "dexterity", skill: "acrobatics" }).bonus).toEqual([]);
    expect(d20Mods(["Gift of Alacrity"], { kind: "check", ability: "dexterity", skill: "initiative" }).dice).toHaveLength(1);
    expect(d20Mods(["Gift of Alacrity"], { kind: "check", ability: "dexterity" }).dice).toHaveLength(0);
  });

  it("offers what the player decides on, and knows which effect to end", () => {
    const m = d20Mods([guidance, { name: "Bardic Inspiration", pick: "d8", id: "b1" }], { kind: "check", ability: "wisdom" });
    expect(m.dice).toEqual([]);
    expect(m.offers).toEqual([
      { title: "Guidance", id: "g1", once: true, adv: undefined, dice: "1d4", when: undefined },
      { title: "Bardic Inspiration (d8)", id: "b1", once: true, adv: undefined, dice: "1d8", when: undefined },
    ]);
    expect(d20Mods([guidance], { kind: "save", ability: "wisdom" }).offers).toEqual([]);
    expect(d20Mods([{ name: "Guided Strike", id: "x" }], { kind: "attack", attack: ["weapon"] }).offers[0]).toMatchObject({ dice: "10", once: true });
    expect(d20Mods([{ name: "Lucky" }], { kind: "save" }).offers[0]).toMatchObject({ adv: 1, once: undefined });
  });

  it("uses up what's good for one roll", () => {
    const sliver: On[] = [{ name: "Mind Sliver", id: "m1" }];
    expect(d20Mods(sliver, { kind: "save", ability: "wisdom" })).toMatchObject({ dice: [{ size: 4, sign: -1 }], uses: [{ id: "m1", title: "Mind Sliver" }] });
    expect(d20Mods(sliver, { kind: "attack" }).uses).toEqual([]);
  });

  it("a low d20 counts as more with Glibness and the like", () => {
    const m = d20Mods(["Glibness"], { kind: "check", ability: "charisma" });
    expect(m.least).toEqual({ name: "Glibness", value: 15 });
    expect(describeMods(m, 0, 0, 3)).toBe("Glibness: the 3 counts as 15.");
    expect(describeMods(m, 0, 0, 17)).toBeUndefined();
  });

  it("a higher ability score adds to what's rolled with it", () => {
    const belt: On[] = [{ name: "Belt of Giant Strength", pick: "Fire" }];
    const scores = { strength: 16, dexterity: 12 };
    expect(d20Mods(belt, { kind: "check", ability: "strength", scores }).bonus).toEqual([{ name: "Belt of Giant Strength (Fire)", value: 4 }]);
    expect(d20Mods(belt, { kind: "attack", attack: ["weapon", "melee", "strength"], scores }).bonus).toEqual([{ name: "Belt of Giant Strength (Fire)", value: 4 }]);
    expect(damageMods(belt, ["weapon", "melee", "strength"], scores).extra).toEqual([{ title: "Belt of Giant Strength (Fire)", bonus: 4 }]);
    expect(d20Mods(belt, { kind: "check", ability: "dexterity", scores }).bonus).toEqual([]);
    // Already as strong: nothing
    expect(d20Mods(belt, { kind: "check", ability: "strength", scores: { strength: 26 } }).bonus).toEqual([]);
    expect(scoreWith(["Feeblemind"], "intelligence", 18)).toEqual({ value: 1, name: "Feeblemind" });
    expect(d20Mods(["Feeblemind"], { kind: "save", ability: "intelligence", scores: { intelligence: 18 } }).bonus).toEqual([{ name: "Feeblemind", value: -9 }]);
  });
});

describe("damage dealt", () => {
  const melee = ["weapon", "melee", "strength"] as const;
  const bow = ["weapon", "ranged", "dexterity"] as const;
  const bolt = ["spell", "ranged"] as const;

  it("adds what fits the attack", () => {
    const rage: On[] = [{ name: "Rage", pick: "+3" }];
    expect(damageMods(rage, melee).extra).toEqual([{ title: "Rage", dice: undefined, bonus: 3, type: undefined }]);
    expect(damageMods(rage, bow).extra).toEqual([]);
    expect(damageMods(["Divine Favor"], bow).extra).toEqual([{ title: "Divine Favor", dice: "1d4", bonus: undefined, type: "radiant" }]);
    expect(damageMods(["Divine Favor"], bolt).extra).toEqual([]);
    expect(damageMods([{ name: "Magic Weapon", level: 4 }], melee).extra[0].bonus).toBe(2);
    expect(damageMods([{ name: "Enlarge/Reduce", pick: "Reduce" }], melee).extra[0].dice).toBe("-1d4");
    expect(damageMods(["Ray of Enfeeblement"], melee).half).toEqual(["Ray of Enfeeblement"]);
    expect(damageMods(["Ray of Enfeeblement"], bow).half).toEqual([]);
    expect(damageMods(undefined, melee)).toEqual({ extra: [], half: [], offers: [], uses: [] });
    expect(extraText({ dice: "1d4", type: "radiant" })).toBe("+1d4 radiant");
    expect(extraText({ dice: "-1d4" })).toBe("−1d4");
    expect(extraText({ bonus: -5 })).toBe("−5");
  });

  it("offers what's against one creature, or for one hit", () => {
    const hex: On[] = [{ name: "Hex", pick: "Strength", mine: true, onto: "Goblin 2", id: "h1" }];
    expect(damageMods(hex, bolt).offers).toEqual([{ title: "Hex (Strength) on Goblin 2", id: "h1", once: undefined, dice: "1d6", damage: "necrotic", when: "against the hexed target", then: undefined }]);
    // Whoever is hexed gets none of it
    expect(damageMods([{ name: "Hex", pick: "Strength" }], melee).offers).toEqual([]);
    const smite: On[] = [{ name: "Searing Smite", level: 3, id: "s1" }];
    expect(damageMods(smite, melee).offers[0]).toMatchObject({ dice: "3d6", damage: "fire", once: true, then: "Burning from a smite" });
    expect(damageMods(smite, bow).offers).toEqual([]);
  });

  it("great weapon fighting takes 5 off to hit and adds 10", () => {
    const on: On[] = ["Great Weapon Master"];
    expect(d20Mods(on, { kind: "attack", attack: melee }).bonus).toEqual([{ name: "Great Weapon Master", value: -5 }]);
    expect(damageMods(on, melee).extra[0].bonus).toBe(10);
    expect(d20Mods(on, { kind: "attack", attack: bow }).bonus).toEqual([]);
  });
});

describe("damage taken", () => {
  it("halves, doubles or stops it, their own and what's on them", () => {
    expect(damageTaken(15, "slashing", ["Rage"])).toEqual({ amount: 7, reason: "resistant", because: "resistant: Rage" });
    expect(damageTaken(15, "fire", ["Rage"])).toEqual({ amount: 15 });
    expect(damageTaken(15, "fire", ["Bear Totem Rage"]).amount).toBe(7);
    expect(damageTaken(15, "psychic", ["Bear Totem Rage"]).amount).toBe(15);
    expect(damageTaken(15, "fire", [{ name: "Protection from Energy", pick: "Fire" }]).amount).toBe(7);
    // Two resistances halve it once
    expect(damageTaken(20, "fire", [{ name: "Protection from Energy", pick: "Fire" }, "Warding Bond"], { resist: ["fire"] }).amount).toBe(10);
    // Stoneskin: only from attacks that aren't magical
    expect(damageTaken(10, "piercing", ["Stoneskin"]).amount).toBe(5);
    expect(damageTaken(10, "piercing", ["Stoneskin"], {}, true).amount).toBe(10);
    expect(damageTaken(10, "poison", ["Heroes' Feast"])).toMatchObject({ amount: 0, reason: "immune" });
    expect(damageTaken(10, "cold", ["Path to the Grave"])).toEqual({ amount: 20, reason: "vulnerable", because: "vulnerable: Path to the Grave" });
    // Resistance first, then vulnerability
    expect(damageTaken(25, "cold", ["Path to the Grave"], { resist: ["cold"] })).toEqual({ amount: 24, reason: "resistant", because: "resistant, vulnerable: Path to the Grave" });
    expect(damageTaken(10, undefined, ["Petrified"]).amount).toBe(5);
    expect(damageTaken(10, undefined, ["Rage"]).amount).toBe(10);
  });
});

describe("hit points, conditions and the rest", () => {
  it("raises and lowers the maximum", () => {
    expect(maxHpWith([{ name: "Aid", level: 4 }], 40)).toEqual({ value: 55, because: ["Aid +15"] });
    expect(maxHpWith([{ name: "Aid", level: 2 }, { name: "Exhaustion", pick: "4" }], 40)).toEqual({ value: 22, because: ["Aid +5", "Exhaustion 4: halved"] });
    expect(maxHpWith([{ name: "Maximum hit points lowered", num: 12 }], 10).value).toBe(0);
    // Aid twice: the higher slot counts
    expect(maxHpWith([{ name: "Aid", level: 2 }, { name: "Aid", level: 3 }], 40).value).toBe(50);
  });

  it("the sheet's own effects bring their conditions, the fight's leave them to the token", () => {
    const own: On[] = [{ name: "Hold Person", id: "e1" }];
    expect(thingsOn(own).map((t) => [t.title, t.from])).toEqual([
      ["Hold Person", undefined],
      ["Paralyzed", "Hold Person"],
    ]);
    expect(thingsOn([{ name: "Hold Person", conds: [] }]).map((t) => t.title)).toEqual(["Hold Person"]);
    // On both: once
    expect(thingsOn([...own, "paralyzed"]).filter((t) => t.title === "Paralyzed")).toHaveLength(1);
  });

  it("leaves out conditions they can't have", () => {
    const on: On[] = ["frightened", "poisoned", "Heroes' Feast"];
    expect(d20Mods(on, { kind: "attack" }).takes).toEqual([]);
    expect(suppressed(on)).toEqual([
      { title: "Frightened", by: "Heroes' Feast" },
      { title: "Poisoned", by: "Heroes' Feast" },
    ]);
    // Faerie Fire: being invisible doesn't help
    expect(attacksAgainst(["Faerie Fire", "invisible"]).map((h) => h.adv)).toEqual([1]);
  });

  it("covers don't add up, and a potion of speed is Haste", () => {
    expect(acWith(["Half cover", "Three-quarters cover"], 14).value).toBe(19);
    expect(acWith(["Three-quarters cover", "Half cover"], 14).value).toBe(19);
    expect(acWith(["Haste", "Potion of Speed"], 14).value).toBe(16);
    expect(d20Mods(["Potion of Heroism", "Bless"], { kind: "attack" }).dice).toHaveLength(1);
    expect(damageTaken(10, "cold", ["Rage", "Bear Totem Rage"]).amount).toBe(5);
    expect(damageTaken(10, "cold", ["Bear Totem Rage", "Rage"]).amount).toBe(5);
  });

  it("nobody dodges while stunned", () => {
    expect(d20Mods(["Dodge"], { kind: "save", ability: "dexterity" }).gives).toEqual(["Dodge"]);
    expect(d20Mods(["Dodge", "stunned"], { kind: "save", ability: "dexterity" }).gives).toEqual([]);
    expect(d20Mods(["Dodge", "grappled"], { kind: "save", ability: "dexterity" }).gives).toEqual([]);
  });

  it("says what they can't do, and what attackers should know", () => {
    expect(cannot(["Rage"], "cast")).toEqual(["Rage"]);
    expect(cannot(["stunned", "Slow"], "react")).toEqual(["Stunned", "Slow"]);
    expect(cannot(["Bless"], "act")).toEqual([]);
    expect(d20Mods(["stunned"], { kind: "attack" }).says).toEqual([{ name: "Stunned", text: "can't attack" }]);
    expect(attacksAgainst(["prone"])).toMatchObject([
      { adv: 1, when: "from within 5 feet" },
      { adv: -1, when: "from farther away" },
    ]);
  });

  it("moves in other ways, unless held", () => {
    expect(waysToMove(["Fly"], 30)).toEqual([{ way: "fly", feet: 60, title: "Fly" }]);
    expect(waysToMove(["Fly", "Haste"], 30)[0].feet).toBe(120);
    expect(waysToMove(["Spider Climb", "Longstrider"], 30)[0]).toMatchObject({ way: "climb", feet: 40 });
    expect(waysToMove(["Fly", "restrained"], 30)).toEqual([]);
    expect(waysToMove(["Gaseous Form"], 30)).toEqual([{ way: "fly", feet: 10, title: "Gaseous Form" }]);
    expect(speedWith(["Gaseous Form"], 30).value).toBe(0);
    // Freedom of Movement: magic can't slow it, a grapple still does
    expect(speedWith(["Slow", "Freedom of Movement"], 30).value).toBe(30);
    expect(speedWith(["Difficult terrain", "Freedom of Movement"], 30).value).toBe(30);
    expect(speedWith(["Slow", "grappled", "Freedom of Movement"], 30).value).toBe(0);
    expect(speedWith([{ name: "Power Word Pain" }], 30)).toEqual({ value: 10, because: ["Power Word Pain: 10 at most"] });
  });

  it("knows what happens on their turns", () => {
    const at = (on: On[], when: "start" | "end") => turnsFrom(on, when).map((x) => [x.thing.title, x.turn.damage ?? x.turn.temp ?? x.turn.heal]);
    expect(at([{ name: "Heroism", num: 4 }, { name: "Hunger of Hadar" }], "start")).toEqual([
      ["Heroism", 4],
      ["Hunger of Hadar", "2d6"],
    ]);
    expect(at([{ name: "Hunger of Hadar" }], "end")).toEqual([["Hunger of Hadar", "2d6"]]);
  });

  it("takes effects somebody made up", () => {
    const own: On = { name: "Blessed by the moon", id: "o1", own: { ac: 1, save: { bonus: 2 }, attack: { die: 4 } } };
    expect(acWith([own], 15)).toEqual({ value: 16, because: ["Blessed by the moon +1"] });
    expect(d20Mods([own, "Bless"], { kind: "attack" }).dice).toHaveLength(2);
    expect(situationLines(own)).toEqual(["+1 AC", "+1d4 to attack rolls", "+2 to saving throws"]);
    expect(titleOn(own)).toBe("Blessed by the moon");
    expect(situationLines({ name: "Just a note" })).toEqual([]);
  });

  it("Mage Armor replaces the 10 it starts from, and keeps the shield", () => {
    expect(acWith(["Mage Armor"], 14, { dex: 2, base: 12 })).toEqual({ value: 17, because: ["Mage Armor: 13 + 2"] });
    expect(acWith(["Mage Armor"], 15, { dex: 3, base: 13, armored: true }).value).toBe(15);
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
  const rolling = (on: On[], faces: Record<number, number[]>, advantage?: -1 | 0 | 1) => makeExecutor(char, faces, { situation: on, advantage });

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

  it("puts what it adds into an attack's damage", async () => {
    const roll = async (on: On[], faces: Record<number, number[]>, name = "Longsword") => {
      const { exec } = makeExecutor(char, faces, { situation: on });
      await exec.useAction(propByName(char, name, "action"));
      return exec;
    };
    const plain = await roll([], { 20: [10], 8: [5] });
    const base = plain.entries.find((e) => e.kind === "damage")!;
    // Rage's bonus is the weapon's own damage: in the same line
    const rage = await roll([{ name: "Rage", pick: "+2" }], { 20: [10], 8: [5] });
    expect(rage.entries.filter((e) => e.kind === "damage")).toHaveLength(plain.entries.filter((e) => e.kind === "damage").length);
    expect(rage.entries.find((e) => e.kind === "damage")).toMatchObject({ total: (base.total as number) + 2, breakdown: `${base.breakdown} + 2 (Rage)` });
    // Divine Favor's radiant damage is another line, right after it
    const favor = await roll(["Divine Favor"], { 20: [10], 8: [5], 4: [3] });
    const lines = favor.entries.filter((e) => e.kind === "damage");
    expect(lines.find((e) => e.label === "Divine Favor")).toMatchObject({ total: 3, breakdown: "1d4 [3]", damageType: "radiant" });
    expect(favor.entries.find((e) => e.kind === "damage")).toMatchObject({ total: base.total });
    // A critical hit doubles its dice too, but not a bonus
    const crit = await roll(["Divine Favor", { name: "Rage", pick: "+2" }], { 20: [20], 8: [5, 6], 4: [3, 1] });
    expect(crit.entries.find((e) => e.label === "Divine Favor")).toMatchObject({ total: 4, breakdown: "2d4 [3, 1]", crit: true });
    expect(crit.entries.find((e) => e.kind === "damage")!.breakdown).toMatch(/ \+ 2 \(Rage\)$/);
    // A miss adds nothing
    const miss = await roll(["Divine Favor"], { 20: [1], 8: [5], 4: [3] });
    expect(miss.entries.some((e) => e.label === "Divine Favor")).toBe(false);
    // Enfeebled: half of it
    const weak = await roll(["Ray of Enfeeblement"], { 20: [10], 8: [5] });
    expect(weak.entries.find((e) => e.kind === "damage")!.total).toBe(Math.floor((base.total as number) / 2));
    // Reduced, a hit still deals 1
    const small = await roll([{ name: "Enlarge/Reduce", pick: "Reduce" }], { 20: [10], 8: [5], 4: [4] });
    expect(small.entries.find((e) => e.kind === "damage")).toMatchObject({ total: Math.max(1, (base.total as number) - 4) });
  });

  it("offers what the player can add, and says what's used up", async () => {
    const { exec } = makeExecutor(char, { 20: [20], 8: [5, 6] }, { situation: [{ name: "Searing Smite", level: 1, id: "s1" }, { name: "Bardic Inspiration", pick: "d6", id: "b1" }, { name: "Helped", pick: "Attack", id: "h1" }] });
    await exec.useAction(propByName(char, "Longsword", "action"));
    expect(exec.offers.map((o) => [o.title, o.dice])).toEqual([
      ["Bardic Inspiration (d6)", "1d6"],
      // Doubled for the critical hit
      ["Searing Smite", "2d6"],
    ]);
    expect(exec.used).toEqual([{ id: "h1", title: "Helped (Attack)" }]);
    expect(exec.attacked).toBe(true);
    expect(exec.entries.some((e) => e.text?.includes("Helped (Attack): used up."))).toBe(true);
  });

  it("warns when something says they can't", async () => {
    const { exec } = makeExecutor(char, { 20: [10], 8: [5] }, { situation: ["stunned"] });
    await exec.useAction(propByName(char, "Longsword", "action"));
    expect(exec.entries[0]).toMatchObject({ kind: "warning", label: "Stunned", text: "can't take actions." });
    expect(exec.entries.some((e) => e.kind === "attack")).toBe(true);
  });

  it("a save that fails says so", async () => {
    const { exec } = rolling(["Stunned"], { 20: [19] });
    await rollSkill(exec, propByName(char, "Dexterity Save"));
    expect(exec.entries.some((e) => e.text?.includes("Stunned: this save fails"))).toBe(true);
  });
});
