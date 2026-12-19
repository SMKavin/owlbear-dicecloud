import { describe, expect, it } from "vitest";
import { loadFixture, makeExecutor, propByName } from "./helpers";
import { rollAbilityCheck, rollDeathSave, rollHitDie, rollSkill } from "../src/engine/checks";
import { makeView } from "../src/sheet/state";
import { emptyState } from "../src/sheet/state";

describe("attacks", () => {
  it("rolls to hit with the computed bonus (including effects) and damage", async () => {
    const char = loadFixture();
    const { exec } = makeExecutor(char, { 20: [14], 8: [6] });
    await exec.useAction(propByName(char, "Longsword", "action"));
    const attack = exec.entries.find((e) => e.kind === "attack")!;
    expect(attack.total).toBe(14 + 7);
    expect(attack.breakdown).toBe("1d20 [14] + 7");
    const damage = exec.entries.find((e) => e.kind === "damage")!;
    expect(damage.total).toBe(6 + 3);
    expect(damage.damageType).toBe("slashing");
    expect(damage.breakdown).toBe("1d8 [6] + 3");
    expect(exec.changes).toEqual([]);
  });

  it("doubles damage dice on a natural 20", async () => {
    const char = loadFixture();
    const { exec } = makeExecutor(char, { 20: [20], 8: [5, 7] });
    await exec.useAction(propByName(char, "Longsword", "action"));
    const attack = exec.entries.find((e) => e.kind === "attack")!;
    expect(attack.crit).toBe(true);
    expect(attack.label).toBe("Critical Hit!");
    const damage = exec.entries.find((e) => e.kind === "damage")!;
    expect(damage.total).toBe(5 + 7 + 3);
    expect(damage.crit).toBe(true);
  });

  it("uses advantage when asked", async () => {
    const char = loadFixture();
    const { exec } = makeExecutor(char, { 20: [3, 18], 8: [1] }, { advantage: 1 });
    await exec.useAction(propByName(char, "Longsword", "action"));
    const attack = exec.entries.find((e) => e.kind === "attack")!;
    expect(attack.natural).toBe(18);
    expect(attack.advantage).toBe(1);
  });

  it("spends ammunition and applies on-hit damage", async () => {
    const char = loadFixture();
    const arrows = propByName(char, "Arrow", "item");
    const { exec } = makeExecutor(char, { 20: [11], 8: [4] });
    await exec.useAction(propByName(char, "Longbow", "action"));
    expect(exec.changes).toContainEqual({ kind: "itemQuantity", propId: arrows._id, delta: -1 });
    const damage = exec.entries.find((e) => e.kind === "damage")!;
    expect(damage.total).toBe(4 + 2);
    expect(damage.damageType).toBe("piercing");
  });

  it("skips on-hit children on a critical miss", async () => {
    const char = loadFixture();
    const { exec } = makeExecutor(char, { 20: [1], 8: [4] });
    await exec.useAction(propByName(char, "Longbow", "action"));
    expect(exec.entries.find((e) => e.kind === "attack")!.fumble).toBe(true);
    expect(exec.entries.find((e) => e.kind === "damage")).toBeUndefined();
  });
});

describe("resources and uses", () => {
  it("heals yourself with Second Wind and uses it up", async () => {
    const char = loadFixture();
    const sw = propByName(char, "Second Wind", "action");
    const { exec } = makeExecutor(char, { 10: [7] });
    await exec.useAction(sw);
    expect(exec.changes).toContainEqual({ kind: "uses", propId: sw._id, delta: 1 });
    expect(exec.changes).toContainEqual({ kind: "health", amount: -(7 + 5), damageType: "healing" });
    const heal = exec.entries.find((e) => e.kind === "healing")!;
    expect(heal.total).toBe(12);
  });

  it("refuses an action with no uses left", async () => {
    const char = loadFixture();
    const sw = propByName(char, "Second Wind", "action");
    const state = emptyState();
    state.usesUsed[sw._id] = { value: 1, base: 0 };
    const { exec } = makeExecutor(char, { 10: [7] }, { view: makeView(state) });
    await exec.useAction(sw);
    expect(exec.entries[0].kind).toBe("error");
    expect(exec.changes).toEqual([]);
  });

  it("spends a resource, rolls a die into a variable and uses it as extra damage", async () => {
    const char = loadFixture();
    const sup = propByName(char, "Superiority Dice", "attribute");
    const { exec } = makeExecutor(char, { 8: [6] });
    await exec.useAction(propByName(char, "Trip Attack", "action"));
    expect(exec.changes).toContainEqual({ kind: "attribute", propId: sup._id, operation: "increment", value: 1, title: "Superiority Dice" });
    const roll = exec.entries.find((e) => e.kind === "roll")!;
    expect(roll.total).toBe(6);
    const damage = exec.entries.find((e) => e.kind === "damage")!;
    expect(damage.total).toBe(6);
    const dc = exec.entries.find((e) => e.kind === "dc")!;
    expect(dc.dc).toBe(8 + 3 + 3);
  });

  it("blocks an action when the resource is empty", async () => {
    const char = loadFixture();
    const sup = propByName(char, "Superiority Dice", "attribute");
    const state = emptyState();
    state.attrDamage[sup._id] = { value: 4, base: 1 };
    const { exec } = makeExecutor(char, { 8: [6] }, { view: makeView(state) });
    await exec.useAction(propByName(char, "Trip Attack", "action"));
    expect(exec.entries[0].kind).toBe("error");
    expect(exec.changes).toEqual([]);
  });

  it("asks which option to take on a choice branch", async () => {
    const char = loadFixture();
    const disarm = propByName(char, "Disarm", "note");
    const { exec } = makeExecutor(char, {}, { choose: [disarm._id] });
    await exec.useAction(propByName(char, "Maneuver", "action"));
    const notes = exec.entries.filter((e) => e.kind === "note");
    expect(notes.map((n) => n.label)).toEqual(["Disarm"]);
  });
});

