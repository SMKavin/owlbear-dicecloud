// @vitest-environment jsdom
/**
 * Rolls that wait for somebody: who rolls what, what players' browsers are
 * told, and what follows once everyone has rolled.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { type FakePlayer, table } from "./fakeOwlbear";
import { hostAsks } from "../src/dm/askHost";
import { type Call, askWords, avoided, dealtWords, groupResult, isDecided, judged, leavesNothing, onSpared, openCallOf, outcomeText, partsOf, scaledHit, sparedHarm, toRoll } from "../src/dm/calls";
import { type NewCall, answerCall, decide, dropCall, letFail, loadCalls, openCall, publishCalls, resist, rollAttacksOf, rollCall, settleCall, undoCall } from "../src/dm/callStore";
import { conditionsByToken } from "../src/dm/conditions";
import { addTokens, advanceTurn, beginCombat, loadCombat, placeInOrder, rollByItself } from "../src/dm/fightStore";
import { MONSTER_KEY, readInstance } from "../src/dm/instances";
import type { Monster } from "../src/dm/monster";
import { putEffect } from "../src/dm/placing";
import { dmSet } from "../src/dm/store";
import { publishRules } from "../src/dm/tableRules";
import { type Answer, type AskWhat, type Cast, THE_GM } from "../src/obr/ask";
import { readBubbleStats } from "../src/obr/bubbles";
import { readInbox } from "../src/obr/inbox";
import { ASK_CHANNEL, BUBBLES_KEY, LINK_KEY, PARTY_KEY, VITALS_KEY } from "../src/obr/ids";
import { dueRolls, dueWords } from "../src/obr/myRolls";
import { SKILL_NAMES } from "../src/sheet/numbers";
import { TABLE_KEY, USUAL_RULES, readOpenCalls, readRules } from "../src/obr/openCalls";
import { findDef } from "../src/rules";

const ability = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
const OGRE = { id: "custom:ogre", name: "Ogre", size: "Large", type: "giant", cr: 2, ac: 11, hp: 59, speed: { walk: 40 }, abilities: { ...ability, dex: 8, con: 16, wis: 7 }, actions: [] } as unknown as Monster;
const FIEND = { ...OGRE, id: "custom:fiend", name: "Fiend", traits: [{ name: "Magic Resistance", desc: "The fiend has advantage on saving throws against spells and other magical effects." }, { name: "Legendary Resistance (3/Day)", desc: "If the fiend fails a saving throw, it can choose to succeed instead." }], legendaryResistance: 3 } as unknown as Monster;

const image = (id: string, metadata: Record<string, unknown>) => ({ id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: 0, y: 0 }, image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" } }) as unknown as Item;
const monster = (id: string, m = "custom:ogre", hp = 59) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m, mn: "Ogre", n: id, c: 0 }, [BUBBLES_KEY]: { health: hp, "max health": 59, "temporary health": 0, "armor class": 11, hide: true } });
const hero = (id: string, owner: string, vitals: Record<string, unknown> = {}) =>
  image(id, {
    [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: owner },
    [VITALS_KEY]: { hp: 20, maxHp: 24, tempHp: 0, ac: 15, saves: [0, 2, 1, 0, 3, 5], mods: [0, 2, 1, 0, 3, 5], updatedAt: 1, ...vitals },
    [BUBBLES_KEY]: { health: 20, "max health": 24, "temporary health": 0, "armor class": 15 },
  });
const has = (...characters: string[]) => ({ [PARTY_KEY]: { v: 1, updatedAt: 1, characters: characters.map((c) => ({ id: `ch-${c}`, name: c, updatedAt: 1 })) } });
const ANN: FakePlayer = { id: "p1", name: "Ann's player", color: "#0f0", role: "PLAYER", connectionId: "conn-1", metadata: has("ann") };
const BEN: FakePlayer = { id: "p2", name: "Ben", color: "#00f", role: "PLAYER", connectionId: "conn-2", metadata: has("ben") };

const whose = (token: string, more = {}) => ({ token, name: token, ...more });
const hp = (id: string) => readBubbleStats(table.item(id).metadata).hp;
const conditions = (id: string) => conditionsByToken(table.items).get(id) ?? [];
/** Effects kept on it itself, outside a fight: on a monster, or on their way to a character's sheet. */
const kept = (id: string) => (readInstance(table.item(id)) ? (readInstance(table.item(id))!.fx ?? []) : readInbox(table.item(id).metadata).flatMap((n) => n.add ?? [])).map((e) => e.name);
const set = (s: Record<string, unknown>) => dmSet("settings", { rollVisibility: "self", ...s });
const open = () => readOpenCalls(table.metadata);
const waiting = async () => (await loadCalls()).filter((c) => !c.done);
const dice = (...values: number[]) => {
  let i = 0;
  vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation((buffer) => {
    if (buffer instanceof Uint32Array) buffer.fill(values[Math.min(i++, values.length - 1)] - 1);
    return buffer;
  });
};
async function fight(...items: Item[]) {
  table.setItems(items);
  await addTokens(items.map((i) => i.id));
  for (const [k, i] of items.entries()) await placeInOrder((await loadCombat())!.combatants.find((c) => c.tokenId === i.id)!.id, k);
  await beginCombat();
  await table.settle();
}
let stop: (() => void) | undefined;
async function asks(who: FakePlayer, what: AskWhat): Promise<Answer> {
  const id = `${who.id}-${Math.random()}`;
  table.say(ASK_CHANNEL, { type: "ask", id, to: THE_GM, from: who.id, what }, who);
  for (let i = 0; i < 300; i++) {
    await table.settle();
    const answer = table.sent.find((s) => s.channel === ASK_CHANNEL && s.data.type === "answer" && s.data.id === id);
    if (answer) return answer.data.answer as Answer;
  }
  throw new Error("Nobody answered");
}
const cast = (name: string, targets: string[], more: Partial<Cast> = {}): AskWhat => ({ op: "cast", cast: { name, source: whose("ann"), targets: targets.map((t) => whose(t)), fresh: true, ...more } });
const told = () => table.sent.filter((x) => x.data?.what?.op === "told").map((x) => [x.data.to, x.data.what.text]);

