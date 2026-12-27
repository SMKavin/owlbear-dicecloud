// @vitest-environment jsdom
/**
 * DiceCloud's copies of what was used from Owlbear: they end with their
 * effects and come back with them, whatever it is that ends them, and nothing
 * else on the character is ever touched.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { table } from "./fakeOwlbear";
import { FakeDiceCloud, ID, action, buff, cast, closeSheets, concentration, lastButton, logIn, spell, switchFor } from "./fakeDiceCloud";
import { HOURS } from "../src/rules/build";
import { isFor, lastsFor, roundsIn } from "../src/sheet/copies";
import { situationOf } from "../src/sheet/onCharacter";
import { ownFrom } from "../src/sheet/ownEffects";
import { restGives } from "../src/sheet/resting";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS, deleteSnapshot, writeJSON } from "../src/storage";

const things = {
  shield: spell("Shield", 1, buff("Shield", { adds: { armor: 5 } })),
  mageArmor: spell("Mage Armor", 1, buff("Mage Armor", { adds: { armor: 3 } })),
  faith: spell("Shield of Faith", 1, buff("Shield of Faith", { adds: { armor: 2 } }), concentration),
  web: spell("Web", 2, buff("Web"), concentration),
  sanctuary: spell("Sanctuary", 1, buff("Sanctuary")),
  rage: action("Rage", buff("Rage", { adds: { strength: 1 } })),
};

const names = (s: CharacterStore) => s.effects.map((e) => e.name);
const ids = (s: CharacterStore) => s.effects.map((e) => e.id);
const ac = (s: CharacterStore) => s.sheet!.ac;

/** The character, with these on it. */
async function having(thing: (typeof things)[keyof typeof things], name: string, more: typeof thing = []) {
  const dc = new FakeDiceCloud(thing, more);
  const sheet = await dc.sheet();
  await cast(sheet, name, "me");
  await dc.answers(sheet);
  expect([dc.on(), names(sheet)]).toEqual([[name], [name]]);
  return { dc, sheet };
}

beforeEach(async () => {
  table.reset();
  localStorage.clear();
  await deleteSnapshot(ID);
});
afterEach(() => {
  closeSheets();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("what ends in Owlbear ends in DiceCloud", () => {
  const ways: [string, keyof typeof things, string, (s: CharacterStore) => unknown][] = [
    ["its rounds are up, at the start of a turn", "shield", "Shield", (s) => s.takeTurn("start", "f:1:x")],
    ["a short rest takes longer than it lasts", "faith", "Shield of Faith", (s) => s.rest("shortRest")],
    ["a long rest", "mageArmor", "Mage Armor", (s) => s.rest("longRest")],
    ["time the GM lets pass", "mageArmor", "Mage Armor", (s) => s.takeNotes([{ id: "n1", t: 1, pass: { rounds: HOURS(8) } }])],
    ["Remove", "mageArmor", "Mage Armor", (s) => s.removeEffects(ids(s))],
    ["Stop", "web", "Web", (s) => s.stopConcentrating()],
    ["concentration that's lost", "faith", "Shield of Faith", (s) => s.endConcentration()],
    ["0 hit points, with a rage", "rage", "Rage", (s) => s.changeHealth(100)],
    ["0 hit points, with concentration", "faith", "Shield of Faith", (s) => s.changeHealth(100)],
    ["the GM ends it", "mageArmor", "Mage Armor", (s) => s.takeNotes([{ id: "n1", t: 1, end: ids(s) }])],
    ["the GM ends the concentration", "web", "Web", (s) => s.takeNotes([{ id: "n1", t: 1, conc: { name: null, was: "Web" } }])],
    ["it's used up", "sanctuary", "Sanctuary", (s) => s.endEffects(ids(s), "used")],
  ];

  it.each(ways)("%s", async (_, thing, name, end) => {
    const { dc, sheet } = await having(things[thing], name);
    end(sheet);
    await dc.answers(sheet);
    expect([dc.on(), names(sheet).filter((n) => n === name), sheet.state.concentration]).toEqual([[], [], undefined]);
    expect(dc.asked).toEqual([`on ${name}`, `off ${name}`]);
  });

  it("concentration goes to another spell", async () => {
    const { dc, sheet } = await having(things.faith, "Shield of Faith", things.web);
    await cast(sheet, "Web", "me");
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), sheet.state.concentration?.name]).toEqual([["Web"], ["Web"], "Web"]);
  });

  it("a button that comes with it takes it off", async () => {
    const dc = new FakeDiceCloud(action("Steady Aim", buff("Steady Aim", { inside: lastButton("Use it") })));
    const sheet = await dc.sheet();
    sheet.addEffects([ownFrom({ name: "Steady Aim", rounds: 1 })]);
    await cast(sheet, "Steady Aim");
    await dc.answers(sheet);
    expect([dc.on(), names(sheet)]).toEqual([["Steady Aim"], ["Steady Aim"]]);
    await cast(sheet, "Use it");
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), dc.asked]).toEqual([[], [], ["on Steady Aim", "off Steady Aim"]]);
  });

  it("a rage goes on at 0 hit points for a barbarian who rages on", async () => {
    const { dc, sheet } = await having(things.rage, "Rage", [{ _id: "beyond", type: "feature", name: "Rage Beyond Death" }]);
    sheet.changeHealth(100);
    await dc.answers(sheet);
    expect([dc.on(), names(sheet).includes("Rage")]).toEqual([["Rage"], true]);
  });

  it("somebody else's Shield of Faith doesn't keep its own on, or bring it back", async () => {
    const { dc, sheet } = await having(things.faith, "Shield of Faith");
    sheet.stopConcentrating();
    sheet.addEffects([ownFrom({ name: "Shield of Faith" }, { id: "ann", name: "Ann" })]);
    await dc.answers(sheet);
    expect([dc.on(), names(sheet)]).toEqual([[], ["Shield of Faith"]]);
  });
});

