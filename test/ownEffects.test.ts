// @vitest-environment jsdom
/**
 * Effects a character's sheet keeps itself, and what its player's browser
 * does about the turn order: hit points, turns, notes from the GM's browser.
 */
import "fake-indexeddb/auto";
import type { Item } from "@owlbear-rodeo/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { rawFixture } from "./helpers";
import { table } from "./fakeOwlbear";
import { type CombatState, type Effect, addCombatants, emptyCombat, startCombat, nextTurn } from "../src/dm/combat";
import { turnsBetween } from "../src/dm/turns";
import { FIGHT_KEY, LINK_KEY, type TokenVitals, VITALS_KEY, pluginId } from "../src/obr/ids";
import { followMyCharacters } from "../src/obr/myCharacters";
import { leaveNote, readInbox } from "../src/obr/inbox";
import { conditionsByToken } from "../src/dm/conditionNames";
import { situationOf } from "../src/sheet/onCharacter";
import { type OwnEffect, afterRest, countDown, ownFrom, putOn } from "../src/sheet/ownEffects";
import { CharacterStore, followTableRules, setIgnored } from "../src/sheet/store";
import { DEFAULT_SETTINGS, writeJSON } from "../src/storage";

const ID = "TestCreature12345";

async function makeStore() {
  const store = new CharacterStore(ID, { settings: DEFAULT_SETTINGS, account: undefined });
  await store.load({ live: false });
  return store;
}
const hp = (s: CharacterStore) => {
  const h = s.hitPoints()!;
  return [h.value, h.max, Number(s.sheet!.tempHp!.value)];
};
const names = (s: CharacterStore) => s.effects.map((e) => e.name);
const give = (s: CharacterStore, name: string, told: Partial<Parameters<typeof ownFrom>[0]> = {}, by?: OwnEffect["by"]) => s.addEffects([ownFrom({ name, ...told }, by)]).added[0];

beforeEach(() => {
  table.reset();
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(rawFixture()), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
});

describe("at 0 hit points", () => {
  afterEach(() => followTableRules(() => true));
  const max = 60;
  const fell = async () => {
    const s = await makeStore();
    expect(hp(s)[1]).toBeLessThan(max);
    give(s, "Bless");
    s.changeHealth(hp(s)[0] + hp(s)[2]);
    return s;
  };

  it("is unconscious and prone, and awake again with healing, though still on the ground", async () => {
    const s = await fell();
    expect([hp(s)[0], names(s), s.state.concentration, s.vitals().ds]).toEqual([0, ["Unconscious", "Prone"], undefined, [0, 0]]);
    expect(conditionsByToken([{ id: "t", metadata: { [LINK_KEY]: { characterId: ID, ownerId: "me" }, [VITALS_KEY]: { ...s.vitals(), updatedAt: 1 } } } as unknown as Item]).get("t") ?? []).toEqual([]);
    s.changeHealth(-3);
    expect([hp(s)[0], names(s), s.vitals().ds]).toEqual([3, ["Prone"], undefined]);
    // Down once more: it's prone already
    s.changeHealth(3);
    expect(names(s)).toEqual(["Prone", "Unconscious"]);
  });

  it("fails a death save when it's hurt, two for a critical hit, and starts over once it's healed", async () => {
    const s = await fell();
    s.changeHealth(4);
    expect(s.vitals().ds).toEqual([0, 1]);
    const say = s.takeNotes([{ id: "a", t: 1, struck: { n: 6, crit: true } }]);
    expect(say).toEqual([`${s.sheet!.name} was hurt at 0 hit points: two failed death saves, for a critical hit. That's 3: ${s.sheet!.name} is dead.`]);
    expect(s.takeNotes([{ id: "b", t: 1, struck: { n: 6 } }])).toEqual([]);
    expect(s.takeNotes([{ id: "c", t: 1, struck: { n: 0, back: 2 } }])).toEqual([`${s.sheet!.name}: 2 failed death saves are taken back.`]);
    expect(s.vitals().ds).toEqual([0, 1]);
    // Stable, and hurt again: it isn't stable any more
    s.setDeathCount(3, 1);
    s.takeNotes([{ id: "d", t: 1, struck: { n: 2 } }]);
    expect(s.deathCount()).toMatchObject({ successes: 0, failures: 2 });
    s.changeHealth(-1);
    expect(s.deathCount()).toMatchObject({ successes: 0, failures: 0 });
  });

  it("dies outright from as much damage again as its maximum", async () => {
    const s = await makeStore();
    s.changeHealth(hp(s)[0] + hp(s)[2] + hp(s)[1]);
    expect(s.deathCount().failures).toBe(3);
    const t = await makeStore();
    t.changeHealth(-1);
    t.changeHealth(hp(t)[0] + hp(t)[2] + hp(t)[1] - 1);
    expect(t.deathCount().failures).toBe(0);
  });

  it("is left alone where the GM switched that off", async () => {
    followTableRules(() => false);
    const s = await fell();
    s.changeHealth(4);
    expect([hp(s)[0], names(s), s.deathCount().failures]).toEqual([0, [], 0]);
  });
});

