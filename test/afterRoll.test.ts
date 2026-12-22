// @vitest-environment jsdom
/** What follows a roll from the sheet: what ends, what goes on whom, what can still be added. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { rawFixture, ScriptedRoller } from "./helpers";
import { table } from "./fakeOwlbear";
import type { RollCard } from "../src/engine/rollCard";
import { type Situation } from "../src/engine/situation";
import { makeRoll } from "../src/obr/makeRoll";
import type { RollJob } from "../src/sheet/rollJobs";
import { resultOf } from "../src/sheet/rollJobs";
import { NOTHING_ON } from "../src/sheet/onCharacter";
import { ownFrom } from "../src/sheet/ownEffects";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS } from "../src/storage";
import { findDef } from "../src/rules";
import { verdictsOf } from "../src/ui/effects/Prompts";
import { diceFor, endAfter, endingsOf, entryFor, followOf, missingDice, offerLabel, offerPart, putSelf, stoppedBy } from "../src/ui/effects/after";

const ID = "TestCreature12345";
const LIST = "p0059xxxxxxxxxxx";

/** The test character with a few more things to use. */
function character(more: Record<string, unknown>[]) {
  const raw = rawFixture();
  const root = { id: ID, collection: "creatures" };
  (raw.creatureProperties as Record<string, unknown>[]).push(...more.map((p, i) => ({ _id: `x${i}`, tags: [], root, left: 140 + i, right: 140.5 + i, ...(p.type === "spell" ? { parentId: LIST, prepared: true } : {}), ...p })));
  return raw;
}
const levels = (name: string, level: number) => ({ type: "class", name, level, variableName: name.toLowerCase() });
const action = (name: string, more = {}) => ({ type: "action", name, actionType: "action", target: "self", ...more });
const spell = (name: string, level: number, more = {}) => ({ type: "spell", name, level, actionType: "action", target: "singleTarget", ...more });
const attack = { attackRoll: { calculation: "5", parseNode: { parseType: "constant", valueType: "number", value: 5 }, valueNode: { parseType: "constant", valueType: "number", value: 5 }, value: 5 } };

async function make(...more: Record<string, unknown>[]) {
  const raw = character(more);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(raw), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  const store = new CharacterStore(ID, { settings: DEFAULT_SETTINGS, account: undefined });
  await store.load({ live: false });
  return store;
}
const roll = (store: CharacterStore, job: RollJob, faces: Record<number, number[]> = {}, situation: Situation = store.counted()) =>
  makeRoll({ store, player: { id: "gm", name: "Gina", color: "#f00" }, job, chosen: 0, visibility: "public", situation, roller: new ScriptedRoller(faces), choose: async (o) => [o[0].id] });
const play = (store: CharacterStore, name: string, faces?: Record<number, number[]>, situation?: Situation) => {
  const prop = store.char!.props.find((p) => p.name === name && (p.type === "action" || p.type === "spell"))!;
  return roll(store, prop.type === "spell" ? { kind: "cast", propId: prop._id, options: { withoutSlot: true } } : { kind: "action", propId: prop._id }, faces, situation);
};
const me = { character: ID, name: "Thorin" };
const gm = (store: CharacterStore) => ({ role: "GM" as const, store });

beforeEach(() => {
  table.reset();
  localStorage.clear();
});

