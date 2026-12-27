// @vitest-environment jsdom
/**
 * Adding, editing and removing things from Owlbear: what the sheet asks
 * DiceCloud to do. The character is in dicecloud.com's format (parent,
 * ancestors and order), where a new property needs an order putting it last
 * inside its parent, as DiceCloud's own add button does.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiCreatureResponse } from "../src/dicecloud/types";
import { DiceCloudLive } from "../src/dicecloud/live";
import type { LibraryResult } from "../src/dicecloud/library";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS } from "../src/storage";
import { removable, resultLine } from "../src/ui/AddDialog";

const CREATURE = "EditingCreature1";
const root = { collection: "creatures", id: CREATURE };
const under = (...ids: string[]) => [root, ...ids.map((id) => ({ collection: "creatureProperties", id }))];
const prop = (fields: Record<string, unknown>, ...parents: string[]) => ({
  tags: [],
  parent: parents.length ? { collection: "creatureProperties", id: parents[parents.length - 1] } : root,
  ancestors: under(...parents),
  ...fields,
});

function data(): ApiCreatureResponse {
  return {
    creatures: [{ _id: CREATURE, name: "Wizard", owner: "u1", alignment: "Neutral" }],
    creatureProperties: [
      prop({ _id: "noteAAAAAAAAAAAA1", type: "note", name: "Plans", summary: { text: "Find the ring" }, order: 1 }),
      prop({ _id: "listAAAAAAAAAAAA1", type: "spellList", name: "Wizard Spells", order: 5 }),
      prop({ _id: "spellAAAAAAAAAAA1", type: "spell", name: "Shield", level: 1, order: 6 }, "listAAAAAAAAAAAA1"),
      prop({ _id: "spellAAAAAAAAAAA2", type: "spell", name: "Magic Missile", level: 1, order: 7 }, "listAAAAAAAAAAAA1"),
      prop({ _id: "emptyListAAAAAAA", type: "spellList", name: "Ritual Book", order: 8 }),
      prop({ _id: "itemAAAAAAAAAAAA1", type: "item", name: "Quarterstaff", quantity: 1, order: 9 }),
      prop({ _id: "staffAttackAAAAA", type: "action", name: "Quarterstaff attack", order: 10 }, "itemAAAAAAAAAAAA1"),
      prop({ _id: "classAAAAAAAAAAA", type: "classLevel", name: "Wizard 1", order: 11 }),
      prop({ _id: "featAAAAAAAAAAAA", type: "feature", name: "Arcane Recovery", order: 12 }, "classAAAAAAAAAAA"),
      prop({ _id: "looseFeatAAAAAAA", type: "feature", name: "Lucky", order: 13 }),
      prop({ _id: "folderAAAAAAAAAA", type: "folder", name: "Homebrew", order: 14 }),
      prop({ _id: "folderFeatAAAAAA", type: "feature", name: "Keen Mind", order: 15 }, "folderAAAAAAAAAA"),
      // As Tameran's Library of Everything builds a wizard: the spell list in
      // the Spellcasting feature of a class level, spells chosen in slots in it
      prop({ _id: "tamLevelAAAAAAAA", type: "classLevel", name: "Wizard 5", order: 2.1 }),
      prop({ _id: "tamCastingAAAAAA", type: "feature", name: "Spellcasting", order: 2.2 }, "tamLevelAAAAAAAA"),
      prop({ _id: "tamListAAAAAAAAA", type: "spellList", name: "Wizard Spells", order: 2.3 }, "tamLevelAAAAAAAA", "tamCastingAAAAAA"),
      prop({ _id: "tamSlotAAAAAAAAA", type: "propertySlot", name: "Level 3 Wizard Spells", order: 2.4 }, "tamLevelAAAAAAAA", "tamCastingAAAAAA", "tamListAAAAAAAAA"),
      prop({ _id: "tamFireballAAAAA", type: "spell", name: "Fireball", level: 3, order: 2.5 }, "tamLevelAAAAAAAA", "tamCastingAAAAAA", "tamListAAAAAAAAA", "tamSlotAAAAAAAAA"),
      prop({ _id: "tamAddedAAAAAAAA", type: "spell", name: "Shield", level: 1, order: 2.6 }, "tamLevelAAAAAAAA", "tamCastingAAAAAA", "tamListAAAAAAAAA"),
      prop({ _id: "tamFeatActionAAA", type: "action", name: "Arcane Recovery", order: 2.7 }, "tamLevelAAAAAAAA", "tamCastingAAAAAA"),
      prop({ _id: "tamFeatSlotAAAAA", type: "propertySlot", name: "Feat", order: 2.8 }, "tamLevelAAAAAAAA"),
      prop({ _id: "tamAlertAAAAAAAA", type: "feature", name: "Alert", order: 2.9 }, "tamLevelAAAAAAAA", "tamFeatSlotAAAAA"),
    ],
    creatureVariables: [{ _creatureId: CREATURE }],
  } as unknown as ApiCreatureResponse;
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(data()), { status: 200, headers: { "Content-Type": "application/json" } })));
});
afterEach(() => vi.restoreAllMocks());

async function makeStore({ loggedIn = true, userId = "u1", writeBack = true } = {}) {
  const account = loggedIn ? { userId, token: "t" } : undefined;
  const store = new CharacterStore(CREATURE, { settings: { ...DEFAULT_SETTINGS, writeBack }, account });
  await store.load({ live: false });
  return store;
}

describe("adding", () => {
  it("copies a library node last inside a spell list", async () => {
    const insert = vi.spyOn(DiceCloudLive.prototype, "insertFromLibrary").mockResolvedValue("newSpellId000001");
    const store = await makeStore();
    await expect(store.addFromLibrary("nodeFireball00001", "Fireball", "listAAAAAAAAAAAA1")).resolves.toBe("newSpellId000001");
    expect(insert).toHaveBeenCalledWith("nodeFireball00001", { id: "listAAAAAAAAAAAA1", collection: "creatureProperties" }, 7.5, "t");
    // An empty list: right after the list itself
    await store.addFromLibrary("nodeFireball00001", "Fireball", "emptyListAAAAAAA");
    expect(insert).toHaveBeenLastCalledWith("nodeFireball00001", { id: "emptyListAAAAAAA", collection: "creatureProperties" }, 8.5, "t");
    // On the character: after everything
    await store.addFromLibrary("nodeRope000000001", "Rope");
    expect(insert).toHaveBeenLastCalledWith("nodeRope000000001", { id: CREATURE, collection: "creatures" }, 15.5, "t");
  });

  it("adds a property made here with tags and an order, as DiceCloud's schema wants", async () => {
    const insert = vi.spyOn(DiceCloudLive.prototype, "insertProperty").mockResolvedValue("newNoteId0000001");
    const store = await makeStore();
    await store.addProperty({ type: "note", name: "Ideas", description: { text: "A heist" } });
    expect(insert).toHaveBeenCalledWith({ tags: [], type: "note", name: "Ideas", description: { text: "A heist" }, order: 15.5 }, { id: CREATURE, collection: "creatures" }, "t");
  });

  it("says why when DiceCloud refuses, without the unsaved-changes banner", async () => {
    vi.spyOn(DiceCloudLive.prototype, "insertFromLibrary").mockRejectedValue(new Error("Permission denied"));
    const store = await makeStore();
    await expect(store.addFromLibrary("nodeFireball00001", "Fireball")).rejects.toThrow("Couldn't save Fireball to DiceCloud: Permission denied");
    expect(store.status.syncError).toBeUndefined();
    expect(store.status.pendingWrites).toBe(0);
  });

  it("needs a DiceCloud login", async () => {
    const insert = vi.spyOn(DiceCloudLive.prototype, "insertFromLibrary").mockResolvedValue("never");
    const search = vi.spyOn(DiceCloudLive.prototype, "searchLibrary").mockRejectedValue(new Error("never"));
    const store = await makeStore({ loggedIn: false });
    await expect(store.addFromLibrary("nodeFireball00001", "Fireball")).rejects.toThrow("Log in to DiceCloud");
    await expect(store.searchLibrary()).rejects.toThrow("Log in to DiceCloud");
    expect(insert).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it("says what's in the way when it can't save", async () => {
    expect((await makeStore()).writeBlockedReason).toBeUndefined();
    expect((await makeStore({ loggedIn: false })).writeBlockedReason).toMatch(/^Log in to DiceCloud/);
    expect((await makeStore({ writeBack: false })).writeBlockedReason).toMatch(/Save changes back to DiceCloud/);
    const someoneElse = await makeStore({ userId: "u2" });
    expect(someoneElse.writeBlockedReason).toMatch(/can't edit this character/);
    await expect(someoneElse.addProperty({ type: "note", name: "Nope" })).rejects.toThrow("can't edit this character");
  });
});

describe("editing", () => {
  it("sends only the fields given, and clears empty text", async () => {
    const update = vi.spyOn(DiceCloudLive.prototype, "updateProperty").mockResolvedValue(undefined as any);
    const store = await makeStore();
    const note = store.prop("noteAAAAAAAAAAAA1")!;
    await store.updateFields(note, { name: "Plans (secret)", "summary.text": "" });
    expect(update.mock.calls).toEqual([
      ["noteAAAAAAAAAAAA1", ["name"], "Plans (secret)", "t"],
      ["noteAAAAAAAAAAAA1", ["summary", "text"], null, "t"],
    ]);
  });

  it("sets or clears the character's alignment", async () => {
    const update = vi.spyOn(DiceCloudLive.prototype, "updateCreature").mockResolvedValue(undefined as any);
    const store = await makeStore();
    await store.setCreatureField("alignment", " Chaotic Good ");
    await store.setCreatureField("gender", "   ");
    expect(update.mock.calls).toEqual([
      [CREATURE, ["alignment"], "Chaotic Good", "t"],
      [CREATURE, ["gender"], null, "t"],
    ]);
  });

  it("removes and restores", async () => {
    const remove = vi.spyOn(DiceCloudLive.prototype, "removeProperty").mockResolvedValue(undefined as any);
    const restore = vi.spyOn(DiceCloudLive.prototype, "restoreProperty").mockResolvedValue(undefined as any);
    const store = await makeStore();
    await store.removeProp(store.prop("itemAAAAAAAAAAAA1")!);
    await store.restoreProp("itemAAAAAAAAAAAA1", "Quarterstaff");
    expect(remove).toHaveBeenCalledWith("itemAAAAAAAAAAAA1", "t");
    expect(restore).toHaveBeenCalledWith("itemAAAAAAAAAAAA1", "t");
  });
});

describe("what can be removed on its own", () => {
  it("leaves alone what's part of something else", async () => {
    const store = await makeStore();
    const can = (id: string) => removable(store.char!, store.char!.byId.get(id)!);
    // Items, notes, spells in a list, loose features, and anything in a folder
    expect(["itemAAAAAAAAAAAA1", "noteAAAAAAAAAAAA1", "spellAAAAAAAAAAA1", "looseFeatAAAAAAA", "folderFeatAAAAAA"].map(can)).toEqual([true, true, true, true, true]);
    // A weapon's attack inside its item, a class feature inside its class level
    expect(["staffAttackAAAAA", "featAAAAAAAAAAAA"].map(can)).toEqual([false, false]);
  });

  it("lets a class's spells and chosen feats go, but not the class's own features", async () => {
    const store = await makeStore();
    const can = (id: string) => removable(store.char!, store.char!.byId.get(id)!);
    // A spell chosen in a slot, one added to the class's list, a feat picked in a slot
    expect(["tamFireballAAAAA", "tamAddedAAAAAAAA", "tamAlertAAAAAAAA"].map(can)).toEqual([true, true, true]);
    // The class's Spellcasting feature (it holds the spell list) and an action inside a feature
    expect(["tamCastingAAAAAA", "tamFeatActionAAA"].map(can)).toEqual([false, false]);
  });
});

describe("what the library is searched for", () => {
  it("has a short line that says what it is, without DiceCloud's formatting signs", () => {
    const line = (type: string, node: LibraryResult["node"]) => resultLine({ _id: "x", name: "X", type, libraryId: "l", libraryName: "L", node });
    expect(line("feature", { summary: { text: "You have **resistance** to\n\n- fire\n- cold" } })).toBe("You have resistance to fire cold");
    expect(line("spell", { level: 3, school: "evocation", concentration: true })).toBe("3rd level · Evocation · concentration");
  });
});
