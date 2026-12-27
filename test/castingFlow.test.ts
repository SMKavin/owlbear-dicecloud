// @vitest-environment jsdom
/**
 * Putting effects on creatures: what a player's browser asks of the GM's,
 * spells that wait for the GM's say, damage and healing dealt from the
 * library, and what follows a roll.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { rawFixture } from "./helpers";
import { type FakePlayer, table } from "./fakeOwlbear";
import { hostAsks } from "../src/dm/askHost";
import { decide, loadCalls, rollCall, settleCall } from "../src/dm/callStore";
import { partsOf } from "../src/dm/calls";
import { castHit, hitText, reachedBy, rollHit, sharesOf, timesOf } from "../src/dm/casting";
import { conditionsOff, addTokens, advanceTurn, beginCombat, loadCombat, placeInOrder, rollSaves, rollSpellAttacks, tellSheet } from "../src/dm/fightStore";
import { conditionsByToken } from "../src/dm/conditions";
import { MONSTER_KEY, readInstance } from "../src/dm/instances";
import type { Monster } from "../src/dm/monster";
import { putEffect, putText, takeBack } from "../src/dm/placing";
import { dmSet } from "../src/dm/store";
import { type Answer, type AskWhat, type Cast, NoAnswer, THE_GM, ask } from "../src/obr/ask";
import { concentrationSeen, letGo } from "../src/obr/casters";
import { ASK_CHANNEL, BUBBLES_KEY, LINK_KEY, VITALS_KEY } from "../src/obr/ids";
import { readBubbleStats } from "../src/obr/bubbles";
import { readInbox } from "../src/obr/inbox";
import { findDef } from "../src/rules";
import { CharacterStore } from "../src/sheet/store";
import { ownFrom } from "../src/sheet/ownEffects";
import { DEFAULT_SETTINGS } from "../src/storage";
import { casterOfMonster, casterOfSheet, casterOfVitals, numFor } from "../src/ui/effects/caster";
import { changeShown, endShown, savedAgainst } from "../src/ui/effects/change";
import { creaturesHere } from "../src/ui/effects/creatures";
import { EMPTY_OWN, draftOf, ownFx, readBonus } from "../src/ui/effects/OwnFields";
import { effectChips, fightView, ownOn } from "../src/dm/combat";
import { parseHpInput } from "../src/ui/dm/DmFight";
import { tokenNow } from "../src/ui/dm/hooks";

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

const image = (id: string, metadata: Record<string, unknown>) => ({ id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: 0, y: 0 }, image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" } }) as unknown as Item;
const ogre = (id: string, hp = 59) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m: "custom:ogre", mn: "Ogre", n: id, c: 0 }, [BUBBLES_KEY]: { health: hp, "max health": 59, "temporary health": 0, "armor class": 11, hide: true } });
const hero = (id: string, owner: string, vitals: Record<string, unknown> = {}) =>
  image(id, {
    [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: owner },
    [VITALS_KEY]: { hp: 20, maxHp: 24, tempHp: 0, ac: 15, saves: [0, 2, 1, 0, 3, 5], mods: [0, 2, 1, 0, 3, 5], updatedAt: 1, ...vitals },
    [BUBBLES_KEY]: { health: 20, "max health": 24, "temporary health": 0, "armor class": 15 },
  });
const ANN: FakePlayer = { id: "p1", name: "Ann's player", color: "#0f0", role: "PLAYER", connectionId: "conn-1", metadata: {} };
const BEN: FakePlayer = { ...ANN, id: "p2", name: "Ben", connectionId: "conn-2" };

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
const hp = (id: string) => {
  const b = readBubbleStats(table.item(id).metadata);
  return [b.hp, b.maxHp, b.tempHp];
};
const names = async () => (await loadCombat())!.effects.map((e) => e.name);
const conditions = (id: string) => conditionsByToken(table.items).get(id) ?? [];
const whose = (token: string, more = {}) => ({ token, name: token, ...more });

/** The next dice show these; the last one again and again. (A die is the remainder, plus one.) */
const dice = (...values: number[]) => {
  let i = 0;
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((buffer) => {
    if (buffer instanceof Uint32Array) buffer.fill(values[Math.min(i++, values.length - 1)] - 1);
    return buffer;
  });
};

let stop: (() => void) | undefined;
beforeEach(async () => {
  table.reset();
  localStorage.clear();
  await dmSet("custom-monsters", [OGRE]);
  await dmSet("settings", { rollVisibility: "self" });
  await dmSet("calls", []);
  table.others = [ANN, BEN];
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
});

/** A player's browser asks the GM's (this one), as Owlbear brings it. */
async function asks(who: FakePlayer, what: AskWhat, claims = who.id): Promise<Answer | undefined> {
  const id = `${who.id}-${Math.random()}`;
  table.say(ASK_CHANNEL, { type: "ask", id, to: THE_GM, from: claims, what }, who);
  for (let i = 0; i < 300; i++) {
    await table.settle();
    const answer = table.sent.find((s) => s.channel === ASK_CHANNEL && s.data.type === "answer" && s.data.id === id);
    if (answer) return answer.data.answer as Answer;
  }
  return undefined;
}
/** The DM says yes to what players asked for. */
const yes = async () => {
  for (const c of await loadCalls()) if (c.request && !c.done) await settleCall(c.id);
};
const cast = (name: string, targets: string[], more: Partial<Cast> = {}): AskWhat => ({ op: "cast", cast: { name, source: whose("ann"), targets: targets.map((t) => whose(t)), ...more } });