describe("what a feature or a spell puts on whom", () => {
  it("knows an action by its name, with what's in front of it", () => {
    expect(entryFor("Channel Divinity: Sacred Weapon")?.def.name).toBe("Sacred Weapon");
    expect(entryFor("Cunning Action: Hide")?.def.name).toBe("Hidden");
    expect(entryFor("Rage (Bear Totem)")?.def.name).toBe("Rage");
    // Not the spell Heal
    expect(entryFor("Lay on Hands: Heal")).toBeUndefined();
    expect(entryFor("Battleaxe")).toBeUndefined();
  });

  it("Rage and Shield go on the character by themselves, with what they do", async () => {
    const store = await make(action("Rage"), spell("Shield", 1), levels("Barbarian", 9));
    const rage = await play(store, "Rage");
    const f = followOf(rage.after, rage.card, store)!;
    // At 9th level it's +3
    expect([f.how, f.title, f.start.pick]).toEqual(["self", "Rage", "+3"]);
    const put = await putSelf(f, me, gm(store));
    expect(put.text).toMatch(/^Rage on Thorin/);
    expect(store.effects).toMatchObject([{ name: "Rage", pick: "+3", left: 10 }]);
    await put.undo!();
    expect(store.effects).toEqual([]);
    const shield = await play(store, "Shield");
    expect(followOf(shield.after, shield.card, store)).toMatchObject({ how: "self", start: { name: "Shield" } });
  });

  it("asks who a spell for others is on, with the caster's DC and what it rolled", async () => {
    const store = await make(spell("Bless", 1, { concentration: true }), spell("Hold Person", 2, { concentration: true }), spell("Ray of Enfeeblement", 2, { concentration: true, ...attack }), action("Bardic Inspiration"), levels("Bard", 5));
    const bless = await play(store, "Bless");
    expect(followOf(bless.after, bless.card, store)).toMatchObject({ how: "ask", start: { name: "Bless", level: 1 } });
    expect(store.state.concentration?.name).toBe("Bless");
    const hold = await play(store, "Hold Person");
    expect(followOf(hold.after, hold.card, store)!.start).toMatchObject({ dc: 12, level: 2 });
    const ray = await play(store, "Ray of Enfeeblement", { 20: [14] });
    expect(followOf(ray.after, ray.card, store)!.start.rolled).toEqual({ hit: 19, crit: undefined, pool: undefined });
    const inspire = await play(store, "Bardic Inspiration");
    expect(followOf(inspire.after, inspire.card, store)).toMatchObject({ how: "ask", start: { pick: "d8" } });
  });

  it("keeps a wall's time with its caster, and leaves alone what's over at once", async () => {
    const store = await make(spell("Wall of Stone", 5, { concentration: true }), spell("Fireball", 3), spell("Something homemade", 1), action("Longsword", attack));
    const wall = await play(store, "Wall of Stone");
    const f = followOf(wall.after, wall.card, store)!;
    expect(f.how).toBe("place");
    await putSelf(f, me, gm(store));
    expect(store.effects).toMatchObject([{ name: "Wall of Stone", place: true, conc: true, left: 100 }]);
    // It ends with the concentration
    store.endConcentration();
    expect(store.effects).toEqual([]);
    for (const name of ["Fireball", "Something homemade", "Longsword"]) {
      const r = await play(store, name);
      expect(followOf(r.after, r.card, store), name).toBeUndefined();
    }
  });

  it("asks for a choice, and leaves out what the action rolled itself", async () => {
    const damage = { type: "damage", name: "Divine Fury damage", parentId: "x1", damageType: "radiant", amount: { calculation: "1d6 + 2", parseNode: { parseType: "operator", operator: "+", left: { parseType: "roll", left: { parseType: "constant", valueType: "number", value: 1 }, right: { parseType: "constant", valueType: "number", value: 6 } }, right: { parseType: "constant", valueType: "number", value: 2 } } }, target: "target" };
    const store = await make(action("Shifting"), action("Divine Fury"), damage);
    const shift = await play(store, "Shifting");
    expect(followOf(shift.after, shift.card, store)).toMatchObject({ how: "ask", def: { on: "self" } });
    const fury = await play(store, "Divine Fury");
    expect(fury.card.entries.some((e) => e.kind === "damage")).toBe(true);
    expect(followOf(fury.after, fury.card, store)).toBeUndefined();
  });

  it("doesn't add what DiceCloud put on already", async () => {
    const store = await make(action("Rage"));
    const { after, card } = await play(store, "Rage");
    expect(followOf({ ...after, applied: ["Raging"] }, card, store)).toBeUndefined();
  });

  it("numbers come from the character, and dice for them are rolled", async () => {
    const store = await make(action("Inspiring Leader"), action("Radiant Soul"));
    const soul = await play(store, "Radiant Soul");
    await putSelf(followOf(soul.after, soul.card, store)!, me, gm(store));
    expect(store.effects).toMatchObject([{ name: "Radiant Soul", num: 5 }]);
  });
});

