// @vitest-environment jsdom
/**
 * Actions that would change nothing, and effects that pile up or get stuck.
 * The characters copy how Tameran's Library of Everything builds Rage (an
 * action tagged rageAction, and a trigger that applies the Rage effect) and
 * Arcane Recovery (an effect whose "Recover Level N Spell Slot" choices spend
 * Arcane Recovery Levels, and which removes itself once they reach 0), as on
 * the user's barbarian and wizard.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import type { ApiCreatureResponse, DCProp } from "../src/dicecloud/types";
import { activeCopies, groupEffects } from "../src/dicecloud/effects";
import { activeEffectsOf, appliedByAction, canOfferEnd, effectBlockedBecause, endConditionMet, uselessBecause } from "../src/engine/effects";
import { hiddenCounters } from "../src/sheet/inputs";
import { NothingToDo } from "../src/engine/executor";
import { buildSheet, effectFollowUps } from "../src/sheet/model";
import { emptyState, makeView } from "../src/sheet/state";
import { CharacterStore } from "../src/sheet/store";
import { DEFAULT_SETTINGS } from "../src/storage";
import { makeExecutor } from "./helpers";

const CREATURE = "EffectsCreature1";
const anc = (...ids: string[]) => [
  { collection: "creatures", id: CREATURE },
  ...ids.map((id) => ({ collection: "creatureProperties", id })),
];
const parent = (id?: string) => (id ? { collection: "creatureProperties", id } : { collection: "creatures", id: CREATURE });
const calc = (calculation: string, value: unknown) => ({ calculation, _key: "x", type: "_calculation", errors: [], value });
let order = 0;
function prop(fields: Record<string, unknown>, ...ancestors: string[]) {
  return { tags: [], parent: parent(ancestors[ancestors.length - 1]), ancestors: anc(...ancestors), order: ++order, ...fields };
}
function raw(props: any[]): ApiCreatureResponse {
  return {
    creatures: [{ _id: CREATURE, name: "Hero", owner: "u1" }],
    creatureProperties: props,
    // As DiceCloud keeps them: copies of the active properties by variable name
    creatureVariables: [
      { _creatureId: CREATURE, ...Object.fromEntries(props.filter((p) => p.variableName && !p.inactive).map((p) => [p.variableName, { ...p }])) },
    ],
  } as unknown as ApiCreatureResponse;
}
const character = (props: any[]) => normalizeCharacter(raw(props));

/** Arcane Recovery's effect: the template inside the action, or a copy DiceCloud put on the character. */
function arcaneEffect(prefix: string, template: boolean, level2Off: boolean, ...where: string[]) {
  const id = (s: string) => `${prefix}${s}`.padEnd(16, "0");
  const off = template ? { inactive: true } : {};
  const [buff, folder, event, adjust, trigger, remover, event2, adjust2] = ["Buff", "Folder", "Event", "Adjust", "Trigger", "Remover", "Event2", "Adjust2"].map(id);
  return [
    prop({ _id: buff, type: "buff", name: "Arcane Recovery", target: "self", hideRemoveButton: true, ...off }, ...where),
    prop({ _id: folder, type: "folder", ...off }, ...where, buff),
    prop(
      {
        _id: event,
        type: "action",
        actionType: "event",
        name: "Recover Level 1 Spell Slot",
        target: "self",
        resources: { attributesConsumed: [{ _id: id("Cost"), variableName: "arcaneRecoveryLevels", quantity: calc("1", 1) }], itemsConsumed: [] },
        ...off,
      },
      ...where,
      buff,
      folder,
    ),
    // DiceCloud keeps what's inside an action inactive until it's used
    prop({ _id: adjust, type: "adjustment", target: "self", stat: "slotLevel1", operation: "increment", amount: calc("-1", -1), inactive: true }, ...where, buff, folder, event),
    // A 1st-level wizard has no 2nd-level slots, and only one recovery level
    prop(
      {
        _id: event2,
        type: "action",
        actionType: "event",
        name: "Recover Level 2 Spell Slot",
        target: "self",
        tags: ["arcaneRecovery2"],
        resources: { attributesConsumed: [{ _id: id("Cost2"), variableName: "arcaneRecoveryLevels", quantity: calc("2", 2) }], itemsConsumed: [] },
        inactive: true,
        // Its "Recovery Level 2" toggle switches it off below 3rd level, even in the template
        ...(level2Off ? { deactivatedByToggle: true } : {}),
      },
      ...where,
      buff,
      folder,
    ),
    prop({ _id: adjust2, type: "adjustment", target: "self", stat: "slotLevel2", operation: "increment", amount: calc("-1", -1), inactive: true, ...(level2Off ? { deactivatedByToggle: true } : {}) }, ...where, buff, folder, event2),
    // Stored result deliberately wrong: the sheet works the condition out itself
    prop(
      { _id: trigger, type: "trigger", name: "Remove Arcane Recovery", event: "damageProperty", timing: "after", targetTags: ["arcaneRecoveryLevels"], condition: calc("arcaneRecoveryLevels = 0", false), ...off },
      ...where,
      buff,
    ),
    prop({ _id: remover, type: "buffRemover", target: "self", targetParentBuff: true, inactive: true }, ...where, buff, trigger),
  ];
}