describe("the numbers on the sheet", () => {
  it("count it once, and not a moment longer than it lasts", async () => {
    const { dc, sheet } = await having(things.shield, "Shield");
    expect([ac(sheet), sheet.ownEffects()]).toEqual([23, ["Shield"]]);
    sheet.takeTurn("start", "f:1:x");
    // DiceCloud hasn't taken it off yet
    expect([ac(sheet), sheet.ownEffects(), dc.on()]).toEqual([18, [], ["Shield"]]);
    await dc.answers(sheet);
    expect([ac(sheet), dc.on()]).toEqual([18, []]);
  });

  it("don't count a part of it that's switched off in DiceCloud: that's still to be counted here", async () => {
    const guidance = (on: boolean) => spell("Guidance", 0, buff("Guidance", { inside: switchFor("Guidance Active", on, "strength", 2) }), concentration);
    for (const on of [false, true]) {
      const { sheet } = await having(guidance(on), "Guidance");
      expect([sheet.ownEffects(), sheet.counted().map((x) => typeof x !== "string" && x.name)]).toEqual(on ? [["Guidance"], []] : [[], ["Guidance"]]);
      closeSheets();
      localStorage.clear();
      await deleteSnapshot(ID);
    }
  });

  it("are right on somebody else's screen too", async () => {
    const { dc, sheet } = await having(things.shield, "Shield");
    dc.trouble = "DiceCloud didn't answer";
    sheet.takeTurn("start", "f:1:x");
    const seen = new CharacterStore(ID, { editable: false, settings: DEFAULT_SETTINGS });
    await seen.load({ live: false });
    seen.setExternalState({ copies: sheet.copies.map(({ name, id, off }) => ({ of: "", at: 0, name, id, off })) });
    expect([ac(seen), dc.on()]).toEqual([18, ["Shield"]]);
    seen.setExternalState({});
    expect(ac(seen)).toBe(23);
  });
});