describe("spells", () => {
  it("scales a cantrip with level", async () => {
    const char = loadFixture();
    const { exec } = makeExecutor(char, { 20: [10], 10: [3, 9] });
    await exec.castSpell(propByName(char, "Fire Bolt", "spell"), { withoutSlot: true });
    const damage = exec.entries.find((e) => e.kind === "damage")!;
    expect(damage.total).toBe(12);
    expect(damage.damageType).toBe("fire");
    expect(exec.changes).toEqual([]);
  });

  it("upcasts with the slot level and spends the slot", async () => {
    const char = loadFixture();
    const slot2 = propByName(char, "2nd Level Spell Slots", "attribute");
    const { exec } = makeExecutor(char, { 6: [1, 2, 3, 4] });
    await exec.castSpell(propByName(char, "Burning Hands", "spell"), { slotId: slot2._id });
    expect(exec.changes).toContainEqual({ kind: "attribute", propId: slot2._id, operation: "increment", value: 1, title: "2nd Level Spell Slots" });
    const damage = exec.entries.find((e) => e.kind === "damage")!;
    // (slotLevel + 2)d6 at level 2 = 4d6
    expect(damage.breakdown).toBe("4d6 [1, 2, 3, 4]");
    expect(damage.total).toBe(10);
    expect(damage.dc).toBe(12);
    expect(damage.saveNote).toContain("half (5)");
  });

  it("uses the spell's own level for a level 1 slot", async () => {
    const char = loadFixture();
    const slot1 = propByName(char, "1st Level Spell Slots", "attribute");
    const { exec } = makeExecutor(char, { 6: [6, 6, 6] });
    await exec.castSpell(propByName(char, "Burning Hands", "spell"), { slotId: slot1._id });
    const damage = exec.entries.find((e) => e.kind === "damage")!;
    expect(damage.breakdown).toBe("3d6 [6, 6, 6]");
  });

  it("refuses to cast with an empty slot", async () => {
    const char = loadFixture();
    const slot2 = propByName(char, "2nd Level Spell Slots", "attribute");
    const state = emptyState();
    state.attrDamage[slot2._id] = { value: 1, base: 0 };
    const { exec } = makeExecutor(char, {}, { view: makeView(state) });
    await exec.castSpell(propByName(char, "Burning Hands", "spell"), { slotId: slot2._id });
    expect(exec.entries[0].kind).toBe("error");
    expect(exec.changes).toEqual([]);
  });

  it("casts a ritual without a slot", async () => {
    const char = loadFixture();
    const { exec } = makeExecutor(char, {});
    const spell = propByName(char, "Detect Magic", "spell");
    await exec.castSpell(spell, { ritual: true });
    // No slot is spent; Detect Magic is a concentration spell
    expect(exec.changes).toEqual([{ kind: "concentration", name: "Detect Magic", propId: spell._id }]);
    expect(exec.entries[0].text).toContain("Ritual");
    expect(exec.entries.some((e) => e.text === "Concentrating on Detect Magic")).toBe(true);
  });

  it("doesn't start concentrating when the spell can't be cast", async () => {
    const char = loadFixture();
    const spell = { ...propByName(char, "Detect Magic", "spell"), uses: { value: 1 }, usesLeft: 0 } as any;
    const { exec } = makeExecutor(char, {}, { view: (p) => (p._id === spell._id ? spell : p) });
    await exec.castSpell(spell, { ritual: true });
    expect(exec.changes.find((c) => c.kind === "concentration")).toBeUndefined();
  });
});

describe("checks", () => {
  it("rolls skills, saves and ability checks", async () => {
    const char = loadFixture();
    const athletics = propByName(char, "Athletics", "skill");
    let { exec } = makeExecutor(char, { 20: [12] });
    await rollSkill(exec, athletics, 0);
    expect(exec.entries[0]).toMatchObject({ kind: "check", total: 12 + 6 });

    ({ exec } = makeExecutor(char, { 20: [9] }));
    await rollSkill(exec, propByName(char, "Constitution Save", "skill"), 0);
    expect(exec.entries[0]).toMatchObject({ kind: "save", total: 9 + 5 });

    ({ exec } = makeExecutor(char, { 20: [2, 15] }));
    await rollAbilityCheck(exec, propByName(char, "Strength", "attribute"), 1);
    expect(exec.entries[0]).toMatchObject({ kind: "check", total: 15 + 3, natural: 15 });
  });

  it("spends a hit die to heal", async () => {
    const char = loadFixture();
    const hd = propByName(char, "Hit Dice", "attribute");
    const { exec } = makeExecutor(char, { 10: [8] });
    const healed = await rollHitDie(exec, hd, 2);
    expect(healed).toBe(10);
    expect(exec.changes).toEqual([
      { kind: "attribute", propId: hd._id, operation: "increment", value: 1, title: "Hit Dice" },
      { kind: "health", amount: -10, damageType: "healing" },
    ]);
  });

  it("rolls death saves", async () => {
    const char = loadFixture();
    let { exec } = makeExecutor(char, { 20: [20] });
    expect((await rollDeathSave(exec)).natural).toBe(20);
    ({ exec } = makeExecutor(char, { 20: [9] }));
    expect((await rollDeathSave(exec)).success).toBe(false);
  });
});
