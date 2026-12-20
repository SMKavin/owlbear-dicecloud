/**
 * Using a spell or action without the items it uses up. Find Familiar (as
 * Tameran's Library of Everything builds it) uses up one item tagged
 * findFamiliarComponent; without one it's still cast and the log says what's
 * missing. Attributes (slots, Ki) still have to be there.
 */
import { describe, expect, it } from "vitest";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import type { ApiCreatureResponse, DCProp } from "../src/dicecloud/types";
import { tagWords } from "../src/engine/executor";
import { makeExecutor } from "./helpers";

const CREATURE = "ComponentsCreat1";
const anc = (...ids: string[]) => [{ collection: "creatures", id: CREATURE }, ...ids.map((id) => ({ collection: "creatureProperties", id }))];
const parent = (id?: string) => (id ? { collection: "creatureProperties", id } : { collection: "creatures", id: CREATURE });
const calc = (calculation: string, value: unknown) => ({ calculation, _key: "x", type: "_calculation", errors: [], value });
let order = 0;
function prop(fields: Record<string, unknown>, ...ancestors: string[]) {
  return { tags: [], parent: parent(ancestors[ancestors.length - 1]), ancestors: anc(...ancestors), order: ++order, ...fields };
}
function character(props: any[]) {
  return normalizeCharacter({
    creatures: [{ _id: CREATURE, name: "Wizard" }],
    creatureProperties: props,
    creatureVariables: [{ _creatureId: CREATURE, ...Object.fromEntries(props.filter((p) => p.variableName && !p.inactive).map((p) => [p.variableName, { ...p }])) }],
  } as unknown as ApiCreatureResponse);
}

function wizard({ components = 0, arrows = 0, slots = 2 } = {}) {
  order = 0;
  const props: any[] = [
    prop({ _id: "slot1Attr0000001", type: "attribute", attributeType: "spellSlot", name: "1st Level", variableName: "slotLevel1", total: 2, value: slots, damage: 2 - slots, spellSlotLevel: calc("1", 1) }),
    prop({ _id: "spellList0000001", type: "spellList", name: "Wizard Spells" }),
    prop(
      {
        _id: "findFamiliar0001",
        type: "spell",
        name: "Find Familiar",
        level: 1,
        ritual: true,
        material: "10 gp worth of charcoal, incense, and herbs that must be consumed by fire in a brass brazier",
        resources: { attributesConsumed: [], itemsConsumed: [{ _id: "ffCost0000000001", tag: "findFamiliarComponent", quantity: calc("1", 1) }] },
      },
      "spellList0000001",
    ),
    prop({ _id: "shortbow00000001", type: "action", actionType: "action", name: "Shortbow", attackRoll: calc("5", 5), resources: { attributesConsumed: [], itemsConsumed: [{ _id: "bowCost000000001", itemId: "arrows0000000001", quantity: calc("1", 1) }] } }),
    prop({ _id: "bowDamage0000001", type: "damage", amount: calc("1d6", "1d6"), damageType: "piercing", target: "target", inactive: true }, "shortbow00000001"),
    prop({ _id: "arrows0000000001", type: "item", name: "Arrows", quantity: arrows }),
    prop({ _id: "fireArrow0000001", type: "action", actionType: "action", name: "Fire Arrow", attackRoll: calc("5", 5), resources: { attributesConsumed: [], itemsConsumed: [
      { _id: "faCost0000000001", itemId: "arrows0000000001", quantity: calc("1", 1) },
      { _id: "faCost0000000002", tag: "oilFlask", quantity: calc("1", 1) },
    ] } }),
    prop({ _id: "kiAttr0000000001", type: "attribute", attributeType: "resource", name: "Ki Points", variableName: "kiPoints", total: 2, value: 0, damage: 2 }),
    prop({ _id: "flurry0000000001", type: "action", actionType: "bonus", name: "Flurry of Blows", resources: { attributesConsumed: [{ _id: "kiCost0000000001", variableName: "kiPoints", quantity: calc("1", 1) }], itemsConsumed: [] } }),
  ];
  if (components) props.push(prop({ _id: "component0000001", type: "item", name: "Familiar Incense", tags: ["findFamiliarComponent"], quantity: components }));
  return character(props);
}
const byId = (char: ReturnType<typeof wizard>, id: string) => char.byId.get(id) as DCProp;