describe("Undo brings both back", () => {
  it("after Remove", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    const undo = sheet.removeEffects(ids(sheet))!;
    await dc.answers(sheet);
    expect(dc.on()).toEqual([]);
    undo();
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet)]).toEqual([["Mage Armor"], ["Mage Armor"], 21]);
    expect(dc.asked).toEqual(["on Mage Armor", "off Mage Armor", "back Mage Armor"]);
  });

  it("after Stop", async () => {
    const { dc, sheet } = await having(things.web, "Web");
    const undo = sheet.stopConcentrating()!;
    await dc.answers(sheet);
    expect(dc.on()).toEqual([]);
    undo();
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), sheet.state.concentration?.name]).toEqual([["Web"], ["Web"], "Web"]);
  });

  it("after the button on DiceCloud's own copy", async () => {
    const { dc, sheet } = await having(things.faith, "Shield of Faith");
    const undo = sheet.endEffect(sheet.sheet!.buffs.filter((b) => b.name === "Shield of Faith"))!;
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), sheet.state.concentration]).toEqual([[], [], undefined]);
    undo();
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), sheet.state.concentration?.name]).toEqual([["Shield of Faith"], ["Shield of Faith"], "Shield of Faith"]);
  });

  it("before DiceCloud has answered, and as often as somebody likes", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    sheet.removeEffects(ids(sheet))!();
    sheet.removeEffects(ids(sheet))!();
    expect(ac(sheet)).toBe(21);
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet)]).toEqual([["Mage Armor"], ["Mage Armor"], 21]);
    sheet.removeEffects(ids(sheet))!();
    sheet.removeEffects(ids(sheet));
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet)]).toEqual([[], [], 18]);
  });

  it("after a blow that ended a rage, once the GM takes the blow back", async () => {
    const { dc, sheet } = await having(things.rage, "Rage");
    const was = { hp: sheet.hitPoints()!.value, tempHp: 5, maxHp: 44 };
    sheet.editFromToken({ token: "t1", at: 1, was, now: { ...was, hp: 0, tempHp: 0 } });
    await dc.answers(sheet);
    expect([dc.on(), names(sheet)]).toEqual([[], ["Unconscious", "Prone"]]);
    sheet.takeNotes([{ id: "n1", t: 1, blow: { hp: 0, temp: 0 } }]);
    sheet.editFromToken({ token: "t1", at: 2, was: { ...was, hp: 0, tempHp: 0 }, now: was });
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), dc.asked]).toEqual([["Rage"], ["Rage"], ["on Rage", "off Rage", "back Rage"]]);
  });

  it("not one that was cast again since", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    const undo = sheet.removeEffects(ids(sheet))!;
    await dc.answers(sheet);
    await cast(sheet, "Mage Armor", "me");
    await dc.answers(sheet);
    undo();
    await dc.answers(sheet);
    expect(dc.on()).toEqual(["Mage Armor"]);
  });
});

describe("who it's on", () => {
  it("a spell on a friend leaves nothing on its caster", async () => {
    const dc = new FakeDiceCloud(things.mageArmor);
    const sheet = await dc.sheet();
    await cast(sheet, "Mage Armor", "a friend");
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet)]).toEqual([[], [], 18]);
  });

  it("...nor takes its own off, when it's cast on a friend as well", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    await cast(sheet, "Mage Armor", "a friend");
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet), dc.asked]).toEqual([["Mage Armor"], ["Mage Armor"], 21, ["on Mage Armor"]]);
    sheet.removeEffects(ids(sheet));
    await dc.answers(sheet);
    expect([dc.on(), ac(sheet)]).toEqual([[], 18]);
  });

  it("...even if the window asks for it only once DiceCloud has put it on", async () => {
    const dc = new FakeDiceCloud(things.faith);
    const sheet = await dc.sheet();
    const answer = cast(sheet, "Shield of Faith", "a friend");
    await dc.answers(sheet);
    await answer;
    await dc.answers(sheet);
    // It still concentrates on it
    expect([dc.on(), ac(sheet), sheet.state.concentration?.name]).toEqual([[], 18, "Shield of Faith"]);
  });

  it("...but for what its caster does with it on each turn, as long as it lasts", async () => {
    const beam = { _id: "beam", type: "action", name: "Moonbeam", actionType: "action", target: "singleTarget" };
    const dc = new FakeDiceCloud(spell("Moonbeam", 2, buff("Moonbeam", { inside: [beam] }), concentration));
    const sheet = await dc.sheet();
    await cast(sheet, "Moonbeam", "a friend");
    await dc.answers(sheet);
    expect(dc.on()).toEqual(["Moonbeam"]);
    sheet.endConcentration();
    await dc.answers(sheet);
    expect(dc.on()).toEqual([]);
  });

  it("nobody says: it's on the character in DiceCloud, so its time is kept", async () => {
    const dc = new FakeDiceCloud(things.mageArmor, spell("Homemade Ward", 1, buff("Homemade Ward", { duration: { text: "10 minutes" } })));
    const sheet = await dc.sheet();
    await cast(sheet, "Mage Armor");
    await cast(sheet, "Homemade Ward");
    await dc.answers(sheet);
    expect(sheet.effects.map((e) => [e.name, e.left])).toEqual([["Mage Armor", HOURS(8)], ["Homemade Ward", 100]]);
    sheet.passTime(100);
    await dc.answers(sheet);
    expect([dc.on(), names(sheet)]).toEqual([["Mage Armor"], ["Mage Armor"]]);
  });

  it("...also with putting effects on switched off: DiceCloud does it all the same", async () => {
    const dc = new FakeDiceCloud(things.mageArmor);
    const sheet = await dc.sheet({ settings: { placeEffects: false } });
    await cast(sheet, "Mage Armor");
    await dc.answers(sheet);
    expect([dc.on(), sheet.effects.map((e) => [e.name, e.left])]).toEqual([["Mage Armor"], [["Mage Armor", HOURS(8)]]]);
    sheet.rest("longRest");
    await dc.answers(sheet);
    expect([dc.on(), ac(sheet)]).toEqual([[], 18]);
  });

  it("what's only there to be used right after casting goes with the caster's next turn, and is no effect on them", async () => {
    const dc = new FakeDiceCloud(spell("Toll the Dead", 0, buff("Toll the Dead", { inside: lastButton("Toll the Dead (hurt)") })));
    const sheet = await dc.sheet();
    await cast(sheet, "Toll the Dead");
    await dc.answers(sheet);
    const shown = situationOf(sheet, { items: [] }, "PLAYER", true);
    expect([dc.on(), sheet.vitals().fx, shown.effects, restGives(sheet, "longRest").ends]).toEqual([["Toll the Dead"], undefined, [], []]);
    // Remove, on DiceCloud's own line in the Effects box, and Undo
    const undo = sheet.endEffect(sheet.sheet!.buffs);
    await dc.answers(sheet);
    expect([dc.on(), sheet.effects]).toEqual([[], []]);
    undo!();
    await dc.answers(sheet);
    expect(dc.on()).toEqual(["Toll the Dead"]);
    expect(sheet.takeTurn("start", "f:1:x").ended).toEqual([]);
    await dc.answers(sheet);
    expect([dc.on(), sheet.effects]).toEqual([[], []]);
  });
});