describe("what players ask of the GM's browser", () => {
  beforeEach(async () => {
    await fight(hero("ann", "p1"), hero("ben", "p2"), ogre("o1"), ogre("o2"));
    stop = hostAsks();
  });

  it("puts a spell for friends on them once the DM says yes, with its caster's concentration", async () => {
    const answer = await asks(ANN, cast("Bless", ["ann", "ben"], { level: 1 }));
    expect(answer).toMatchObject({ ok: true, waits: true, text: "Bless on ann. Asked the GM: Bless for ben." });
    await yes();
    const [e] = (await loadCombat())!.effects;
    expect(e).toMatchObject({ name: "Bless", concentration: true, source: await idOf("ann"), targets: [await idOf("ann"), await idOf("ben")], turnsLeft: 10 });
    // Her sheet hears of it
    expect(readInbox(table.item("ann").metadata).some((n) => n.conc?.name === "Bless")).toBe(true);
  });

  it("isn't fooled about whose character it is, or who's asking", async () => {
    expect(await asks(BEN, cast("Bless", ["ann", "ben"]))).toEqual({ ok: false, text: "That character isn't yours." });
    expect(await asks(BEN, cast("Bless", ["o1"], { source: undefined }))).toEqual({ ok: false, text: "Say which of your characters it's from." });
    // Ben says he's Ann: Owlbear's connection says otherwise, so nobody answers
    table.say(ASK_CHANNEL, { type: "ask", id: "forged", to: THE_GM, from: "p1", what: cast("Bless", ["ben"]) }, BEN);
    await table.settle(30);
    expect(table.sent.some((s) => s.data?.id === "forged")).toBe(false);
    expect(await names()).toEqual([]);
    // What only the GM knows of isn't a player's to add
    await asks(ANN, cast("Bless", ["ann"], { secret: true }));
    expect((await loadCombat())!.effects[0].secret).toBeUndefined();
  });

  it("lets players note what's on their own character, whoever it's from", async () => {
    // Nobody has to roll for that again, and Ann doesn't start concentrating because Ben says so
    expect(await asks(BEN, cast("Hold Person", ["ben"], { source: undefined }))).toEqual({ ok: true, text: "Hold Person on ben." });
    expect(await asks(BEN, cast("Bless", ["ben"]))).toEqual({ ok: true, text: "Bless on ben." });
    const [hold, bless] = (await loadCombat())!.effects;
    expect([hold.source, hold.concentration]).toEqual([undefined, false]);
    expect([bless.source, bless.concentration]).toEqual([await idOf("ann"), false]);
    expect(readInbox(table.item("ann").metadata).some((n) => n.conc)).toBe(false);
    for (const e of [hold, bless]) await asks(BEN, { op: "end", effect: e.id, who: whose("ben") });
    expect(await names()).toEqual([]);
    // She does concentrate on it: then it hangs on that
    table.edit("ann", (i) => {
      i.metadata[VITALS_KEY] = { ...(i.metadata[VITALS_KEY] as object), conc: "Bless", concAt: 5, updatedAt: 5 };
    });
    await table.settle();
    await asks(BEN, cast("Bless", ["ben"]));
    expect((await loadCombat())!.effects.map((e) => [e.name, e.concentration])).toEqual([["Bless", true]]);
  });

  it("leaves a spell they could save against to the GM: rolled, then on those who failed", async () => {
    const answer = await asks(ANN, cast("Hold Person", ["o1", "o2"], { dc: 13, level: 3, fresh: true }));
    expect(answer).toMatchObject({ ok: true, waits: true, text: "The GM rolls the saves for o1 and o2." });
    // Nobody rolled anything: the caster can't either
    expect(answer!.call).toBeUndefined();
    expect([await names(), table.notices[table.notices.length - 1]]).toEqual([[], "ann: Hold Person on o1 and o2. Roll the saves on the turn order page."]);
    const [call] = await loadCalls();
    expect(call).toMatchObject({ title: "Hold Person", player: { id: "p1", name: "Ann's player" }, asked: { kind: "save", ability: "wisdom", magic: true }, dc: 13 });
    expect(call.who.map((w) => [w.whose.name, w.player, w.total])).toEqual([["o1", undefined, undefined], ["o2", undefined, undefined]]);
    expect(await asks(ANN, { op: "rollfor", call: call.id })).toEqual({ ok: false, text: "The GM rolls for them." });
    dice(2, 20);
    const rolled = await rollCall(call.id);
    expect(rolled.map((w) => [w.whose.name, w.total, w.ok])).toEqual([["o1", 0, false], ["o2", 18, true]]);
    await table.settle();
    expect([conditions("o1"), conditions("o2")]).toEqual([["paralyzed"], []]);
    expect((await loadCalls())[0].done!.lines).toEqual(["Hold Person on o1."]);
    expect((await loadCombat())!.effects[0]).toMatchObject({ dc: 13, level: 3, concentration: true });
    // The caster hears who it got
    expect(table.sent.filter((x) => x.data?.what?.op === "told").map((x) => x.data.what.text)).toEqual(["Hold Person: o1 failed the save; o2 saved."]);
  });

  it("knows what has to be known first: an attack, a save, how far its hit points reach", () => {
    expect([partsOf({ name: "Ray of Frost" }), partsOf({ name: "Sleep", rolled: { pool: 20 } }), partsOf({ name: "Bane" })]).toEqual([{ attack: { how: "ranged" } }, { pool: { total: 20 } }, { asked: { kind: "save", ability: "charisma", magic: true } }]);
    expect([partsOf({ name: "Bless" }), partsOf({ name: "Rage" }), partsOf({ name: "Hex" }), partsOf({ name: "Something else" })]).toEqual([{}, {}, {}, {}]);
  });

  it("the DM can go against the dice, and decides when", async () => {
    await asks(ANN, cast("Hold Person", ["o1", "o2"], { dc: 13, fresh: true }));
    const [{ id }] = await loadCalls();
    await decide(id, 0, { ok: true });
    dice(2);
    await rollCall(id);
    // One is decided by hand: it waits for a click
    expect((await loadCalls())[0]).toMatchObject({ held: true, who: [{ ok: true }, { ok: false, total: 0 }] });
    expect(await names()).toEqual([]);
    await settleCall(id);
    await table.settle();
    expect([conditions("o1"), conditions("o2")]).toEqual([[], ["paralyzed"]]);
  });

  it("ends what ends when a character attacks, and what a roll used up", async () => {
    await asks(ANN, cast("Greater Invisibility", ["ann"]));
    await asks(BEN, { op: "cast", cast: { name: "Invisibility", source: whose("ben"), targets: [whose("ben"), whose("ann")] } });
    await asks(BEN, { op: "cast", cast: { name: "Bardic Inspiration", pick: "d6", source: whose("ben"), targets: [whose("ann")] } });
    await yes();
    const inspiration = (await loadCombat())!.effects.find((e) => e.name === "Bardic Inspiration")!.id;
    // Greater Invisibility stays through attacks; the other one ends for her alone
    const answer = await asks(ANN, { op: "did", who: whose("ann"), what: ["attack"], used: [inspiration] });
    expect(answer).toEqual({ ok: true, text: "Invisibility, Bardic Inspiration (d6)" });
    const now = (await loadCombat())!.effects;
    expect(now.map((e) => [e.name, e.targets.length])).toEqual([["Greater Invisibility", 1], ["Invisibility", 1]]);
    expect(await asks(BEN, { op: "did", who: whose("ann"), what: ["attack"], used: [] })).toMatchObject({ ok: false });
  });

  it("takes a save a player rolled, and waits for the GM when nobody told the DC", async () => {
    await putEffect({ name: "Hold Person", dc: 14, source: whose("o1"), targets: [whose("ann")] });
    await putEffect({ name: "Tasha's Hideous Laughter", source: whose("o2"), targets: [whose("ben")] });
    await advanceTurn(); // the end of Ann's turn
    await advanceTurn(); // and Ben's
    await table.settle();
    const todo = (await loadCombat())!.todo!;
    expect(todo.map((t) => t.what.name)).toEqual(["Hold Person", "Tasha's Hideous Laughter"]);
    expect(await asks(BEN, { op: "saved", who: whose("ben"), todo: todo[0].id, ok: true })).toEqual({ ok: false, text: "That isn't due any more." });
    expect(await asks(ANN, { op: "saved", who: whose("ann"), todo: todo[0].id, ok: true, total: 17 })).toMatchObject({ ok: true, text: "ann is rid of Hold Person." });
    expect(conditions("ann")).toEqual([]);
    expect(await asks(BEN, { op: "saved", who: whose("ben"), todo: todo[1].id, total: 12 })).toMatchObject({ ok: true, waits: true });
    expect((await loadCombat())!.todo).toMatchObject([{ rolled: 12 }]);
  });

  it("lets a player end what's on their character or from it, and nobody else's", async () => {
    await asks(ANN, cast("Bless", ["ann", "ben"]));
    await yes();
    const [e] = (await loadCombat())!.effects;
    expect(await asks(BEN, { op: "end", effect: e.id, who: whose("ann") })).toMatchObject({ ok: false });
    expect(await asks(BEN, { op: "end", effect: e.id, who: whose("ben") })).toEqual({ ok: true });
    expect((await loadCombat())!.effects[0].targets).toEqual([await idOf("ann")]);
    expect(await asks(ANN, { op: "end", effect: e.id })).toEqual({ ok: true });
    expect(await names()).toEqual([]);
    expect(await asks(ANN, { op: "end", effect: "gone already" })).toEqual({ ok: true });
  });
});

