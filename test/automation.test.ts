// @vitest-environment jsdom
/**
 * What the DM's browser does by itself in a fight, with its background work
 * running as it does in a room: blows on trolls and zombies, concentration,
 * auras by the distance on the map, reactions, players ending their turns,
 * characters at 0 hit points, and what a fight was worth.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { type FakePlayer, table } from "./fakeOwlbear";
import { runWhileGm } from "../src/dm/background";
import { loadCalls, confirmCall, openCall, rollCall, undoCall } from "../src/dm/callStore";
import { addTokens, advanceTurn, backTurn, beginCombat, changeHp, changeHpOf, endCombat, endEffect, loadCombat, placeInOrder, removeDown, restoreCombat, setReaction } from "../src/dm/fightStore";
import { MONSTER_KEY, readInstance } from "../src/dm/instances";
import { updateInstance } from "../src/dm/instanceStore";
import type { Monster } from "../src/dm/monster";
import { putEffect } from "../src/dm/placing";
import { groupsOf, loadSpoils, shareOf } from "../src/dm/spoils";
import { dmSet } from "../src/dm/store";
import { type Answer, type AskWhat, THE_GM } from "../src/obr/ask";
import { ASK_CHANNEL, BUBBLES_KEY, LINK_KEY, VITALS_KEY } from "../src/obr/ids";
import { readBubbleStats } from "../src/obr/bubbles";
import { readInbox } from "../src/obr/inbox";
import { mergeIntoLog } from "../src/obr/rollLog";
import { applyToTokens } from "../src/obr/tokens";

const base = { size: "Medium", type: "monstrosity", cr: 1, ac: 10, speed: { walk: 30 }, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, actions: [] };
const monster = (id: string, hp: number, more: Record<string, unknown> = {}) => ({ ...base, id: `custom:${id}`, name: id.charAt(0).toUpperCase() + id.slice(1), hp, ...more }) as unknown as Monster;
const TROLL = monster("troll", 84, { cr: 5, traits: [{ name: "Regeneration", desc: "The troll regains 10 hit points at the start of its turn. If the troll takes acid or fire damage, this trait doesn't function at the start of the troll's next turn. The troll dies only if it starts its turn with 0 hit points and doesn't regenerate." }] });
const ZOMBIE = monster("zombie", 22, { cr: 0.25, traits: [{ name: "Undead Fortitude", desc: "If damage reduces the zombie to 0 hit points, it must make a Constitution saving throw with a DC of 5 + the damage taken, unless the damage is radiant or from a critical hit. On a success, the zombie drops to 1 hit point instead." }] });
const BOAR = monster("boar", 11, { traits: [{ name: "Relentless (Recharges after a Short or Long Rest)", desc: "If the boar takes 7 damage or less that would reduce it to 0 hit points, it is reduced to 1 hit point instead." }] });
const PRIEST = monster("priest", 60);
const GHAST = monster("ghast", 36, { traits: [{ name: "Stench", desc: "Any creature that starts its turn within 5 feet of the ghast must succeed on a DC 10 Constitution saving throw or be poisoned until the start of its next turn. On a successful saving throw, the creature is immune to the ghast's Stench for 24 hours." }] });
const BALOR = monster("balor", 262, { traits: [{ name: "Fire Aura", desc: "At the start of each of the balor's turns, each creature within 5 feet of it takes 10 (3d6) fire damage, and flammable objects in the aura that aren't being worn or carried ignite." }] });
const HAG = monster("hag", 52, { traits: [{ name: "Horrific Appearance", desc: "Any humanoid that starts its turn within 30 feet of the hag and can see the hag's true form must make a DC 11 Wisdom saving throw. On a failed save, the creature is frightened for 1 minute." }] });
const ICE = monster("icetroll", 95, { traits: [{ name: "Regeneration", desc: "The ice troll regains 10 hit points at the start of its turn if it is in snowy terrain." }] });

/** At a square of the map (100 pixels each). */
const image = (id: string, metadata: Record<string, unknown>, x = 0, y = 0) =>
  ({ id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: x * 100, y: y * 100 }, scale: { x: 1, y: 1 }, grid: { dpi: 100, offset: { x: 0, y: 0 } }, image: { url: `https://x/${id}.png`, width: 100, height: 100, mime: "image/png" } }) as unknown as Item;