describe("a buff that was on before it was used here", () => {
  /** Left over in DiceCloud, and the player said that it's to stay. */
  async function kept(thing: (typeof things)[keyof typeof things], name: string) {
    const dc = new FakeDiceCloud(thing);
    dc.add(name);
    const sheet = await dc.sheet();
    sheet.keepLeftovers();
    return { dc, sheet };
  }

  it("ends with it from then on, and comes back with it", async () => {
    const { dc, sheet } = await kept(things.shield, "Shield");
    await cast(sheet, "Shield", "me");
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet)]).toEqual([["Shield"], ["Shield"], 23]);
    sheet.removeEffects(ids(sheet))!();
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet)]).toEqual([["Shield"], ["Shield"], 23]);
    sheet.takeTurn("start", "f:1:x");
    expect(ac(sheet)).toBe(18);
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet)]).toEqual([[], [], 18]);
  });

  it("...also when nobody says who it's on", async () => {
    const { dc, sheet } = await kept(things.mageArmor, "Mage Armor");
    await cast(sheet, "Mage Armor");
    await dc.answers(sheet);
    expect(sheet.effects.map((e) => [e.name, e.left])).toEqual([["Mage Armor", HOURS(8)]]);
    sheet.rest("longRest");
    await dc.answers(sheet);
    expect([dc.on(), dc.asked]).toEqual([[], ["off Mage Armor"]]);
  });

  it("...but stays when it's cast on a friend", async () => {
    const { dc, sheet } = await kept(things.mageArmor, "Mage Armor");
    await cast(sheet, "Mage Armor", "a friend");
    await dc.answers(sheet);
    sheet.rest("longRest");
    await dc.answers(sheet);
    expect([dc.on(), dc.asked, sheet.copies]).toEqual([["Mage Armor"], [], []]);
  });

  it("...also with concentration", async () => {
    const { dc, sheet } = await kept(things.faith, "Shield of Faith");
    await cast(sheet, "Shield of Faith", "a friend");
    await dc.answers(sheet);
    sheet.endConcentration();
    await dc.answers(sheet);
    expect([dc.on(), dc.asked]).toEqual([["Shield of Faith"], []]);
  });

  it("taken off in DiceCloud, it's gone here", async () => {
    const { dc, sheet } = await kept(things.mageArmor, "Mage Armor");
    await cast(sheet, "Mage Armor", "me");
    dc.takeOff("Mage Armor");
    await dc.answers(sheet);
    expect([names(sheet), ac(sheet)]).toEqual([[], 18]);
  });
});