describe("a blow the GM takes back", () => {
  let n = 0;
  /** The GM's browser changes the hit points on its token. */
  const onToken = (s: CharacterStore, left: number, temp = 0) => {
    const [value, maxHp, tempHp] = hp(s);
    s.editFromToken({ token: "t1", at: ++n, was: { hp: value, tempHp, maxHp }, now: { hp: left, tempHp: temp, maxHp } });
  };
  const undo = (s: CharacterStore, left: number, temp = 0) => s.takeNotes([{ id: `u${++n}`, t: 1, blow: { hp: left, temp } }]);
  /** Raging or concentrating, and then it's hit. */
  const downed = async (name: string) => {
    localStorage.clear();
    const s = await makeStore();
    give(s, name);
    onToken(s, 0);
    expect([hp(s)[0], names(s), s.state.concentration]).toEqual([0, ["Unconscious", "Prone"], undefined]);
    return s;
  };
  const goesOn = (s: CharacterStore, name: string) => [`${s.sheet!.name}: the GM took a blow back. ${name} goes on.`];

  it.each([
    ["Rage", undefined],
    ["Bless", "Bless"],
  ])("never happened: %s goes on, and the character is on its feet", async (name, conc) => {
    for (const noteFirst of [true, false]) {
      const s = await downed(name);
      if (!noteFirst) onToken(s, 34, 5);
      expect(undo(s, 0)).toEqual(goesOn(s, name));
      if (noteFirst) onToken(s, 34, 5);
      expect([hp(s), names(s), s.state.concentration?.name]).toEqual([[34, 44, 5], [name], conc]);
      // Once is enough
      expect([undo(s, 0), names(s)]).toEqual([[], [name]]);
    }
  });

  it("is told from the others by the hit points it left", async () => {
    const s = await downed("Rage");
    onToken(s, 10);
    onToken(s, 3);
    // That one didn't end anything
    expect([undo(s, 3), names(s)]).toEqual([[], ["Prone"]]);
    expect([undo(s, 0), names(s)]).toEqual([goesOn(s, "Rage"), ["Rage"]]);
  });

  it("doesn't bring back what's on again anyway, or needs the concentration that's on something else by now", async () => {
    const s = await downed("Rage");
    onToken(s, 10);
    give(s, "Rage");
    expect([undo(s, 0), names(s)]).toEqual([[], ["Rage"]]);
    const t = await downed("Bless");
    onToken(t, 10);
    give(t, "Web", { place: true });
    expect([undo(t, 0), names(t), t.state.concentration?.name]).toEqual([[], ["Web"], "Web"]);
  });

  it("doesn't bring back what would be over by now", async () => {
    for (const later of [(s: CharacterStore) => s.passTime(1), (s: CharacterStore) => s.rest("shortRest")]) {
      const s = await downed("Rage");
      later(s);
      expect([undo(s, 0), names(s)]).toEqual([[], ["Unconscious", "Prone"]]);
    }
  });
});

