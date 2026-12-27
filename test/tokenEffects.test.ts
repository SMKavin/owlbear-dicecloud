// @vitest-environment jsdom
/**
 * Effects from a token's menu: what the small window offers and asks, who is
 * asked first, conditions on tokens nobody knows more about, and players
 * asking each other while no GM is in the room.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { type FakePlayer, table } from "./fakeOwlbear";
import { conditionsByToken } from "../src/dm/conditions";
import { MONSTER_KEY } from "../src/dm/instances";
import { putEffect, putText, takeBack } from "../src/dm/placing";
import { type Answer, type AskWhat, type Cast, THE_GM } from "../src/obr/ask";
import { ASK_CHANNEL, LINK_KEY, PARTY_KEY } from "../src/obr/ids";
import type { TableRules } from "../src/obr/openCalls";
import type { PartyMember } from "../src/obr/party";
import { dropPlayerAsk, dropSent, forgetAsk, hearAsk, noteSent, readPlayerAsks, readSent, sentTo } from "../src/obr/playerAsks";
import { theirsToSay } from "../src/obr/theirs";
import { findDef } from "../src/rules";
import type { OwnEffect } from "../src/sheet/ownEffects";
import { type Creature, creaturesHere, creaturesOf, plainCreature } from "../src/ui/effects/creatures";
import { placeEffect } from "../src/ui/effects/place";
import { asksOf, castOf, likelyFrom, quickHits, shortList } from "../src/ui/effects/quick";
import { askingWords } from "../src/ui/effects/words";

const image = (id: string, metadata: Record<string, unknown> = {}) => ({ id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: 0, y: 0 }, image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" } }) as unknown as Item;
const ogre = (id: string) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m: "custom:ogre", mn: "Ogre", n: id, c: 0 } });
const hero = (id: string, owner: string) => image(id, { [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: owner } });
const has = (...characters: string[]) => ({ v: 1 as const, updatedAt: 1, characters: characters.map((c) => ({ id: `ch-${c}`, name: c, updatedAt: 0 })) });
const ANN: FakePlayer = { id: "p1", name: "Ann", color: "#0f0", role: "PLAYER", connectionId: "conn-1", metadata: { [PARTY_KEY]: has("ann") } };
const BEN: FakePlayer = { id: "p2", name: "Ben", color: "#00f", role: "PLAYER", connectionId: "conn-2", metadata: { [PARTY_KEY]: has("ben") } };
const GM: FakePlayer = { id: "gm", name: "Gina", color: "#f00", role: "GM", connectionId: "conn-gm", metadata: {} };
const def = (name: string) => findDef(name)!.def;

beforeEach(() => {
  table.reset();
  localStorage.clear();
});
afterEach(() => void vi.restoreAllMocks());

describe("what the small window offers", () => {
  const names = (recent: string[], onlyConditions?: boolean) => shortList(recent, onlyConditions).map((g) => [g.title, g.defs.map((d) => d.name)] as const);

  it("what's used most on top, every condition, and spells and the rest", () => {
    const [top, conditions, rest] = names([]);
    expect(top).toEqual(["Often used", ["Prone", "Poisoned", "Grappled", "Frightened", "Restrained"]]);
    expect(conditions[1]).toHaveLength(15);
    expect(rest[1]).toContain("Bless");
  });

  it("what this browser put on last comes first, and nothing that takes more than a click", () => {
    const [top, , rest] = names(["Moonbeam", "Bless", "Something made up", "Exhaustion"]);
    expect(top[1]).toEqual(["Bless", "Exhaustion", "Prone", "Poisoned", "Grappled"]);
    expect(rest[1]).not.toContain("Bless");
  });

  it("conditions alone for a token without a sheet or a stat block", () => {
    expect(names(["Bless", "Stunned"], true).map(([title, list]) => [title, list[0]])).toEqual([
      ["Often used", "Stunned"],
      ["Conditions", "Blinded"],
    ]);
    expect(quickHits("bless", [], true)).toEqual([]);
    expect(quickHits("exhaustion 3", [], true).map((h) => [h.title, h.pick])).toEqual([["Exhaustion", undefined]]);
  });

  it("a few letters find what starts with them, a condition first", () => {
    expect(quickHits("poi", [])[0].title).toBe("Poisoned");
    expect(quickHits("hold", ["Hold Monster"])[0].title).toBe("Hold Monster");
    expect(quickHits("exhaustion 3", [])[0]).toMatchObject({ title: "Exhaustion 3", pick: "3" });
  });
});

describe("what it has to ask", () => {
  const cleric = { name: "Mira", concentration: "Bless", whose: { name: "Mira" } } as unknown as Creature;

  it("which level of exhaustion, and nothing for the rest", () => {
    expect(asksOf({ def: def("Exhaustion") }, undefined, {})).toEqual({ of: "pick" });
    expect(asksOf({ def: def("Exhaustion"), pick: "2" }, undefined, {})).toBeUndefined();
    expect(asksOf({ def: def("Prone") }, undefined, {})).toBeUndefined();
  });

  it("whether a caster gives up what they concentrate on", () => {
    expect(asksOf({ def: def("Haste") }, cleric, {})).toEqual({ of: "from", who: cleric, stops: "Bless" });
    expect(asksOf({ def: def("Haste"), from: null }, cleric, {})).toBeUndefined();
    // The same spell on one more, and one that needs no concentration
    expect(asksOf({ def: def("Bless") }, cleric, {})).toBeUndefined();
    expect(asksOf({ def: def("Mage Armor") }, cleric, {})).toBeUndefined();
  });

  it("whose it is by itself: whoever's turn it is, unless players would learn of a hidden one by that", () => {
    const up = { key: "m", name: "Mira", kind: "character", turn: true } as unknown as Creature;
    const goblin = { key: "g", name: "Goblin", kind: "monster" } as unknown as Creature;
    const spy = { ...goblin, key: "s", name: "Spy", hidden: true };
    const by = (on: Creature[], turn = up) => likelyFrom(def("Hold Person"), on, { creatures: [turn, goblin, spy], gm: true })?.name;
    expect([by([goblin]), by([spy]), by([goblin, spy])]).toEqual(["Mira", undefined, undefined]);
    // Nobody sees who does it either
    expect(by([spy], { ...up, hidden: true })).toBe("Mira");
  });

  it("puts on what the rules say, and says no more than that", () => {
    expect(castOf({ def: def("Prone") }, undefined, {})).toMatchObject({ name: "Prone", source: undefined, dc: undefined });
    expect(castOf({ def: def("Hold Person") }, cleric, { dc: 14 })).toMatchObject({ name: "Hold Person", dc: 14, source: { name: "Mira" } });
  });
});

describe("the tokens a menu is opened for", () => {
  it("are their creatures, each once, also with two tokens of one character", () => {
    const items = [hero("ann", "p1"), { ...hero("ann", "p1"), id: "ann-2" }, ogre("o1"), image("chair")] as Item[];
    const here = { members: [], role: "GM" as const, me: "gm" };
    const of = (...ids: string[]) => creaturesOf(creaturesHere({ items, ...here }), items.filter((i) => ids.includes(i.id)), here).map((c) => [c.key, !!c.plain]);
    expect(of("ann-2")).toEqual([["ann", false]]);
    expect(of("ann", "ann-2", "o1", "chair")).toEqual([["ann", false], ["o1", false], ["chair", true]]);
  });
});

describe("who is asked first", () => {
  const items = [hero("ann", "p1"), hero("ben", "p2"), ogre("o1"), image("chair")];
  const member = (p: FakePlayer): PartyMember => ({ id: p.id, name: p.name, color: p.color, role: p.role, info: p.metadata[PARTY_KEY] as PartyMember["info"] });
  const words = (members: PartyMember[], rule?: TableRules["effects"], who: string[] = ["ann", "ben", "o1", "chair"]) => {
    const here = { members, role: "PLAYER" as const, me: "p1", rule };
    const all = [...creaturesHere({ items, ...here }), plainCreature(items[3], here)];
    return askingWords(all.filter((c) => who.includes(c.token!)));
  };

  it("the GM, for everybody but the player's own character", () => {
    const all = [ANN, BEN, GM].map(member);
    expect(words(all)).toEqual({ button: "Put it on ann and ask the GM", hint: "The GM decides what goes on ben, o1 and chair." });
    expect(words(all, undefined, ["ann"])).toBeUndefined();
    expect(words(all, "monsters")!.hint).toBe("The GM decides what goes on o1 and chair.");
    expect(words(all, "free")).toBeUndefined();
  });

  it("right under a name it isn't said again, and a person is no \"it\"", () => {
    const all = creaturesHere({ items, members: [ANN, BEN, GM].map(member), role: "PLAYER", me: "p1" });
    const under = (...who: string[]) => askingWords(all.filter((c) => who.includes(c.token!)), true)!.hint;
    expect([under("ben"), under("o1"), under("ben", "o1")]).toEqual(["The GM decides what goes on them.", "The GM decides what goes on it.", "The GM decides what goes on them."]);
  });

  it("without a GM, whoever's character it is; nothing goes on a monster", () => {
    const all = [ANN, BEN].map(member);
    expect(words(all)).toEqual({ button: "Put it on ann and ask Ben", hint: "Ben decides what goes on ben. The GM isn't here, so nothing goes on o1 and chair now." });
    expect(words(all, "free", ["o1"])).toEqual({ button: "", hint: "The GM isn't here, so nothing goes on o1 now." });
  });
});

describe("what another player may change on a sheet here", () => {
  const ann = { id: "p1", info: has("ann") };
  const effect = (id: string, from: string | undefined, name = "Bless") => ({ id, at: 1, name, left: 10, conc: true, by: from ? { id: from, name: from } : undefined }) as OwnEffect;
  const mine = [effect("a", "ch-ann"), effect("b", "ch-ben"), effect("c", undefined, "Rage")];

  it("what's from their own character: end it, change how long it lasts, and take that back", () => {
    expect(theirsToSay({ end: ["a"] }, ann, mine)).toEqual({ end: ["a"] });
    expect(theirsToSay({ set: { id: "a", left: 3, conds: ["paralyzed"] } }, ann, mine)).toEqual({ set: { id: "a", left: 3 } });
    // As it was, whatever the message says
    expect(theirsToSay({ add: [{ ...mine[0], name: "Paralyzed" }] }, ann, mine.slice(1))).toEqual({ add: [mine[0]] });
    expect(theirsToSay({ add: [mine[0]] }, { id: "p2", info: has("ben") }, mine.slice(1))).toBeUndefined();
    // Over already
    expect(theirsToSay({ end: ["gone"] }, ann, mine)).toEqual({});
  });

  it("nothing else", () => {
    for (const note of [{ end: ["b"] }, { end: ["a", "c"] }, { set: { id: "b", left: 1 } }, { add: [effect("new", "ch-ann")] }, { end: ["a"], conc: { name: null } }, { pass: { rounds: 600 } }, { struck: { n: 5 } }, { say: "Hello" }]) {
      expect(theirsToSay(note, ann, mine), JSON.stringify(note)).toBeUndefined();
    }
    // Nobody knows yet which characters they have
    expect(theirsToSay({ end: ["a"] }, { id: "p1", info: undefined }, mine)).toBeUndefined();
  });
});

describe("a token without a sheet or a stat block", () => {
  const conditions = () => conditionsByToken(table.items).get("chair") ?? [];
  const chair = { token: "chair", name: "The chair" };

  it("can have a condition, and it's taken back", async () => {
    table.setItems([image("chair")]);
    const put = await putEffect({ name: "Exhaustion", pick: "2", targets: [chair] });
    expect([put.on, put.off, conditions()]).toEqual([["The chair"], [], ["exhaustion"]]);
    await takeBack(put.made);
    expect(conditions()).toEqual([]);
  });

  it("keeps one it had already when that's taken back", async () => {
    table.setItems([image("chair")]);
    await putEffect({ name: "Prone", targets: [chair] });
    const again = await putEffect({ name: "Prone", targets: [chair] });
    expect(again).toMatchObject({ on: ["The chair"], made: [] });
    await takeBack(again.made);
    expect(conditions()).toEqual(["prone"]);
  });

  it("has nothing else: it says what to do", async () => {
    table.setItems([image("chair")]);
    const cast = { name: "Bless", targets: [chair] };
    expect(putText(cast, await putEffect(cast))).toBe("The chair isn't in the turn order: add it there first.");
    const own = { name: "Prone", own: { ac: 2 }, targets: [chair] };
    expect((await putEffect(own)).off).toHaveLength(1);
    expect(conditions()).toEqual([]);
  });
});

describe("without a GM in the room", () => {
  const asker = { id: "p1", name: "Ann", role: "PLAYER" as const };
  const nameOf = async (id: string) => (id === "ch-ben" ? "ben" : undefined);
  const haste: Cast = { name: "Haste", source: { character: "ch-ann", name: "ann" }, targets: [{ character: "ch-ben", token: "ben", name: "ben" }], secret: true, fresh: true };

  it("another player is asked, once for each thing", async () => {
    table.me = BEN;
    table.others = [ANN];
    const first = await hearAsk(haste, asker, nameOf);
    expect(first).toMatchObject({ ok: true, waits: true });
    expect(await hearAsk(haste, asker, nameOf)).toEqual(first);
    expect(readPlayerAsks()).toMatchObject([{ id: first.about, from: { id: "p1", name: "Ann" }, character: "ch-ben", name: "ben", cast: { name: "Haste" } }]);
    // (What only a GM may say isn't kept)
    expect(readPlayerAsks()[0].cast.secret).toBeUndefined();
    dropPlayerAsk(first.about!);
    expect(readPlayerAsks()).toEqual([]);
    expect(await hearAsk({ ...haste, targets: [{ character: "ch-zoe" }] }, asker, nameOf)).toMatchObject({ ok: false });
  });

  it("...but not while the GM is here: then that's theirs to say", async () => {
    table.me = BEN;
    table.others = [ANN, GM];
    expect(await hearAsk(haste, asker, nameOf)).toEqual({ ok: false, text: "The GM decides that." });
    expect(readPlayerAsks()).toEqual([]);
  });

  it("an answer counts once, and only from whoever was asked", () => {
    noteSent({ id: "a1", to: "p2", who: "Ben", title: "Bless", character: "ch-ben", name: "ben" });
    expect([sentTo("a1", "p3"), sentTo("a2", "p2"), sentTo(undefined, "p2")]).toEqual([undefined, undefined, undefined]);
    expect([sentTo("a1", "p2"), sentTo("a1", "p2")]).toMatchObject([{ id: "a1" }, undefined]);
  });

  /** What the others are asked, each answered at once. */
  function answering(answer: (what: AskWhat, to: string) => Answer) {
    const heard: { to: string; what: AskWhat }[] = [];
    const stop = table.obr.broadcast.onMessage(ASK_CHANNEL, ({ data }) => {
      const m = data as { type: string; id: string; to: string; from: string; what: AskWhat };
      if (m.type !== "ask") return;
      heard.push({ to: m.to, what: m.what });
      table.say(ASK_CHANNEL, { type: "answer", id: m.id, to: m.from, from: m.to, answer: answer(m.what, m.to) }, BEN);
    });
    return { heard, stop };
  }

  it("a player's own at once, others' players are asked, and a monster has to wait for the GM", async () => {
    table.me = ANN;
    table.others = [BEN];
    const { heard, stop } = answering((what) => (what.op === "may" ? { ok: true, waits: true, about: "a7" } : { ok: true }));
    const cast: Cast = { name: "Bless", source: { character: "ch-ann", name: "ann" }, targets: [{ character: "ch-ann", name: "ann" }, { character: "ch-ben", name: "ben" }, { token: "o1", name: "o1" }] };
    const r = await placeEffect(cast, { role: "PLAYER" });
    stop();
    expect(r).toMatchObject({ text: "Bless on ann. Asked Ben: Bless for ben. The GM isn't here, so it isn't on o1: ask again when they're back.", waits: true, failed: false });
    expect(heard.map((h) => [h.to, h.what.op])).toEqual([
      ["p1", "sheet"],
      ["p2", "may"],
    ]);
    // It waits, until it's answered. (The spell is on Ann too: a no from Ben ends nobody's concentration)
    expect(readSent()).toEqual([{ id: "a7", at: expect.any(Number), to: "p2", who: "Ben", title: "Bless", character: "ch-ben", name: "ben" }]);
    expect([sentTo("a7", "p2")!.held, readSent()]).toEqual([undefined, []]);
  });

  it("asked twice it waits once, and whoever asked can take it back, as long as it isn't answered", async () => {
    // In Ben's browser
    table.me = BEN;
    table.others = [ANN];
    const { about } = await hearAsk(haste, asker, nameOf);
    expect((await hearAsk(haste, asker, nameOf)).about).toBe(about);
    expect([forgetAsk(about!, "p3"), readPlayerAsks().length]).toEqual([false, 1]);
    expect([forgetAsk(about!, asker.id), readPlayerAsks().length, forgetAsk(about!, asker.id)]).toEqual([true, 0, false]);
    // In Ann's
    const sent = { id: about!, to: "p2", who: "Ben", title: "Haste", character: "ch-ben", name: "ben" };
    noteSent(sent);
    noteSent(sent);
    expect(readSent()).toHaveLength(1);
    dropSent(about!);
    expect(readSent()).toEqual([]);
  });

  it("a spell just cast on one other alone: after a no there's nothing to concentrate on", async () => {
    table.me = ANN;
    table.others = [BEN];
    const { stop } = answering(() => ({ ok: true, waits: true, about: "a8" }));
    const cast: Cast = { name: "Haste", source: { character: "ch-ann", name: "ann" }, targets: [{ character: "ch-ben", name: "ben" }] };
    await placeEffect({ ...cast, fresh: true }, { role: "PLAYER" });
    expect(sentTo("a8", "p2")!.held).toEqual({ character: "ch-ann", name: "Haste" });
    // One more on a spell that's there already, or one that needs none
    await placeEffect(cast, { role: "PLAYER" });
    expect(sentTo("a8", "p2")!.held).toBeUndefined();
    await placeEffect({ ...cast, name: "Mage Armor", fresh: true }, { role: "PLAYER" });
    expect(sentTo("a8", "p2")!.held).toBeUndefined();
    stop();
  });

  it("with the GM here only the GM is asked, and a silent one is said to be", async () => {
    table.me = ANN;
    table.others = [BEN, GM];
    const { heard, stop } = answering(() => ({ ok: true, waits: true, text: "Asked the GM: Bless for ben." }));
    const cast: Cast = { name: "Bless", source: { character: "ch-ann" }, targets: [{ character: "ch-ben", name: "ben" }] };
    expect(await placeEffect(cast, { role: "PLAYER" })).toMatchObject({ text: "Asked the GM: Bless for ben.", waits: true });
    expect(heard.map((h) => h.to)).toEqual([THE_GM]);
    stop();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const silent = placeEffect(cast, { role: "PLAYER" });
    await vi.advanceTimersByTimeAsync(5000);
    vi.useRealTimers();
    expect(await silent).toEqual({ text: "The GM's browser didn't answer. Try again in a moment.", failed: true });
  });
});
