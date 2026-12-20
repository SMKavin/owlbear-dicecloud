/**
 * Using things in one place: actions that need a number first (Lay on Hands'
 * Amount) and choices an applied effect brings (Arcane Recovery's "Recover
 * Level N Spell Slot"). The characters below copy how Tameran's Library of
 * Everything builds these, as seen on the user's paladin and wizard.
 */
import { describe, expect, it } from "vitest";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import type { ApiCreatureResponse, DCProp } from "../src/dicecloud/types";
import { actionInputs, isInputAttribute } from "../src/sheet/inputs";
import { emptyState, makeView } from "../src/sheet/state";
import { buildSheet, effectFollowUps } from "../src/sheet/model";
import { makeExecutor } from "./helpers";

const CREATURE = "InputsCreature01";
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
function character(props: any[]) {
  return normalizeCharacter({
    creatures: [{ _id: CREATURE, name: "Hero" }],
    creatureProperties: props,
    // As DiceCloud keeps them: copies of the active properties by variable name
    creatureVariables: [
      { _creatureId: CREATURE, ...Object.fromEntries(props.filter((p) => p.variableName && !p.inactive).map((p) => [p.variableName, { ...p }])) },
    ],
  } as unknown as ApiCreatureResponse);
}

function paladin() {
  order = 0;
  return character([
    prop({ _id: "hitPoints0000001", type: "attribute", attributeType: "healthBar", name: "Hit Points", variableName: "hitPoints", total: 20, value: 12, damage: 8, baseValue: calc("20", 20) }),
    prop({ _id: "paladinLevel0001", type: "attribute", attributeType: "utility", name: "Paladin level", variableName: "paladinLevel", total: 2, value: 2, baseValue: calc("2", 2) }),
    prop({ _id: "lohFeature000001", type: "feature", name: "Lay on Hands" }),
    prop({ _id: "lohFolder0000001", type: "folder" }, "lohFeature000001"),
    prop({ _id: "lohPool000000001", type: "attribute", attributeType: "healthBar", name: "Lay on Hands", variableName: "layOnHands", total: 10, value: 6, damage: 4, baseValue: calc("paladin.level * 5", 10), reset: "longRest" }, "lohFeature000001", "lohFolder0000001"),
    prop({ _id: "lohHeal000000001", type: "action", actionType: "action", name: "Lay on Hands: Heal", target: "singleTarget", resources: { attributesConsumed: [{ _id: "c1", variableName: "layOnHands", quantity: calc("layOnHandsAmount", 4) }], itemsConsumed: [] } }, "lohFeature000001", "lohFolder0000001"),
    prop({ _id: "lohHealDamage001", type: "damage", inactive: true, amount: calc("layOnHandsAmount", 4), target: "target", damageType: "healing" }, "lohFeature000001", "lohFolder0000001", "lohHeal000000001"),
    prop({ _id: "lohAmount0000001", type: "attribute", attributeType: "resource", name: "Amount", variableName: "layOnHandsAmount", total: 0, value: 4, damage: -4, ignoreUpperLimit: true, baseValue: calc("0", 0) }, "lohFeature000001", "lohFolder0000001"),
    prop({ _id: "lohRestore000001", type: "action", actionType: "action", name: "Lay on Hands: Restore", target: "singleTarget", resources: { attributesConsumed: [{ _id: "c2", variableName: "layOnHands", quantity: calc("5", 5) }], itemsConsumed: [] } }, "lohFeature000001", "lohFolder0000001"),
    // Same shape as Amount but nothing uses it in a cost: not an input
    prop({ _id: "unmodifiedStr001", type: "attribute", attributeType: "utility", name: "Unmodified Strength", variableName: "unmodifiedStrength", total: 0, value: 15, damage: -15, ignoreUpperLimit: true, baseValue: calc("0", 0) }),
  ]);
}