function wizard({ levelsLeft = 1, levelsTotal = 1, slotsLeft = 1, slot2Total = 0, slot2Left = 0, level2Off = false, copies = 0, usesUsed = 0 } = {}) {
  order = 0;
  const props: any[] = [
    // TLoE lets slots go past their maximum
    prop({ _id: "slot1Attr0000001", type: "attribute", attributeType: "spellSlot", name: "1st Level", variableName: "slotLevel1", tags: ["spellSlot"], total: 2, value: slotsLeft, damage: 2 - slotsLeft, ignoreUpperLimit: true, baseValue: calc("2", 2), reset: "longRest" }),
    prop({ _id: "slot2Attr0000001", type: "attribute", attributeType: "spellSlot", name: "2nd Level", variableName: "slotLevel2", tags: ["spellSlot"], total: slot2Total, value: slot2Left, damage: slot2Total - slot2Left, ignoreUpperLimit: true, baseValue: calc(String(slot2Total), slot2Total), reset: "longRest" }),
    prop({ _id: "arFeature0000001", type: "feature", name: "Arcane Recovery" }),
    prop({ _id: "arLevels00000001", type: "attribute", attributeType: "utility", name: "Arcane Recovery Levels", variableName: "arcaneRecoveryLevels", tags: ["arcaneRecoveryLevels"], total: levelsTotal, value: levelsLeft, damage: levelsTotal - levelsLeft, baseValue: calc("ceil(wizard.level/2)", 1), reset: "longRest" }, "arFeature0000001"),
    prop({ _id: "arAction00000001", type: "action", actionType: "long", name: "Arcane Recovery", target: "self", tags: ["arcaneRecovery"], uses: calc("1", 1), usesUsed, usesLeft: 1 - usesUsed, reset: "longRest" }, "arFeature0000001"),
    ...arcaneEffect("arT", true, level2Off, "arFeature0000001", "arAction00000001"),
  ];
  for (let i = 0; i < copies; i++) props.push(...arcaneEffect(`ar${i}`, false, level2Off));
  return character(props);
}

function barbarianProps({ raging = false, flourishing = false } = {}) {
  order = 0;
  const props: any[] = [
    prop({ _id: "rageFeature00001", type: "feature", name: "Rage" }),
    prop({ _id: "rageAction000001", type: "action", actionType: "bonus", name: "Rage", target: "self", tags: ["rageAction"], uses: calc("2", 2), usesUsed: 0, usesLeft: 2, reset: "longRest" }, "rageFeature00001"),
    prop({ _id: "rageTrigger00001", type: "trigger", name: "Rage Trigger", event: "doActionProperty", actionPropertyType: "action", timing: "after", targetTags: ["rageAction"] }, "rageFeature00001"),
    prop({ _id: "rageTemplate0001", type: "buff", name: "Rage", target: "self", tags: ["rageBuff"], inactive: true }, "rageFeature00001", "rageTrigger00001"),
    // Does more than apply its effect, so it still works while the effect is on
    prop({ _id: "flourish00000001", type: "action", actionType: "action", name: "Flourish", target: "self" }),
    prop({ _id: "flourishDamage01", type: "damage", amount: calc("1d6", "1d6"), damageType: "slashing", target: "target", inactive: true }, "flourish00000001"),
    prop({ _id: "flourishBuff0001", type: "buff", name: "Flourish", target: "self", inactive: true }, "flourish00000001"),
  ];
  if (raging) {
    props.push(
      prop({ _id: "rageApplied00001", type: "buff", name: "Rage", target: "self", tags: ["rageBuff"] }),
      prop({ _id: "endRage000000001", type: "action", actionType: "bonus", name: "End Rage", target: "singleTarget" }, "rageApplied00001"),
      prop({ _id: "endRageRemover01", type: "buffRemover", target: "self", targetTags: ["rageBuff"], inactive: true }, "rageApplied00001", "endRage000000001"),
    );
  }
  if (flourishing) props.push(prop({ _id: "flourishApplied1", type: "buff", name: "Flourish", target: "self" }));
  return props;
}
const barbarian = (opts: { raging?: boolean; flourishing?: boolean } = {}) => character(barbarianProps(opts));