describe("taking one off by hand", () => {
  it("can be undone: what it gave, the concentration, and what followed on it", async () => {
    const s = await makeStore();
    const before = hp(s);
    give(s, "Haste");
    const aid = give(s, "Aid", { level: 2 }, { name: "Ann" });
    const heroism = give(s, "Heroism", { num: 4 });
    // Heroism took the place of Haste's concentration
    expect([names(s).sort(), s.state.concentration?.name]).toEqual([["Aid", "Heroism", "Lethargy"], "Heroism"]);
    const with5 = hp(s);
    const undoAid = s.removeEffects([aid.id])!;
    expect(hp(s)[1]).toBe(before[1]);
    undoAid();
    expect([hp(s), names(s).sort()]).toEqual([with5, ["Aid", "Heroism", "Lethargy"]]);
    const undo = s.removeEffects([heroism.id])!;
    expect([names(s).includes("Heroism"), s.state.concentration]).toEqual([false, undefined]);
    undo();
    expect([names(s).includes("Heroism"), s.state.concentration?.name]).toEqual([true, "Heroism"]);
    // Twice changes nothing
    undo();
    expect(names(s).filter((n) => n === "Heroism")).toHaveLength(1);
    expect(s.removeEffects(["nothing"])).toBeUndefined();
  });

  it("takes back Haste's lethargy, and temporary hit points come back", async () => {
    const s = await makeStore();
    s.setTempHitPoints(0);
    const haste = give(s, "Haste");
    const undo = s.removeEffects([haste.id])!;
    expect(names(s)).toEqual(["Lethargy"]);
    undo();
    expect(names(s)).toEqual(["Haste"]);
    const life = give(s, "False Life", {}, { name: "Ann" });
    const temp = hp(s)[2];
    expect(temp).toBeGreaterThan(0);
    const back = s.removeEffects([life.id])!;
    expect(hp(s)[2]).toBe(0);
    back();
    expect(hp(s)[2]).toBe(temp);
  });
});

describe("what the DiceCloud sheet counts itself", () => {
  const root = { id: ID, collection: "creatures" };
  const ONE = { calculation: "1", value: 1, parseNode: { parseType: "constant", valueType: "number", value: 1 }, valueNode: { parseType: "constant", valueType: "number", value: 1 } };
  /** The fixture with something more on it, and what's in that. */
  const withProps = (...more: Record<string, unknown>[]) => {
    const raw = rawFixture() as unknown as { creatureProperties: Record<string, unknown>[] };
    const parent = raw.creatureProperties.find((p) => p.type === "item")!.parentId;
    raw.creatureProperties.push(...more.map((m, i) => ({ _id: `more${i}`, root, tags: [], left: 9000 + i, right: 9000 + i, parentId: parent, ...m })));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(raw), { status: 200, headers: { "Content-Type": "application/json" } })));
  };
  const cloak = (more: Record<string, unknown> = {}) => ({ _id: "cloak", type: "item", name: "Cloak of Protection", quantity: 1, equipped: true, ...more });
  const bonus = (parentId: string, more: Record<string, unknown> = {}) => ({ type: "effect", name: "AC", operation: "add", amount: ONE, stats: ["armor"], parentId, ...more });

  it("a cloak that's worn isn't added again; one in the bag is", async () => {
    withProps(cloak(), bonus("cloak"));
    const worn = await makeStore();
    expect(worn.ownEffects()).toEqual(["Cloak of Protection"]);
    give(worn, "Cloak of Protection");
    const on = situationOf(worn, { items: [] } as never, "PLAYER", true);
    expect([on.effects.map((e) => e.name), on.counted, on.onSheet]).toEqual([["Cloak of Protection"], [], ["cloak of protection"]]);

    withProps(cloak({ equipped: false }), bonus("cloak", { inactive: true }));
    const packed = await makeStore();
    expect(packed.ownEffects()).toEqual([]);
    give(packed, "Cloak of Protection");
    expect(situationOf(packed, { items: [] } as never, "PLAYER", true).counted).toHaveLength(1);
  });

  it("knows a shield from the spell, a feature from what it does when it's used, and a description from numbers", async () => {
    withProps(
      { _id: "shield", type: "item", name: "Shield", quantity: 1, equipped: true },
      bonus("shield"),
      { _id: "aura", type: "feature", name: "Aura of Protection" },
      bonus("aura"),
      // A rage's numbers wait inside its action
      { _id: "rage", type: "feature", name: "Rage" },
      bonus("rage"),
      { _id: "courage", type: "feature", name: "Aura of Courage" },
      bonus("courage", { operation: "conditional", text: "can't be frightened" }),
      { _id: "sneak", type: "feature", name: "Sneak Attack" },
      bonus("sneak"),
      { _id: "holy", type: "feature", name: "Aura of Devotion" },
      bonus("holy", { inactive: true }),
    );
    const store = await makeStore();
    expect(store.ownEffects()).toEqual(["Aura of Protection"]);
  });
});

