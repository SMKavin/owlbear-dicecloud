// @vitest-environment jsdom
/**
 * What players want to put on others: the DM's browser asks its DM first,
 * and the player hears what came of it.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { type FakePlayer, table } from "./fakeOwlbear";
import { hostAsks } from "../src/dm/askHost";
import { loadCalls, settleAs, settleCall, undoCall } from "../src/dm/callStore";
import { type Call, plainly, whoOf } from "../src/dm/calls";
import { conditionsByToken } from "../src/dm/conditions";
import { addTokens, advanceTurn, beginCombat, endEffect, loadCombat, placeInOrder, stopConcentrating } from "../src/dm/fightStore";
import { MONSTER_KEY, readInstance } from "../src/dm/instances";
import type { Monster } from "../src/dm/monster";
import { putEffect, takeBack } from "../src/dm/placing";
import { followRequests, madeInstead, refuse, settleChanged } from "../src/dm/requests";
import { dmSet } from "../src/dm/store";
import { type Answer, type AskWhat, type Cast, THE_GM } from "../src/obr/ask";
import { readInbox } from "../src/obr/inbox";
import { ASK_CHANNEL, BUBBLES_KEY, LINK_KEY, PARTY_KEY, VITALS_KEY } from "../src/obr/ids";
import { CALLS_KEY, readOpenCalls } from "../src/obr/openCalls";
import { getEveryone } from "../src/obr/party";
import { loadSettings, saveSettings } from "../src/storage";

const OGRE = { id: "custom:ogre", name: "Ogre", size: "Large", type: "giant", cr: 2, ac: 11, hp: 59, speed: { walk: 40 }, abilities: { str: 10, dex: 8, con: 16, int: 10, wis: 7, cha: 10 }, actions: [] } as unknown as Monster;
const image = (id: string, metadata: Record<string, unknown>) => ({ id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: 0, y: 0 }, image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" } }) as unknown as Item;
const ogre = (id: string) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m: "custom:ogre", mn: "Ogre", n: id, c: 0 }, [BUBBLES_KEY]: { health: 59, "max health": 59, "temporary health": 0, "armor class": 11, hide: true } });
const hero = (id: string, owner: string, vitals: Record<string, unknown> = {}) => image(id, { [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: owner }, [VITALS_KEY]: { hp: 20, maxHp: 24, tempHp: 0, ac: 15, updatedAt: 1, ...vitals } });
const has = (...characters: string[]) => ({ [PARTY_KEY]: { v: 1, updatedAt: 1, characters: characters.map((c) => ({ id: `ch-${c}`, name: c, updatedAt: 0 })) } });
const ANN: FakePlayer = { id: "p1", name: "Ann", color: "#0f0", role: "PLAYER", connectionId: "conn-1", metadata: has("ann") };
const BEN: FakePlayer = { id: "p2", name: "Ben", color: "#00f", role: "PLAYER", connectionId: "conn-2", metadata: has("ben") };

const whose = (token: string, more = {}) => ({ token, name: token, ...more });
const set = (s: Record<string, unknown>) => dmSet("settings", { rollVisibility: "self", ...s });
const conditions = (id: string) => conditionsByToken(table.items).get(id) ?? [];
/** Effects kept outside a fight: on the monster itself, or on their way to a character's sheet. */
const kept = (id: string) => (readInstance(table.item(id)) ? (readInstance(table.item(id))!.fx ?? []) : readInbox(table.item(id).metadata).flatMap((n) => n.add ?? [])).map((e) => e.name);
const hp = (id: string) => readInstance(table.item(id))!.hp;
/** What's on whom in the turn order, by name. */
const inFight = async () => {
  const state = (await loadCombat())!;
  return state.effects.map((e) => [e.name, ...e.targets.map((t) => state.combatants.find((c) => c.id === t)!.name)]);
};
const asked = async () => (await loadCalls()).filter((c) => !c.done);
const told = () => table.sent.filter((x) => x.data?.what?.op === "told").map((x) => [x.data.to, x.data.what.text]);
/** What the asking player's sheet is told about its concentration. */
const focus = () => table.sent.filter((x) => x.data?.what?.op === "sheet" && x.data.what.note.conc).map((x) => [x.data.to, x.data.what.note.conc]);
/** What everybody's browser can see of what waits. */
const seen = () => readOpenCalls(table.metadata).map((c) => [c.title, c.waits?.p, c.waits?.on.map((w) => w.n)]);