const foe = (id: string, m: Monster, hp = m.hp, x = 0, y = 0) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m: m.id, mn: m.name, n: id, c: 0 }, [BUBBLES_KEY]: { health: hp, "max health": m.hp, "temporary health": 0, "armor class": 10, hide: true } }, x, y);
const hero = (id: string, owner: string, x = 0, y = 0, hp = 20) =>
  image(id, { [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: owner }, [VITALS_KEY]: { hp, maxHp: 24, tempHp: 0, ac: 15, saves: [0, 2, 1, 0, 3, 5], updatedAt: 1 }, [BUBBLES_KEY]: { health: hp, "max health": 24, "temporary health": 0, "armor class": 15 } }, x, y);
const ANN: FakePlayer = { id: "p1", name: "Ann's player", color: "#0f0", role: "PLAYER", connectionId: "conn-1", metadata: {} };
const BEN: FakePlayer = { ...ANN, id: "p2", name: "Ben", connectionId: "conn-2" };

const idOf = async (token: string) => (await loadCombat())!.combatants.find((c) => c.tokenId === token)!.id;
const hp = (id: string) => readBubbleStats(table.item(id).metadata).hp;
const inst = (id: string) => readInstance(table.item(id))!;
/** The DM's background work goes by what it sees, a moment later. */
const wait = () => table.settle(450);
const upNow = async () => {
  const s = (await loadCombat())!;
  return s.combatants.find((c) => c.id === s.turn)?.name;
};
const lines = async () => (await loadCalls()).flatMap((c) => c.done?.lines ?? []);

/** In this order, and going. */
async function fight(...items: Item[]) {
  table.setItems(items);
  await wait();
  await addTokens(items.map((i) => i.id));
  for (const [k, i] of items.entries()) await placeInOrder(await idOf(i.id), k);
  await beginCombat();
  await wait();
}
/** Everybody's turn, until it's this one's. */
async function until(token: string) {
  for (let i = 0; i < 12; i++) {
    await advanceTurn();
    await wait();
    if ((await upNow()) === token) return;
  }
  throw new Error(`${token}'s turn never came`);
}
const dice = (...values: number[]) => {
  let i = 0;
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((buffer) => {
    if (buffer instanceof Uint32Array) buffer.fill(values[Math.min(i++, values.length - 1)] - 1);
    return buffer;
  });
};
async function asks(who: FakePlayer, what: AskWhat): Promise<Answer | undefined> {
  const id = `${who.id}-${Math.random()}`;
  table.say(ASK_CHANNEL, { type: "ask", id, to: THE_GM, from: who.id, what }, who);
  for (let i = 0; i < 300; i++) {
    await table.settle();
    const answer = table.sent.find((s) => s.channel === ASK_CHANNEL && s.data.type === "answer" && s.data.id === id);
    if (answer) return answer.data.answer as Answer;
  }
  return undefined;
}
const set = (more: Record<string, unknown>) => dmSet("settings", { rollVisibility: "self", mapStats: "off", ...more });

let dm: ReturnType<typeof runWhileGm>;
beforeEach(async () => {
  table.reset();
  localStorage.clear();
  await dmSet("custom-monsters", [TROLL, ZOMBIE, BOAR, PRIEST, GHAST, BALOR, HAG, ICE]);
  await set({});
  for (const k of ["calls", "aura-safe", "spoils", "spoils-taken"]) await dmSet(k, undefined);
  table.others = [ANN, BEN];
  dm = runWhileGm();
  dm.role("GM");
  await table.settle();
});
afterEach(() => {
  dm.role("PLAYER");
  vi.restoreAllMocks();
});

