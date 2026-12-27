// @vitest-environment jsdom
/**
 * Where DiceCloud's switches, buttons and buffs go on the sheet, and what a
 * rest gives back.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { rawFixture } from "./helpers";
import { propTitle } from "../src/dicecloud/normalize";
import type { DCProp } from "../src/dicecloud/types";
import { ownFrom } from "../src/sheet/ownEffects";
import { placesOf } from "../src/sheet/places";
import { restGives } from "../src/sheet/resting";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS, deleteSnapshot } from "../src/storage";
import { workedOut } from "../src/ui/Controls";
import { timesOver } from "../src/ui/DiceCloudBuff";
import { plainText } from "../src/ui/Markdown";

const ID = "TestCreature12345";
const LIST = "p0059xxxxxxxxxxx";
type Raw = Record<string, unknown>;

/** The test character with a few more things on it. */
async function make(...more: Raw[]) {
  const raw = rawFixture();
  (raw.creatureProperties as Raw[]).push(...more.map((p, i) => ({ tags: [], root: { id: ID, collection: "creatures" }, left: 200 + i, right: 200.5 + i, ...p })));
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(raw), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  const store = new CharacterStore(ID, { settings: DEFAULT_SETTINGS, account: undefined });
  await store.load({ live: false });
  return store;
}
const names = (list: readonly DCProp[]) => list.map((p) => propTitle(p));
async function places(...more: Raw[]) {
  const store = await make(...more);
  const p = placesOf(store.char!, store.sheet!);
  const at = (id: string) => {
    const c = p.at.get(id);
    return c && { switches: names(c.switches), buttons: names(c.buttons), cards: names(c.cards) };
  };
  return { ...p, at, buffs: p.buffs.map(names), switches: names(p.switches), moments: names(p.moments), dying: names(p.dying), others: names(p.others) };
}
const event = (name: string, more: Raw = {}) => ({ _id: name, type: "action", actionType: "event", name, ...more });
const toggle = (name: string, on: boolean) => ({ type: "toggle", name, showUI: true, ...(on ? { enabled: true } : { disabled: true }) });
const numbers = (parentId: string, more: Raw = {}) => ({ _id: `numbers of ${parentId}`, type: "effect", operation: "add", stats: ["armor"], amount: { value: 1 }, parentId, ...more });
/** What a library brings with a class: the player filled a slot with it. */
const slot = { _id: "slot", type: "propertySlot", name: "Class" };

beforeEach(async () => {
  localStorage.clear();
  await deleteSnapshot(ID);
});

describe("where DiceCloud's things go", () => {
  it("on what they sit in there, whatever they're called", async () => {
    const p = await places(
      { _id: "omen", type: "feature", name: "Omens" },
      { _id: "folder", type: "folder", name: "Rolls", parentId: "omen" },
      event("Omen 1", { parentId: "folder" }),
      event("Omen 2", { parentId: "folder" }),
      { _id: "load", ...toggle("Load all spells", true), parentId: LIST },
      numbers("load"),
      { _id: "ring", type: "item", name: "Ring of Many Things", quantity: 1, equipped: true },
      { _id: "glow", ...toggle("It glows", false), parentId: "ring" },
      { _id: "ward", type: "buff", name: "Ward" },
      event("Use the ward", { parentId: "ward" }),
    );
    expect(p.at("omen")).toEqual({ switches: [], buttons: ["Omen 1", "Omen 2"], cards: [] });
    expect(p.at(LIST)).toEqual({ switches: ["Load all spells"], buttons: [], cards: [] });
    expect(p.at("ring")).toEqual({ switches: ["It glows"], buttons: [], cards: [] });
    expect(p.at("ward")).toEqual({ switches: [], buttons: ["Use the ward"], cards: [] });
    expect(p.others).toEqual([]);
    // (The list's switch isn't something that's on the character)
    expect(p.switches).toEqual(["Raging"]);
  });

  it("buffs on the character are in the Effects box, copies of one together; so is a switch that counts now", async () => {
    const p = await places(
      { _id: "a", type: "buff", name: "Ward" },
      { _id: "b", type: "buff", name: "Ward" },
      { _id: "rage", type: "feature", name: "Fury" },
      { _id: "on", ...toggle("Furious", true), parentId: "rage" },
      numbers("on"),
      { _id: "off", ...toggle("Calm", false), parentId: "rage" },
    );
    expect(p.buffs).toEqual([["Blessed"], ["Ward", "Ward"]]);
    expect(p.switches).toEqual(["Raging", "Furious"]);
    expect(p.at("rage")!.switches).toEqual(["Furious", "Calm"]);
  });

  it("a moment that gives something back is with the rests, a button beside the death saves with those", async () => {
    const saves = (name: string) => ({ _id: name, type: "attribute", attributeType: "utility", name, variableName: name, total: 3, value: 0, parentId: "dying" });
    const p = await places({ _id: "dying", type: "folder", name: "Dying" }, saves("deathSaveSuccesses"), saves("deathSaveFails"), event("Knocked out", { parentId: "dying" }));
    expect(p.moments).toEqual(["Dawn"]);
    expect([p.dying, p.others]).toEqual([["Knocked out"], []]);
  });

  it("what belongs nowhere is for the quiet place, with what's in it", async () => {
    const p = await places(
      slot,
      { _id: "card", type: "buff", name: "How this library works", description: { text: "Read me." }, parentId: "slot" },
      event("Hide this", { parentId: "card" }),
      { _id: "house", ...toggle("House rules", false), parentId: "slot" },
      event("Wake the cat", { parentId: "slot" }),
    );
    expect(p.others).toEqual(["How this library works", "House rules", "Wake the cat"]);
    expect(p.at("card")).toEqual({ switches: [], buttons: ["Hide this"], cards: [] });
    expect(p.buffs).toEqual([["Blessed"]]);
  });

  it("a card in a feature is read there, and a buff in one that changes numbers is on the character", async () => {
    const p = await places(
      slot,
      { _id: "lore", type: "feature", name: "Lore", parentId: "slot" },
      { _id: "card", type: "buff", name: "What it means", description: { text: "Read me." }, parentId: "lore" },
      { _id: "aura", type: "buff", name: "Aura", parentId: "lore" },
      numbers("aura"),
    );
    expect(p.at("lore")).toEqual({ switches: [], buttons: [], cards: ["What it means"] });
    expect([p.buffs, p.others]).toEqual([[["Blessed"], ["Aura"]], []]);
  });
});

