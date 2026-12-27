// @vitest-environment jsdom
/**
 * Fights run by the GM's browser, on a stand-in for Owlbear: what effects do
 * to hit points, conditions and saves on tokens, and what's left for the
 * characters' sheets.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { table } from "./fakeOwlbear";
import { type NewEffect, characterConcentration, effectFrom } from "../src/dm/combat";
import {
  aboutTodo,
  addTokens,
  advanceTurn,
  beginCombat,
  changeHp,
  did,
  endCombat,
  endEffect,
  loadCombat,
  placeInOrder,
  reconcileConcentration,
  restoreCombat,
  rollTodo,
  setEffectTargets,
  settleTodo,
  startEffects,
  stopConcentrating,
  tryToEnd,
  wereHurt,
} from "../src/dm/fightStore";
import { readInstance } from "../src/dm/instances";
import { MONSTER_KEY } from "../src/dm/instances";
import { conditionsByToken } from "../src/dm/conditions";
import { dmSet } from "../src/dm/store";
import { BUBBLES_KEY, LINK_KEY, VITALS_KEY, readVitals } from "../src/obr/ids";
import { readInbox } from "../src/obr/inbox";
import { readBubbleStats, readHpNote } from "../src/obr/bubbles";
import { findDef, giftLine } from "../src/rules";
import type { Monster } from "../src/dm/monster";

const OGRE = {
  id: "custom:ogre",
  name: "Ogre",
  size: "Large",
  type: "giant",
  cr: 2,
  ac: 11,
  hp: 59,
  speed: { walk: 40 },
  abilities: { str: 19, dex: 8, con: 16, int: 5, wis: 7, cha: 7 },
  resistances: ["fire"],
  actions: [],
} as unknown as Monster;

function image(id: string, metadata: Record<string, unknown>, more: Partial<Item> = {}): Item {
  return { id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: 0, y: 0 }, image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" }, ...more } as unknown as Item;
}
const ogre = (id: string, hp = 59) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m: "custom:ogre", mn: "Ogre", n: id, c: 0 }, [BUBBLES_KEY]: { health: hp, "max health": 59, "temporary health": 0, "armor class": 11, hide: true } });
const hero = (id: string, owner: string, vitals: Record<string, unknown> = {}) =>
  image(id, {
    [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: owner },
    [VITALS_KEY]: { hp: 20, maxHp: 24, tempHp: 0, ac: 15, saves: [0, 2, 1, 0, 3, 5], mods: [0, 2, 1, 0, 3, 5], updatedAt: 1, ...vitals },
    [BUBBLES_KEY]: { health: 20, "max health": 24, "temporary health": 0, "armor class": 15 },
  });

const ANN = { id: "p1", name: "Ann's player", color: "#0f0", role: "PLAYER" as const, connectionId: "conn-1", metadata: {} };

async function fight(...items: Item[]) {
  table.setItems(items);
  await addTokens(items.map((i) => i.id));
  for (const [k, i] of items.entries()) await placeInOrder(await idOf(i.id), k);
  await beginCombat();
  await table.settle();
}
async function idOf(token: string): Promise<string> {
  const c = (await loadCombat())!.combatants.find((x) => x.tokenId === token);
  if (!c) throw new Error(`${token} isn't in the fight`);
  return c.id;
}
/** An entry of the library on these tokens' creatures, from another. */
async function put(name: string, on: string[], from?: string, told: { pick?: string; level?: number; num?: number } = {}, more: Partial<NewEffect> = {}) {
  const targets = await Promise.all(on.map(idOf));
  const found = findDef(name)!;
  const r = await startEffects(effectFrom(found.def, { pick: found.pick, ...told }, { targets, source: from && (await idOf(from)) }, more));
  await table.settle();
  return r!.result;
}
const hp = (id: string) => {
  const b = readBubbleStats(table.item(id).metadata);
  return [b.hp, b.maxHp, b.tempHp];
};
const names = async () => (await loadCombat())!.effects.map((e) => e.name);
const conditions = (id: string) => conditionsByToken(table.items).get(id) ?? [];
const due = async () => (await loadCombat())!.todo?.map((t) => `${t.what.name}:${t.kind}:${t.when}`) ?? [];