describe("a troll", () => {
  it("heals as its turn starts, once, and the DM can take that back", async () => {
    await fight(hero("ann", "p1", 9, 9), foe("troll", TROLL, 50));
    expect(hp("troll")).toBe(50);
    await until("troll");
    expect(hp("troll")).toBe(60);
    expect(await lines()).toEqual(["troll regains 10 hit points: 60/84."]);
    // Going back a turn, and on again: it had its turn's worth
    await backTurn();
    await advanceTurn();
    await wait();
    expect(hp("troll")).toBe(60);
    await undoCall((await loadCalls())[0].id);
    await wait();
    expect(hp("troll")).toBe(50);
    expect(await loadCalls()).toEqual([]);
  });

  it("doesn't after fire, and does again a round later", async () => {
    await fight(hero("ann", "p1", 9, 9), foe("troll", TROLL, 50));
    await changeHp(await idOf("troll"), 5, "damage", { type: "fire" });
    await until("troll");
    expect(hp("troll")).toBe(45);
    expect(await lines()).toEqual(["troll doesn't regenerate this turn: it took fire damage."]);
    await until("troll");
    expect(hp("troll")).toBe(55);
  });

  it("that burned before the fight still heals on its first turn", async () => {
    table.setItems([hero("ann", "p1", 9, 9), foe("troll", TROLL, 50)]);
    await applyToTokens(["troll"], 5, "damage", "fire");
    expect(inst("troll").took).toEqual(["fire"]);
    await fight(...table.items);
    await until("troll");
    expect(hp("troll")).toBe(55);
  });

  it("gets up from 0 hit points, unless fire finds it there", async () => {
    await fight(hero("ann", "p1", 9, 9), foe("troll", TROLL, 20));
    await changeHp(await idOf("troll"), 30, "damage", { type: "slashing" });
    await wait();
    expect([hp("troll"), inst("troll").rises]).toEqual([0, true]);
    // It isn't passed over
    await until("troll");
    expect([hp("troll"), inst("troll").rises]).toEqual([10, undefined]);
    expect((await lines()).pop()).toBe("troll regains 10 hit points and gets up again: 10/84.");
    await until("ann");
    await changeHp(await idOf("troll"), 30, "damage", { type: "slashing" });
    await wait();
    const r = await changeHp(await idOf("troll"), 3, "damage", { type: "fire" });
    expect(r?.result?.note).toBe("it won't get up again");
    expect(inst("troll").rises).toBeUndefined();
    await advanceTurn();
    await wait();
    expect([await upNow(), hp("troll")]).toEqual(["ann", 0]);
  });

  it("of the snow asks the DM whether there is any", async () => {
    await fight(hero("ann", "p1", 9, 9), foe("ice", ICE, 50));
    await until("ice");
    const [call] = await loadCalls();
    expect([call.maybe, hp("ice")]).toEqual(["Only while it is in snowy terrain.", 50]);
    await confirmCall(call.id);
    await wait();
    expect(hp("ice")).toBe(60);
  });

  it("stays as it is with that switched off", async () => {
    await set({ monsterTraits: false });
    await fight(hero("ann", "p1", 9, 9), foe("troll", TROLL, 50));
    await until("troll");
    expect(hp("troll")).toBe(50);
    await changeHp(await idOf("troll"), 60, "damage", { type: "slashing" });
    await wait();
    expect(inst("troll").rises).toBeUndefined();
  });
});

describe("a zombie", () => {
  beforeEach(() => fight(hero("ann", "p1", 9, 9), foe("zombie", ZOMBIE)));

  it("saves to stay up, against 5 and the damage of the whole blow", async () => {
    await changeHpOf([
      { id: await idOf("zombie"), amount: 20, kind: "damage", harm: { type: "slashing" } },
      { id: await idOf("zombie"), amount: 5, kind: "damage", harm: { type: "fire" } },
    ]);
    await wait();
    const [call] = await loadCalls();
    expect([call.title, call.dc, call.then, call.asked?.ability]).toEqual(["Undead Fortitude", 30, "fortitude", "constitution"]);
    expect(hp("zombie")).toBe(0);
    await dmSet("calls", [{ ...call, dc: 12 }]);
    dice(15);
    await rollCall(call.id);
    await wait();
    expect(hp("zombie")).toBe(1);
    expect(await lines()).toEqual(["zombie is still up, with 1 hit point."]);
    // Taken back: it isn't hit once more by that
    await undoCall(call.id);
    await wait();
    expect([hp("zombie"), await loadCalls()]).toEqual([0, []]);
  });

  it("doesn't against a critical hit or radiant damage", async () => {
    await changeHp(await idOf("zombie"), 25, "damage", { type: "slashing", crit: true });
    await wait();
    expect([hp("zombie"), await loadCalls()]).toEqual([0, []]);
    await changeHp(await idOf("zombie"), 22, "healing");
    await changeHp(await idOf("zombie"), 25, "damage", { type: "radiant" });
    await wait();
    expect([hp("zombie"), await loadCalls()]).toEqual([0, []]);
  });

  it("isn't asked any more once the blow is taken back", async () => {
    await changeHp(await idOf("zombie"), 25, "damage", { type: "slashing" });
    await wait();
    expect(await loadCalls()).toHaveLength(1);
    await changeHp(await idOf("zombie"), 22, "healing");
    await wait();
    expect(await loadCalls()).toEqual([]);
  });
});