describe("what ends", () => {
  it("Invisibility with an attack or a spell, Sanctuary only with a harmful one", async () => {
    const store = await make(action("Longsword", attack), spell("Bless", 1), spell("Hold Person", 2), action("Dash about"));
    const give = () => store.addEffects([ownFrom({ name: "Invisibility" }, { name: "Ann" }), ownFrom({ name: "Sanctuary" }, { name: "Ann" })]);
    const after = async (name: string) => {
      store.endEffects(store.effects.map((e) => e.id), "undone");
      give();
      const r = await play(store, name);
      const what = endingsOf(r.after, r.card);
      return [what, await endAfter(what, [], NOTHING_ON, gm(store)), store.effects.map((e) => e.name)];
    };
    expect(await after("Dash about")).toEqual([[], [], ["Invisibility", "Sanctuary"]]);
    expect(await after("Bless")).toEqual([["cast"], ["Invisibility"], ["Sanctuary"]]);
    expect(await after("Hold Person")).toEqual([["cast", "harm"], ["Invisibility", "Sanctuary"], []]);
    expect(await after("Longsword")).toEqual([["attack"], ["Invisibility", "Sanctuary"], []]);
  });

  it("what a roll used up: Helped, once", async () => {
    const store = await make(action("Halberd", attack));
    store.addEffects([ownFrom({ name: "Helped", pick: undefined })]);
    const r = await play(store, "Halberd", { 20: [3, 17] });
    expect(r.after.used.map((u) => u.title)).toEqual(["Helped"]);
    expect(r.card.entries.find((e) => e.kind === "attack")).toMatchObject({ total: 22, advantage: 1 });
    expect(await endAfter([], r.after.used.map((u) => u.id), NOTHING_ON, gm(store))).toEqual(["Helped"]);
    expect(store.effects).toEqual([]);
  });

  it("an action that stops it: End Rage", async () => {
    const store = await make(action("End Rage"));
    const [rage] = store.addEffects([ownFrom({ name: "Rage" }), ownFrom({ name: "Bless" }, { name: "Ann" })]).added;
    const r = await play(store, "End Rage");
    expect(stoppedBy(r.after, store)).toEqual([rage.id]);
  });
});

describe("what can still be added to a roll", () => {
  const extra = (store: CharacterStore, card: Pick<RollCard, "entries" | "title">, offer: Parameters<typeof offerPart>[0], faces: Record<number, number[]>) => roll(store, { kind: "extra", title: offer.title, parts: [offerPart(offer, card)!] }, faces, []);

  it("Guidance adds its die to a check that's rolled already", async () => {
    const store = await make();
    store.addEffects([ownFrom({ name: "Guidance" }, { name: "Ann" })]);
    const str = store.sheet!.abilities.find((a) => a.variableName === "strength")!;
    const r = await roll(store, { kind: "check", propId: str._id }, { 20: [10] });
    const [offer] = r.after.offers;
    expect(offerLabel(offer)).toBe("Guidance: +1d4");
    const before = Number(r.card.entries.find((e) => e.kind === "check")!.total);
    const { card } = await extra(store, r.card, offer, { 4: [3] });
    expect(card).toMatchObject({ title: "Guidance", entries: [{ kind: "check", label: "Check now", total: before + 3 }] });
    expect(card.entries[0].breakdown).toContain("1d4 [3]");
  });

  it("another d20 keeps the better one, and takes something off a negative total too", async () => {
    const store = await make();
    const card = { title: "x", entries: [{ kind: "attack" as const, total: 12, natural: 7, breakdown: "" }] };
    const adv = { title: "Lucky", adv: 1 as const };
    expect(offerLabel(adv)).toBe("Lucky: roll another d20 and keep the better");
    expect((await extra(store, card, adv, { 20: [15] })).card.entries[0]).toMatchObject({ kind: "attack", total: 20, natural: 15 });
    expect((await extra(store, card, adv, { 20: [2] })).card.entries[0]).toMatchObject({ total: 12, natural: 7 });
    const low = { title: "x", entries: [{ kind: "save" as const, total: -1, natural: 1, dc: 12, breakdown: "" }] };
    expect((await extra(store, low, { title: "Cutting Words", dice: "-1d6" }, { 6: [4] })).card.entries[0]).toMatchObject({ total: -5, success: false, dc: 12 });
    // Nothing to add it to
    expect(offerPart(adv, { title: "x", entries: [] })).toBeUndefined();
  });

  it("damage goes on a card of its own, with its kind", async () => {
    const store = await make();
    const offer = { title: "Hex", dice: "1d6", damage: "necrotic", when: "against the hexed target" };
    expect(offerLabel(offer)).toBe("Hex: +1d6 necrotic");
    const { card } = await extra(store, { title: "Longsword", entries: [] }, offer, { 6: [5] });
    expect(card.entries).toMatchObject([{ kind: "damage", total: 5, damageType: "necrotic" }]);
  });

  it("offers a spell's own dice when the sheet has none for it", async () => {
    const store = await make(spell("Fireball", 3), spell("Magic Missile", 1), spell("Cure Wounds", 1), spell("Bless", 1), spell("Sleep", 1));
    const of = async (name: string) => {
      const r = await play(store, name);
      return missingDice(r.after, r.card, store);
    };
    expect(await of("Fireball")).toMatchObject({ label: "8d6 fire", parts: [{ dice: "8d6", as: "damage", type: "fire", save: { dc: 12, ability: "dexterity", half: true } }] });
    expect(await of("Magic Missile")).toMatchObject({ label: "3 × 1d4 + 1 force", parts: [{ label: "1" }, { label: "2" }, { label: "3" }] });
    expect(await of("Cure Wounds")).toMatchObject({ parts: [{ as: "healing" }] });
    expect(await of("Sleep")).toMatchObject({ label: "5d8 hit points of creatures", parts: [{ as: "roll" }] });
    expect(await of("Bless")).toBeUndefined();
    const { card } = await roll(store, { kind: "extra", title: "Fireball", parts: (await of("Fireball"))!.parts }, { 6: [1, 2, 3, 4, 5, 6, 1, 2] });
    expect(card.entries).toMatchObject([{ kind: "damage", total: 24, damageType: "fire", dc: 12, stat: "Dexterity", saveNote: "half on a success" }]);
  });
});