describe("a spell without its component", () => {
  it("is cast anyway, and the log says what's missing", async () => {
    const char = wizard();
    const { exec } = makeExecutor(char, {});
    await exec.castSpell(byId(char, "findFamiliar0001"), { slotId: "slot1Attr0000001" });
    expect(exec.blocked).toBeFalsy();
    expect(exec.entries.some((e) => e.kind === "error")).toBe(false);
    expect(exec.entries).toContainEqual({
      kind: "warning",
      label: "Missing component",
      text: "No Find Familiar Component in the inventory, so none was used up. It needs 10 gp worth of charcoal, incense, and herbs that must be consumed by fire in a brass brazier.",
    });
    // The slot is spent as usual; no item is touched
    expect(exec.changes).toEqual([expect.objectContaining({ kind: "attribute", propId: "slot1Attr0000001", value: 1 })]);
  });

  it("uses one up when it's there, with nothing to warn about", async () => {
    const char = wizard({ components: 2 });
    const { exec } = makeExecutor(char, {});
    await exec.castSpell(byId(char, "findFamiliar0001"), { slotId: "slot1Attr0000001" });
    expect(exec.entries.some((e) => e.kind === "warning")).toBe(false);
    expect(exec.changes).toContainEqual({ kind: "itemQuantity", propId: "component0000001", delta: -1 });
  });

  it("is cast as a ritual without a component too", async () => {
    const char = wizard();
    const { exec } = makeExecutor(char, {});
    await exec.castSpell(byId(char, "findFamiliar0001"), { ritual: true });
    expect(exec.entries).toContainEqual(expect.objectContaining({ kind: "warning", label: "Missing component" }));
    expect(exec.changes).toEqual([]);
  });

  it("still needs a slot (attributes keep stopping it)", async () => {
    const char = wizard({ slots: 0 });
    const { exec } = makeExecutor(char, {});
    await exec.castSpell(byId(char, "findFamiliar0001"), { slotId: "slot1Attr0000001" });
    expect(exec.entries).toContainEqual(expect.objectContaining({ kind: "error", text: "No 1st Level left" }));
  });
});

describe("an action without its items", () => {
  it("attacks with no arrows left, without taking the count below 0", async () => {
    const char = wizard({ arrows: 0 });
    const { exec } = makeExecutor(char, { 20: [12], 6: [3] });
    await exec.useAction(byId(char, "shortbow00000001"));
    expect(exec.entries).toContainEqual({ kind: "warning", label: "Missing items", text: "Needs 1 Arrows, has 0, so none was used up." });
    expect(exec.entries.some((e) => e.kind === "attack")).toBe(true);
    expect(exec.changes.some((c) => c.kind === "itemQuantity")).toBe(false);
  });

  it("uses the arrows when there are some", async () => {
    const char = wizard({ arrows: 5 });
    const { exec } = makeExecutor(char, { 20: [12], 6: [3] });
    await exec.useAction(byId(char, "shortbow00000001"));
    expect(exec.entries.some((e) => e.kind === "warning")).toBe(false);
    expect(exec.changes).toContainEqual({ kind: "itemQuantity", propId: "arrows0000000001", delta: -1 });
  });

  it("says what's missing when several things are", async () => {
    const char = wizard({ arrows: 0 });
    const { exec } = makeExecutor(char, { 20: [12] });
    await exec.useAction(byId(char, "fireArrow0000001"));
    expect(exec.entries).toContainEqual({ kind: "warning", label: "Missing items", text: "Needs 1 Arrows, has 0. No Oil Flask in the inventory. None of these was used up." });
    expect(exec.entries.some((e) => e.kind === "attack")).toBe(true);
    expect(exec.changes.some((c) => c.kind === "itemQuantity")).toBe(false);
  });

  it("uses what's there and says what isn't", async () => {
    const char = wizard({ arrows: 3 });
    const { exec } = makeExecutor(char, { 20: [12] });
    await exec.useAction(byId(char, "fireArrow0000001"));
    expect(exec.entries).toContainEqual({ kind: "warning", label: "Missing items", text: "No Oil Flask in the inventory, so none was used up." });
    expect(exec.changes).toContainEqual({ kind: "itemQuantity", propId: "arrows0000000001", delta: -1 });
  });

  it("is still stopped by a missing attribute (Ki)", async () => {
    const char = wizard();
    const { exec } = makeExecutor(char, {});
    await exec.useAction(byId(char, "flurry0000000001"));
    expect(exec.blocked).toBe(true);
    expect(exec.entries).toContainEqual(expect.objectContaining({ kind: "error", label: "Not enough resources" }));
  });
});

describe("tag names", () => {
  it("reads like words", () => {
    expect(tagWords("findFamiliarComponent")).toBe("Find Familiar Component");
    expect(tagWords("arrows")).toBe("Arrows");
    expect(tagWords("holy-water_flask")).toBe("Holy Water Flask");
    expect(tagWords(undefined)).toBe("");
  });
});