let stops: (() => void)[] = [];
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
/** The DM's yes, or what they make of it, and everybody has heard of it. */
async function yes(id: string, as?: Parameters<typeof settleAs>[1]) {
  const done = await (as ? settleAs(id, as) : settleCall(id));
  await table.settle();
  return done;
}
const cast = (name: string, targets: string[], more: Partial<Cast> = {}): AskWhat => ({ op: "cast", cast: { name, source: whose("ann", { character: "ch-ann" }), targets: targets.map((t) => whose(t)), fresh: true, ...more } });

async function fight(...items: Item[]) {
  table.setItems(items);
  await addTokens(items.map((i) => i.id));
  for (const [k, i] of items.entries()) await placeInOrder((await loadCombat())!.combatants.find((c) => c.tokenId === i.id)!.id, k);
  await beginCombat();
  await table.settle();
}

beforeEach(async () => {
  table.reset();
  localStorage.clear();
  await dmSet("custom-monsters", [OGRE]);
  await dmSet("combat", undefined);
  await dmSet("calls", []);
  await set({});
  table.others = [ANN, BEN];
  // The players' browsers answer what they're asked
  const answer = ({ data }: { data: unknown }) => {
    const m = data as { type: string; id: string; to: string; from: string };
    const p = m.type === "ask" && table.others.find((x) => x.id === m.to);
    if (p) table.say(ASK_CHANNEL, { type: "answer", id: m.id, to: m.from, from: p.id, answer: { ok: true } }, p);
  };
  stops = [hostAsks(), table.obr.broadcast.onMessage(ASK_CHANNEL, answer)];
});
afterEach(() => {
  stops.forEach((s) => s());
  vi.restoreAllMocks();
});