it("a boar stays up once, for a small blow", async () => {
  await fight(hero("ann", "p1", 9, 9), foe("boar", BOAR, 5));
  await changeHp(await idOf("boar"), 7, "damage", { type: "piercing" });
  await wait();
  expect([hp("boar"), inst("boar").spent]).toEqual([1, { Relentless: 1 }]);
  expect(await lines()).toEqual(["boar has 1 hit point instead of 0 (Relentless)."]);
  await changeHp(await idOf("boar"), 7, "damage", { type: "piercing" });
  await wait();
  expect(hp("boar")).toBe(0);
});

describe("a monster that concentrates", () => {
  beforeEach(async () => {
    await fight(hero("ann", "p1", 9, 9), foe("priest", PRIEST));
    await updateInstance("priest", (m) => void (m.concentration = "Hold Person"));
    await wait();
  });

  it("saves when it's hurt, and lets go when it fails", async () => {
    await changeHp(await idOf("priest"), 26, "damage", { type: "slashing" });
    await wait();
    const [call] = await loadCalls();
    expect([call.title, call.dc, call.then]).toEqual(["Hold Person", 13, "concentration"]);
    dice(5);
    await rollCall(call.id);
    await wait();
    expect(inst("priest").concentration).toBeUndefined();
    expect(await lines()).toEqual(["priest stops concentrating."]);
  });

  it("needn't once that damage is taken back", async () => {
    const blow = await openCall({ title: "Sword", harm: { dealt: [{ full: [{ amount: 9, type: "slashing" }] }] }, targets: [{ token: "priest", name: "priest" }] });
    await wait();
    expect((await loadCalls()).map((c) => [c.title, !!c.done])).toEqual([
      ["Sword", true],
      ["Hold Person", false],
    ]);
    await undoCall(blow.id);
    await wait();
    expect((await loadCalls()).map((c) => c.title)).toEqual(["Sword"]);
    expect([hp("priest"), inst("priest").concentration]).toEqual([60, "Hold Person"]);
  });

  it("still has to once it's healed: it was hurt all the same", async () => {
    await changeHp(await idOf("priest"), 9, "damage", { type: "slashing" });
    await wait();
    await changeHp(await idOf("priest"), 9, "healing");
    await wait();
    expect((await loadCalls()).map((c) => [c.title, !!c.done])).toEqual([["Hold Person", false]]);
  });

  it("isn't asked with that switched off", async () => {
    await set({ monsterConcentration: false });
    await changeHp(await idOf("priest"), 26, "damage", { type: "slashing" });
    await wait();
    expect(await loadCalls()).toEqual([]);
  });
});

describe("being hurt in the turn order", () => {
  it("wakes a monster that sleeps, and ends what lasts until then", async () => {
    await fight(hero("ann", "p1", 9, 9), foe("priest", PRIEST));
    await putEffect({ name: "Sleep", targets: [{ token: "priest", name: "priest" }] });
    await wait();
    expect((await loadCombat())!.effects.map((e) => e.name)).toEqual(["Sleep"]);
    await changeHp(await idOf("priest"), 3, "damage");
    await wait();
    expect((await loadCombat())!.effects).toEqual([]);
  });

  it("isn't what losing an effect's temporary hit points is", async () => {
    await fight(hero("ann", "p1", 9, 9), foe("priest", PRIEST));
    await updateInstance("priest", (m) => void (m.concentration = "Hold Person"));
    await putEffect({ name: "False Life", temp: 7, targets: [{ token: "priest", name: "priest" }] });
    await wait();
    expect(inst("priest").tempHp).toBe(7);
    const [e] = (await loadCombat())!.effects;
    await endEffect(e.id);
    await wait();
    expect([inst("priest").tempHp, hp("priest"), await loadCalls()]).toEqual([0, 60, []]);
  });
});