beforeEach(async () => {
  table.reset();
  localStorage.clear();
  await dmSet("custom-monsters", [OGRE, FIEND]);
  await set({});
  await dmSet("calls", []);
  table.others = [ANN, BEN];
  stop = hostAsks();
});
afterEach(() => {
  stop?.();
  vi.restoreAllMocks();
});

describe("who rolls a save", () => {
  beforeEach(() => table.setItems([hero("ann", "p1"), hero("ben", "p2"), monster("o1"), monster("o2")]));

  it("the usual way: the DM for monsters, each player for their own character, and nobody by themselves", async () => {
    const answer = await asks(ANN, cast("Hold Person", ["o1", "ben"], { dc: 13 }));
    expect(answer).toMatchObject({ ok: true, waits: true, text: "The GM rolls the save for o1. ben rolls the save." });
    const [call] = await loadCalls();
    expect(call.who.map((w) => [w.whose.name, w.player?.name, w.total])).toEqual([["o1", undefined, undefined], ["ben", "Ben", undefined]]);
    // Ben's browser learns what to roll, and nothing about the ogre
    expect(open()).toEqual([{ id: call.id, at: call.at, title: "Hold Person", from: "ann", asked: { kind: "save", ability: "wisdom" }, dc: 13, who: [{ p: "p2", c: "ch-ben", n: "ben" }] }]);
    // Ann can't roll for anybody, nor Ben for the ogre
    expect(await asks(ANN, { op: "rollfor", call: call.id })).toMatchObject({ ok: false });
    expect(await asks(ANN, { op: "rolled", call: call.id, character: "ch-ben", total: 2 })).toMatchObject({ ok: false });
    dice(1);
    // "Roll the saves": the DM's own part only
    expect((await rollCall(call.id)).map((w) => w.whose.name)).toEqual(["o1"]);
    await table.settle();
    expect([kept("o1"), (await waiting()).length]).toEqual([[], 1]);
    expect(await asks(BEN, { op: "rolled", call: call.id, character: "ch-ben", total: 13, ok: true })).toEqual({ ok: true });
    await table.settle();
    expect([kept("o1"), kept("ben"), await waiting(), open()]).toEqual([["Hold Person"], [], [], []]);
    expect(await asks(BEN, { op: "rolled", call: call.id, character: "ch-ben", total: 20 })).toEqual({ ok: false, text: "That isn't asked any more." });
    expect(told()).toEqual([["p1", "Hold Person: o1 failed the save; ben saved."]]);
  });

  it("the DM rolls everything, or for a player who's away", async () => {
    await set({ characterSaves: "dm" });
    await asks(ANN, cast("Hold Person", ["ben"], { dc: 13 }));
    expect([(await waiting())[0].who[0].player, open()]).toEqual([undefined, []]);
    await dropCall((await waiting())[0].id);
    await set({});
    table.others = [ANN];
    await asks(ANN, cast("Hold Person", ["ben"], { dc: 13 }));
    expect((await waiting())[0].who[0]).toMatchObject({ away: true });
    expect((await waiting())[0].who[0].player).toBeUndefined();
    dice(20);
    await rollCall((await waiting())[0].id);
    expect(await waiting()).toEqual([]);
  });

  it("at once, where the DM wants that: for monsters, for characters or for both", async () => {
    dice(1);
    await set({ monsterSaves: "auto" });
    await asks(ANN, cast("Hold Person", ["o1", "ben"], { dc: 13 }));
    expect((await waiting())[0].who.map((w) => w.ok)).toEqual([false, undefined]);
    await dropCall((await waiting())[0].id);
    await set({ characterSaves: "auto" });
    await asks(ANN, cast("Hold Person", ["o1", "ben"], { dc: 13 }));
    expect((await waiting())[0].who.map((w) => w.ok)).toEqual([undefined, false]);
    await dropCall((await waiting())[0].id);
    await set({ characterSaves: "auto", monsterSaves: "auto" });
    expect(await asks(ANN, cast("Hold Person", ["o1", "ben"], { dc: 13 }))).toMatchObject({ ok: true, text: "Hold Person: o1 and ben failed the save." });
    await table.settle();
    expect([kept("o1"), kept("ben"), await waiting()]).toEqual([["Hold Person"], ["Hold Person"], []]);
  });

  it("by whoever cast it, where the DM lets them, and only for the monsters", async () => {
    await set({ monsterSaves: "caster" });
    const a = await asks(ANN, cast("Hold Person", ["o1", "o2", "ben"], { dc: 13 }));
    expect(a).toMatchObject({ waits: true, text: "o1 and o2 have to save. ben rolls the save." });
    // Not Ben, whose spell it isn't
    expect(await asks(BEN, { op: "rollfor", call: a.call! })).toMatchObject({ ok: false });
    dice(1, 20);
    expect(await asks(ANN, { op: "rollfor", call: a.call! })).toEqual({ ok: true, text: "o1 failed. o2 saved." });
    expect((await waiting())[0].who.map((w) => w.ok)).toEqual([false, true, undefined]);
    // For Ben's character there's nothing for her to roll
    expect(await asks(ANN, { op: "rollfor", call: a.call! })).toMatchObject({ ok: false });
    // On nobody but Ben she isn't told of anything to roll
    expect((await asks(ANN, cast("Hold Person", ["ben"], { dc: 13 }))).call).toBeUndefined();
  });

  it("players don't see the DC when the DM keeps it, and only the DM knows if it's enough", async () => {
    await set({ showDc: false });
    await asks(ANN, cast("Hold Person", ["ben"], { dc: 13 }));
    expect(open()).toHaveLength(1);
    expect(JSON.stringify(table.metadata)).not.toContain(`"dc"`);
    const [call] = await waiting();
    expect(await asks(BEN, { op: "rolled", call: call.id, character: "ch-ben", total: 12 })).toEqual({ ok: true });
    await table.settle();
    expect(kept("ben")).toEqual(["Hold Person"]);
  });

  it("a hidden monster's spell doesn't say whose it is", async () => {
    table.items = table.items.map((i) => (i.id === "o1" ? { ...i, visible: false } : i));
    await openCall({ title: "Hold Person", asked: { kind: "save", ability: "wisdom" }, dc: 13, source: whose("o1"), targets: [whose("ben", { character: "ch-ben" })] });
    expect(open()).toMatchObject([{ title: "Hold Person", dc: 13 }]);
    expect(open()[0].from).toBeUndefined();
    await openCall({ title: "Bane", asked: { kind: "save", ability: "charisma" }, source: whose("o2"), targets: [whose("ben", { character: "ch-ben" })] });
    expect(open()[1].from).toBe("o2");
  });

  it("a save that fails whatever's rolled, and one that nobody has a DC for", async () => {
    await asks(ANN, cast("Hold Person", ["ben"], { dc: 10 }));
    await asks(BEN, { op: "rolled", call: (await waiting())[0].id, character: "ch-ben", total: 25, ok: false });
    await table.settle();
    expect(kept("ben")).toEqual(["Hold Person"]);
    await asks(ANN, cast("Bane", ["ben", "o1"]));
    const [bane] = await waiting();
    expect(await asks(BEN, { op: "rolled", call: bane.id, character: "ch-ben", total: 9 })).toEqual({ ok: true, waits: true, text: "The GM has it." });
    await rollCall(bane.id);
    expect((await waiting())[0].who.map((w) => [w.total !== undefined, w.ok])).toEqual([[true, undefined], [true, undefined]]);
    await decide(bane.id, 0, { ok: false });
    await decide(bane.id, 1, { ok: true });
    await settleCall(bane.id);
    await table.settle();
    expect((await loadCalls()).find((c) => c.id === bane.id)!.done!.lines).toEqual(["Bane on ben."]);
  });

  it("what a player rolls in secret, the DM's browser rolls", async () => {
    const call = await openCall({ title: "Perception check", asked: { kind: "check", ability: "wisdom", skill: "perception" }, plain: true, targets: [whose("ben")] });
    dice(9);
    expect(await asks(BEN, { op: "rolled", call: call.id, character: "ch-ben", secret: true })).toEqual({ ok: true, waits: true, text: "The GM has it." });
    expect((await loadCalls())[0].who[0].total).toBe(9 + 3);
  });

  it("asks a player for their own character even if the GM linked its token", async () => {
    table.setItems([hero("ann", "p1"), hero("ben", "gm")]);
    await asks(ANN, cast("Hold Person", ["ben"], { dc: 13 }));
    expect((await waiting())[0].who[0].player).toEqual({ id: "p2", name: "Ben" });
    expect(await asks(BEN, { op: "rolled", call: (await waiting())[0].id, character: "ch-ben", total: 5 })).toMatchObject({ ok: true });
  });

  it("only one GM's browser answers when there are two", async () => {
    const other: FakePlayer = { id: "gm2", name: "Gus", color: "#fff", role: "GM", connectionId: "conn-aaa", metadata: { "com.dicecloud-sheets/host": true } };
    table.others = [ANN, BEN, other];
    table.changeParty([ANN, BEN, other]);
    await table.settle();
    table.say(ASK_CHANNEL, { type: "ask", id: "twice", to: THE_GM, from: "p1", what: cast("Bless", ["ann"]) }, ANN);
    await table.settle(30);
    expect(table.sent.filter((s) => s.data.id === "twice")).toEqual([]);
    // The other one leaves
    table.changeParty([ANN, BEN]);
    await table.settle();
    expect(await asks(ANN, cast("Bless", ["ann"]))).toMatchObject({ ok: true });
  });
});