describe("in a fight", () => {
  beforeEach(() => fight(hero("ann", "p1"), hero("ben", "p2"), ogre("o1"), ogre("o2"), ogre("o3")));

  it("on their own character it's on at once, noted or just cast", async () => {
    expect(await asks(ANN, cast("Prone", ["ann"], { fresh: undefined }))).toMatchObject({ ok: true, text: "Prone on ann." });
    expect(await asks(ANN, cast("Shield of Faith", ["ann"]))).toEqual({ ok: true, text: "Shield of Faith on ann." });
    expect([await inFight(), await asked(), told()]).toEqual([[["Prone", "ann"], ["Shield of Faith", "ann"]], [], []]);
  });

  it("the notice says where it waits only if no card comes up on the map", async () => {
    await asks(ANN, cast("Prone", ["o1"]));
    saveSettings({ ...loadSettings(), rollPrompts: false });
    await asks(ANN, cast("Blinded", ["o1"]));
    expect(table.notices).toEqual(["Ann asks: Prone on o1.", "Ann asks: Blinded on o1. It waits for you on the turn order page."]);
  });

  it("on a monster the DM is asked, once for three of them", async () => {
    expect(await asks(ANN, cast("Prone", ["o1", "o2", "o3"]))).toMatchObject({ ok: true, waits: true, text: "Asked the GM: Prone for o1, o2 and o3." });
    expect([await inFight(), conditions("o1")]).toEqual([[], []]);
    const [call, ...more] = await asked();
    expect([more, call]).toMatchObject([[], { request: true, title: "Prone", player: { id: "p1", name: "Ann" }, source: { name: "ann" }, maybe: "Ann asks: Prone on o1, o2 and o3." }]);
    expect(table.notices).toEqual(["Ann asks: Prone on o1, o2 and o3."]);
    // Everybody may see that it waits: it's nothing a player doesn't know
    expect(seen()).toEqual([["Prone", "p1", ["o1", "o2", "o3"]]]);
    await yes(call.id);
    expect([await inFight(), conditions("o3"), await asked(), seen()]).toEqual([[["Prone", "o1", "o2", "o3"]], ["prone"], [], []]);
    expect(told()).toEqual([["p1", "The GM put Prone on o1, o2 and o3."]]);
    // Taken back, it waits again
    await undoCall(call.id);
    expect([await inFight(), conditions("o3"), (await asked()).length, seen()]).toEqual([[], [], 1, [["Prone", "p1", ["o1", "o2", "o3"]]]]);
  });

  it("a yes is enough and the player hears of it, whatever else the DM has switched off", async () => {
    await set({ settleRolls: false, tellPlayers: false });
    await asks(ANN, cast("Prone", ["o1"]));
    await yes((await asked())[0].id);
    expect([await inFight(), told()]).toEqual([[["Prone", "o1"]], [["p1", "The GM put Prone on o1."]]]);
  });

  it("a blessing for three is on its caster at once, and the DM adds the others to it", async () => {
    expect(await asks(ANN, cast("Bless", ["ann", "ben", "o1"], { level: 1, since: 5 }))).toMatchObject({ waits: true, text: "Bless on ann. Asked the GM: Bless for ben and o1." });
    const [effect] = (await loadCombat())!.effects;
    expect(await inFight()).toEqual([["Bless", "ann"]]);
    const [call] = await asked();
    expect([call.joins, call.who.map((w) => w.whose.name)]).toEqual([effect.id, ["ben", "o1"]]);
    await yes(call.id);
    expect([await inFight(), (await loadCombat())!.effects[0].id]).toEqual([[["Bless", "ann", "ben", "o1"]], effect.id]);
    await undoCall(call.id);
    expect(await inFight()).toEqual([["Bless", "ann"]]);
    // It ended meanwhile: then it's another one, for these
    await endEffect(effect.id);
    await yes(call.id);
    expect(await inFight()).toEqual([["Bless", "ben", "o1"]]);
  });

  it("pressed twice it's still one card", async () => {
    await asks(ANN, cast("Prone", ["o1", "o2"]));
    expect(await asks(ANN, cast("Prone", ["o2", "o1"]))).toMatchObject({ ok: true, waits: true, text: "Still waiting for the GM: Prone for o2 and o1." });
    expect(await asked()).toHaveLength(1);
    // Something else, or somebody else's, is another one
    await asks(ANN, cast("Prone", ["o1"]));
    await asks(BEN, cast("Prone", ["o1", "o2"], { source: whose("ben") }));
    expect(await asked()).toHaveLength(3);
  });

  it("the DM says no: the player hears it, and concentrates on nothing", async () => {
    await asks(ANN, cast("Haste", ["ben"], { since: 5 }));
    const [call] = await asked();
    await refuse(call.id);
    await table.settle();
    expect([await inFight(), await asked(), seen(), told()]).toEqual([[], [], [], [["p1", "The GM says no to Haste on ben."]]]);
    expect(focus()).toEqual([["p1", { name: null, was: "Haste" }]]);
    expect((await loadCalls())[0].done).toMatchObject({ refused: true, lines: ["You said no to Haste on ben."] });
    // A slip of the finger: it waits again, and is concentrated on again
    await undoCall(call.id);
    await table.settle();
    expect([(await asked()).map((c) => c.cast?.since), focus()[1]]).toEqual([[undefined], ["p1", { name: "Haste", again: true }]]);
    await yes(call.id);
    expect(await inFight()).toEqual([["Haste", "ben"]]);
  });

  it("...unless the same spell is on somebody else, or still waits for another", async () => {
    await asks(ANN, cast("Bless", ["ann", "ben"], { since: 5 }));
    await refuse((await asked())[0].id);
    expect([await inFight(), focus()]).toEqual([[["Bless", "ann"]], []]);
    await asks(ANN, cast("Haste", ["ben"], { since: 9 }));
    await asks(ANN, cast("Haste", ["o1"], { since: 9 }));
    await refuse((await asked())[0].id);
    expect(focus()).toEqual([]);
  });

  it("the rolls decide where there are any: no second question for the effect", async () => {
    await asks(ANN, cast("Hold Person", ["o1"], { dc: 13 }));
    await asks(ANN, cast("Guiding Bolt", ["o1"], { dealt: [{ toHit: 15, full: [{ amount: 9, type: "radiant" }] }] }));
    expect((await loadCalls()).map((c) => [c.title, !!c.request])).toEqual([["Hold Person", false], ["Guiding Bolt", false]]);
    expect(await inFight()).toEqual([["Guiding Bolt", "o1"]]);
    // Healing is no effect
    expect(await asks(ANN, cast("Cure Wounds", ["ben"], { dealt: [{ full: [{ amount: 7, heal: true }] }] }))).not.toHaveProperty("waits");
  });

  it("an attack is no yes for something that doesn't come with one", async () => {
    const rolled = { ask: { attack: "melee" as const }, dealt: [{ toHit: 40, full: [{ amount: 9, type: "cold" }] }] };
    for (const [name, more] of [["Paralyzed", {}], ["Frozen", { own: { speed: 0 } }]] as const) {
      expect(await asks(ANN, cast(name, ["o1"], { ...rolled, ...more }))).toMatchObject({ waits: true, text: `Asked the GM: ${name} for o1.` });
    }
    expect([await inFight(), hp("o1")]).toEqual([[], 59]);
    // With the DM's yes it's on, and what it deals with it
    const [first] = await asked();
    await yes(first.id);
    expect([await inFight(), hp("o1")]).toEqual([[["Paralyzed", "o1"]], 50]);
    // On their own character it's theirs to say
    expect(await asks(ANN, cast("Prone", ["ann"], rolled))).not.toHaveProperty("waits");
  });

  it("a smite's fire comes with its attack: on whoever that hit, and nobody is asked again", async () => {
    const strike = (toHit: number, target = "o1") => asks(ANN, cast("Greataxe", [target], { strike: true, ask: { attack: "weapon" }, dealt: [{ toHit, full: [{ amount: 5, type: "slashing" }] }] }));
    const burn = (about: string | undefined, target = "o1", name = "Burning from a smite") => cast(name, [target], { dc: 13, follows: about });
    const hit = (await strike(15)).about;
    expect(await asks(ANN, burn(hit))).toEqual({ ok: true, text: "Burning from a smite on o1." });
    expect([await inFight(), await asked()]).toEqual([[["Burning from a smite", "o1"]], []]);
    expect(await asks(ANN, burn((await strike(3, "o2")).about, "o2"))).toMatchObject({ ok: false, text: "Greataxe missed o2." });
    // Anything else, anybody else, or for somebody else: the DM is asked
    await asks(ANN, burn(hit, "o1", "Prone"));
    await asks(BEN, { op: "cast", cast: { name: "Burning from a smite", source: whose("ben"), targets: [whose("o1")], follows: hit } });
    await asks(ANN, burn(hit, "o3"));
    expect((await asked()).map((c) => [c.request, c.title, c.player?.name, whoOf(c)])).toEqual([[true, "Prone", "Ann", "o1"], [true, "Burning from a smite", "Ben", "o1"], [true, "Burning from a smite", "Ann", "o3"]]);
  });

  it("...and waits with it, while the DM hasn't settled that", async () => {
    await set({ settleRolls: false });
    const { about } = await asks(ANN, cast("Greataxe", ["o1"], { strike: true, ask: { attack: "weapon" }, dealt: [{ toHit: 15, full: [{ amount: 5, type: "slashing" }] }] }));
    expect(await asks(ANN, cast("Burning from a smite", ["o1"], { dc: 13, follows: about }))).toMatchObject({ ok: true, waits: true, text: "Burning from a smite: if Greataxe hits." });
    expect([(await asked()).length, await inFight()]).toEqual([1, []]);
    expect((await yes(about!))?.lines).toEqual(["o1: 5 damage.", "Burning from a smite on o1."]);
    expect(await inFight()).toEqual([["Burning from a smite", "o1"]]);
  });

  it("as the DM set it: only monsters wait, or nothing does", async () => {
    await set({ playerEffects: "monsters" });
    expect(await asks(ANN, cast("Bless", ["ann", "ben", "o1"]))).toMatchObject({ text: "Bless on ann and ben. Asked the GM: Bless for o1." });
    expect(await inFight()).toEqual([["Bless", "ann", "ben"]]);
    await set({ playerEffects: "free" });
    expect(await asks(BEN, cast("Prone", ["o2"], { source: whose("ben") }))).toEqual({ ok: true, text: "Prone on o2." });
    expect((await asked()).map((c) => c.title)).toEqual(["Bless"]);
  });

  it("goes by what the DM's browser knows of a token, not by what the message says", async () => {
    // The ogre's token, with the asker's character beside it
    await asks(ANN, { op: "cast", cast: { name: "Prone", targets: [whose("o1", { character: "ch-ann" })] } });
    const mine = (await loadCombat())!.combatants.find((c) => c.tokenId === "ann")!.id;
    await asks(ANN, { op: "cast", cast: { name: "Prone", source: whose("ann"), targets: [whose("o1", { combatant: mine })] } });
    expect([conditions("o1"), conditions("ann"), await inFight()]).toEqual([[], [], []]);
    // A character the DM keeps a sheet for is the DM's
    table.edit("o3", (i) => void (i.metadata = { [LINK_KEY]: { characterId: "ch-npc", name: "o3", ownerId: "gm" } }));
    await set({ playerEffects: "monsters" });
    await asks(ANN, cast("Bless", ["o3"]));
    expect((await asked()).map((c) => [c.title, c.who[0].whose.name])).toContainEqual(["Bless", "o3"]);
  });

  it("only whoever asked can take it back", async () => {
    await asks(ANN, cast("Prone", ["o1"]));
    const [{ id }] = await asked();
    expect(await asks(BEN, { op: "unask", call: id })).toMatchObject({ ok: false });
    expect(await asks(ANN, { op: "unask", call: id })).toEqual({ ok: true });
    expect([await asked(), seen()]).toEqual([[], []]);
    expect(await asks(ANN, { op: "unask", call: id })).toMatchObject({ ok: false });
  });

  const to = (call: Call, name: string, targets: string[], more: Partial<Call> = {}) => ({ title: name, source: call.source, who: targets.map((t) => ({ whose: whose(t) })), cast: { name, source: call.source }, ...more });

  it("the DM makes something else of it, and gets it back as it was asked", async () => {
    await asks(ANN, cast("Prone", ["o1"]));
    const [call] = await asked();
    await yes(call.id, to(call, "Frightened", ["o1", "o2"]));
    expect([await inFight(), told()]).toEqual([[["Frightened", "o1", "o2"]], [["p1", "The GM put Frightened on o1 and o2 instead of Prone."]]]);
    await undoCall(call.id);
    expect([await inFight(), seen()]).toEqual([[], [["Prone", "p1", ["o1"]]]]);
    expect(plainly((await asked())[0])).toMatchObject({ title: "Prone", cast: { name: "Prone" }, who: [{ whose: { name: "o1" } }] });
    // It can't be put there: the DM hears why, and it goes on waiting as it was
    await expect(yes(call.id, to(call, "Blinded", ["gone"]))).rejects.toThrow("gone isn't in the turn order: add it there first.");
    expect([(await asked()).map((c) => c.title), seen(), told().length]).toEqual([["Prone"], [["Prone", "p1", ["o1"]]], 1]);
  });

  const from = (name: string, targets: string[], more: Partial<Cast> = {}): Cast => ({ name, source: whose("ann", { character: "ch-ann" }), targets: targets.map((t) => whose(t)), ...more });

  it("on somebody else, for another time: it's still the same spell", async () => {
    await asks(ANN, cast("Haste", ["ben"], { since: 5 }));
    const [call] = await asked();
    await settleChanged(call, from("Haste", ["o1"], { rounds: 3 }));
    await table.settle();
    expect([await inFight(), (await loadCombat())!.effects[0].turnsLeft, focus()]).toEqual([[["Haste", "o1"]], 3, []]);
    expect(told()).toEqual([["p1", "The GM put Haste on o1."]]);
    await undoCall(call.id);
    expect(plainly((await asked())[0])).toMatchObject({ cast: { name: "Haste", since: 5 }, who: [{ whose: { name: "ben" } }] });
  });

  it("another spell than the one its caster concentrates on: that ends, and Undo brings it back", async () => {
    await asks(ANN, cast("Haste", ["ben"], { since: 5 }));
    const [call] = await asked();
    await settleChanged(call, from("Prone", ["o1"]));
    await table.settle();
    expect([await inFight(), told(), focus()]).toEqual([[["Prone", "o1"]], [["p1", "The GM put Prone on o1 instead of Haste."]], [["p1", { name: null, was: "Haste" }]]]);
    await undoCall(call.id);
    await table.settle();
    expect([await inFight(), (await asked()).map((c) => c.title), focus()[1]]).toEqual([[], ["Haste"], ["p1", { name: "Haste", again: true }]]);
  });

  it("...and it goes on waiting then, though its caster began to concentrate on it anew", async () => {
    table.edit("ann", (i) => void (i.metadata = { ...i.metadata, [VITALS_KEY]: { hp: 20, maxHp: 24, conc: "Haste", concAt: 5, updatedAt: 5 } }));
    await asks(ANN, cast("Haste", ["ben"], { since: 5 }));
    const [call] = await asked();
    await settleChanged(call, from("Prone", ["o1"]));
    await undoCall(call.id);
    await table.settle();
    table.edit("ann", (i) => void (i.metadata = { ...i.metadata, [VITALS_KEY]: { hp: 20, maxHp: 24, conc: "Haste", concAt: 200, updatedAt: 200 } }));
    await followRequests(table.items, await getEveryone());
    expect((await asked()).map((c) => [c.title, c.cast?.since])).toEqual([["Haste", undefined]]);
  });

  it("what the DM's yes ended is back with the Undo: the spell its caster held before, without what follows on it", async () => {
    await asks(ANN, cast("Haste", ["ben"]));
    await yes((await asked())[0].id);
    await advanceTurn();
    const { turnsLeft } = (await loadCombat())!.effects[0];
    await asks(ANN, cast("Invisibility", ["o1"]));
    const [call] = await asked();
    await yes(call.id);
    expect(await inFight()).toEqual([["Invisibility", "o1"], ["Lethargy", "ben"]]);
    await undoCall(call.id);
    expect([await inFight(), (await loadCombat())!.effects[0].turnsLeft]).toEqual([[["Haste", "ben"]], turnsLeft]);
    // The same for what the DM puts on without being asked
    const { made } = await putEffect(from("Invisibility", ["o1"]));
    await takeBack(JSON.parse(JSON.stringify(made)));
    expect(await inFight()).toEqual([["Haste", "ben"]]);
  });

  it("the DM changes one that its caster has already: it's another one of the same casting", async () => {
    await asks(ANN, cast("Bless", ["ann", "ben"], { level: 1 }));
    await advanceTurn();
    const [call] = await asked();
    await settleChanged(call, from("Bless", ["ben"], { level: 1, rounds: 3, note: "Only while it rains", secret: true }));
    const [hers, his] = (await loadCombat())!.effects;
    expect([hers, his]).toMatchObject([{ name: "Bless", concentration: true }, { name: "Bless", concentration: true, turnsLeft: 3, note: "Only while it rains", secret: true, source: hers.source }]);
    expect(await inFight()).toEqual([["Bless", "ann"], ["Bless", "ben"]]);
    // Only for somebody else: that's the one that's there
    await undoCall(call.id);
    await settleChanged((await asked())[0], from("Bless", ["o1"], { level: 1 }));
    expect(await inFight()).toEqual([["Bless", "ann", "o1"]]);
    // With a note, for as long as the others have it
    await undoCall(call.id);
    await settleChanged((await asked())[0], from("Bless", ["ben"], { level: 1, note: "Glows" }));
    expect((await loadCombat())!.effects.map((e) => [e.note, e.turnsLeft])).toEqual([[undefined, hers.turnsLeft], ["Glows", hers.turnsLeft]]);
    // All of it hangs on the one concentration
    await stopConcentrating({ token: "ann" });
    expect(await inFight()).toEqual([]);
  });

  it("the DM's page went away in the middle of it: after a while the card works again", async () => {
    const stuck = async (ago: number) => dmSet("calls", (await loadCalls()).map((c) => ({ ...c, busy: Date.now() - ago })));
    await asks(ANN, cast("Prone", ["o1"]));
    const [call] = await asked();
    await stuck(1000);
    await refuse(call.id);
    await expect(settleChanged(call, from("Prone", ["o2"]))).rejects.toThrow("isn't asked any more");
    expect([await asks(ANN, { op: "unask", call: call.id }), (await asked()).length]).toMatchObject([{ ok: false }, 1]);
    await stuck(60_000);
    await settleChanged(call, from("Prone", ["o2"]));
    expect(await inFight()).toEqual([["Prone", "o2"]]);
    await undoCall(call.id);
    await stuck(60_000);
    await refuse(call.id);
    expect(await asked()).toEqual([]);
    await undoCall(call.id);
    await stuck(60_000);
    expect(await asks(ANN, { op: "unask", call: call.id })).toEqual({ ok: true });
  });

  it("something with rolls of its own goes its own way, and the player hears that", async () => {
    await asks(ANN, cast("Haste", ["ben"], { since: 5 }));
    await asks(BEN, cast("Prone", ["o1"], { source: whose("ben") }));
    const [haste, prone] = await asked();
    await madeInstead(haste, "Hold Person", { rolls: true, on: [whose("ben")] });
    await madeInstead(prone, "Hold Person", { rolls: true, secret: true, on: [whose("o1")] });
    await table.settle();
    expect([await asked(), seen(), focus()]).toEqual([[], [], [["p1", { name: null, was: "Haste" }]]]);
    expect(told()).toEqual([["p1", "The GM makes it Hold Person instead of Haste on ben, and the rolls decide."], ["p2", "The GM takes it from here: Prone on o1."]]);
    // Not of one that's settled already
    await madeInstead(prone, "Web", { on: [] });
    await table.settle();
    expect(told()).toHaveLength(2);
  });

  it("players never read of a hidden monster, or of what only the DM is to know", async () => {
    table.edit("o3", (i) => void (i.visible = false));
    const shown: unknown[] = [];
    stops.push(table.obr.scene.onMetadataChange((m) => void shown.push(m[CALLS_KEY])));
    await asks(ANN, cast("Prone", ["o1"]));
    const [call] = await asked();
    await yes(call.id, to(call, "Prone", ["o1", "o3"]));
    expect([await inFight(), told()]).toEqual([[["Prone", "o1", "o3"]], [["p1", "The GM put Prone on o1."]]]);
    await undoCall(call.id);
    await yes(call.id, to(call, "Frightened", ["o3"]));
    await undoCall(call.id);
    await yes(call.id, to(call, "Poisoned", ["o1"], { secret: true, cast: { name: "Poisoned", source: call.source, secret: true } }));
    expect(told().slice(1)).toEqual([["p1", "The GM takes it from here: Prone on o1."], ["p1", "The GM takes it from here: Prone on o1."]]);
    // ...also when it's something with rolls of its own
    await undoCall(call.id);
    await madeInstead(call, "Frightened", { rolls: true, on: [whose("o1"), whose("o3")] });
    await table.settle();
    expect(told().slice(3)).toEqual([["p1", "The GM takes it from here: Prone on o1."]]);
    // (Every version of it that was on the scene, also while it was being done)
    expect(["o3", "Frightened", "Poisoned"].filter((x) => JSON.stringify([shown, told()]).includes(x))).toEqual([]);
  });
});