describe("a spell attack from an effect or for a spell the sheet has no dice for", () => {
  const dice = async (store: CharacterStore, name: string, chosen?: string) => {
    const r = await play(store, name);
    return missingDice(r.after, r.card, store, chosen);
  };

  it("rolls to hit first; a critical hit doubles the dice of that attack", async () => {
    const store = await make(spell("Guiding Bolt", 1), spell("Scorching Ray", 2));
    const bolt = (await dice(store, "Guiding Bolt"))!;
    // DC 12: +4 to hit
    expect(bolt).toMatchObject({ label: "attack and 4d6 radiant", parts: [{ dice: "4d6", attack: { bonus: 4, by: ["spell", "ranged"] } }] });
    const plain = await roll(store, { kind: "extra", title: "Guiding Bolt", parts: bolt.parts }, { 20: [11], 6: [1, 2, 3, 4] });
    expect(plain.card.entries).toMatchObject([
      { kind: "attack", label: "To Hit", total: 15, natural: 11 },
      { kind: "damage", total: 10, damageType: "radiant" },
    ]);
    expect(plain.after.attacked).toBe(true);
    const rays = (await dice(store, "Scorching Ray"))!;
    expect(rays.label).toBe("3 × attack and 2d6 fire");
    const crit = await roll(store, { kind: "extra", title: "Scorching Ray", parts: rays.parts }, { 20: [2, 20, 9], 6: [1, 1, 2, 2, 2, 2, 3, 3] });
    expect(crit.card.entries.filter((e) => e.kind !== "info").map((e) => [e.kind, e.total, !!e.crit])).toEqual([
      ["attack", 6, false],
      ["damage", 2, false],
      ["attack", 24, true],
      ["damage", 8, true],
      ["attack", 13, false],
      ["damage", 6, false],
    ]);
  });

  it("counts what's on the caster, and offers what goes with a hit", async () => {
    const store = await make(spell("Guiding Bolt", 1));
    const { parts } = (await dice(store, "Guiding Bolt"))!;
    const on = [{ name: "Bless" }, { name: "Hex", pick: "Wisdom", mine: true, onto: "Ogre" }, "poisoned"] as Situation;
    const r = await roll(store, { kind: "extra", title: "Guiding Bolt", parts }, { 20: [18, 3], 4: [2], 6: [1, 1, 1, 1] }, on);
    // Poisoned: the lower of the two, with Bless's 1d4
    expect(r.card.entries.find((e) => e.kind === "attack")).toMatchObject({ total: 3 + 4 + 2, advantage: -1 });
    expect(r.after.offers.map(offerLabel)).toEqual(["Hex (Wisdom) on Ogre: +1d6 necrotic"]);
  });

  it("without the save DC there's no attack to roll, only the dice", () => {
    const def = findDef("Guiding Bolt")!.def;
    expect(diceFor(def, {}, {}, undefined, { attack: true })).toMatchObject({ label: "4d6 radiant", parts: [{ attack: undefined }] });
    // An attack that was rolled already, and hit critically
    expect(diceFor(def, { level: 3 }, {}, 14, { crit: true })).toMatchObject({ label: "6d6 radiant", parts: [{ dice: "12d6", crit: true, attack: undefined }] });
  });

  it("goes by the choice that was made: Chromatic Orb's kind of damage", async () => {
    const store = await make(spell("Chromatic Orb", 1), spell("Destructive Wave", 5), spell("Symbol", 7));
    expect(await dice(store, "Chromatic Orb")).toMatchObject({ pick: "Acid", picks: ["Acid", "Cold", "Fire", "Lightning", "Poison", "Thunder"], label: "attack and 3d8 acid" });
    expect(await dice(store, "Chromatic Orb", "Thunder")).toMatchObject({ pick: "Thunder", label: "attack and 3d8 thunder" });
    expect(await dice(store, "Destructive Wave", "Necrotic")).toMatchObject({ parts: [{ type: "thunder", save: { ability: "constitution" } }, { type: "necrotic", save: undefined }] });
    // Only the rune of death has dice
    expect(await dice(store, "Symbol")).toMatchObject({ label: "10d10 necrotic" });
    expect(await dice(store, "Symbol", "Fear")).toBeUndefined();
  });

  it("Dragon's Breath is breathed by whoever it's on, with its caster's DC", () => {
    const def = findDef("Dragon's Breath")!.def;
    expect(diceFor(def, { pick: "Cold", level: 4 }, { level: 3 }, 15, { attack: true })).toMatchObject({ label: "5d6 cold", parts: [{ save: { dc: 15, ability: "dexterity", half: true } }] });
  });
});