describe("something taken off in DiceCloud itself", () => {
  it("is gone here too, with the concentration", async () => {
    const { dc, sheet } = await having(things.faith, "Shield of Faith");
    dc.takeOff("Shield of Faith");
    await dc.answers(sheet);
    expect([names(sheet), sheet.state.concentration, dc.asked]).toEqual([[], undefined, ["on Shield of Faith"]]);
  });

  it("is gone here too if that was right after an Undo, once DiceCloud can't be behind any more", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    const undo = sheet.removeEffects(ids(sheet))!;
    await dc.answers(sheet);
    undo();
    await dc.answers(sheet);
    expect(dc.on()).toEqual(["Mage Armor"]);
    dc.takeOff("Mage Armor");
    await dc.answers(sheet);
    // This may be from before the Undo
    expect(names(sheet)).toEqual(["Mage Armor"]);
    await vi.advanceTimersByTimeAsync(45_000);
    expect([names(sheet), dc.asked]).toEqual([[], ["on Mage Armor", "off Mage Armor", "back Mage Armor"]]);
  });

  it("isn't what's still to come after it was cast", async () => {
    const dc = new FakeDiceCloud(things.mageArmor);
    const sheet = await dc.sheet();
    dc.late = true;
    await cast(sheet, "Mage Armor", "me");
    await dc.answers(sheet);
    expect([dc.on(), names(sheet)]).toEqual([[], ["Mage Armor"]]);
    dc.deliver();
    await dc.answers(sheet);
    expect([dc.on(), names(sheet), ac(sheet)]).toEqual([["Mage Armor"], ["Mage Armor"], 21]);
  });

  it("goes as soon as it comes, if it's over by then", async () => {
    const dc = new FakeDiceCloud(things.shield);
    const sheet = await dc.sheet();
    dc.late = true;
    await cast(sheet, "Shield");
    sheet.takeTurn("start", "f:1:x");
    await dc.answers(sheet);
    expect(dc.asked).toEqual(["on Shield"]);
    dc.deliver();
    await dc.answers(sheet);
    expect([dc.on(), ac(sheet), dc.asked]).toEqual([[], 18, ["on Shield", "off Shield"]]);
  });
});

describe("nothing else is ever taken off", () => {
  it("notes, switches, what DiceCloud's own spell put on, and the player's own", async () => {
    // (Mage Armor was cast in DiceCloud: nobody here knows how long ago)
    const dc = new FakeDiceCloud(things.mageArmor, things.faith, action("A note", buff("How this library works")));
    dc.add("How this library works");
    dc.add("Mage Armor");
    const sheet = await dc.sheet();
    await cast(sheet, "Shield of Faith", "me");
    await dc.answers(sheet);
    sheet.rest("longRest");
    sheet.passTime(HOURS(24));
    sheet.changeHealth(100);
    await dc.answers(sheet);
    expect(dc.on()).toEqual(["How this library works", "Mage Armor"]);
    expect(dc.asked).toEqual(["on Shield of Faith", "off Shield of Faith"]);
  });

  it("nor what the player brought back in DiceCloud", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    sheet.removeEffects(ids(sheet));
    await dc.answers(sheet);
    dc.add("Mage Armor");
    await dc.answers(sheet);
    sheet.rest("longRest");
    await dc.answers(sheet);
    expect([dc.on(), dc.asked.length]).toEqual([["Mage Armor"], 2]);
  });
});

describe("what's left over from before effects ended together", () => {
  const web = things.web;
  /** Before the update: two spells are still on in DiceCloud, and a note. */
  async function before() {
    const dc = new FakeDiceCloud(things.mageArmor, web, action("A note", buff("How this library works")));
    for (const n of ["Mage Armor", "Web", "How this library works"]) dc.add(n);
    return { dc, sheet: await dc.sheet() };
  }

  it("is asked about by name, and only taken off when somebody says so", async () => {
    const { dc, sheet } = await before();
    expect(sheet.leftovers().map((p) => p.name)).toEqual(["Mage Armor", "Web"]);
    sheet.rest("longRest");
    await dc.answers(sheet);
    expect([dc.on(), dc.asked]).toEqual([["Mage Armor", "Web", "How this library works"], []]);
    const undo = sheet.endEffect(sheet.leftovers())!;
    await dc.answers(sheet);
    expect([dc.on(), sheet.leftovers()]).toEqual([["How this library works"], []]);
    undo();
    await dc.answers(sheet);
    expect(dc.on().sort()).toEqual(["How this library works", "Mage Armor", "Web"]);
  });

  it("isn't asked about again once it's to stay, nor what's put on later", async () => {
    const { dc, sheet } = await before();
    sheet.keepLeftovers();
    dc.add("Web");
    await dc.answers(sheet);
    expect([sheet.leftovers(), (await dc.sheet()).leftovers()]).toEqual([[], []]);
  });

  it("isn't what the sheet has the effect of", async () => {
    // As an effect of its own was kept before the update
    writeJSON(`state.${ID}`, { effects: [{ id: "e1", name: "Mage Armor", at: 1, left: 300 }] });
    const { sheet } = await before();
    expect(sheet.leftovers().map((p) => p.name)).toEqual(["Web"]);
  });
});