describe("auras", () => {
  it("a ghast's stench is for whoever starts next to it, until they've saved once", async () => {
    await fight(foe("ghast", GHAST, 36, 0, 0), hero("ann", "p1", 1, 1), hero("ben", "p2", 3, 0));
    expect(await loadCalls()).toEqual([]);
    await until("ann");
    const [call] = await loadCalls();
    expect([call.title, call.dc, call.near, call.who.map((w) => [w.whose.name, w.player?.id])]).toEqual(["Stench", 10, 5, [["ann", "p1"]]]);
    await asks(ANN, { op: "rolled", call: call.id, character: "ch-ann", total: 4 });
    await wait();
    expect((await loadCombat())!.effects.map((e) => [e.conditions, e.targets.length])).toEqual([[["poisoned"], 1]]);
    // Ben is 15 feet away
    await until("ben");
    expect(await loadCalls()).toHaveLength(1);
    await until("ann");
    const again = (await loadCalls()).find((c) => !c.done)!;
    await asks(ANN, { op: "rolled", call: again.id, character: "ch-ann", total: 19 });
    await wait();
    await until("ann");
    expect((await loadCalls()).filter((c) => !c.done)).toEqual([]);
  }, 20_000);

  it("a hidden monster's, and one that has to be seen, ask the DM first", async () => {
    const hidden = { ...foe("ghast", GHAST, 36, 0, 0), visible: false } as Item;
    await fight(hidden, foe("hag", HAG, 52, 5, 0), hero("ann", "p1", 1, 0));
    await until("ann");
    const calls = await loadCalls();
    expect(calls.map((c) => [c.title, c.maybe])).toEqual([
      ["Stench", "ghast is still hidden: asking for the roll tells the players it's there."],
      ["Horrific Appearance", "Only if they can see it."],
    ]);
    // Nobody is asked before that
    expect(table.metadata["com.dicecloud-sheets/calls"]).toBeUndefined();
    await confirmCall(calls[1].id);
    await wait();
    expect(JSON.stringify(table.metadata)).toContain("Horrific Appearance");
    expect(JSON.stringify(table.metadata)).not.toContain("Stench");
  });

  it("a balor's fire burns everyone near it as its turn starts", async () => {
    dice(2);
    await fight(hero("ann", "p1", 1, 0), hero("ben", "p2", 0, 2), foe("balor", BALOR, 262, 0, 0));
    await until("balor");
    expect([hp("ann"), hp("ben")]).toEqual([14, 20]);
    expect(await lines()).toEqual(["ann: 6 damage."]);
  });

  it("aren't pointed out when they're switched off, or on a map of miles", async () => {
    await set({ auras: false });
    await fight(foe("ghast", GHAST, 36, 0, 0), hero("ann", "p1", 1, 0));
    await until("ann");
    expect(await loadCalls()).toEqual([]);
    await set({});
    table.scale = { raw: "5mi", parsed: { multiplier: 5, unit: "mi", digits: 0 } };
    await until("ann");
    expect(await loadCalls()).toEqual([]);
  });
});

