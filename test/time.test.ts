// @vitest-environment jsdom
/** Time that passes outside a fight: an hour's walk, a rest the DM calls. */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { rawFixture } from "./helpers";
import { table } from "./fakeOwlbear";
import { FIGHT_KEY, LINK_KEY } from "../src/obr/ids";
import { MONSTER_KEY, readInstance } from "../src/dm/instances";
import { addTokens, beginCombat } from "../src/dm/fightStore";
import { letTimePass } from "../src/dm/time";
import { dmSet } from "../src/dm/store";
import { readInbox } from "../src/obr/inbox";
import { ownFrom, overAfter, timePasses } from "../src/sheet/ownEffects";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS } from "../src/storage";

const HOUR = 600;
const image = (id: string, metadata: Record<string, unknown>) => ({ id, type: "IMAGE", name: id, visible: true, metadata, layer: "CHARACTER", position: { x: 0, y: 0 }, image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" } }) as unknown as Item;

async function makeStore() {
  const store = new CharacterStore("TestCreature12345", { settings: DEFAULT_SETTINGS, account: undefined });
  await store.load({ live: false });
  return store;
}

beforeEach(async () => {
  table.reset();
  localStorage.clear();
  await dmSet("settings", {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(rawFixture()), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
});

describe("so many rounds go by", () => {
  it("takes them off what's counted, ends what has run out and leaves the rest", () => {
    const [bless, mage, blind] = [ownFrom({ name: "Bless" }), ownFrom({ name: "Mage Armor" }), ownFrom({ name: "Blinded", rounds: null })].map((e, i) => ({ ...e, id: `e${i}`, at: 1 }));
    const { list, ended } = timePasses([bless, mage, blind], HOUR);
    expect(ended.map((e) => e.name)).toEqual(["Bless"]);
    expect(list.map((e) => [e.name, e.left])).toEqual([
      ["Mage Armor", 8 * HOUR - HOUR],
      ["Blinded", undefined],
    ]);
  });

  it("knows which spells nobody can still be concentrating on", () => {
    expect(overAfter("Hold Person", 10)).toBe(true);
    expect(overAfter("Hold Person", 9)).toBe(false);
    // An hour, or a day from a higher slot: it may well go on
    expect(overAfter("Hex", HOUR)).toBe(false);
    expect(overAfter("Hex", 24 * HOUR)).toBe(true);
    expect(overAfter("Something of the DM's own", 8 * HOUR)).toBe(false);
  });
});

describe("a character's sheet", () => {
  it("ends what ran out and its concentration, and what it holds on somebody else", async () => {
    const s = await makeStore();
    s.addEffects([ownFrom({ name: "Bless" }), ownFrom({ name: "Mage Armor" })]);
    expect(s.state.concentration?.name).toBe("Bless");
    expect(s.passTime(10).map((e) => e.name)).toEqual(["Bless"]);
    expect([s.effects.map((e) => e.name), s.state.concentration]).toEqual([["Mage Armor"], undefined]);
    // Hold Person is on somebody else: the sheet only knows it concentrates on it
    s.takeNotes([{ id: "n1", t: Date.now(), conc: { name: "Hold Person" } }]);
    s.passTime(5);
    expect(s.state.concentration?.name).toBe("Hold Person");
    s.passTime(HOUR);
    expect(s.state.concentration).toBeUndefined();
  });

  it("is told by the DM's browser, once", async () => {
    const s = await makeStore();
    s.addEffects([ownFrom({ name: "Bless" })]);
    const note = { id: "n2", t: Date.now(), pass: { rounds: HOUR, say: "1 hour went by" } };
    expect(s.takeNotes([note])).toEqual(["1 hour went by. Over for Thorin Testbeard: Bless."]);
    expect(s.takeNotes([note])).toEqual([]);
  });
});

describe("everybody on the map", () => {
  const ogre = (id: string, fx: unknown[], conc?: string) => image(id, { [MONSTER_KEY]: { v: 2, u: `u-${id}`, t: id, m: "custom:ogre", mn: "Ogre", n: id, c: 0, hp: 59, max: 59, ac: 11, fx, conc } });
  const hero = (id: string) => image(id, { [LINK_KEY]: { characterId: `ch-${id}`, name: id, ownerId: "p1" } });

  it("monsters' effects run out on their tokens, and characters' sheets are told", async () => {
    table.setItems([ogre("o1", [ownFrom({ name: "Bless" }), ownFrom({ name: "Mage Armor" })], "Bless"), ogre("o2", []), hero("ann")]);
    const said = await letTimePass(HOUR, "1 hour");
    expect(said).toBe("1 hour went by. Over: Bless on o1.");
    const o1 = readInstance(table.item("o1"))!;
    expect(o1.fx?.map((e) => [e.name, e.left])).toEqual([["Mage Armor", 7 * HOUR]]);
    expect(o1.concentration).toBeUndefined();
    expect(readInbox(table.item("ann").metadata).map((n) => n.pass)).toEqual([{ rounds: HOUR, say: "1 hour went by" }]);
  });

  it("isn't for a fight, whose rounds count the time", async () => {
    table.setItems([ogre("o1", []), hero("ann")]);
    await addTokens(["o1", "ann"]);
    await beginCombat();
    expect(table.metadata[FIGHT_KEY]).toBeTruthy();
    await expect(letTimePass(HOUR, "1 hour")).rejects.toThrow(/fight/);
  });
});