describe("the GM's say on a player's spell", () => {
  const cast = (more: object) => ({ cast: { name: "x", targets: [{}, {}, {}], ...more } });

  it("compares the attack with each one's AC", () => {
    const three = [{ ac: 12 }, { ac: 16 }, {}];
    expect(verdictsOf({ attack: true, ...cast({ rolled: { hit: 15 } }) }, three)).toEqual([{ on: true, word: "hit" }, { on: false, word: "missed" }, { on: true }]);
    expect(verdictsOf({ attack: true, ...cast({ rolled: { hit: 15, crit: true } }) }, three).map((v) => v.on)).toEqual([true, true, true]);
    // Nobody said what was rolled
    expect(verdictsOf({ attack: true, ...cast({}) }, three)).toEqual([{ on: true }, { on: true }, { on: true }]);
    // Ray of Sickness: a hit still has a save to make
    expect(verdictsOf({ attack: true, save: "constitution", ...cast({ rolled: { hit: 15 } }) }, three)).toEqual([{ on: true }, { on: false, word: "missed" }, { on: true }]);
  });

  it("gives Sleep's hit points to those with the fewest", () => {
    expect(verdictsOf({ pool: true, ...cast({ rolled: { pool: 20 } }) }, [{ hp: 14 }, { hp: 7 }, undefined])).toEqual([{ on: false, word: "not reached" }, { on: true, word: "reached" }, { on: true }]);
    expect(verdictsOf({ save: "wisdom", ...cast({}) }, [{ hp: 14, ac: 10 }])).toEqual([{ on: true }]);
  });
});

describe("a save against an effect, rolled from the sheet", () => {
  it("says whether it's enough, when the DC is known", async () => {
    const store = await make();
    const wis = Number(store.sheet!.saves.find((s) => s.ability === "wisdom")!.value);
    const job = (dc?: number): RollJob => ({ kind: "against", ability: "wisdom", dc, name: "Hold Person" });
    const won = await roll(store, job(10), { 20: [15] });
    expect(won.card).toMatchObject({ title: "Hold Person", subtitle: "DC 10 Wisdom save" });
    expect(resultOf(won.card)).toEqual({ total: 15 + wis, ok: true });
    expect(won.card.entries[won.card.entries.length - 1].text).toBe("Shakes off Hold Person");
    expect(resultOf((await roll(store, job(30), { 20: [15] })).card)).toMatchObject({ ok: false });
    expect(resultOf((await roll(store, job(), { 20: [15] })).card)).toEqual({ total: 15 + wis, ok: undefined });
    // Paralyzed: a Strength or Dexterity save fails, whatever the dice say
    const failed = await roll(store, { kind: "against", ability: "dexterity", dc: 5, name: "Web" }, { 20: [19] }, ["paralyzed"]);
    expect(resultOf(failed.card)).toMatchObject({ ok: false });
    // A check to break free
    const check = await roll(store, { kind: "against", ability: "strength", check: true, dc: 12, name: "Entangle" }, { 20: [20] });
    expect(check.card).toMatchObject({ subtitle: "DC 12 Strength check" });
    expect(resultOf(check.card)?.ok).toBe(true);
  });
});