describe("what a rest gives back", () => {
  const back = (g: ReturnType<typeof restGives>) => g.back.map((r) => `${r.name} ${r.now} ${r.then}`);

  it("to this character, as it is now", async () => {
    const store = await make();
    expect([back(restGives(store, "shortRest")), restGives(store, "shortRest").full]).toEqual([["Superiority Dice 3 4"], ["Second Wind"]]);
    expect(back(restGives(store, "longRest"))).toEqual(["Hit points 34 44", "Hit Dice 2 4", "1st-level slots 2 3", "Superiority Dice 3 4"]);
    store.changeHealth(-100);
    expect(restGives(store, "longRest").full).toEqual(["Hit points", "Second Wind"]);
  });

  it("and is what's there after it", async () => {
    for (const when of ["shortRest", "longRest"] as const) {
      const store = await make();
      store.addEffects([ownFrom({ name: "Shield of Faith" })]);
      const gives = restGives(store, when);
      store.rest(when);
      const after = restGives(store, when);
      expect([when, after.back.filter((r) => r.name !== "Hit Dice"), after.ends]).toEqual([when, [], []]);
      expect(gives.ends).toEqual(["Shield of Faith"]);
    }
  });
});

describe("what a player reads", () => {
  it("has none of DiceCloud's formatting signs", () => {
    expect(plainText("Your Armor Class equals **15**, and _more_ [here](https://example.com).\n\n- One\n- Two")).toBe("Your Armor Class equals 15, and more here. One Two");
  });

  it("is what a button is worth right now, if its text works that out", () => {
    const worth = (text: string, value: string) => workedOut({ ...event("Omen"), summary: { text, value } } as unknown as DCProp);
    expect(worth("Take it before the roll.\n\nThis omen is: **{omen1}**.", "Take it before the roll.\n\nThis omen is: **14**.")).toBe("This omen is: 14.");
    expect([worth("Midnight comes.", "Midnight comes."), workedOut(event("Omen") as unknown as DCProp)]).toEqual(["", ""]);
  });

  it("is how often a buff counts only where it counts at all", async () => {
    const twice = (name: string) => [1, 2].map((n) => ({ _id: `${name} ${n}`, type: "buff", name }));
    const { char } = await make(...twice("Barkskin"), ...twice("Reminder"), numbers("Barkskin 1"));
    const said = (name: string) => timesOver(char!, char!.props.filter((p) => p.type === "buff" && p.name === name));
    expect([said("Barkskin"), said("Reminder")]).toEqual(["It's on 2 times in DiceCloud, so it counts 2 times.", "It's on 2 times in DiceCloud."]);
  });
});