describe("a list of effects", () => {
  const e = (name: string, more: Partial<OwnEffect> = {}): OwnEffect => ({ id: name + (more.pick ?? ""), name, at: 0, ...more });

  it("has each thing once: the same again starts over, another choice is another thing", () => {
    let list = putOn([], e("Bless", { left: 3 }));
    list = putOn(list, { ...e("Bless", { left: 10 }), id: "b2" });
    expect(list.map((x) => [x.id, x.left])).toEqual([["b2", 10]]);
    list = putOn(list, e("Hex", { pick: "Wisdom" }));
    list = putOn(list, e("Hex", { pick: "Strength" }));
    // Its own side of a Hex on somebody isn't being hexed
    list = putOn(list, e("Hex", { id: "mine", pick: "Strength", mine: true, onto: "Goblin" }));
    expect(list).toHaveLength(4);
  });

  it("counts down at the start or the end of a turn, once for each turn", () => {
    const list = [e("Shield", { left: 1 }), e("Bless", { left: 2 }), e("Lethargy", { left: 1, when: "end" }), e("Poisoned")];
    const a = countDown(list, "start", "f:1:x");
    expect([a.ended.map((x) => x.name), a.list.map((x) => [x.name, x.left])]).toEqual([["Shield"], [["Bless", 1], ["Lethargy", 1], ["Poisoned", undefined]]]);
    expect(countDown(a.list, "start", "f:1:x").list).toEqual(a.list);
    expect(countDown(a.list, "end", "f:1:x").ended.map((x) => x.name)).toEqual(["Lethargy"]);
    expect(countDown(a.list, "start", "f:2:x").ended.map((x) => x.name)).toEqual(["Bless"]);
  });

  it("a short rest takes an hour, a long one eight, a level of exhaustion and what lasts until one", () => {
    const list = [
      e("Mage Armor", { left: 4800 }),
      e("Hex", { left: 600, conc: true }),
      e("Freedom of Movement", { left: 601 }),
      e("Exhaustion", { pick: "3" }),
      e("Back from the dead", { pick: "−1" }),
      e("Maximum hit points lowered", { num: 7 }),
      e("Poisoned"),
      e("Geas", { left: 432000 }),
    ];
    const short = afterRest(list, "shortRest");
    expect([short.ended.map((x) => x.name), short.list.find((x) => x.name === "Mage Armor")!.left]).toEqual([["Hex"], 4200]);
    const long = afterRest(list, "longRest");
    expect(long.ended.map((x) => x.name)).toEqual(["Mage Armor", "Hex", "Freedom of Movement", "Back from the dead", "Maximum hit points lowered"]);
    expect(long.list.map((x) => [x.name, x.pick, x.left])).toEqual([
      ["Exhaustion", "2", undefined],
      ["Poisoned", undefined, undefined],
      ["Geas", undefined, 432000 - 4800],
    ]);
  });
});