describe("without a fight", () => {
  beforeEach(() => table.setItems([hero("ann", "p1", { conc: "Haste", concAt: 5 }), hero("ben", "p2"), ogre("o1")]));

  it("it goes on the monster, or on its way to a sheet, once the DM says yes", async () => {
    await asks(ANN, cast("Haste", ["ben", "o1"], { since: 5 }));
    expect([kept("ben"), kept("o1")]).toEqual([[], []]);
    const [call] = await asked();
    await yes(call.id);
    expect([kept("ben"), kept("o1"), told()]).toEqual([["Haste"], ["Haste"], [["p1", "The GM put Haste on ben and o1."]]]);
  });

  it("a caster whose sheet doesn't hold the spell yet begins to with the DM's yes, and stops with the Undo", async () => {
    // Asked for from a token's menu: nothing was cast on the sheet
    await asks(ANN, cast("Bless", ["ben", "o1"], { fresh: undefined }));
    await asks(ANN, cast("Haste", ["o1"], { fresh: undefined }));
    await asks(ANN, cast("Prone", ["o1"], { fresh: undefined }));
    expect(focus()).toEqual([]);
    const [bless, ...more] = await asked();
    await yes(bless.id);
    expect(focus()).toEqual([["p1", { name: "Bless" }]]);
    await undoCall(bless.id);
    await table.settle();
    expect(focus()[1]).toEqual(["p1", { name: null, was: "Bless" }]);
    // One it holds already, and one nobody has to concentrate on
    for (const c of more) await yes(c.id);
    expect(focus()).toHaveLength(2);
  });

  it("a caster who moves on to the next spell isn't waited for", async () => {
    await asks(ANN, cast("Haste", ["ben"], { since: 5 }));
    const look = async () => followRequests(table.items, await getEveryone());
    expect([await look(), (await asked()).length]).toEqual([{ watched: true, again: false }, 1]);
    // The same spell once more, somewhere else: that's not this one
    table.edit("ann", (i) => void (i.metadata = { ...i.metadata, [VITALS_KEY]: { hp: 20, maxHp: 24, conc: "Fly", concAt: 9, updatedAt: 9 } }));
    expect(await look()).toEqual({ watched: false, again: false });
    await table.settle();
    expect([await asked(), seen(), told()]).toEqual([[], [], [["p1", "ann doesn't concentrate on Haste any more, so the GM isn't asked about ben."]]]);
    // What needs no concentration waits as long as it takes
    await asks(ANN, cast("Prone", ["o1"]));
    expect([await look(), (await asked()).length]).toEqual([{ watched: false, again: false }, 1]);
  });
});