describe("when DiceCloud doesn't do it", () => {
  it("the sheet says so, counts what's right, and tries again when it's told to", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    dc.trouble = "DiceCloud didn't answer";
    sheet.removeEffects(ids(sheet));
    await dc.answers(sheet);
    expect(sheet.notSaved).toBe("Couldn't save the end of Mage Armor to DiceCloud (DiceCloud didn't answer). The change is kept in Owlbear.");
    expect([ac(sheet), sheet.unsavedChanges, dc.on()]).toEqual([18, 1, ["Mage Armor"]]);
    // Not again and again by itself
    await dc.answers(sheet);
    expect(dc.asked).toEqual(["on Mage Armor", "off Mage Armor"]);
    dc.trouble = undefined;
    sheet.saveLocalChanges();
    await dc.answers(sheet);
    expect([sheet.notSaved, sheet.unsavedChanges, dc.on()]).toEqual([undefined, 0, []]);
  });

  it("several are said in one breath", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor", things.rage);
    await cast(sheet, "Rage", "me");
    await dc.answers(sheet);
    dc.trouble = "Internal server error";
    sheet.removeEffects(ids(sheet));
    await dc.answers(sheet);
    expect(sheet.notSaved).toBe("Couldn't save the end of Mage Armor and Rage to DiceCloud (Internal server error). The change is kept in Owlbear.");
  });

  it("a buff it didn't put on is asked for again, once", async () => {
    const dc = new FakeDiceCloud(things.mageArmor);
    const sheet = await dc.sheet();
    dc.trouble = "No";
    await cast(sheet, "Mage Armor", "me");
    await dc.answers(sheet);
    expect([names(sheet), sheet.notSaved]).toEqual([["Mage Armor"], "Couldn't save Mage Armor to DiceCloud (No). The change is kept in Owlbear."]);
    dc.trouble = undefined;
    sheet.saveLocalChanges();
    await dc.answers(sheet);
    expect([dc.on(), ac(sheet), sheet.notSaved]).toEqual([["Mage Armor"], 21, undefined]);
  });

  it("the player may take DiceCloud's values instead: then it's there again, as their own", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    dc.trouble = "No";
    sheet.removeEffects(ids(sheet));
    await dc.answers(sheet);
    dc.trouble = undefined;
    sheet.clearLocalChanges();
    await dc.answers(sheet);
    expect([sheet.notSaved, ac(sheet), dc.on(), names(sheet)]).toEqual([undefined, 21, ["Mage Armor"], []]);
  });

  it("an end nobody was logged in for waits for the login", async () => {
    const { dc, sheet } = await having(things.mageArmor, "Mage Armor");
    sheet.updateAccount(undefined);
    sheet.rest("longRest");
    await dc.answers(sheet);
    expect([names(sheet), ac(sheet), dc.on()]).toEqual([[], 18, ["Mage Armor"]]);
    logIn(sheet);
    await dc.answers(sheet);
    expect([dc.on(), dc.asked]).toEqual([[], ["on Mage Armor", "off Mage Armor"]]);
  });

  it("without a login a spell is only here, and nothing is asked for later", async () => {
    const dc = new FakeDiceCloud(things.mageArmor);
    const sheet = await dc.sheet({ account: null });
    await cast(sheet, "Mage Armor", "me");
    logIn(sheet);
    await dc.answers(sheet);
    expect([names(sheet), dc.on(), dc.asked, sheet.copies]).toEqual([["Mage Armor"], [], [], []]);
  });
});