describe("a character's own effects", () => {
  it("Aid: 5 more, first to go, healed back, and gone with it", async () => {
    const s = await makeStore();
    const [value, max, temp] = hp(s);
    expect([value, max, temp]).toEqual([34, 44, 5]);
    const aid = give(s, "Aid", { level: 2 });
    expect(hp(s)).toEqual([39, 49, 5]);
    s.changeHealth(-20);
    expect(hp(s)).toEqual([49, 49, 5]);
    s.changeHealth(8); // 5 temporary, 3 of the extra ones
    expect(hp(s)).toEqual([46, 49, 0]);
    // Kept through a reload
    expect(hp(await makeStore())).toEqual([46, 49, 0]);
    s.endEffects([aid.id]);
    expect(hp(s)).toEqual([44, 44, 0]);
    expect(s.vitals()).toMatchObject({ hp: 44, maxHp: 44, quiet: expect.any(Number) });
  });

  it("a lowered maximum takes hit points with it, without being hurt; a rest brings it back", async () => {
    const s = await makeStore();
    give(s, "Bless");
    give(s, "Exhaustion", { pick: "4" });
    expect(hp(s)).toEqual([22, 22, 5]);
    expect(s.state.concentrationChecks ?? []).toEqual([]);
    s.rest("longRest");
    expect([hp(s).slice(0, 2), s.effects.map((e) => [e.name, e.pick])]).toEqual([[44, 44], [["Exhaustion", "3"]]]);
  });

  it("temporary hit points: only if they're more, and gone with what gave them", async () => {
    const s = await makeStore();
    const r = s.addEffects([ownFrom({ name: "Armor of Agathys", level: 2 })]);
    expect([r.gifts, hp(s)[2]]).toEqual([[{ effect: "Armor of Agathys", temp: { total: 10, text: "10", kept: true } }], 10]);
    // Used up: it's over
    s.changeHealth(10);
    expect([names(s), hp(s)]).toEqual([[], [34, 44, 0]]);
    give(s, "Armor of Agathys", { level: 1 });
    s.changeHealth(2);
    expect(hp(s)[2]).toBe(3);
    s.endEffects(s.effects.map((e) => e.id));
    expect(hp(s)[2]).toBe(0);
  });

  it("concentration: one spell at a time, ended by damage that drops it, a failed save, being stunned", async () => {
    const s = await makeStore();
    give(s, "Bless");
    expect(s.state.concentration?.name).toBe("Bless");
    give(s, "Haste");
    // Haste leaves nobody tired who didn't have it
    expect([names(s), s.state.concentration?.name]).toEqual([["Haste"], "Haste"]);
    s.changeHealth(6);
    expect(s.state.concentrationChecks).toMatchObject([{ dc: 10 }]);
    s.resolveConcentrationCheck(false);
    expect([names(s), s.state.concentration]).toEqual([["Lethargy"], undefined]);
    give(s, "Shield of Faith");
    give(s, "Stunned");
    expect(names(s)).toEqual(["Lethargy", "Stunned"]);
    // From somebody else: their concentration, not its own
    give(s, "Hold Person", { dc: 14 }, { id: "ch-ann", name: "Ann" });
    expect(s.state.concentration).toBeUndefined();
    expect(s.vitals().fx!.map((e) => [e.name, e.by?.name])).toContainEqual(["Hold Person", "Ann"]);
  });

  it("casting the same spell again starts it over; a smite's burning still needs it once it's used", async () => {
    const s = await makeStore();
    const smite = give(s, "Searing Smite");
    s.endEffects([smite.id], "used");
    expect([names(s), s.state.concentration?.name]).toEqual([[], "Searing Smite"]);
    const shield = give(s, "Thunderous Smite");
    s.endEffects([shield.id], "used");
    expect(s.state.concentration).toBeUndefined();
  });

  it("being hurt ends some of them and wakes sleepers", async () => {
    const s = await makeStore();
    give(s, "Sleep", {}, { name: "Ann" });
    give(s, "Essence of Ether");
    expect(situationOf(s, { items: [] }, "PLAYER", true).effects.map((e) => e.name)).toEqual(["Sleep", "Essence of Ether"]);
    s.changeHealth(1);
    expect(s.effects.map((e) => [e.name, e.conds])).toEqual([["Essence of Ether", ["poisoned"]]]);
  });

  it("turns: what it gets by itself, and what runs out, once each", async () => {
    const s = await makeStore();
    s.setTempHitPoints(0);
    give(s, "Heroism", { num: 3 });
    give(s, "Shield");
    const first = s.takeTurn("start", "f:1:x");
    expect([first.gifts.map((g) => g.temp?.total), first.ended.map((e) => e.name), hp(s)[2]]).toEqual([[3], ["Shield"], 3]);
    s.changeHealth(2);
    expect(s.takeTurn("start", "f:1:x")).toEqual({ ended: [], gifts: [] });
    expect(hp(s)[2]).toBe(1);
    s.takeTurn("start", "f:2:x");
    expect(hp(s)[2]).toBe(3);
    s.endConcentration();
    expect([names(s), hp(s)[2]]).toEqual([[], 0]);
  });

  it("two pages of one browser don't undo each other", async () => {
    const a = await makeStore();
    const b = await makeStore();
    give(a, "Mage Armor");
    // (Storage events only reach other pages: `b` hears nothing here)
    give(b, "Shield of Faith");
    a.changeHealth(3);
    expect(names(await makeStore())).toEqual(["Mage Armor", "Shield of Faith"]);
    expect(hp(await makeStore())[2]).toBe(2);
  });
});