const byId = (char: ReturnType<typeof wizard>, id: string) => char.byId.get(id) as DCProp;
const same = (p: DCProp) => p;

describe("an action whose effect is already on", () => {
  it("refuses Rage while raging, before spending a use", async () => {
    const char = barbarian({ raging: true });
    const { exec } = makeExecutor(char, {});
    expect(activeEffectsOf(char, same, byId(char, "rageAction000001")).map((e) => e._id)).toEqual(["rageTemplate0001"]);
    await expect(exec.useAction(byId(char, "rageAction000001"))).rejects.toThrow(NothingToDo);
    await expect(exec.useAction(byId(char, "rageAction000001"))).rejects.toThrow("Rage wasn't used: Rage is already active.");
    expect(exec.changes).toEqual([]);
  });

  it("uses Rage as normal when not raging", async () => {
    const char = barbarian();
    const { exec } = makeExecutor(char, {});
    expect(uselessBecause(char, same, byId(char, "rageAction000001"))).toBeUndefined();
    await exec.useAction(byId(char, "rageAction000001"));
    expect(exec.changes).toEqual([
      expect.objectContaining({ kind: "uses", propId: "rageAction000001", delta: 1 }),
      expect.objectContaining({ kind: "applyProp", propId: "rageTemplate0001" }),
    ]);
  });

  it("counts an effect DiceCloud is still adding (a quick second click)", async () => {
    const char = barbarian();
    const { exec } = makeExecutor(char, {}, { effectPending: (id) => id === "rageTemplate0001" });
    await expect(exec.useAction(byId(char, "rageAction000001"))).rejects.toThrow("Rage is already active");
    expect(exec.changes).toEqual([]);
  });

  it("still does the rest of an action that does more, without a second copy", async () => {
    const char = barbarian({ flourishing: true });
    const { exec } = makeExecutor(char, { 6: [4] });
    expect(uselessBecause(char, same, byId(char, "flourish00000001"))).toBeUndefined();
    await exec.useAction(byId(char, "flourish00000001"));
    expect(exec.changes.some((c) => c.kind === "applyProp")).toBe(false);
    expect(exec.entries).toContainEqual(expect.objectContaining({ kind: "info", label: "Flourish is already active" }));
    expect(exec.entries.some((e) => e.kind === "damage")).toBe(true);
  });
});