function wizard() {
  order = 0;
  return character([
    prop({ _id: "slot1Attr0000001", type: "attribute", attributeType: "spellSlot", name: "1st Level Spell Slots", variableName: "slotLevel1", total: 2, value: 0, damage: 2, baseValue: calc("2", 2) }),
    prop({ _id: "arFeature0000001", type: "feature", name: "Arcane Recovery" }),
    prop({ _id: "arLevels00000001", type: "attribute", attributeType: "utility", name: "Arcane Recovery Levels", variableName: "arcaneRecoveryLevels", total: 1, value: 1, damage: 0, baseValue: calc("ceil(wizard.level/2)", 1), reset: "longRest" }, "arFeature0000001"),
    prop({ _id: "arAction00000001", type: "action", actionType: "long", name: "Arcane Recovery", target: "self", uses: calc("1", 1), usesUsed: 1, usesLeft: 0 }, "arFeature0000001"),
    // The template buff inside the action
    prop({ _id: "arBuffTemplate01", type: "buff", name: "Arcane Recovery", inactive: true, target: "self" }, "arFeature0000001", "arAction00000001"),
    prop({ _id: "arTemplateEvent1", type: "action", actionType: "event", name: "Recover Level 1 Spell Slot", inactive: true, target: "self" }, "arFeature0000001", "arAction00000001", "arBuffTemplate01"),
    // The copy DiceCloud applied to the character when Arcane Recovery was used
    prop({ _id: "arBuffApplied001", type: "buff", name: "Arcane Recovery", target: "self" }),
    prop({ _id: "arFolderApplied1", type: "folder" }, "arBuffApplied001"),
    prop({ _id: "arEventApplied01", type: "action", actionType: "event", name: "Recover Level 1 Spell Slot", target: "self", resources: { attributesConsumed: [{ _id: "c3", variableName: "arcaneRecoveryLevels", quantity: calc("1", 1) }], itemsConsumed: [] } }, "arBuffApplied001", "arFolderApplied1"),
    prop({ _id: "arEventAdjust001", type: "adjustment", target: "self", stat: "slotLevel1", operation: "increment", amount: calc("-1", -1) }, "arBuffApplied001", "arFolderApplied1", "arEventApplied01"),
    // An event that has nothing to do with an effect stays with the rests
    prop({ _id: "dawnEvent0000001", type: "action", actionType: "event", name: "Dawn", target: "self" }),
    // So does one from an effect no action applies (a library's introduction card)
    prop({ _id: "introBuff0000001", type: "buff", name: "Introduction", target: "self" }),
    prop({ _id: "introEvent000001", type: "action", actionType: "event", name: "Hide This Card", target: "self" }, "introBuff0000001"),
  ]);
}

const byId = (char: ReturnType<typeof paladin>, id: string) => char.byId.get(id) as DCProp;

describe("numbers asked for when using an action", () => {
  it("recognises Lay on Hands' Amount, not the pool or formula attributes", () => {
    const char = paladin();
    expect(isInputAttribute(byId(char, "lohAmount0000001"))).toBe(true);
    expect(isInputAttribute(byId(char, "lohPool000000001"))).toBe(false);
    expect(isInputAttribute(byId(char, "paladinLevel0001"))).toBe(false);
  });

  it("asks for the Amount on Heal, and nothing on Restore", () => {
    const char = paladin();
    const view = (p: DCProp) => p;
    expect(actionInputs(char, view, byId(char, "lohHeal000000001")).map((p) => p._id)).toEqual(["lohAmount0000001"]);
    expect(actionInputs(char, view, byId(char, "lohRestore000001"))).toEqual([]);
  });

  it("spends and heals what the Amount is set to in Owlbear, before DiceCloud has it", async () => {
    const char = paladin();
    // The player typed 3: an Owlbear-side change to the Amount
    const state = emptyState();
    state.attrDamage["lohAmount0000001"] = { value: -3, base: -4 };
    const view = makeView(state);
    const { exec } = makeExecutor(char, {}, { view });
    expect(exec.resourceCosts(view(byId(char, "lohHeal000000001")))).toMatchObject([{ label: "Lay on Hands", quantity: 3, available: 6 }]);
    await exec.useAction(view(byId(char, "lohHeal000000001")));
    expect(exec.changes).toContainEqual(expect.objectContaining({ kind: "attribute", propId: "lohPool000000001", operation: "increment", value: 3 }));
    expect(exec.entries.find((e) => e.kind === "healing")?.total).toBe(3);
  });

  it("says when the pool can't cover the Amount", () => {
    const char = paladin();
    const state = emptyState();
    state.attrDamage["lohAmount0000001"] = { value: -9, base: -4 };
    const view = makeView(state);
    const { exec } = makeExecutor(char, {}, { view });
    expect(exec.resourceShortfall(view(byId(char, "lohHeal000000001")))).toContain("needs 9 Lay on Hands, has 6");
  });
});