// ---------------------------------------------------------------------------

const INBOX = pluginId("inbox");
function token(metadata: Record<string, unknown> = {}): Item {
  return { id: "t1", type: "IMAGE", name: "Thorin", visible: true, layer: "CHARACTER", metadata: { [LINK_KEY]: { characterId: ID, name: "Thorin", ownerId: "p1" }, ...metadata } } as unknown as Item;
}
function fightWith(effects: Partial<Effect>[], from?: CombatState): CombatState {
  const s = from ?? emptyCombat("f1", 0);
  if (!from) {
    addCombatants(s, [
      { id: "orc", kind: "monster", name: "Orc", tokenId: "o1", initiative: 20, initBonus: 0, order: 0, conditions: [] },
      { id: "tho", kind: "character", name: "Thorin", tokenId: "t1", characterId: ID, initiative: 10, initBonus: 0, order: 0, conditions: [] },
    ]);
    startCombat(s);
  }
  s.effects = effects.map((e, i) => ({ id: `e${i}`, name: "?", targets: ["tho"], concentration: false, conditions: [], when: "start", round: 1, ...e }) as Effect);
  s.rev += 1;
  return s;
}

describe("a player's browser and the turn order", () => {
  let store: CharacterStore;
  let published: number;
  let stop: () => void;
  const scene = (s: CombatState | undefined, items: Item[] = [token()]) => {
    table.setItems(items);
    void table.obr.scene.setMetadata({ [FIGHT_KEY]: s });
  };
  const wait = (ms = 90) => table.settle(ms);

  beforeEach(async () => {
    table.me = { ...table.me, id: "p1", role: "PLAYER" };
    writeJSON("characters", [{ id: ID, name: "Thorin", addedAt: 1 }]);
    store = await makeStore();
    published = 0;
    stop = followMyCharacters({ me: () => ({ id: "p1", name: "P", color: "", role: "PLAYER", roomId: "room" }), storeFor: async () => store, publish: async () => void (published += 1) });
    // The scene store is one for the whole file: a scene opens again for each test
    table.openScene(false);
    await table.settle();
    table.openScene(true);
    await table.settle();
    return () => stop();
  });

  it("takes hit points an effect gives once, and gives them back when it ends", async () => {
    scene(fightWith([{ name: "Aid", level: 2 }]));
    await wait();
    expect(hp(store)).toEqual([39, 49, 5]);
    expect(published).toBeGreaterThan(0);
    // Seen again (another change to the fight, a reload)
    scene(fightWith([{ name: "Aid", level: 2 }, { name: "Bless" }]));
    await wait();
    expect(hp(store)).toEqual([39, 49, 5]);
    scene(fightWith([{ name: "Bless" }]));
    await wait();
    expect(hp(store)).toEqual([39, 44, 5]);
  });

  it("leaves alone what the GM's browser did, what's switched off, and what DiceCloud has already", async () => {
    scene(fightWith([{ name: "Aid", level: 2, gave: { tho: 0 } }]));
    await wait();
    // The maximum is up; the hit points come with the edit on the token
    expect(hp(store)).toEqual([34, 49, 5]);
    const edit = { token: "t1", at: 1, was: { hp: 34, tempHp: 5, maxHp: 44 }, now: { hp: 39, tempHp: 5, maxHp: 49 } };
    expect(store.editFromToken(edit)).toEqual({ n: 1, did: true });
    expect(hp(store)).toEqual([39, 49, 5]);
    // The same change again, from another tab or a token seen late
    expect(store.editFromToken(edit)).toEqual({ n: 1, did: false });
    expect(hp(store)).toEqual([39, 49, 5]);
    setIgnored(ID, "Heroes' Feast", true);
    scene(fightWith([{ name: "Heroes' Feast", num: 11 }]));
    await wait();
    expect(hp(store)).toEqual([39, 44, 5]);
  });

  it("temporary hit points on its turns, its own effects running out, and none of it twice", async () => {
    store.setTempHitPoints(0);
    give(store, "Shield");
    const s = fightWith([{ name: "Heroism", num: 4 }]);
    scene(s);
    await wait();
    expect([hp(store)[2], names(store)]).toEqual([0, ["Shield"]]);
    nextTurn(s); // Thorin's
    s.rev += 1;
    scene(s);
    await wait();
    expect([hp(store)[2], names(store), store.state.taken]).toEqual([4, [], { fight: "f1", effects: { e0: 4 } }]);
    expect(table.notices.join(" ")).toMatch(/4 temporary hit points \(Heroism\)\. Shield ended/);
    // The spell ends: what's left of them goes
    store.changeHealth(1);
    scene(fightWith([], s));
    await wait();
    expect(hp(store)[2]).toBe(0);
  });

  it("does what the GM's browser asks of the sheet, once, and takes the note off", async () => {
    const t = token();
    leaveNote(t.metadata, { id: "n1", t: 1, add: [{ id: "x1", name: "Poisoned", at: 1, left: 100 }] });
    leaveNote(t.metadata, { id: "n2", t: 2, conc: { name: "Bless" } });
    scene(undefined, [t]);
    await wait();
    expect([names(store), store.state.concentration?.name, readInbox(table.item("t1").metadata)]).toEqual([["Poisoned"], "Bless", []]);
    expect(table.item("t1").metadata[INBOX]).toBeUndefined();
    store.endEffects(["x1"]);
    // The same note again (it couldn't be taken off): nothing
    expect(store.takeNotes([{ id: "n1", t: 1, add: [{ id: "x1", name: "Poisoned", at: 1 }] }])).toEqual([]);
    expect(names(store)).toEqual([]);
    expect(store.takeNotes([{ id: "n3", t: 3, conc: { name: null, was: "Bless" }, say: "The GM ended it." }])).toEqual(["The GM ended it."]);
    expect(store.state.concentration).toBeUndefined();
    // It had moved on: nothing happens, and nothing's said
    give(store, "Haste");
    expect(store.takeNotes([{ id: "n4", t: 4, conc: { name: null, was: "Bless" }, say: "The GM ended it." }])).toEqual([]);
    expect(store.state.concentration?.name).toBe("Haste");
  });

  it("an effect that outlasts the fight goes on, with the hit points it gave", async () => {
    scene(fightWith([{ name: "Aid", level: 2 }]));
    await wait();
    store.changeHealth(7);
    expect(hp(store)).toEqual([37, 49, 0]);
    const t = token();
    leaveNote(t.metadata, { id: "n9", t: 1, add: [{ id: "e0", name: "Aid", level: 2, at: 1, left: 4000 }] });
    scene(fightWith([{ name: "Aid", level: 2 }]), [t]);
    await wait();
    expect([names(store), hp(store)]).toEqual([["Aid"], [37, 49, 0]]);
    // Then the fight is over
    table.say(pluginId("fight"), { v: 2, fight: null, id: "f1", rev: 99, at: Date.now() }, table.me);
    void table.obr.scene.setMetadata({ [FIGHT_KEY]: undefined });
    await wait(700);
    expect([names(store), hp(store), store.state.taken]).toEqual([["Aid"], [37, 49, 0], undefined]);
  });

  it("a spell somebody else holds ends when they let go of it", async () => {
    const caster = (conc: string | undefined, at: number): Item =>
      ({ id: "c1", type: "IMAGE", name: "Ann", layer: "CHARACTER", metadata: { [LINK_KEY]: { characterId: "ch-ann", name: "Ann", ownerId: "p2" }, [VITALS_KEY]: { conc, updatedAt: at } satisfies TokenVitals } }) as unknown as Item;
    store.addEffects([{ ...ownFrom({ name: "Bless" }, { id: "ch-ann", name: "Ann" }), id: "b1", at: Date.now() - 60_000 }]);
    scene(undefined, [token(), caster("Bless", 1)]);
    await wait();
    expect(names(store)).toEqual(["Bless"]);
    scene(undefined, [token(), caster(undefined, 2)]);
    await wait();
    expect(names(store)).toEqual([]);
    expect(table.notices.join(" ")).toMatch(/Bless ended, Ann stopped concentrating/);
  });
});