beforeEach(async () => {
  table.reset();
  localStorage.clear();
  await dmSet("custom-monsters", [OGRE]);
  await dmSet("settings", { rollVisibility: "self" });
});

describe("hit points that come with effects", () => {
  it("Aid raises a monster's maximum and hit points, and takes the rest back when it ends", async () => {
    await fight(ogre("o1", 50), ogre("o2"));
    const [aid] = await put("Aid", ["o1", "o2"], "o1", { level: 3 });
    expect([hp("o1"), hp("o2")]).toEqual([[60, 69, 0], [69, 69, 0]]);
    expect(readInstance(table.item("o1"))).toMatchObject({ hp: 60, maxHp: 69 });
    // A weaker one on top of it adds nothing
    await put("Aid", ["o1"], "o2", { level: 2 });
    expect(hp("o1")).toEqual([65, 69, 0]);
    await endEffect(aid.id);
    await table.settle();
    expect([hp("o1"), hp("o2")]).toEqual([[64, 64, 0], [59, 59, 0]]);
    expect(readHpNote(table.item("o2").metadata)).toMatchObject({ quiet: expect.any(Number) });
    await endCombat();
    await table.settle();
    expect(hp("o1")).toEqual([59, 59, 0]);
  });

  it("a character's own browser does that, if its player is here; the GM's if not", async () => {
    table.others = [ANN];
    await fight(hero("ann", "p1"), hero("bob", "p2"));
    const [aid] = await put("Aid", ["ann", "bob"], "bob");
    expect([hp("ann"), hp("bob")]).toEqual([[20, 24, 0], [25, 29, 0]]);
    expect(aid.gave).toEqual({ [await idOf("bob")]: 0 });
    await endEffect(aid.id);
    await table.settle();
    expect([hp("ann"), hp("bob")]).toEqual([[20, 24, 0], [24, 24, 0]]);
  });

  it("temporary hit points go when what gave them ends, unless there are more", async () => {
    await fight(ogre("o1"), ogre("o2"));
    const [life] = await put("Armor of Agathys", ["o1"], "o1", { level: 2 });
    expect([life.temp, hp("o1")]).toEqual([10, [59, 59, 10]]);
    await endEffect(life.id);
    await table.settle();
    expect(hp("o1")).toEqual([59, 59, 0]);
    // Heroism: at the start of each of its turns
    await put("Heroism", ["o2"], "o1", { num: 4 });
    expect(hp("o2")).toEqual([59, 59, 0]);
    await advanceTurn();
    await table.settle();
    expect(hp("o2")).toEqual([59, 59, 4]);
    const hero = (await loadCombat())!.effects[0];
    await endEffect(hero.id);
    await table.settle();
    expect(hp("o2")).toEqual([59, 59, 0]);
  });

  it("exhaustion halves a maximum, and Harm lowers one without killing", async () => {
    await fight(ogre("o1"), ogre("o2", 12));
    await put("Exhaustion", ["o1"], undefined, { pick: "4" });
    expect([hp("o1"), conditions("o1")]).toEqual([[29, 29, 0], ["exhaustion"]]);
    await put("Harm", ["o2"], undefined, { num: 100 });
    expect(hp("o2")).toEqual([1, 1, 0]);
    await endCombat();
    await table.settle();
    // Hit points that were lost stay lost
    expect([hp("o1"), hp("o2")]).toEqual([[29, 59, 0], [1, 59, 0]]);
  });

  it("a troll at 0 gets its turn, and up again", async () => {
    await fight(ogre("o1"), ogre("troll", 3));
    await put("Regeneration", ["troll"], "troll", { num: 10 });
    await changeHp(await idOf("troll"), 9, "damage");
    await table.settle();
    expect(hp("troll")[0]).toBe(0);
    await advanceTurn();
    await table.settle();
    expect([(await loadCombat())!.turn, hp("troll")[0]]).toEqual([await idOf("troll"), 10]);
  });
});