describe("Arcane Recovery", () => {
  it("can't be used with no Arcane Recovery Levels left, so it can't get stuck", async () => {
    const char = wizard({ levelsLeft: 0 });
    const action = byId(char, "arAction00000001");
    expect(uselessBecause(char, same, action)).toBe("No Arcane Recovery Levels left (back after a long rest)");
    const { exec } = makeExecutor(char, {});
    await expect(exec.useAction(action)).rejects.toThrow(NothingToDo);
    expect(exec.changes).toEqual([]);
  });

  it("can be used with a level left", async () => {
    const char = wizard({ levelsLeft: 1 });
    const { exec } = makeExecutor(char, {});
    await exec.useAction(byId(char, "arAction00000001"));
    expect(exec.changes).toEqual([
      expect.objectContaining({ kind: "uses", propId: "arAction00000001", delta: 1 }),
      expect.objectContaining({ kind: "applyProp", propId: "arTBuff000000000" }),
    ]);
  });

  it("goes by levels given back in Owlbear, before DiceCloud has them", () => {
    const char = wizard({ levelsLeft: 0 });
    const state = emptyState();
    state.attrDamage["arLevels00000001"] = { value: 0, base: 1 };
    expect(uselessBecause(char, makeView(state), byId(char, "arAction00000001"))).toBeUndefined();
  });

  it("isn't used with no slot to recover, which would leave it on with nothing to do", async () => {
    const char = wizard({ levelsLeft: 1, slotsLeft: 2 });
    // The 2nd-level choice is about slots this wizard doesn't have: not mentioned
    expect(uselessBecause(char, same, byId(char, "arAction00000001"))).toBe("Nothing to restore: 1st Level is full (2/2)");
    await expect(makeExecutor(char, {}).exec.useAction(byId(char, "arAction00000001"))).rejects.toThrow(NothingToDo);
  });

  it("leaves out choices its toggles switch off, as DiceCloud does", () => {
    // Two levels to spend and a used 2nd-level slot, but Recover Level 2 is switched off
    const opts = { levelsLeft: 2, levelsTotal: 2, slotsLeft: 2, slot2Total: 2, slot2Left: 1 };
    const off = wizard({ ...opts, level2Off: true });
    expect(uselessBecause(off, same, byId(off, "arAction00000001"))).toBe("Nothing to restore: 1st Level is full (2/2)");
    const on = wizard({ ...opts, level2Off: false });
    expect(uselessBecause(on, same, byId(on, "arAction00000001"))).toBeUndefined();
  });

  it("offers to end an effect whose choices are all blocked", () => {
    const char = wizard({ copies: 1, levelsLeft: 1, slotsLeft: 2 });
    const copy = byId(char, "ar0Buff000000000");
    const blocked = effectBlockedBecause(char, same, copy);
    expect(blocked).toBe("Nothing to restore: 1st Level is full (2/2)");
    expect(canOfferEnd(copy, 1, blocked)).toBe(true);
    // A used slot makes it useful again
    const used = wizard({ copies: 1, levelsLeft: 1, slotsLeft: 1 });
    expect(effectBlockedBecause(used, same, byId(used, "ar0Buff000000000"))).toBeUndefined();
  });

  it("isn't used again while its effect is on", () => {
    const char = wizard({ copies: 1 });
    expect(uselessBecause(char, same, byId(char, "arAction00000001"))).toBe("Arcane Recovery is already active");
  });

  it("only recovers a slot that's been used", async () => {
    const full = wizard({ copies: 1, slotsLeft: 2 });
    expect(uselessBecause(full, same, byId(full, "ar0Event00000000"))).toBe("Nothing to restore: 1st Level is full (2/2)");
    await expect(makeExecutor(full, {}).exec.useAction(byId(full, "ar0Event00000000"))).rejects.toThrow(NothingToDo);

    const used = wizard({ copies: 1, slotsLeft: 1 });
    expect(uselessBecause(used, same, byId(used, "ar0Event00000000"))).toBeUndefined();
    const { exec } = makeExecutor(used, {});
    await exec.useAction(byId(used, "ar0Event00000000"));
    expect(exec.changes).toEqual([
      expect.objectContaining({ kind: "attribute", propId: "arLevels00000001", operation: "increment", value: 1 }),
      expect.objectContaining({ kind: "attribute", propId: "slot1Attr0000001", operation: "increment", value: -1 }),
    ]);
  });

  it("says why a stuck effect can't be used, and offers to end it though the library hides removing it", () => {
    const stuckChar = wizard({ copies: 1, levelsLeft: 0 });
    const copy = byId(stuckChar, "ar0Buff000000000");
    const stuck = endConditionMet(stuckChar, same, copy);
    expect(stuck).toBe("No Arcane Recovery Levels left (back after a long rest)");
    expect(canOfferEnd(copy, 1, stuck)).toBe(true);

    // With a level to spend it works as the library meant: no End button
    const fine = wizard({ copies: 1, levelsLeft: 1 });
    expect(endConditionMet(fine, same, byId(fine, "ar0Buff000000000"))).toBeUndefined();
    expect(canOfferEnd(byId(fine, "ar0Buff000000000"), 1, undefined)).toBe(false);
  });

  it("shows a second copy's choices once, as one effect that can be trimmed", () => {
    const char = wizard({ copies: 2, levelsLeft: 1 });
    const sheet = buildSheet(char, same);
    expect(sheet.effectEvents.map((e) => e._id)).toEqual(["ar0Event00000000"]);
    expect(sheet.events).toEqual([]);
    const { bySource } = effectFollowUps(char, sheet, sheet.effectEvents);
    expect(bySource.get("arAction00000001")?.map((e) => [e.buff._id, e.actions.map((a) => a._id)])).toEqual([
      ["ar0Buff000000000", ["ar0Event00000000"]],
    ]);
    const groups = groupEffects(sheet.buffs);
    expect(groups.map((g) => g.map((b) => b._id))).toEqual([["ar0Buff000000000", "ar1Buff000000000"]]);
    expect(activeCopies(char, byId(char, "arTBuff000000000")).map((b) => b._id)).toEqual(["ar0Buff000000000", "ar1Buff000000000"]);
    expect(canOfferEnd(byId(char, "ar0Buff000000000"), 2, undefined)).toBe(true);
  });
});