describe("grappling and shoving", () => {
  beforeEach(() => table.setItems([hero("ann", "p1"), hero("ben", "p2", { skills: SKILL_NAMES.map((s) => (s === "acrobatics" ? 6 : 1)) }), monster("o1"), monster("strong", "custom:brute")]));
  const grapple = (targets: string[], dc: number, more: Partial<Cast> = {}) => cast("Grappled", targets, { title: "Grapple", dc, ask: { contest: true }, ...more });

  it("the other rolls the better of Athletics and Acrobatics, and is held if that's less", async () => {
    await dmSet("custom-monsters", [OGRE, { ...OGRE, id: "custom:brute", name: "Brute", skills: { athletics: 9 } }]);
    const answer = await asks(ANN, grapple(["strong"], 14));
    expect(answer).toMatchObject({ ok: true, waits: true, text: "The GM rolls for strong." });
    const [call] = await loadCalls();
    expect([call.title, call.dc, askWords(call.asked!)]).toEqual(["Grapple", 14, "Athletics or Acrobatics check"]);
    dice(4);
    await rollCall(call.id);
    // 4 and its 9 are 13
    expect((await loadCalls())[0].done?.lines).toEqual(["Grapple on strong."]);
    expect(kept("strong")).toEqual(["Grappled"]);
    expect(told()).toEqual([["p1", "Grapple: it works on strong."]]);
  });

  it("a tie changes nothing", async () => {
    await asks(ANN, grapple(["o1"], 10));
    dice(10);
    await rollCall((await loadCalls())[0].id);
    expect((await loadCalls())[0].done?.lines).toEqual(["o1 held out against Grapple."]);
    expect([kept("o1"), told()]).toEqual([[], [["p1", "Grapple: o1 held out."]]]);
  });

  it("a player's character does that on its own sheet, and a push leaves nothing on it", async () => {
    await asks(ANN, cast("Shove", ["ben"], { title: "Shove", dc: 15, strike: true, ask: { contest: true } }));
    expect(open()[0].asked).toEqual({ kind: "check", ability: "strength", skill: "athletics", or: { ability: "dexterity", skill: "acrobatics" } });
    const [d] = dueRolls({ items: table.items, metadata: table.metadata }, "p2", [{ id: "ch-ben", name: "Ben" }]);
    expect(dueWords(d)).toMatchObject({ roll: "Athletics or Acrobatics check", about: "against Shove (ann)", dc: 15 });
    await asks(BEN, { op: "rolled", call: open()[0].id, character: "ch-ben", total: 12 });
    expect((await loadCalls())[0].done?.lines).toEqual(["Shove works on ben."]);
    expect(kept("ben")).toEqual([]);
  });

  it("the DM rolls for a character whose player isn't here with their better skill", async () => {
    table.others = [ANN];
    await asks(ANN, grapple(["ben"], 15));
    dice(9);
    await rollCall((await loadCalls())[0].id);
    // 9 and Acrobatics +6
    expect((await loadCalls())[0].who[0]).toMatchObject({ total: 15, ok: true });
  });
});