describe("saves against effects", () => {
  it("are due at the end of the turn; a success frees it, and the spell's last target ends the concentration", async () => {
    await fight(ogre("mage"), ogre("o1"), ogre("o2"));
    const [hold] = await put("Hold Monster", ["o1", "o2"], "mage", {}, { dc: 15 });
    expect([conditions("o1"), readInstance(table.item("mage"))!.concentration]).toEqual([["paralyzed"], "Hold Monster"]);
    await advanceTurn(); // o1's turn
    expect(await due()).toEqual([]);
    await advanceTurn(); // it ended
    expect(await due()).toEqual(["Hold Monster:again:end"]);
    const [todo] = (await loadCombat())!.todo!;
    await settleTodo(todo.id, { ok: true });
    await table.settle();
    expect([conditions("o1"), conditions("o2"), await due()]).toEqual([[], ["paralyzed"], []]);
    expect((await loadCombat())!.effects[0].targets).toEqual([await idOf("o2")]);
    // The other one breaks free with an action the DM grants
    await tryToEnd(hold.id, await idOf("o2"), { ok: true });
    await table.settle();
    expect([await names(), conditions("o2"), readInstance(table.item("mage"))!.concentration]).toEqual([[], [], undefined]);
  });

  it("are rolled with what's on whoever makes them, against the DC", async () => {
    await fight(ogre("mage"), ogre("o1"));
    // Paralyzed: Strength and Dexterity saves fail whatever the dice say
    await put("Hold Monster", ["o1"], "mage", {}, { dc: 1 });
    await advanceTurn();
    await advanceTurn();
    const [todo] = (await loadCombat())!.todo!;
    const r = await rollTodo(todo.id);
    // Wisdom 7 is −2: even a 1 with that is less than... DC 1 needs a 3
    expect(r!.outcome!.ok).toBe(r!.outcome!.total >= 1);
    const card = table.sent.length;
    expect(card).toBeGreaterThan(0);
  });

  it("three failures turn it to stone; three successes free it", async () => {
    await fight(ogre("medusa"), ogre("o1"));
    const [flesh] = await put("Flesh to Stone", ["o1"], "medusa", {}, { dc: 15 });
    expect(conditions("o1")).toEqual(["restrained"]);
    const o1 = await idOf("o1");
    for (let i = 0; i < 2; i++) await tryToEnd(flesh.id, o1, { ok: false });
    await tryToEnd(flesh.id, o1, { ok: true });
    await table.settle();
    expect([(await loadCombat())!.effects[0].saves, conditions("o1")]).toEqual([{ [o1]: { ok: 1, bad: 2 } }, ["restrained"]]);
    await tryToEnd(flesh.id, o1, { ok: false });
    await table.settle();
    expect(conditions("o1")).toEqual(["petrified"]);
    // Nothing more is due, and it stays stone when the spell has run its course
    for (let i = 0; i < 20; i++) await advanceTurn();
    await table.settle();
    expect([await names(), await due(), conditions("o1")]).toEqual([[], [], ["petrified"]]);
  });

  it("a condition can be given one: a ghast's poison, a dragon's fear", async () => {
    await fight(ogre("o1"), hero("bob", "p2"));
    const [e] = await put("Poisoned", ["bob", "o1"], undefined, {}, { turnsLeft: 10, dc: 30, again: { save: "constitution", at: "end" } });
    expect(conditions("bob")).toEqual(["poisoned"]);
    expect(e).toMatchObject({ again: { save: "constitution", at: "end" }, dc: 30 });
    await advanceTurn();
    await table.settle();
    expect(await due()).toEqual(["Poisoned:again:end"]);
    const [t] = (await loadCombat())!.todo!;
    expect(aboutTodo(t)).toMatchObject({ title: "Poisoned", dc: 30, asked: { kind: "save", ability: "constitution" } });
    // (Nobody makes DC 30, and a 20 is no more than a 20 on a save)
    expect((await rollTodo(t.id))!.outcome).toMatchObject({ ok: false });
    await table.settle();
    expect(conditions("o1")).toEqual(["poisoned"]);
    await advanceTurn();
    await table.settle();
    const [mine] = (await loadCombat())!.todo!.filter((x) => !x.old);
    expect(mine.what.again).toEqual({ save: "constitution", at: "end" });
    await settleTodo(mine.id, { ok: true });
    await table.settle();
    expect([conditions("bob"), conditions("o1")]).toEqual([[], ["poisoned"]]);
    // By an action the DM allows, too
    await tryToEnd(e.id, await idOf("o1"), { ok: true });
    await table.settle();
    expect(conditions("o1")).toEqual([]);
    expect(await names()).toEqual([]);
  });

  it("goes along when a condition outlasts the fight", async () => {
    await fight(ogre("o1"), hero("bob", "p2"));
    await put("Poisoned", ["bob", "o1"], undefined, {}, { turnsLeft: 600, dc: 13, again: { save: "constitution", at: "end" } });
    await endCombat();
    await table.settle();
    expect(readInstance(table.item("o1"))!.fx).toMatchObject([{ name: "Poisoned", dc: 13, again: { save: "constitution", at: "end" }, left: 600 }]);
    expect(readInbox(table.item("bob").metadata)[0].add).toMatchObject([{ name: "Poisoned", dc: 13, again: { save: "constitution", at: "end" } }]);
  });

  it("temporary hit points that are somebody's to take, on a token or a monster, as far as they're more", async () => {
    await fight(hero("ann", "p1"), ogre("o1"));
    await put("Twilight Sanctuary", ["ann", "o1"], "ann", { num: 3 });
    await advanceTurn();
    await table.settle();
    expect(await due()).toEqual(["Twilight Sanctuary:turn:end"]);
    let [t] = (await loadCombat())!.todo!;
    expect(giftLine(aboutTodo(t).turn!)).toBe("1d6 + 3 temporary hit points");
    const r = await settleTodo(t.id, { ok: true });
    await table.settle();
    const [, , temp] = hp("ann");
    expect(temp).toBeGreaterThanOrEqual(4);
    expect(temp).toBeLessThanOrEqual(9);
    expect(r!.notices.join()).toMatch(/^ann has \d temporary hit points \(Twilight Sanctuary: 1d6 \[\d\] \+ 3\)/);
    // More than it can roll already: they don't add up
    table.edit("o1", (i) => (i.metadata[BUBBLES_KEY] = { ...(i.metadata[BUBBLES_KEY] as object), "temporary health": 12 }));
    await advanceTurn();
    await table.settle();
    [t] = (await loadCombat())!.todo!.filter((x) => !x.old);
    const again = await settleTodo(t.id, { ok: true });
    await table.settle();
    expect(hp("o1")[2]).toBe(12);
    expect(again!.notices.join()).toContain("keeps 12 temporary hit points");
    // Or not at all
    await advanceTurn();
    await advanceTurn();
    await table.settle();
    [t] = (await loadCombat())!.todo!.filter((x) => !x.old);
    await settleTodo(t.id, { skip: true });
    await table.settle();
    expect(hp("o1")[2]).toBe(12);
  });

  it("damage on a turn is dealt with its resistances, half on a save", async () => {
    await fight(ogre("mage"), ogre("o1"));
    await put("On fire", ["o1"], undefined);
    await advanceTurn();
    expect(await due()).toEqual(["On fire:turn:start"]);
    await rollTodo((await loadCombat())!.todo![0].id);
    await table.settle();
    // 1d10, and fire is halved
    expect(59 - hp("o1")[0]!).toBeLessThanOrEqual(5);
    expect(await due()).toEqual([]);
    const [mark] = await put("In Spirit Guardians", ["o1"], "mage", { level: 3, pick: "Radiant" }, { dc: 15 });
    await advanceTurn();
    await advanceTurn();
    const before = hp("o1")[0]!;
    await settleTodo((await loadCombat())!.todo!.find((t) => t.effect === mark.id)!.id, { ok: true });
    await table.settle();
    expect(before - hp("o1")[0]!).toBeLessThanOrEqual(12);
    expect(before - hp("o1")[0]!).toBeGreaterThanOrEqual(1);
  });
});