describe("turns between two looks", () => {
  const three = () => {
    const s = emptyCombat("f1", 0);
    addCombatants(s, ["a", "b", "c"].map((id, i) => ({ id, kind: "other" as const, name: id, initiative: 20 - i, initBonus: 0, order: 0, conditions: [] })));
    startCombat(s);
    return s;
  };
  const steps = (x: ReturnType<typeof turnsBetween>) => x.map((t) => `${t.quiet ? "(" : ""}${t.who} ${t.when} ${t.turn.split(":")[1]}${t.quiet ? ")" : ""}`);

  it("the end of one and the start of the next; those passed over; the next round", () => {
    const s = three();
    expect(steps(turnsBetween(undefined, s))).toEqual(["a start 1"]);
    const before = structuredClone(s);
    nextTurn(s);
    expect(steps(turnsBetween(before, s))).toEqual(["a end 1", "b start 1"]);
    expect(turnsBetween(s, structuredClone(s))).toEqual([]);
    const b = structuredClone(s);
    s.combatants.find((x) => x.id === "c")!.skip = true;
    nextTurn(s);
    expect(steps(turnsBetween(b, s))).toEqual(["b end 1", "(c start 1)", "(c end 1)", "a start 2"]);
    // Back a turn: nothing is undone
    expect(turnsBetween(s, b)).toEqual([]);
    expect(turnsBetween(s, undefined)).toEqual([]);
  });
});