describe("choices an applied effect brings", () => {
  it("keeps Arcane Recovery's choices out of the rest buttons", () => {
    const char = wizard();
    const sheet = buildSheet(char, (p) => p);
    expect(sheet.effectEvents.map((e) => e._id)).toEqual(["arEventApplied01"]);
    expect(sheet.events.map((e) => e._id)).toEqual(["dawnEvent0000001", "introEvent000001"]);
  });

  it("puts them under the action that applied the effect", () => {
    const char = wizard();
    const sheet = buildSheet(char, (p) => p);
    const { bySource, unplaced } = effectFollowUps(char, sheet, sheet.effectEvents);
    expect(bySource.get("arAction00000001")?.map((e) => e.actions.map((a) => a._id))).toEqual([["arEventApplied01"]]);
    expect(bySource.get("arAction00000001")?.[0].buff._id).toBe("arBuffApplied001");
    expect(unplaced).toEqual([]);
    // The introduction card's button isn't a follow-up of anything
    expect(effectFollowUps(char, sheet, [char.byId.get("introEvent000001")!]).unplaced).toHaveLength(1);
  });

  it("recovering a slot spends a recovery level and restores the slot", async () => {
    const char = wizard();
    const { exec } = makeExecutor(char, {});
    await exec.useAction(byId(char, "arEventApplied01"));
    expect(exec.changes).toEqual([
      expect.objectContaining({ kind: "attribute", propId: "arLevels00000001", operation: "increment", value: 1 }),
      expect.objectContaining({ kind: "attribute", propId: "slot1Attr0000001", operation: "increment", value: -1 }),
    ]);
  });
});

describe("damage and healing leave other health bars alone", () => {
  // Tameran's Library keeps the Lay on Hands pool as a health bar with no
  // damage or healing order; hit points and temp HP have orders
  function withTemp(tempValue: number) {
    order = 0;
    return character([
      prop({ _id: "hitPoints0000001", type: "attribute", attributeType: "healthBar", name: "Hit Points", variableName: "hitPoints", total: 20, value: 18, damage: 2, baseValue: calc("20", 20), healthBarDamageOrder: 1, healthBarHealingOrder: 0 }),
      prop({ _id: "tempHP0000000001", type: "attribute", attributeType: "healthBar", name: "Temporary Hit Points", variableName: "tempHP", total: 5, value: tempValue, damage: 5 - tempValue, healthBarDamageOrder: 0, healthBarNoHealing: true }),
      prop({ _id: "lohFeature000001", type: "feature", name: "Lay on Hands" }),
      prop({ _id: "lohPool000000001", type: "attribute", attributeType: "healthBar", name: "Lay on Hands", variableName: "layOnHands", total: 10, value: 6, damage: 4 }, "lohFeature000001"),
    ]);
  }
  it("damage goes to temp HP, then HP, and never the pool", async () => {
    const { distributeHealth } = await import("../src/sheet/state");
    const char = withTemp(3);
    expect(distributeHealth(char, (p) => p, 5)).toEqual([
      { propId: "tempHP0000000001", increment: 3, title: "Temporary Hit Points" },
      { propId: "hitPoints0000001", increment: 2, title: "Hit Points" },
    ]);
    // More than everything: stops at 0 HP
    expect(distributeHealth(char, (p) => p, 100).map((c) => c.propId)).toEqual(["tempHP0000000001", "hitPoints0000001"]);
  });
  it("healing past full HP doesn't refill the pool", async () => {
    const { distributeHealth } = await import("../src/sheet/state");
    const char = withTemp(0);
    expect(distributeHealth(char, (p) => p, -10)).toEqual([{ propId: "hitPoints0000001", increment: -2, title: "Hit Points" }]);
  });
});