describe("what players do in the turn order", () => {
  beforeEach(() => fight(hero("ann", "p1"), hero("ben", "p2"), foe("priest", PRIEST)));

  it("they end their own turn, and nobody else's", async () => {
    expect(await asks(BEN, { op: "endturn", who: { combatant: await idOf("ann") } })).toMatchObject({ ok: false });
    expect(await asks(BEN, { op: "endturn", who: { combatant: await idOf("ben") } })).toEqual({ ok: false, text: "It isn't their turn any more." });
    expect(await asks(ANN, { op: "endturn", who: { combatant: await idOf("ann") } })).toEqual({ ok: true });
    expect(await upNow()).toBe("ben");
    expect(table.notices.pop()).toContain("ann's turn is over: ben is up.");
    await set({ endTurn: false });
    expect(await asks(BEN, { op: "endturn", who: { combatant: await idOf("ben") } })).toEqual({ ok: false, text: "The GM goes on with the turns here." });
    expect(await upNow()).toBe("ben");
  });

  it("they mark their reaction, and it's back on their next turn", async () => {
    const reacted = async (token: string) => (await loadCombat())!.combatants.find((c) => c.tokenId === token)!.reacted;
    expect(await asks(BEN, { op: "reaction", who: { combatant: await idOf("ann") }, used: true })).toMatchObject({ ok: false });
    expect(await asks(BEN, { op: "reaction", who: { character: "ch-ben" }, used: true })).toEqual({ ok: true });
    await setReaction({ token: "priest" }, true);
    expect([await reacted("ann"), await reacted("ben"), await reacted("priest")]).toEqual([undefined, true, true]);
    await advanceTurn();
    expect([await reacted("ben"), await reacted("priest")]).toEqual([undefined, true]);
    await advanceTurn();
    expect(await reacted("priest")).toBeUndefined();
  });
});

describe("a character with no hit points left", () => {
  it("is told of one failed death save for a blow, two for a critical hit, and taken back with it", async () => {
    await fight(hero("ann", "p1", 0, 0, 0), foe("priest", PRIEST));
    const struck = () => readInbox(table.item("ann").metadata).flatMap((n) => n.struck ?? []);
    const both = await changeHpOf([
      { id: await idOf("ann"), amount: 3, kind: "damage", harm: { type: "slashing" } },
      { id: await idOf("ann"), amount: 2, kind: "damage", harm: { type: "fire" } },
    ]);
    expect([...both.values()].map((r) => !(r instanceof Error) && r.note)).toEqual(["a failed death save"]);
    expect(struck()).toEqual([{ n: 5 }]);
    const call = await openCall({ title: "Claw", attack: { how: "melee" }, harm: { by: "attack", dealt: [{ toHit: 20, crit: true, full: [{ amount: 6, type: "slashing" }] }] }, targets: [{ token: "ann", name: "ann" }] });
    expect(call.done?.lines).toEqual(["ann: nothing (two failed death saves)."]);
    expect(struck()).toEqual([{ n: 5 }, { n: 6, crit: true }]);
    await undoCall(call.id);
    expect(struck().pop()).toEqual({ n: 0, back: 2 });
    // As much as its maximum at once
    const r = await changeHp(await idOf("ann"), 24, "damage");
    expect(r?.result?.note).toBe("as much damage as its maximum: killed outright");
  });

  it("is told which blow is taken back, as something may have ended with it", async () => {
    await fight(hero("ann", "p1", 0, 0, 10), foe("priest", PRIEST));
    const took = async (dealt: { amount: number; type?: string; heal?: boolean }) => {
      const call = await openCall({ title: "Claw", attack: { how: "melee" }, harm: { by: "attack", dealt: [{ toHit: 20, full: [dealt] }] }, targets: [{ token: "ann", name: "ann" }] });
      expect(call.done?.hp).toHaveLength(1);
      await undoCall(call.id);
      return readInbox(table.item("ann").metadata).map((n) => n.blow);
    };
    expect(await took({ amount: 12, type: "slashing" })).toEqual([{ hp: 0, temp: 0 }]);
    // (Healing isn't one)
    expect(await took({ amount: 5, heal: true })).toEqual([{ hp: 0, temp: 0 }]);
  });

  it("outside a fight too, and not with that switched off", async () => {
    table.setItems([hero("ann", "p1", 0, 0, 0)]);
    await wait();
    const [a] = await applyToTokens(["ann"], 4, "damage", "fire");
    expect([a.note, a.struck]).toEqual(["a failed death save", 1]);
    await dmSet("settings", { dropAt0: false });
    const { publishRules } = await import("../src/dm/tableRules");
    await publishRules();
    const [b] = await applyToTokens(["ann"], 4, "damage", "fire");
    expect(b.note).toBeUndefined();
  });
});