describe("conditions on the token", () => {
  it("count beside the sheet's own, each once", async () => {
    const s = await makeStore();
    give(s, "Poisoned");
    const t = token({ [pluginId("conditions")]: ["poisoned", "prone"] });
    expect(conditionsByToken([t]).get("t1")).toEqual(["poisoned", "prone"]);
    const on = situationOf(s, { items: [t] }, "PLAYER", true);
    expect([on.effects.map((e) => [e.name, e.sheet]), on.conditions]).toEqual([[["Poisoned", true]], ["prone"]]);
    setIgnored(ID, "Prone", true);
    expect(situationOf(s, { items: [t] }, "PLAYER", true).counted.map((x) => (typeof x === "string" ? x : x.name))).toEqual(["poisoned", "Poisoned"]);
    expect(situationOf(s, { items: [t] }, "PLAYER", false).counted).toEqual([]);
  });

  it("don't bring back an effect that's over, while its picture is still on the map", async () => {
    const s = await makeStore();
    const t = token({ [pluginId("conditions")]: ["blessed", "prone"], [pluginId("shown")]: ["blessed"] });
    give(s, "Bless");
    const now = () => {
      const on = situationOf(s, { items: [t] }, "PLAYER", true);
      return [on.effects.map((e) => e.name), on.conditions, on.counted.map((x) => (typeof x === "string" ? x : x.name))];
    };
    expect(now()).toEqual([["Bless"], ["prone"], ["prone", "blessed", "Bless"]]);
    s.removeEffects(s.effects.map((e) => e.id));
    expect(now()).toEqual([[], ["prone"], ["prone"]]);
  });

  it("shows what the character concentrates on for somebody else, with nothing on itself", async () => {
    const s = await makeStore();
    const mine = token();
    const other = { ...token(), id: "t2", metadata: {} } as Item;
    const fight = emptyCombat("f1", 0);
    addCombatants(fight, [
      { id: "a", kind: "character", name: "Thorin", tokenId: "t1", characterId: ID, initBonus: 0 },
      { id: "b", kind: "custom", name: "Bob", tokenId: "t2", initBonus: 0 },
    ] as Parameters<typeof addCombatants>[1]);
    fight.effects.push({ id: "e1", name: "Barkskin", targets: ["b"], source: "a", concentration: true, conditions: [], turnsLeft: 600, when: "start", on: "a", round: 1, applied: {} } as Effect);
    const on = situationOf(s, { items: [mine, other], fight }, "PLAYER", true);
    expect(on.effects.map((e) => [e.name, e.source, e.mine, e.onto, e.concentration])).toEqual([["Barkskin", true, true, "Bob", true]]);
    // It's Bob's AC that changes, not the caster's
    expect(on.counted).toEqual([]);
  });
});