describe("what the table's rules tell players' browsers", () => {
  it("only what isn't the usual way", async () => {
    await publishRules();
    expect(table.metadata[TABLE_KEY]).toBeUndefined();
    await set({ characterSaves: "dm", showDc: false, endTurn: false });
    await publishRules();
    expect(table.metadata[TABLE_KEY]).toEqual({ saves: "dm", dc: false, endTurn: false });
    expect(readRules(table.metadata)).toEqual({ ...USUAL_RULES, saves: "dm", dc: false, endTurn: false });
    await set({});
    await publishRules();
    expect(readRules(table.metadata)).toEqual(USUAL_RULES);
  });

  it("a scene that opens gets what's still to be rolled", async () => {
    table.setItems([hero("ann", "p1"), hero("ben", "p2")]);
    await asks(ANN, cast("Hold Person", ["ben"], { dc: 13 }));
    table.metadata = {};
    await publishCalls();
    expect(open()).toHaveLength(1);
  });
});

describe("Legendary Resistance and Magic Resistance", () => {
  beforeEach(() => fight(hero("ann", "p1"), monster("f1", "custom:fiend"), monster("o1")));

  it("a failure waits for the DM's say; using one makes it a success", async () => {
    dice(1);
    await asks(ANN, cast("Hold Monster", ["f1"], { dc: 15 }));
    const [{ id }] = await waiting();
    await rollCall(id);
    await table.settle();
    expect([(await waiting())[0].who[0].legendary, conditions("f1")]).toEqual([3, []]);
    await resist(id, 0);
    await table.settle();
    expect([await waiting(), conditions("f1"), readInstance(table.item("f1"))!.legendaryResistanceUsed]).toEqual([[], [], 1]);
    // Let it fail
    await asks(ANN, cast("Hold Monster", ["f1"], { dc: 15 }));
    const [again] = await waiting();
    await rollCall(again.id);
    expect((await waiting())[0].who[0].legendary).toBe(2);
    await letFail(again.id);
    await table.settle();
    expect([await waiting(), conditions("f1")]).toEqual([[], ["paralyzed"]]);
  });

  it("isn't asked for when the DM switched that off", async () => {
    await set({ legendary: false });
    dice(1);
    await asks(ANN, cast("Hold Monster", ["f1"], { dc: 15 }));
    await rollCall((await waiting())[0].id);
    await table.settle();
    expect([await waiting(), conditions("f1")]).toEqual([[], ["paralyzed"]]);
  });

  it("Magic Resistance gives advantage against spells, and not against a dragon's wing", async () => {
    const save = (name: string, magic: boolean): NewCall => ({ title: name, asked: { kind: "save", ability: "wisdom", magic: magic || undefined }, dc: 12, targets: [whose("f1")] });
    dice(2, 17);
    const spell = await openCall(save("Bane", true));
    expect((await rollCall(spell.id))[0].total).toBe(17 - 2);
    vi.restoreAllMocks();
    dice(2, 17);
    const wing = await openCall(save("Wing", false));
    expect((await rollCall(wing.id))[0].total).toBe(2 - 2);
  });
});