describe("where an effect goes", () => {
  it("outside a fight: on a monster itself, and to a character's sheet by way of its token", async () => {
    table.setItems([hero("ann", "p1"), ogre("o1")]);
    const put = await putEffect({ name: "Faerie Fire", source: whose("ann", { character: "ch-ann" }), targets: [whose("o1"), whose("ann", { character: "ch-ann" })] });
    await table.settle();
    expect(put).toMatchObject({ on: ["o1", "ann"], off: [] });
    expect(readInstance(table.item("o1"))!.fx).toMatchObject([{ name: "Faerie Fire", conc: true, by: { id: "ch-ann", name: "ann" }, left: 10 }]);
    expect(readInbox(table.item("ann").metadata)).toMatchObject([{ add: [{ name: "Faerie Fire", conc: true }] }]);
    // It's her own spell on herself: from nobody else
    expect(readInbox(table.item("ann").metadata)[0].add![0].by).toBeUndefined();
    await takeBack(put.made);
    await table.settle();
    expect(readInstance(table.item("o1"))!.fx).toBeUndefined();
    expect(readInbox(table.item("ann").metadata)[1].end).toHaveLength(1);
  });

  it("on several in one go: whoever closes the window meanwhile has it on all of them or on none", async () => {
    table.setItems([ogre("o1"), ogre("o2"), hero("ann", "p1"), ogre("o3"), hero("ben", "p2")]);
    const writes = vi.spyOn(table.obr.scene.items, "updateItems");
    const put = await putEffect({ name: "Poisoned", targets: ["o1", "o2", "ann", "o3", "ben"].map((t) => whose(t)) });
    expect([put.on, put.made.length, writes.mock.calls.length]).toEqual([["o1", "o2", "ann", "o3", "ben"], 5, 1]);
    expect(table.items.map((i) => (readInstance(i)?.fx ?? readInbox(i.metadata)[0]?.add ?? []).map((e) => e.name))).toEqual(Array(5).fill(["Poisoned"]));
    await takeBack(put.made);
    expect(writes).toHaveBeenCalledTimes(2);
    expect(table.items.flatMap((i) => ownOn(i))).toEqual([]);
  });

  it("what's on its way to a sheet is on it for everybody else, and what's to end isn't", async () => {
    // Its player isn't here: nobody takes the notes
    table.setItems([hero("ann", "p1", { fx: [{ id: "x1", name: "Bless", at: 1, left: 9 }] }), ogre("o1")]);
    const on = () => tokenNow({ items: table.items, fight: undefined }, "ann").effects;
    const names = () => on().map((e) => e.name);
    expect(names()).toEqual(["Bless"]);
    const put = await putEffect({ name: "Prone", targets: [whose("ann", { character: "ch-ann" })] });
    expect([names(), ownOn(table.item("ann")).map((e) => e.name)]).toEqual([["Bless", "Prone"], ["Bless", "Prone"]]);
    await changeShown(on()[0], { token: "ann" }, { role: "GM" }, { left: 4 });
    expect(on()[0].left).toBe(4);
    // Both off again, and back
    const undo = [];
    for (const chip of on()) undo.push(await endShown(chip, { token: "ann" }, { role: "GM" }));
    expect(names()).toEqual([]);
    for (const u of undo) await u!();
    expect(on().map((e) => [e.name, e.left])).toEqual([["Bless", 4], ["Prone", undefined]]);
    await takeBack(put.made);
    expect(names()).toEqual(["Bless"]);
    // "1 hour goes by" for those who aren't here as well
    await tellSheet("ann", { pass: { rounds: 600 } });
    expect(names()).toEqual([]);
  });

  it("another level takes the place of the one they have, whoever that's from, and the Undo brings it back", async () => {
    const from = { source: whose("o2"), name: "Exhaustion", pick: "3" };
    const two = [whose("ann", { character: "ch-ann" }), whose("o1")];
    table.setItems([hero("ann", "p1", { fx: [{ id: "x1", name: "Exhaustion", pick: "3", at: 1 }] }), ogre("o1"), ogre("o2")]);
    const levels = () => ["ann", "o1"].map((t) => ownOn(table.item(t)).map((e) => `${e.name} ${e.pick}`));
    await putEffect({ ...from, targets: [whose("o1")] });
    const put = await putEffect({ name: "Exhaustion", pick: "1", targets: two });
    expect(levels()).toEqual([["Exhaustion 1"], ["Exhaustion 1"]]);
    await takeBack(put.made);
    expect(levels()).toEqual([["Exhaustion 3"], ["Exhaustion 3"]]);

    await fight(hero("ann", "p1"), ogre("o1"), ogre("o2"));
    const inFight = async () => (await loadCombat())!.effects.map((e) => `${e.name} ${e.pick}: ${e.targets.length}`);
    await putEffect({ ...from, targets: two });
    const again = await putEffect({ name: "Exhaustion", pick: "1", targets: [two[0]] });
    expect(await inFight()).toEqual(["Exhaustion 3: 1", "Exhaustion 1: 1"]);
    expect(conditions("ann")).toEqual(["exhaustion"]);
    await takeBack(again.made);
    expect([await inFight(), conditions("ann")]).toEqual([["Exhaustion 3: 2"], ["exhaustion"]]);
  });

  it("whoever holds a spell for others is known to, also while their sheet hasn't read it yet", async () => {
    table.setItems([hero("ann", "p1", { conc: "Haste", concAt: 1 }), hero("ben", "p2")]);
    const held = () => concentrationSeen("ch-ann", table.items, [])?.on;
    const bless = [{ id: "b", name: "Bless", conc: true, at: Date.now() - 60_000, by: { id: "ch-ann", name: "ann" } }];
    expect([held(), letGo(bless, table.items, []).over.length]).toEqual(["Haste", 1]);
    // The DM put it on Ben from her, and she isn't here
    await tellSheet("ann", { conc: { name: "Bless" } });
    expect([held(), letGo(bless, table.items, []).over.length]).toEqual(["Bless", 0]);
    await tellSheet("ann", { conc: { name: null, was: "Bless" } });
    expect([held(), letGo(bless, table.items, []).over.length]).toEqual([undefined, 1]);
  });

  it("a hidden monster's name isn't on the sheet it curses", async () => {
    table.setItems([hero("ann", "p1"), { ...ogre("o1"), visible: false }]);
    await putEffect({ name: "Hold Person", dc: 13, source: whose("o1"), targets: [whose("ann")] });
    expect(readInbox(table.item("ann").metadata)).toMatchObject([{ add: [{ name: "Hold Person", by: { name: "someone" } }] }]);
    expect(JSON.stringify(readInbox(table.item("ann").metadata))).not.toContain("o1");
  });

  it("from nobody in particular, nobody concentrates on it", async () => {
    table.setItems([hero("ann", "p1"), ogre("o1")]);
    await putEffect({ name: "Haste", targets: [whose("o1"), whose("ann")] });
    await table.settle();
    expect(readInstance(table.item("o1"))).toMatchObject({ fx: [{ name: "Haste", left: 10 }] });
    expect(readInstance(table.item("o1"))!.fx![0].conc).toBeUndefined();
    expect(readInstance(table.item("o1"))!.concentration).toBeUndefined();
    expect(readInbox(table.item("ann").metadata)[0].add![0].conc).toBeUndefined();
  });

  it("says who it can't be put on", async () => {
    table.setItems([]);
    table.others = [{ ...ANN, metadata: {} }];
    const put = await putEffect({ name: "Bless", targets: [whose("nobody"), { character: "elsewhere", name: "Zoe" }] }).catch((e: Error) => e);
    expect(putText({ name: "Bless" }, put as Awaited<ReturnType<typeof putEffect>>)).toMatch(/nobody isn't in the turn order.*Zoe/);
  }, 15_000);

  it("gives up when nobody answers", async () => {
    await expect(ask("p9", { op: "sheet", character: "x", note: {} }, 30)).rejects.toBeInstanceOf(NoAnswer);
  });
});

describe("what only the GM sees", () => {
  const PHANTASM = { name: "Phantasmal Killer", dc: 13, secret: true } as const;

  it("isn't given to a character's sheet, nor to a monster's token", async () => {
    table.setItems([hero("ann", "p1"), ogre("o1")]);
    const put = await putEffect({ ...PHANTASM, source: whose("o1"), targets: [whose("ann"), whose("o1")] });
    expect(put).toMatchObject({ on: [], made: [] });
    expect(put.off).toHaveLength(2);
    expect(put.off[0]).toBe("ann isn't in the turn order: only there can you have one that nobody else sees");
    expect([readInbox(table.item("ann").metadata), readInstance(table.item("o1"))!.fx]).toEqual([[], undefined]);
  });

  it("is in the turn order, even from somebody who isn't", async () => {
    table.setItems([hero("ann", "p1"), ogre("o1")]);
    await addTokens(["ann"]);
    const put = await putEffect({ ...PHANTASM, source: whose("o1"), targets: [whose("ann")] });
    expect(put).toMatchObject({ on: ["ann"], off: [] });
    expect((await loadCombat())!.effects).toMatchObject([{ name: "Phantasmal Killer", secret: true, targets: [await idOf("ann")] }]);
    expect((await loadCombat())!.effects[0].source).toBeUndefined();
    expect(readInbox(table.item("ann").metadata)).toEqual([]);
  });
});

describe("damage and healing from the library", () => {
  const def = (name: string) => findDef(name)!.def;

  it("grows with the slot, the caster's level and the modifier", () => {
    expect(hitText(def("Fireball"), { level: 5 })).toBe("10d6 fire");
    expect(hitText(def("Cure Wounds"), { level: 2, num: 4 })).toBe("2d8 + 4 hit points");
    expect([hitText(def("Fire Bolt"), { characterLevel: 5 }), hitText(def("Fire Bolt"), { characterLevel: 17 })]).toEqual(["2d10 fire", "4d10 fire"]);
    expect([timesOf(def("Magic Missile"), { level: 3 }), timesOf(def("Scorching Ray"), { level: 2 }), timesOf(def("Eldritch Blast"), { characterLevel: 11 }), timesOf(def("Fireball"), { level: 3 })]).toEqual([5, 3, 3, 1]);
    expect(hitText(def("Flame Strike"), { level: 5 })).toBe("4d6 fire and 4d6 radiant");
    expect(hitText(def("Bless"), {})).toBeUndefined();
  });

  it("doubles the dice of a ray that hits critically, and only that one's", () => {
    dice(3);
    const r = rollHit(def("Scorching Ray"), { level: 2 }, [false, true, false])!;
    expect(r.rolls.map((x) => x.total)).toEqual([6, 12, 6]);
    expect(rollHit(def("Cure Wounds"), { level: 1, num: 3 }, [true])!.rolls[0].breakdown).toMatch(/^1d8/);
  });

  it("deals rays out one after the other, and an explosion to everyone, half on a save", () => {
    const rays = { rolls: [5, 6, 7].map((total) => ({ total, breakdown: "" })), hit: { dice: "2d6", attack: "ranged" as const } };
    const [a, b] = [whose("a"), whose("b")].map((w) => ({ whose: w }));
    expect(sharesOf(rays, [a, b]).map((l) => l.map((s) => s.amount))).toEqual([[5, 7], [6]]);
    expect(sharesOf(rays, [a, { ...b, saved: true }, a]).map((l) => l.map((s) => s.amount))).toEqual([[5], [], [7]]);
    const blast = { rolls: [{ total: 21, breakdown: "", type: "fire" }], hit: { dice: "8d6", type: "fire", save: "dexterity" as const, half: true } };
    expect(sharesOf(blast, [a, { ...b, saved: true }]).map((l) => l[0].amount)).toEqual([21, 10]);
  });

  it("Sleep takes the ones with the fewest hit points first, and passes over whoever is out", () => {
    expect(reachedBy(22, [12, 7, 7, 30, 0, undefined])).toEqual([false, true, true, false, false, false]);
    expect(reachedBy(26, [12, 7, 7])).toEqual([true, true, true]);
    expect(reachedBy(5, [7])).toEqual([false]);
  });

  it("is taken off hit points with what they resist, in a fight and out of it", async () => {
    table.setItems([hero("ann", "p1"), ogre("o1"), ogre("o2")]);
    const roller = { inst: { id: "dm", name: "DM" }, player: { id: "gm", name: "Gina", color: "#f00", role: "GM" as const, roomId: "room" }, visibility: "self" as const };
    dice(4);
    const out = await castHit(roller, "Fireball", def("Fireball"), { level: 3 }, [{ whose: whose("o1") }, { whose: whose("ann"), saved: true }]);
    await table.settle();
    // 32: half for the ogre's resistance, half for her save
    expect([out!.total, hp("o1")[0], hp("ann")[0]]).toEqual([32, 59 - 16, 4]);
    vi.restoreAllMocks();

    await fight(hero("ann", "p1"), ogre("o1"), ogre("o2"));
    dice(4);
    const lines = (await castHit(roller, "Fireball", def("Fireball"), { level: 3 }, [{ whose: whose("o1") }, { whose: whose("ann"), saved: true }]))!.lines;
    await table.settle();
    expect(lines).toEqual(["o1: 16 damage (resistant).", "ann: 16 damage (saved)."]);
    // Three rays: two of them on the same one are told once
    const rays = await castHit(roller, "Scorching Ray", def("Scorching Ray"), { level: 2 }, [{ whose: whose("o2") }, { whose: whose("o1"), saved: true }, { whose: whose("o2"), crit: true }]);
    expect(rays!.lines).toEqual(["o2: 12 damage (resistant).", "o1: nothing (missed)."]);
    expect(rays!.card.entries.filter((e) => e.kind === "damage").map((e) => [e.label, e.total, !!e.crit])).toEqual([["1", 8, false], ["2", 8, false], ["3", 16, true]]);
    // Healing, unless something keeps the wounds open
    await putEffect({ name: "Chill Touch", source: whose("o2"), targets: [whose("ann")] });
    await table.settle();
    const heal = await castHit(roller, "Cure Wounds", def("Cure Wounds"), { level: 1, num: 3 }, [{ whose: whose("ann") }, { whose: whose("o1") }]);
    expect(heal!.lines[0]).toMatch(/can't regain hit points/);
    expect(heal!.lines[1]).toBe("o1: 7 hit points.");
  });
});

describe("the GM's rolls for a spell", () => {
  it("against each one's AC, with what's on them, and only the first ray has what's good for one", async () => {
    await fight(hero("ann", "p1"), ogre("o1"), ogre("o2"));
    await putEffect({ name: "Guiding Bolt", source: whose("ann"), targets: [whose("o1")] });
    await putEffect({ name: "Shield of Faith", source: whose("o2"), targets: [whose("o2")] });
    await putEffect({ name: "Invisibility", source: whose("ann"), targets: [whose("ann")] });
    await table.settle();
    // With advantage (Guiding Bolt, and she's invisible): 3 and 8; then 8 again with only invisibility's; then 1 and 1
    dice(3, 8, 4, 7, 1, 1);
    const out = await rollSpellAttacks(whose("ann"), [whose("o1"), whose("o1"), whose("o2")], 5, "ranged", "Scorching Ray");
    await table.settle();
    expect(out.map((o) => [o.name, o.total, o.ok])).toEqual([["o1", 13, true], ["o1", 12, true], ["o2", 6, false]]);
    // She attacked: she can be seen again; and the bolt's light is used up
    expect(await names()).toEqual(["Shield of Faith"]);
  });

  it("saves for creatures that aren't in the turn order", async () => {
    table.setItems([hero("ann", "p1"), ogre("o1")]);
    dice(10);
    const out = await rollSaves([whose("o1"), whose("ann"), { token: "gone" }], { kind: "save", ability: "wisdom" }, 12, "Hold Person");
    expect(out.map((o) => [o.at, o.name, o.total, o.ok])).toEqual([[0, "o1", 8, false], [1, "ann", 13, true]]);
  });

  it("uses up what's good for one save", async () => {
    await fight(hero("ann", "p1"), ogre("o1"));
    await putEffect({ name: "Mind Sliver", source: whose("ann"), targets: [whose("o1")] });
    expect(await names()).toEqual(["Mind Sliver"]);
    await rollSaves([whose("o1")], { kind: "save", ability: "wisdom" }, 12, "Hold Person");
    expect(await names()).toEqual([]);
  });
});

describe("an effect somebody has, changed from a page", () => {
  const chip = async (token: string) => {
    const state = (await loadCombat())!;
    const item = table.item(token);
    return effectChips(state, await idOf(token), true, readInstance(item)?.fx ?? []).effects;
  };
  const gm = { role: "GM" as const };

  it("the fight's: longer, another choice, for one of them, for all", async () => {
    await fight(hero("ann", "p1"), ogre("o1"), ogre("o2"));
    await putEffect({ name: "Bane", source: whose("ann"), targets: [whose("o1"), whose("o2")], dc: 13 });
    const [bane] = await chip("o1");
    const o1 = { combatant: await idOf("o1"), token: "o1", name: "o1", monster: true };
    await changeShown(bane, o1, gm, { left: 5 });
    expect((await chip("o1"))[0].left).toBe(5);
    await changeShown(bane, o1, gm, { left: null });
    expect((await chip("o1"))[0].left).toBeUndefined();
    await endShown(bane, o1, gm, false);
    expect([(await chip("o1")).length, (await chip("o2")).length]).toEqual([0, 1]);
    await endShown((await chip("o2"))[0], { combatant: await idOf("o2") }, gm);
    expect(await names()).toEqual([]);
  });

  it("a plain condition goes when it's taken off the token", async () => {
    await fight(hero("ann", "p1"), ogre("o1"), ogre("o2"));
    await putEffect({ name: "Blinded", targets: [whose("o1"), whose("o2")] });
    await putEffect({ name: "Hold Person", source: whose("ann"), targets: [whose("o1")] });
    expect((await names()).sort()).toEqual(["Blinded", "Hold Person"]);
    await conditionsOff([{ token: "o1", condition: "blinded" }]);
    const blinded = (await loadCombat())!.effects.find((e) => e.name === "Blinded")!;
    expect(blinded.targets).toEqual([await idOf("o2")]);
    // Paralyzed was taken off by hand: the spell goes on, as somebody meant it to
    await conditionsOff([{ token: "o1", condition: "paralyzed" }, { token: "o2", condition: "blinded" }, { token: "gone", condition: "blinded" }]);
    expect(await names()).toEqual(["Hold Person"]);
  });

  it("a monster's own, and one on a character's sheet", async () => {
    table.setItems([hero("ann", "p1"), ogre("o1")]);
    await putEffect({ name: "Stoneskin", source: whose("ann"), targets: [whose("o1")] });
    await fight(...table.items);
    const [own] = await chip("o1");
    expect(own).toMatchObject({ sheet: true, name: "Stoneskin", from: "ann" });
    const holder = { combatant: await idOf("o1"), token: "o1", monster: true };
    await changeShown(own, holder, gm, { left: 7 });
    expect(readInstance(table.item("o1"))!.fx![0].left).toBe(7);
    await endShown(own, holder, gm);
    expect(readInstance(table.item("o1"))!.fx).toBeUndefined();
    await endShown({ ...own, id: "x1" }, { token: "ann", combatant: await idOf("ann") }, gm);
    expect(readInbox(table.item("ann").metadata).some((n) => n.end?.[0] === "x1")).toBe(true);
    await expect(endShown({ ...own, id: "x1" }, { combatant: "c" }, { role: "PLAYER" })).rejects.toThrow("Its player's sheet keeps this one.");
  });

  it("a slip of the finger can be undone: everything's as it was", async () => {
    await fight(hero("ann", "p1"), ogre("o1"), ogre("o2"));
    await putEffect({ name: "Hold Person", level: 3, dc: 13, source: whose("ann"), targets: [whose("o1"), whose("o2")] });
    await advanceTurn();
    await table.settle();
    const [hold] = await chip("o1");
    const o1 = { combatant: await idOf("o1"), token: "o1", name: "o1", monster: true };
    // Off one of them, and back
    const one = await endShown(hold, o1, gm, false);
    expect([conditions("o1"), conditions("o2")]).toEqual([[], ["paralyzed"]]);
    await one!();
    await table.settle();
    expect([conditions("o1"), conditions("o2"), (await loadCombat())!.effects.length]).toEqual([["paralyzed"], ["paralyzed"], 1]);
    // Off both, and back, with the time and the DC it had, and its caster concentrating
    const { turnsLeft } = (await loadCombat())!.effects[0];
    const all = await endShown(hold, o1, gm);
    expect([await names(), conditions("o2")]).toEqual([[], []]);
    await all!();
    await table.settle();
    expect((await loadCombat())!.effects).toMatchObject([{ name: "Hold Person", dc: 13, level: 3, turnsLeft, concentration: true, source: await idOf("ann") }]);
    expect(conditions("o1")).toEqual(["paralyzed"]);
    // Only once
    await expect(all!()).rejects.toThrow("too long ago");
    // Haste's lethargy goes again when Haste is back
    await putEffect({ name: "Haste", targets: [whose("ann")] });
    const [haste] = (await chip("ann")).filter((c) => c.name === "Haste");
    const ann = { combatant: await idOf("ann"), token: "ann", name: "ann" };
    const undo = await endShown(haste, ann, gm);
    expect((await names()).sort()).toEqual(["Hold Person", "Lethargy"]);
    await undo!();
    expect((await names()).sort()).toEqual(["Haste", "Hold Person"]);
  });

  it("...also one that's taken off several one after the other, by the DM or by whoever it's from", async () => {
    await fight(hero("ann", "p1"), ogre("o1"), ogre("o2"), ogre("o3"));
    await putEffect({ name: "Bane", dc: 13, source: whose("ann"), targets: [whose("o1"), whose("o2"), whose("o3")] });
    const { turnsLeft } = (await loadCombat())!.effects[0];
    const all = [await idOf("o1"), await idOf("o2"), await idOf("o3")];
    const back = async (who: (typeof gm | { role: "PLAYER" }), ...tokens: string[]) => {
      const undo = [];
      for (const t of tokens) undo.push(await endShown((await chip(t))[0], { combatant: await idOf(t), token: t, name: t, monster: true }, who, false));
      const left = (await loadCombat())!.effects.flatMap((e) => e.targets).length;
      for (const u of undo) await u!();
      expect((await loadCombat())!.effects).toMatchObject([{ name: "Bane", turnsLeft, concentration: true, source: await idOf("ann") }]);
      return [left, (await loadCombat())!.effects[0].targets.sort()];
    };
    expect(await back(gm, "o1", "o2", "o3")).toEqual([0, all.sort()]);
    expect(await back(gm, "o3", "o1")).toEqual([1, all]);
    stop = hostAsks();
    const [{ id }] = (await loadCombat())!.effects;
    for (const t of ["o1", "o2"]) await asks(ANN, { op: "end", effect: id, who: whose(t), all: false });
    expect((await loadCombat())!.effects[0].targets).toEqual([await idOf("o3")]);
    for (let i = 0; i < 2; i++) expect(await asks(ANN, { op: "back", effect: id })).toEqual({ ok: true });
    expect((await loadCombat())!.effects[0].targets.sort()).toEqual(all);
    expect(await asks(ANN, { op: "back", effect: id })).toMatchObject({ ok: false });
  });

  it("...on a monster itself, and on a character's sheet", async () => {
    table.setItems([hero("ann", "p1", { fx: [{ id: "x1", name: "Bless", at: 1, left: 9 }] }), ogre("o1")]);
    await putEffect({ name: "Stoneskin", source: whose("ann"), targets: [whose("o1")] });
    await fight(...table.items);
    const [own] = await chip("o1");
    const undo = await endShown(own, { combatant: await idOf("o1"), token: "o1", monster: true }, gm);
    expect(readInstance(table.item("o1"))!.fx).toBeUndefined();
    await undo!();
    expect(readInstance(table.item("o1"))!.fx).toMatchObject([{ id: own.id, name: "Stoneskin" }]);
    const off = await endShown({ ...own, id: "x1" }, { token: "ann", combatant: await idOf("ann") }, gm);
    await off!();
    await table.settle();
    expect(readInbox(table.item("ann").metadata).slice(-2)).toMatchObject([{ end: ["x1"] }, { add: [{ id: "x1", name: "Bless", left: 9 }] }]);
  });

  it("a player who ended one can have it back, and nobody else", async () => {
    stop = hostAsks();
    await fight(hero("ann", "p1"), hero("ben", "p2"), ogre("o1"));
    await asks(ANN, cast("Bless", ["ann", "ben"]));
    await yes();
    const [{ id }] = (await loadCombat())!.effects;
    await asks(BEN, { op: "end", effect: id, who: whose("ben") });
    expect(await asks(ANN, { op: "back", effect: id })).toMatchObject({ ok: false });
    expect(await asks(BEN, { op: "back", effect: id })).toEqual({ ok: true });
    expect((await loadCombat())!.effects[0].targets.sort()).toEqual([await idOf("ann"), await idOf("ben")].sort());
    expect(await asks(BEN, { op: "back", effect: id })).toMatchObject({ ok: false });
  });

  it("a save that worked ends it for the one who made it", async () => {
    await fight(hero("ann", "p1"), ogre("o1"), ogre("o2"));
    await putEffect({ name: "Hold Monster", level: 6, dc: 13, source: whose("ann"), targets: [whose("o1"), whose("o2")] });
    const [hold] = await chip("o1");
    const holder = { combatant: await idOf("o1"), token: "o1", monster: true };
    expect(await savedAgainst(hold, holder, gm, false)).toBe("Hold Monster goes on.");
    expect(await savedAgainst(hold, holder, gm, true)).toBe("o1 is rid of Hold Monster.");
    expect([conditions("o1"), conditions("o2")]).toEqual([[], ["paralyzed"]]);
  });
});

describe("who there is to choose from", () => {
  it("the turn order, the map, and characters without a token; players see what they may", async () => {
    await fight(hero("ann", "p1", { dc: 14, cast: 4, lvl: 5, cls: { cleric: 5 } }), ogre("o1"));
    const items = [...table.items, hero("ben", "p2"), ogre("o2"), { ...ogre("o3"), visible: false } as Item, image("chair", {})];
    const state = (await loadCombat())!;
    const view = (role: "GM" | "PLAYER") => fightView(state, { role, tokens: new Map(items.map((i) => [i.id, i])), conditions: new Map() });
    const members = [{ id: "p2", name: "Ben", color: "", role: "PLAYER" as const, info: { v: 1 as const, updatedAt: 0, characters: [{ id: "ch-ben", name: "ben", updatedAt: 0 }, { id: "ch-zoe", name: "Zoe", updatedAt: 0 }] } }];
    const all = creaturesHere({ items, view: view("GM"), members, role: "GM", me: "gm" });
    expect(all.map((c) => [c.name, c.fighting, c.kind])).toEqual([
      ["ann", true, "character"],
      ["o1", true, "monster"],
      ["ben", false, "character"],
      ["o2", false, "monster"],
      ["o3", false, "monster"],
      ["Zoe", false, "character"],
    ]);
    expect(all[0]).toMatchObject({ whose: { character: "ch-ann", token: "ann" }, caster: { dc: 14, cast: 4, level: 5, prof: 3, classes: { cleric: 5 } } });
    expect(all[1]).toMatchObject({ monsterId: "custom:ogre", hp: 59, ac: 11 });
    const seen = creaturesHere({ items, view: view("PLAYER"), members, role: "PLAYER", me: "p1" });
    expect(seen.map((c) => [c.name, c.mine, c.hp, c.monsterId])).toEqual([
      ["ann", true, 20, undefined],
      ["o1", false, undefined, undefined],
      ["ben", false, undefined, undefined],
      ["o2", false, undefined, undefined],
      ["Zoe", false, undefined, undefined],
    ]);
  });
});

describe("what a caster brings", () => {
  it("from a stat block's words", () => {
    const m = (desc: string, more = {}) => casterOfMonster({ ...OGRE, abilities: { str: 10, dex: 10, con: 10, int: 18, wis: 14, cha: 16 }, cr: 6, traits: [{ name: "Spellcasting", desc }], ...more } as Monster);
    expect(m("The mage is a 9th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks).")).toMatchObject({ dc: 14, cast: 4, level: 9, prof: 3 });
    expect(m("The hag casts one of the following spells, using Charisma as the spellcasting ability (spell save DC 17):")).toMatchObject({ dc: 17, cast: 3, level: 6 });
    expect(m("The druid casts spells, using WIS as the spellcasting ability (spell save DC 12).")).toMatchObject({ dc: 12, cast: 2 });
    expect(casterOfMonster(OGRE).dc).toBeUndefined();
    expect(casterOfMonster(undefined)).toEqual({});
  });

  it("numbers effects ask for, with dice left to roll", async () => {
    const c = casterOfVitals({ dc: 15, cast: 4, lvl: 9, mods: [0, 1, 2, 3, 4, 5], cls: { warlock: 5, cleric: 4 } });
    const n = (name: string, damage?: number) => numFor(findDef(name)!.def, c, damage);
    expect([n("Heroism"), n("Tomb of Levistus"), n("Form of Dread"), n("Touch of Death"), n("Aura of Protection"), n("Defensive Duelist"), n("Rally")]).toEqual(["4", "50", "1d10 + 5", "13", "5", "4", "1d8 + 5"]);
    expect([n("Harm", 31), n("Harm"), n("Divine Fury"), n("Bless")]).toEqual(["31", undefined, undefined, undefined]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(rawFixture()), { status: 200, headers: { "Content-Type": "application/json" } })),
    );
    const store = new CharacterStore("TestCreature12345", { settings: DEFAULT_SETTINGS, account: undefined });
    await store.load({ live: false });
    expect(casterOfSheet(store)).toMatchObject({ dc: 12, level: 5 });
    expect(store.vitals()).toMatchObject({ dc: 12, lvl: 5 });
  });
});