describe("what ends an effect", () => {
  it("being hurt: Sleep, and a save with advantage for Tasha's laughter; a sleeping poison wakes only its sleeper", async () => {
    await fight(ogre("mage"), ogre("o1"), ogre("o2"));
    await put("Sleep", ["o1", "o2"], "mage");
    expect([conditions("o1"), conditions("o2")]).toEqual([["unconscious"], ["unconscious"]]);
    await wereHurt([{ token: "o1", bare: false }]);
    await table.settle();
    expect([conditions("o1"), conditions("o2"), await names()]).toEqual([[], ["unconscious"], ["Sleep"]]);
    await put("Tasha's Hideous Laughter", ["o1"], "mage", {}, { dc: 14 });
    await wereHurt([{ token: "o1", bare: false }]);
    expect((await loadCombat())!.todo).toMatchObject([{ when: "hurt", kind: "again", what: { name: "Tasha's Hideous Laughter" } }]);
    // Nobody asleep any more but for the ether
    for (const e of (await loadCombat())!.effects) await endEffect(e.id);
    await put("Essence of Ether", ["o1", "o2"], undefined);
    await table.settle();
    expect(conditions("o1").sort()).toEqual(["poisoned", "unconscious"]);
    await wereHurt([{ token: "o1", bare: false }]);
    await table.settle();
    expect([conditions("o1"), conditions("o2").sort()]).toEqual([["poisoned"], ["poisoned", "unconscious"]]);
  });

  it("attacking or casting: Invisibility on the one who did, and its caster's concentration with the last of them", async () => {
    await fight(ogre("mage"), ogre("o1"), ogre("o2"));
    await put("Invisibility", ["o1", "o2"], "mage", { level: 3 });
    expect(await did({ token: "o1" }, ["attack"])).toEqual(["Invisibility"]);
    await table.settle();
    expect([conditions("o1"), conditions("o2"), readInstance(table.item("mage"))!.concentration]).toEqual([[], ["invisible"], "Invisibility"]);
    expect(await did({ token: "o1" }, ["attack"])).toEqual([]);
    expect(await did({ token: "o2" }, ["cast"])).toEqual(["Invisibility"]);
    await table.settle();
    expect([await names(), readInstance(table.item("mage"))!.concentration]).toEqual([[], undefined]);
  });

  it("being incapacitated ends concentration, and everything that hung on it", async () => {
    await fight(ogre("mage"), ogre("o1"));
    await put("Bane", ["o1"], "mage");
    await put("Stunned", ["mage"], "o1");
    await reconcileConcentration();
    await table.settle();
    expect([await names(), readInstance(table.item("mage"))!.concentration]).toEqual([["Stunned"], undefined]);
  });

  it("a smite's burning goes on while its caster concentrates, though the smite is used up", async () => {
    await fight(ogre("pal"), ogre("o1"));
    const [smite] = await put("Searing Smite", ["pal"], "pal");
    await did({ token: "pal" }, ["attack"], [smite.id]);
    expect([await names(), readInstance(table.item("pal"))!.concentration]).toEqual([[], "Searing Smite"]);
    const [burn] = await put("Burning from a smite", ["o1"], "pal", {}, { dc: 13 });
    expect([burn.concentration, readInstance(table.item("pal"))!.concentration]).toEqual([true, "Searing Smite"]);
    // A new spell puts it out
    await put("Bless", ["pal"], "pal");
    expect([await names(), readInstance(table.item("pal"))!.concentration]).toEqual([["Bless"], "Bless"]);
  });

  it("Haste leaves its target worn out until after its next turn", async () => {
    await fight(ogre("mage"), ogre("o1"));
    const [haste] = await put("Haste", ["o1"], "mage");
    await endEffect(haste.id);
    expect(await names()).toEqual(["Lethargy"]);
    await advanceTurn(); // o1's turn: it can't do much
    expect(await names()).toEqual(["Lethargy"]);
    await advanceTurn();
    expect(await names()).toEqual([]);
    // Added by mistake and taken back: nothing follows
    const [again] = await put("Haste", ["o1"], "mage");
    await endEffect(again.id, true);
    expect(await names()).toEqual([]);
  });

  it("a frenzy ends in a level of exhaustion, one more each time", async () => {
    await fight(ogre("o1"), ogre("o2"));
    for (const level of ["1", "2"]) {
      const [frenzy] = await put("Frenzy", ["o1"], "o1");
      await endEffect(frenzy.id);
      await table.settle();
      expect((await loadCombat())!.effects.map((e) => [e.name, e.pick])).toEqual([["Exhaustion", level]]);
    }
    expect(conditions("o1")).toEqual(["exhaustion"]);
  });
});