describe("a Stealth check", () => {
  const rolled = (title: string, total: number, character: { id: string; name: string }) => mergeIntoLog("room", [{ v: 1, id: `c${Math.random()}`, time: Date.now(), title, character, player: { id: "p1", name: "Ann" }, visibility: "public", entries: [{ kind: "check", total }] }]);

  it("is compared with the passive Perception of whoever could notice", async () => {
    table.setItems([hero("ann", "p1", 0, 0), foe("priest", PRIEST, 60, 3, 0), foe("ghast", GHAST, 36, 4, 0), foe("down", TROLL, 0, 1, 0), foe("far", TROLL, 84, 60, 0)]);
    await wait();
    // Ann rolls 9 against a passive Perception of 10
    rolled("Stealth check", 9, { id: "ch-ann", name: "Ann" });
    await wait();
    expect((await loadCalls()).map((c) => c.done?.lines)).toEqual([["Ann hides with 9. Notices: priest (10) and ghast (10)."]]);
    rolled("Stealth check", 15, { id: "ch-ann", name: "Ann" });
    rolled("Perception check", 15, { id: "ch-ann", name: "Ann" });
    await wait();
    expect((await loadCalls()).map((c) => c.done?.lines).slice(1)).toEqual([["Ann hides with 15. Nobody notices. Passive Perception: priest (10) and ghast (10)."]]);
    await set({ stealth: false });
    rolled("Stealth check", 3, { id: "ch-ann", name: "Ann" });
    await wait();
    expect(await loadCalls()).toHaveLength(2);
  });

  it("of a monster goes against the characters, asleep ones aside", async () => {
    table.setItems([hero("ann", "p1", 0, 0), hero("ben", "p2", 1, 0), foe("priest", PRIEST, 60, 3, 0)]);
    table.edit("ann", (i) => void ((i.metadata[VITALS_KEY] as Record<string, unknown>).passive = [14, 10, 10]));
    table.edit("ben", (i) => void Object.assign(i.metadata, { [VITALS_KEY]: { ...(i.metadata[VITALS_KEY] as object), passive: [18, 10, 10] }, "com.dicecloud-sheets/conditions": ["unconscious"] }));
    await wait();
    rolled("Stealth check", 12, { id: "monster:priest", name: "priest" });
    await wait();
    expect((await loadCalls()).map((c) => c.done?.lines)).toEqual([["priest hides with 12. Notices: ann (14)."]]);
  });
});

describe("what a fight was worth", () => {
  it("counts what went down, also what left the order or the map, and not what fled", async () => {
    await fight(hero("ann", "p1"), hero("ben", "p2"), foe("z1", ZOMBIE), foe("z2", ZOMBIE), foe("t1", TROLL), foe("p", PRIEST), foe("b", BOAR));
    await set({ monsterTraits: false });
    for (const t of ["z1", "z2", "p"]) await changeHp(await idOf(t), 100, "damage");
    await wait();
    await removeDown();
    // The boar's token is taken off the map
    await (table.obr.scene.items as { deleteItems: (ids: string[]) => Promise<void> }).deleteItems(["b"]);
    await wait();
    const before = await endCombat();
    const s = (await loadSpoils())!;
    expect(s.characters).toEqual(["ann", "ben"]);
    expect(groupsOf(s.monsters).map((g) => [g.kind, g.ids.length, g.xp, g.down])).toEqual([
      ["Priest", 1, 200, 1],
      ["Boar", 1, 200, 1],
      ["Zombie", 2, 50, 2],
      ["Troll", 1, 1800, 0],
    ]);
    expect(shareOf(500, 2)).toBe(250);
    // It wasn't over after all
    await restoreCombat(before!);
    expect(await loadSpoils()).toBeUndefined();
  });

  it("says nothing when nobody went down, or it's switched off", async () => {
    await fight(hero("ann", "p1"), foe("z1", ZOMBIE));
    await endCombat();
    expect(await loadSpoils()).toBeUndefined();
    await set({ xp: false });
    await fight(hero("ann", "p1"), foe("z1", ZOMBIE, 0));
    await endCombat();
    expect(await loadSpoils()).toBeUndefined();
  });
});