describe("damage that waits for a hit or a save", () => {
  beforeEach(() => fight(hero("ann", "p1"), hero("ben", "p2"), monster("o1"), monster("o2")));
  const fireball = (targets: string[], more: Partial<Cast> = {}) => cast("Fireball", targets, { dc: 14, level: 3, strike: true, dealt: [{ full: [{ amount: 29, type: "fire" }] }], ...more });

  it("Fireball: all of it for those who failed, half for those who saved, and back with Undo", async () => {
    await asks(ANN, fireball(["o1", "o2", "ben"]));
    const [{ id }] = await waiting();
    dice(2, 20);
    await rollCall(id);
    await asks(BEN, { op: "rolled", call: id, character: "ch-ben", total: 9 });
    await table.settle();
    expect([hp("o1"), hp("o2"), hp("ben")]).toEqual([30, 45, 0]);
    const done = (await loadCalls())[0].done!;
    expect(done.lines).toEqual(["o1: 29 damage.", "o2: 14 damage (saved).", "ben: 20 damage, down."]);
    expect((await loadCombat())!.effects).toEqual([]);
    await undoCall(id);
    await table.settle();
    expect([hp("o1"), hp("o2"), hp("ben")]).toEqual([59, 59, 20]);
    // The rolls are still there: ben has Evasion, says the DM
    await decide(id, 2, { ok: true });
    await settleCall(id);
    await table.settle();
    expect([hp("o1"), hp("o2"), hp("ben")]).toEqual([30, 45, 6]);
  });

  it("a sword against AC 11, and a natural 20 whatever the AC", async () => {
    const blow = (toHit: number, more = {}) => ({ op: "cast", cast: { name: "Longsword", source: whose("ann"), targets: [whose("o1")], strike: true, fresh: true, ask: { attack: "weapon", plain: true }, dealt: [{ toHit, full: [{ amount: 7, type: "slashing" }], ...more }] } }) as AskWhat;
    expect((await asks(ANN, blow(10))).text).toBe("Longsword misses o1.");
    expect(hp("o1")).toBe(59);
    expect((await asks(ANN, blow(11))).text).toBe("Longsword hits o1.");
    await table.settle();
    expect(hp("o1")).toBe(52);
    expect((await asks(ANN, blow(5, { crit: true }))).text).toBe("Longsword hits o1.");
    expect((await asks(ANN, blow(24, { fumble: true }))).text).toBe("Longsword misses o1.");
    await table.settle();
    expect(hp("o1")).toBe(45);
    // The player hears it once, in the answer
    expect(told()).toEqual([]);
  });

  it("what's added to an attack later counts: a die that makes it a hit, more damage after it hit", async () => {
    const a = await asks(ANN, { op: "cast", cast: { name: "Longsword", source: whose("ann"), targets: [whose("o1")], strike: true, fresh: true, ask: { attack: "weapon", plain: true }, dealt: [{ toHit: 9, full: [{ amount: 7, type: "slashing" }] }] } });
    expect(a).toMatchObject({ text: "Longsword misses o1." });
    // Bardic Inspiration: 9 + 3
    expect(await asks(ANN, { op: "more", call: a.about!, toHit: 12, title: "Bardic Inspiration" })).toMatchObject({ ok: true, text: "Longsword hits o1." });
    await table.settle();
    expect(hp("o1")).toBe(52);
    await asks(ANN, { op: "more", call: a.about!, dealt: [{ amount: 11, type: "slashing" }], title: "Sneak Attack" });
    await table.settle();
    expect(hp("o1")).toBe(41);
    // Not by somebody else
    expect(await asks(BEN, { op: "more", call: a.about!, dealt: [{ amount: 11 }], title: "Sneak Attack" })).toMatchObject({ ok: false });
    // It hit already: a better roll doesn't deal it twice
    await asks(ANN, { op: "more", call: a.about!, toHit: 25, title: "Bless" });
    await table.settle();
    expect(hp("o1")).toBe(41);
  });

  it("an attack uses up what's good for the next one, and leaves its own", async () => {
    const effects = async () => (await loadCombat())!.effects.map((e) => [e.name, e.level]);
    await putEffect({ name: "Guiding Bolt", source: whose("ben"), targets: [whose("o1")] });
    await asks(ANN, { op: "cast", cast: { name: "Longsword", source: whose("ann"), targets: [whose("o1")], strike: true, fresh: true, ask: { attack: "weapon", plain: true }, dealt: [{ toHit: 3, full: [{ amount: 7 }] }] } });
    await table.settle();
    expect(await effects()).toEqual([]);
    // Her own bolt: the old glimmer goes, the new one is there
    await putEffect({ name: "Guiding Bolt", source: whose("ben"), targets: [whose("o1")] });
    await asks(ANN, cast("Guiding Bolt", ["o1"], { dealt: [{ toHit: 19, full: [{ amount: 14, type: "radiant" }] }] }));
    await table.settle();
    expect([(await effects()).length, (await loadCombat())!.effects[0].source, hp("o1")]).toEqual([1, (await loadCombat())!.combatants.find((c) => c.tokenId === "ann")!.id, 59 - 14]);
  });

  it("Evasion: nothing on a save, half without", async () => {
    table.edit("ben", (i) => void Object.assign(i.metadata[VITALS_KEY] as object, { cls: { rogue: 7 }, updatedAt: 9 }));
    await table.settle();
    await asks(ANN, fireball(["ben"], { dealt: [{ full: [{ amount: 11, type: "fire" }] }] }));
    const [first] = await waiting();
    expect(first.who[0].evasion).toBe("Evasion");
    await asks(BEN, { op: "rolled", call: first.id, character: "ch-ben", total: 20 });
    await asks(ANN, fireball(["ben"], { dealt: [{ full: [{ amount: 11, type: "fire" }] }] }));
    const [second] = await waiting();
    await asks(BEN, { op: "rolled", call: second.id, character: "ch-ben", total: 2 });
    await table.settle();
    expect((await loadCalls()).map((c) => c.done!.lines)).toEqual([["ben: nothing (saved, Evasion)."], ["ben: 5 damage (Evasion)."]]);
    expect(hp("ben")).toBe(15);
  });

  it("Scorching Ray: each ray at its own target, told as one", async () => {
    const dealt = [15, 5, 12].map((toHit) => ({ toHit, full: [{ amount: 8, type: "fire" }] }));
    const a = await asks(ANN, cast("Scorching Ray", ["o1", "o1", "o2"], { strike: true, dealt, level: 2 }));
    await table.settle();
    expect([hp("o1"), hp("o2"), a.text]).toEqual([51, 51, "Scorching Ray hits o1 and o2."]);
  });

  it("isn't taken off when the DM does hit points by hand, or decides by hand when", async () => {
    await set({ settleRolls: false });
    await asks(ANN, fireball(["o1"]));
    const [{ id }] = await waiting();
    dice(1);
    await rollCall(id);
    await table.settle();
    expect([hp("o1"), (await waiting()).length]).toEqual([59, 1]);
    await settleCall(id);
    await table.settle();
    expect(hp("o1")).toBe(30);
    // A cure needs nobody's say
    await asks(BEN, { op: "cast", cast: { name: "Cure Wounds", source: whose("ben"), targets: [whose("ann")], strike: true, fresh: true, dealt: [{ full: [{ amount: 3, heal: true }] }] } });
    await table.settle();
    expect(hp("ann")).toBe(23);
  });

  it("an attack for the DM to roll, with the effect that goes with a hit", async () => {
    const call = await openCall({ title: "Web", source: whose("o1"), attack: { how: "ranged", bonus: 5 }, cast: { name: "Restrained", source: whose("o1") }, targets: [whose("ann"), whose("ben")] });
    expect(await waiting()).toHaveLength(1);
    dice(12, 3);
    await rollAttacksOf(call.id);
    await table.settle();
    const [c] = await loadCalls();
    expect(c.who.map((w) => [w.toHit, w.missed])).toEqual([[17, false], [8, true]]);
    expect([conditions("ann"), conditions("ben")]).toEqual([["restrained"], []]);
  });

  it("Sleep: the ones with the fewest hit points first", async () => {
    table.edit("o1", (i) => void Object.assign(i.metadata[BUBBLES_KEY] as object, { health: 12 }));
    await table.settle();
    const a = await asks(ANN, cast("Sleep", ["o1", "o2"], { level: 1, rolled: { pool: 22 } }));
    await table.settle();
    expect([a.text, conditions("o1"), conditions("o2")]).toEqual(["Sleep: it reaches o1.", ["unconscious"], []]);
  });
});