describe("undoing a use by hand", () => {
  it("shows the hidden levels Arcane Recovery's choices spend, so they can be given back", () => {
    const char = wizard({ levelsLeft: 0 });
    const counters = hiddenCounters(char, same, byId(char, "arAction00000001"));
    expect(counters.map((c) => [c._id, c.value, c.total])).toEqual([["arLevels00000001", 0, 1]]);
    // A choice shown under Arcane Recovery doesn't repeat them
    const active = wizard({ copies: 1 });
    expect(hiddenCounters(active, same, byId(active, "ar0Event00000000"), false).map((c) => c._id)).toEqual(["arLevels00000001"]);
    expect(hiddenCounters(active, same, byId(active, "ar0Event00000000"), true).map((c) => c._id)).toEqual(["arLevels00000001"]);
  });

  it("leaves out what the sheet shows elsewhere, and uses", () => {
    // Rage only has uses (its circles are on the row already)
    const rage = barbarian();
    expect(hiddenCounters(rage, same, byId(rage, "rageAction000001"))).toEqual([]);
    // Levels kept as a visible resource are on the Main tab; slots are in the Spells tab
    const char = wizard({ levelsLeft: 0 });
    const levels = byId(char, "arLevels00000001");
    levels.attributeType = "resource";
    expect(hiddenCounters(char, same, byId(char, "arAction00000001"))).toEqual([]);
  });

  it("can end any effect an action applied, since the action brings it back", () => {
    const wiz = wizard({ copies: 1, levelsLeft: 1, slotsLeft: 1 });
    // TLoE hides the remove button and nothing is stuck, but Arcane Recovery applied it
    const copy = byId(wiz, "ar0Buff000000000");
    expect(canOfferEnd(copy, 1, effectBlockedBecause(wiz, same, copy))).toBe(false);
    expect(appliedByAction(wiz, same, copy)).toBe(true);
    // Rage's effect comes through its trigger
    const barb = barbarian({ raging: true });
    expect(appliedByAction(barb, same, byId(barb, "rageApplied00001"))).toBe(true);
    // An effect nothing applies (a library's setup card) isn't ended this way
    order = 100;
    const setup = character([...barbarianProps(), prop({ _id: "setupCard000001", type: "buff", name: "Load Spells", hideRemoveButton: true })]);
    expect(appliedByAction(setup, same, byId(setup, "setupCard000001"))).toBe(false);
  });
});

describe("uses left", () => {
  it("follows uses used while DiceCloud hasn't worked uses left out yet", () => {
    // A use given back: DiceCloud has the new uses used, not yet the new uses left
    const char = wizard({ usesUsed: 0 });
    const action = byId(char, "arAction00000001");
    Object.assign(action, { usesUsed: 0, usesLeft: 0 });
    const view = makeView(emptyState());
    expect(view(action).usesLeft).toBe(1);
    // Nothing to fix: the property itself is used
    Object.assign(action, { usesLeft: 1 });
    expect(makeView(emptyState())(action)).toBe(action);
  });
});