describe("the sheet open twice", () => {
  /** Tabs hear of each other's changes a moment later. */
  const tell = () => window.dispatchEvent(new StorageEvent("storage", { key: `dcs.state.${ID}` }));

  it("asks DiceCloud once, whichever of them ends it, or both", async () => {
    const { dc, sheet: a } = await having(things.shield, "Shield", things.mageArmor);
    const b = await dc.sheet();
    a.takeTurn("start", "f:1:x");
    b.takeTurn("start", "f:1:x");
    tell();
    await dc.answers(a, b);
    expect([dc.on(), ac(a), ac(b)]).toEqual([[], 18, 18]);
    await cast(b, "Mage Armor", "me");
    tell();
    await dc.answers(a, b);
    a.removeEffects(ids(a));
    tell();
    await dc.answers(a, b);
    expect(dc.asked).toEqual(["on Shield", "off Shield", "on Mage Armor", "off Mage Armor"]);
    expect([names(a), names(b), dc.on()]).toEqual([[], [], []]);
  });

  it("another page goes on with it when the one that asked is closed over it", async () => {
    const { dc, sheet: a } = await having(things.mageArmor, "Mage Armor");
    const b = await dc.sheet();
    const answer = dc.pause();
    a.removeEffects(ids(a));
    a.dispose();
    tell();
    await dc.answers(b);
    expect(dc.on()).toEqual(["Mage Armor"]);
    const now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now + 61_000);
    answer();
    await dc.answers(b);
    expect(dc.on()).toEqual([]);
  });
});

describe("telling them apart", () => {
  it("goes by the buff's name, or by what was used, and by the choice that was made", () => {
    expect(isFor({ name: "Mage Armor" }, { name: "mage armor" })).toBe(true);
    expect(isFor({ name: "Force around you", from: "Mage Armor" }, { name: "Mage Armor" })).toBe(true);
    expect(isFor({ name: "Force around you" }, { name: "Mage Armor" })).toBe(false);
    expect([isFor({ name: "Enlarge" }, { name: "Enlarge/Reduce", pick: "Enlarge" }), isFor({ name: "Enlarge" }, { name: "Enlarge/Reduce", pick: "Reduce" })]).toEqual([true, false]);
  });

  it("how long one lasts is what the rules say, or its own words", async () => {
    expect(["1 round", "Up to 1 minute", "Concentration, up to 1 hour", "8 hours", { text: "a minute" }, "Instantaneous", "Until dispelled", undefined].map(roundsIn)).toEqual([1, 10, 600, 4800, 10, 0, undefined, undefined]);
    const dc = new FakeDiceCloud(things.mageArmor, spell("Homemade Ward", 1, buff("Homemade Ward"), { duration: "10 minutes" }), action("Curse", buff("Curse")));
    const { char } = await dc.sheet();
    const lasts = (name: string, from?: string) => lastsFor(char!, { of: `buff ${name}`, name, from, at: 0 });
    expect([lasts("Mage Armor")?.rounds, lasts("Homemade Ward")?.rounds, lasts("Curse")]).toEqual([4800, 100, undefined]);
  });

  it("what stays until somebody ends it isn't left over from anything", async () => {
    const dc = new FakeDiceCloud(things.web, action("Curse", buff("Curse")), spell("Homemade Ward", 1, buff("Homemade Ward"), { duration: "10 minutes" }));
    for (const n of ["Web", "Curse", "Homemade Ward"]) dc.add(n);
    expect((await dc.sheet()).leftovers().map((p) => p.name)).toEqual(["Web", "Homemade Ward"]);
  });
});

it("a sheet saved before the update still works", async () => {
  writeJSON(`state.${ID}`, { effects: [{ id: "e1", name: "Mage Armor", at: 1, left: 300 }], concentration: { name: "Web", since: 1 }, updatedAt: 5 });
  const dc = new FakeDiceCloud(things.mageArmor, things.web);
  dc.add("Mage Armor");
  const sheet = await dc.sheet();
  expect([names(sheet), sheet.state.concentration?.name, ac(sheet), sheet.copies]).toEqual([["Mage Armor"], "Web", 21, []]);
  sheet.rest("longRest");
  await dc.answers(sheet);
  // Nobody knows whether DiceCloud's was from that casting: it's asked about
  expect([names(sheet), dc.on(), sheet.leftovers().map((p) => p.name)]).toEqual([[], ["Mage Armor"], ["Mage Armor"]]);
});