describe("saves that end an effect, on somebody's turn", () => {
  const hold = async () => {
    await fight(hero("ben", "p2"), monster("o1"));
    await putEffect({ name: "Hold Person", dc: 13, source: whose("o1"), targets: [whose("ben")] });
    await putEffect({ name: "Tasha's Hideous Laughter", dc: 13, source: whose("ben"), targets: [whose("o1")] });
    await advanceTurn();
    await table.settle();
  };

  it("wait for whoever rolls them", async () => {
    await hold();
    await rollByItself();
    expect((await loadCombat())!.todo!.map((t) => [t.what.name, t.rolled])).toEqual([["Hold Person", undefined]]);
  });

  it("are rolled at once where the DM wants that, for characters or for monsters", async () => {
    await hold();
    dice(20);
    await set({ monsterSaves: "auto" });
    await rollByItself();
    expect((await loadCombat())!.todo).toHaveLength(1);
    await set({ characterSaves: "auto" });
    await rollByItself();
    await table.settle();
    expect([(await loadCombat())!.todo ?? [], conditions("ben")]).toEqual([[], []]);
  });
});

describe("a check the DM asks for", () => {
  it("gathers what everyone rolled, and how the group did", async () => {
    table.setItems([hero("ann", "p1"), hero("ben", "p2"), monster("o1")]);
    const { id } = await openCall({ title: "Stealth check", asked: { kind: "check", ability: "dexterity", skill: "stealth" }, dc: 12, plain: true, targets: [whose("ann"), whose("ben"), whose("o1")] });
    expect(open()[0]).toMatchObject({ plain: true, title: "Stealth check", dc: 12, who: [{ c: "ch-ann" }, { c: "ch-ben" }] });
    expect(open()[0].from).toBeUndefined();
    await answerCall(id, "ch-ann", { total: 15 }, "p1");
    await answerCall(id, "ch-ben", { total: 4 }, "p2");
    dice(18);
    await rollCall(id);
    const [call] = await loadCalls();
    expect(call.done!.lines).toEqual(["ann: 15 (made it)", "ben: 4 (didn't)", "o1: 17 (made it)"]);
    expect(groupResult(call)).toEqual({ ok: 2, of: 3, success: true });
    expect(open()).toEqual([]);
  });

  it("a rest: everyone takes it for themselves", async () => {
    table.setItems([hero("ann", "p1"), hero("ben", "p2")]);
    const { id } = await openCall({ title: "Long rest", rest: "longRest", plain: true, targets: [whose("ann"), whose("ben")] });
    expect(open()).toMatchObject([{ rest: "longRest", title: "Long rest" }]);
    expect(await asks(ANN, { op: "rolled", call: id, character: "ch-ann", ok: true })).toEqual({ ok: true });
    expect(open()[0].who).toEqual([{ p: "p2", c: "ch-ben", n: "ben" }]);
  });
});