describe("the store", () => {
  let data: ApiCreatureResponse;
  beforeEach(() => {
    localStorage.clear();
    data = raw(barbarianProps());
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } })));
  });
  afterEach(() => vi.restoreAllMocks());

  async function makeStore() {
    const store = new CharacterStore(CREATURE, { settings: { ...DEFAULT_SETTINGS, writeBack: true }, account: { userId: "u1", token: "t" } });
    await store.load({ live: false });
    expect(store.canWrite).toBe(true);
    return store;
  }

  it("sends an effect to DiceCloud once, even if two uses get that far", async () => {
    const { DiceCloudLive } = await import("../src/dicecloud/live");
    const doAction = vi.spyOn(DiceCloudLive.prototype, "doAction").mockResolvedValue(undefined as any);
    const store = await makeStore();
    const apply = [{ kind: "applyProp" as const, propId: "rageTemplate0001", title: "Rage" }];
    store.apply(apply);
    store.apply(apply);
    expect(doAction).toHaveBeenCalledTimes(1);
    expect(store.isApplying("rageTemplate0001")).toBe(true);

    // DiceCloud's copy arrives: it's active now, and still not added again
    data = raw(barbarianProps({ raging: true }));
    await store.refresh();
    expect(store.isApplying("rageTemplate0001")).toBe(false);
    expect(activeCopies(store.char!, store.char!.byId.get("rageTemplate0001")!)).toHaveLength(1);
    store.apply(apply);
    expect(doAction).toHaveBeenCalledTimes(1);
  });

  it("forgets an effect on its way once it arrives, so ending it frees the action at once", async () => {
    const { DiceCloudLive } = await import("../src/dicecloud/live");
    vi.spyOn(DiceCloudLive.prototype, "doAction").mockResolvedValue(undefined as any);
    const store = await makeStore();
    store.apply([{ kind: "applyProp", propId: "rageTemplate0001", title: "Rage" }]);
    // The copy arrives and is then ended, with nothing asking in between
    data = raw(barbarianProps({ raging: true }));
    await store.refresh();
    data = raw(barbarianProps());
    await store.refresh();
    expect(store.isApplying("rageTemplate0001")).toBe(false);
    expect(uselessBecause(store.char!, store.view, store.char!.byId.get("rageAction000001")!, store.isApplying)).toBeUndefined();
  });

  async function liveStore() {
    const { DiceCloudLive } = await import("../src/dicecloud/live");
    const live: { push?: (d: ApiCreatureResponse) => void } = {};
    vi.spyOn(DiceCloudLive.prototype, "watch").mockImplementation(async (_id: string, onData: any) => {
      live.push = onData;
      return () => {};
    });
    vi.spyOn(DiceCloudLive.prototype, "updateProperty").mockResolvedValue(undefined as any);
    const store = new CharacterStore(CREATURE, { settings: { ...DEFAULT_SETTINGS, writeBack: true }, account: { userId: "u1", token: "t" } });
    await store.load({ live: true });
    await vi.waitFor(() => expect(store.status.live).toBe("live"));
    // Rage used once, by hand: DiceCloud accepts it, its live update is still batched
    store.setUses(store.prop("rageAction000001")!, 1);
    await vi.waitFor(() => expect(store.status.pendingWrites).toBe(0));
    return { store, live };
  }

  it("doesn't flash 'not in DiceCloud yet' while a saved change's update is on its way", async () => {
    const { store, live } = await liveStore();
    expect(store.unsavedChanges).toBe(0);
    live.push!(raw(barbarianProps().map((p) => (p._id === "rageAction000001" ? { ...p, usesUsed: 1, usesLeft: 1 } : p))));
    expect(store.state.usesUsed).toEqual({});
    expect(store.unsavedChanges).toBe(0);
  });

  it("still says a change isn't in DiceCloud when no update brings it", async () => {
    const { store } = await liveStore();
    await new Promise((r) => setTimeout(r, 1600));
    expect(store.unsavedChanges).toBe(1);
  });

  it("keeps a GM's read-only copy of someone's state out of this browser's storage", async () => {
    const store = new CharacterStore(CREATURE, { editable: false, settings: { ...DEFAULT_SETTINGS, writeBack: true } });
    await store.load({ live: false });
    // The owner's browser says Rage was used once
    store.setExternalState({ usesUsed: { rageAction000001: { value: 1, base: 0 } } });
    expect(store.prop("rageAction000001")!.usesLeft).toBe(1);
    // DiceCloud catches up: the change is dropped, and nothing is saved here
    data = raw(barbarianProps().map((p) => (p._id === "rageAction000001" ? { ...p, usesUsed: 1, usesLeft: 1 } : p)));
    await store.refresh();
    expect(store.state.usesUsed).toEqual({});
    expect(localStorage.getItem(`dcs.state.${CREATURE}`)).toBeNull();
  });

  it("ends every copy given", async () => {
    const { DiceCloudLive } = await import("../src/dicecloud/live");
    const removed: string[] = [];
    vi.spyOn(DiceCloudLive.prototype, "removeProperty").mockImplementation(async (id) => {
      removed.push(id);
    });
    const store = await makeStore();
    store.endEffect([{ _id: "copyA00000000000" } as DCProp, { _id: "copyB00000000000" } as DCProp]);
    await vi.waitFor(() => expect(removed).toEqual(["copyA00000000000", "copyB00000000000"]));
  });
});