describe("what characters' sheets are told", () => {
  it("a spell the DM puts on from a character: that it concentrates on it, and when that ends", async () => {
    table.others = [ANN];
    await fight(hero("ann", "p1"), ogre("o1"));
    await put("Bane", ["o1"], "ann");
    expect(readInbox(table.item("ann").metadata)).toMatchObject([{ conc: { name: "Bane" } }]);
    // The sheet follows: from then on it's the sheet's to say
    table.edit("ann", (i) => {
      delete i.metadata["com.dicecloud-sheets/inbox"];
      (i.metadata[VITALS_KEY] as Record<string, unknown>).conc = "Bane";
      (i.metadata[VITALS_KEY] as Record<string, unknown>).concAt = 5;
    });
    await reconcileConcentration();
    expect((await loadCombat())!.combatants.find((c) => c.tokenId === "ann")!.concAt).toBeUndefined();
    expect(await names()).toEqual(["Bane"]);
    // It lets go
    table.edit("ann", (i) => {
      const v = i.metadata[VITALS_KEY] as Record<string, unknown>;
      delete v.conc;
      v.concAt = 9;
    });
    await reconcileConcentration();
    expect(await names()).toEqual([]);
  });

  describe("at the moment it casts another", () => {
    const conc = async () => {
      const state = (await loadCombat())!;
      const c = state.combatants.find((x) => x.tokenId === "ann")!;
      return characterConcentration(c, readVitals(table.item("ann").metadata));
    };
    const sheetSays = (name: string | undefined, concAt: number) =>
      table.edit("ann", (i) => {
        i.metadata[VITALS_KEY] = { ...(i.metadata[VITALS_KEY] as object), conc: name, concAt, updatedAt: concAt };
      });
    // (This browser's clock is far ahead of the player's)
    const T = 1000;

    beforeEach(async () => {
      table.others = [ANN];
      await fight(hero("ann", "p1"), ogre("o1"));
      sheetSays("Bless", T);
      await startEffects([{ name: "Bless", targets: [await idOf("ann")], source: await idOf("ann"), concentration: true, conditions: [], when: "start" }] as NewEffect[], T);
      await table.settle();
      expect([await conc(), await names()]).toEqual(["Bless", ["Bless"]]);
    });

    it("ending the old one here doesn't end the new one, though the token didn't say so yet", async () => {
      await endEffect((await loadCombat())!.effects[0].id);
      expect(readInbox(table.item("ann").metadata)).toMatchObject([{ conc: { name: null, was: "Bless" } }]);
      expect(await conc()).toBeUndefined();
      // The sheet had moved on to Confusion by then
      sheetSays("Confusion", T + 400);
      expect(await conc()).toBe("Confusion");
      await reconcileConcentration();
      expect(await conc()).toBe("Confusion");
    });

    it("ending the new one tells the sheet which, though the token didn't say so yet", async () => {
      await startEffects([{ name: "Confusion", dc: 13, targets: [await idOf("o1")], source: await idOf("ann"), concentration: true, conditions: [], when: "start" }] as NewEffect[], T + 400);
      expect([await conc(), await names()]).toEqual(["Confusion", ["Confusion"]]);
      await stopConcentrating({ token: "ann" });
      expect(readInbox(table.item("ann").metadata)).toMatchObject([{ conc: { name: null, was: "Confusion" } }]);
      // Now the token says so, before the sheet has read the note
      sheetSays("Confusion", T + 400);
      expect(await conc()).toBeUndefined();
      sheetSays(undefined, T + 900);
      expect(await conc()).toBeUndefined();
      sheetSays("Haste", T + 1200);
      expect(await conc()).toBe("Haste");
    });
  });

  it("effects that outlast the fight are theirs to keep, and the fight's again if it goes on after all", async () => {
    table.others = [ANN];
    await fight(hero("ann", "p1"), ogre("o1"));
    await put("Mage Armor", ["ann"], "ann");
    await put("Bless", ["ann"], "ann");
    await put("Half cover", ["ann"], undefined);
    await put("Hex", ["ann"], "o1", { pick: "Strength" });
    await put("Geas", ["o1"], undefined);
    const was = await endCombat();
    await table.settle();
    const note = readInbox(table.item("ann").metadata).find((n) => n.add);
    expect(note!.add!.map((e) => [e.name, e.left, e.by])).toEqual([["Mage Armor", 4800, undefined]]);
    expect(readInstance(table.item("o1"))!.fx).toMatchObject([{ name: "Geas" }]);
    await restoreCombat(was!);
    await table.settle();
    expect(readInbox(table.item("ann").metadata).find((n) => n.end)!.end).toEqual(note!.add!.map((e) => e.id));
    expect([readInstance(table.item("o1"))!.fx, (await names()).sort()]).toEqual([undefined, ["Bless", "Geas", "Half cover", "Hex", "Mage Armor"].sort()]);
  });

  it("a spell that was over with the fight is concentrated on again if that goes on after all", async () => {
    table.others = [ANN];
    await fight(hero("ann", "p1", { conc: "Bane", concAt: 5 }), ogre("o1"));
    await put("Bane", ["o1"], "ann");
    const was = await endCombat();
    await table.settle();
    // Her sheet has let go of it: a minute is over
    table.edit("ann", (i) => {
      const v = i.metadata[VITALS_KEY] as Record<string, unknown>;
      delete v.conc;
      v.concAt = 9;
    });
    await restoreCombat(was!);
    await reconcileConcentration();
    expect(await names()).toEqual(["Bane"]);
    expect(readInbox(table.item("ann").metadata)).toMatchObject([{ conc: { name: "Bane" } }]);
  });

  it("a new target of an effect gets its hit points too", async () => {
    await fight(ogre("o1"), ogre("o2"));
    const [aid] = await put("Aid", ["o1"], "o1");
    await setEffectTargets(aid.id, [await idOf("o2")]);
    await table.settle();
    expect([hp("o1"), hp("o2")]).toEqual([[59, 59, 0], [64, 64, 0]]);
  });
});