describe("the pure part", () => {
  const w = (name: string, more = {}) => ({ whose: { name }, ...more });
  const call = (more: Partial<Call>): Call => ({ id: "c", at: 1, title: "X", who: [w("a")], ...more });

  it("compares attacks with AC, and gives Sleep's hit points to those with the fewest", () => {
    const shots = { harm: { dealt: [{ toHit: 15, full: [] }] }, attack: { how: "melee" as const } };
    expect(judged(shots, [w("a"), w("b"), w("c")], [{ ac: 12 }, { ac: 16 }, {}]).map((x) => x.missed)).toEqual([false, true, undefined]);
    expect(judged({ pool: { total: 20 } }, [w("a"), w("b"), w("c")], [{ hp: 14 }, { hp: 7 }, undefined]).map((x) => x.spared)).toEqual([true, false, undefined]);
  });

  it("knows who still has to roll, and when nothing is left", () => {
    const save = { asked: { kind: "save" as const, ability: "dexterity" as const } };
    const c = call({ ...save, attack: { how: "ranged" }, who: [w("missed", { missed: true }), w("hit", { missed: false }), w("unknown"), w("done", { missed: false, ok: true, total: 14 })] });
    expect(toRoll(c).map((x) => x.i)).toEqual([1]);
    expect(isDecided(c)).toBe(false);
    expect(isDecided({ ...c, who: [c.who[0], c.who[3]] })).toBe(true);
    // Its total is known, but not whether that's enough
    expect(isDecided(call({ ...save, who: [w("a", { total: 12 })] }))).toBe(false);
    expect(isDecided(call({ ...save, plain: true, who: [w("a", { total: 12 })] }))).toBe(true);
  });

  it("who the effect isn't on, and whom the damage spares", () => {
    const wall = call({ asked: { kind: "save", ability: "dexterity" }, stays: true, harm: { by: "save", half: true } });
    // Whoever jumps back from a wall of fire is still in it
    expect([avoided(wall, w("a", { ok: true })), sparedHarm(wall, w("a", { ok: true }))]).toEqual([false, true]);
    const ray = call({ attack: { how: "ranged" }, asked: { kind: "save", ability: "constitution" }, harm: { by: "attack" } });
    // Ray of Sickness: it hit, and the save is only against the poison
    expect([avoided(ray, w("a", { missed: false, ok: true })), sparedHarm(ray, w("a", { missed: false, ok: true }))]).toEqual([true, false]);
    expect(onSpared({ half: true }, { full: [{ amount: 9, type: "fire" }, { amount: 1 }] }, false)).toEqual([{ amount: 4, type: "fire" }]);
    expect(onSpared({ half: true }, { full: [{ amount: 9 }], spared: [{ amount: 3 }] }, true)).toEqual([{ amount: 3 }]);
    expect(onSpared({ half: true }, { full: [{ amount: 9 }] }, true)).toEqual([]);
  });

  it("players' browsers get nothing that isn't theirs", () => {
    const c = call({ title: "Curse", asked: { kind: "save", ability: "wisdom" }, dc: 17, source: { name: "Lich" }, who: [w("troll"), { whose: { name: "ann", character: "ch-ann" }, player: { id: "p1", name: "Ann" } }] });
    expect(openCallOf(c, true)).toEqual({ id: "c", at: 1, title: "Curse", from: "Lich", asked: { kind: "save", ability: "wisdom" }, dc: 17, who: [{ p: "p1", c: "ch-ann", n: "ann" }] });
    expect(openCallOf(c, false)!.dc).toBeUndefined();
    const secret = openCallOf({ ...c, secret: true }, true)!;
    expect([secret.title, secret.from, secret.dc]).toEqual(["Something", undefined, undefined]);
    expect(openCallOf({ ...c, who: [c.who[0]] }, true)).toBeUndefined();
  });

  it("says how it went without any numbers", () => {
    expect(outcomeText(call({ title: "Fireball", asked: { kind: "save", ability: "dexterity" }, dc: 14, who: [w("a", { total: 3, ok: false }), w("b", { total: 18, ok: true })] }))).toBe("Fireball: a failed the save; b saved.");
    expect(outcomeText(call({ title: "Cure Wounds", harm: { dealt: [{ full: [{ amount: 8, heal: true }] }] } }))).toBe("Cure Wounds heals a.");
    expect(outcomeText(call({ title: "Magic Missile", harm: { dealt: [{ full: [{ amount: 3 }] }] } }))).toBe("Magic Missile hits a.");
    expect(outcomeText(call({ title: "Sleep", pool: { total: 3 }, who: [w("a", { spared: true })] }))).toBe("Sleep: it reaches nobody.");
    expect([askWords({ kind: "check", ability: "dexterity", skill: "sleight of hand" }), askWords({ kind: "save", ability: "wisdom" })]).toEqual(["Sleight of hand check", "Wisdom save"]);
    expect(dealtWords([{ amount: 9, type: "slashing" }, { amount: 4, type: "fire" }])).toBe("9 slashing and 4 fire");
  });

  it("the library says what each needs", () => {
    const of = (name: string, more: Partial<Cast> = {}) => partsOf({ name, ...more });
    const dealt = [{ full: [{ amount: 20 }] }];
    expect(of("Fireball", { dealt })).toMatchObject({ asked: { ability: "dexterity" }, harm: { by: "save", half: true } });
    expect(of("Wall of Fire", { dealt })).toMatchObject({ asked: { ability: "dexterity" } });
    // What the library doesn't know comes from the card
    expect(of("Dragon Fear", { ask: { save: "wisdom", half: true }, dealt })).toMatchObject({ asked: { ability: "wisdom" }, harm: { by: "save", half: true } });
    expect(leavesNothing({ name: "Fireball" })).toBe(true);
    expect(leavesNothing({ name: "Web" })).toBe(false);
    expect(leavesNothing({ name: "Hold Person", strike: true })).toBe(true);
    expect(scaledHit(findDef("Scorching Ray")!.def, { level: 3 })).toMatchObject({ dice: "2d6", times: 4 });
    expect(scaledHit(findDef("Fireball")!.def, { level: 5 })).toMatchObject({ dice: "10d6" });
  });
});