describe("made up by hand", () => {
  it("reads bonuses the way people write them", () => {
    expect(["+2", "−1", "1d4", "-1d4", "2d6 + 1", "", " + 3 "].map(readBonus)).toEqual([{ bonus: 2 }, { bonus: -1 }, { die: 4 }, { die: -4 }, { die: 6, dice: 2, bonus: 1 }, {}, { bonus: 3 }]);
    expect(["two", "1d", "d", "+"].map(readBonus)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("makes of the boxes what the rolls count", () => {
    const { fx, bad } = ownFx({ ...EMPTY_OWN, attack: { adv: "adv", bonus: "1d4" }, save: { adv: "", bonus: "-2" }, damage: { bonus: "2d6 + 1", type: "fire" }, ac: "+1", speed: "half", resist: ["cold"] });
    expect([bad, fx]).toEqual([undefined, { attack: { adv: 1, die: 4 }, save: { bonus: -2 }, damage: { by: [], dice: "2d6", bonus: 1, type: "fire" }, ac: 1, speed: 0.5, resist: ["cold"] }]);
    expect(ownFx({ ...EMPTY_OWN, speed: "−10 ft" }).fx).toEqual({ feet: -10 });
    expect(ownFx({ ...EMPTY_OWN, speed: "0" }).fx).toEqual({ speed: 0 });
    expect(ownFx({ ...EMPTY_OWN, ac: "1d4" }).bad).toMatch(/AC/);
    expect(ownFx({ ...EMPTY_OWN, speed: "fast" }).bad).toMatch(/speed/);
    // The DM gets a player's boxes filled in the same way
    expect(draftOf(fx, ["prone"])).toEqual({ ...EMPTY_OWN, attack: { adv: "adv", bonus: "1d4" }, save: { adv: "", bonus: "−2" }, damage: { bonus: "2d6 +1", type: "fire" }, ac: "+1", speed: "half", resist: ["cold"], conds: ["prone"] });
    for (const some of [fx, {}, { feet: -10 }, { speed: 0 }, { speed: 2, check: { adv: -1, die: -4 } }, { damage: { by: [], dice: "-1d6" } }] as const) expect(ownFx(draftOf(some))).toEqual({ fx: some });
  });

  it("counts on whoever has it", async () => {
    await fight(hero("ann", "p1"), ogre("o1"));
    await putEffect({ name: "Mother's blessing", own: { save: { bonus: 2 }, ac: 1 }, conds: ["poisoned"], rounds: 5, source: whose("ann"), targets: [whose("o1")], conc: true });
    await table.settle();
    const [e] = (await loadCombat())!.effects;
    expect(e).toMatchObject({ name: "Mother's blessing", own: { save: { bonus: 2 }, ac: 1 }, concentration: true, turnsLeft: 5 });
    expect(conditions("o1")).toEqual(["poisoned"]);
    dice(10);
    const [save] = await rollSaves([whose("o1")], { kind: "save", ability: "wisdom" }, undefined, "x");
    expect([save.total, save.ok]).toEqual([10, undefined]);
    expect(ownFrom({ name: "Mother's blessing", own: { ac: 1 }, rounds: null }).left).toBeUndefined();
  });
});

describe("damage typed into the turn order", () => {
  it("takes a kind of damage, however short", () => {
    expect(["7", "-7", "7 fire", "7 fi", "12 slashing magic", "3 cold magical", "+5", "−4 necro"].map(parseHpInput)).toEqual([
      { amount: 7, kind: "damage" },
      { amount: 7, kind: "damage" },
      { amount: 7, kind: "damage", type: "fire" },
      { amount: 7, kind: "damage", type: "fire" },
      { amount: 12, kind: "damage", type: "slashing", magical: true },
      { amount: 3, kind: "damage", type: "cold", magical: true },
      { amount: 5, kind: "healing" },
      { amount: 4, kind: "damage", type: "necrotic" },
    ]);
    // "f" is fire or force; and nobody is healed of a kind
    expect(["7 f", "7 funny", "+5 fire", "0", "x", "7 fire cold"].map(parseHpInput)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });
});
