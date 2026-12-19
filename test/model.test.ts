import { describe, expect, it } from "vitest";
import { loadFixture, propByName, rawFixture } from "./helpers";
import { buildSheet, passiveScore } from "../src/sheet/model";
import { normalizeCharacter } from "../src/dicecloud/normalize";

describe("normalizing DiceCloud data", () => {
  it("builds the property tree", () => {
    const char = loadFixture();
    const longsword = propByName(char, "Longsword", "action");
    const kids = char.children.get(longsword._id)!;
    expect(kids.map((k) => k.type)).toEqual(["damage"]);
    expect(char.variables.strength._propId).toBe(propByName(char, "Strength")._id);
  });

  it("reads older schema v2 data (parent/order instead of parentId/left)", () => {
    const raw = rawFixture();
    raw.meta = { schemaVersion: 2 };
    raw.creatureVariables = [raw.creatureVariables];
    for (const p of raw.creatureProperties) {
      p.order = p.left;
      delete p.left;
      p.parent = p.parentId ? { id: p.parentId, collection: "creatureProperties" } : { id: "TestCreature12345", collection: "creatures" };
      p.ancestors = [{ id: "TestCreature12345", collection: "creatures" }];
      delete p.parentId;
      delete p.root;
    }
    const char = normalizeCharacter(raw);
    const longsword = char.props.find((p) => p.name === "Longsword" && p.type === "action")!;
    expect(char.children.get(longsword._id)!.length).toBe(1);
    expect(char.variables.strength).toBeTruthy();
  });

  it("drops removed properties", () => {
    const raw = rawFixture();
    raw.creatureProperties[0].removed = true;
    const char = normalizeCharacter(raw);
    expect(char.props.length).toBe(raw.creatureProperties.length - 1);
  });
});

describe("sheet model", () => {
  const char = loadFixture();
  const sheet = buildSheet(char, (p) => p);

  it("collects the headline stats", () => {
    expect(sheet.name).toBe("Thorin Testbeard");
    expect(sheet.race).toBe("Hill Dwarf");
    expect(sheet.classes.map((c) => `${c.name} ${c.level}`)).toEqual(["Fighter 3", "Wizard 2"]);
    expect(sheet.level).toBe(5);
    expect(sheet.ac).toBe(18);
    expect(sheet.speed).toBe(30);
    expect(sheet.proficiencyBonus).toBe(3);
    expect(sheet.initiative).toEqual({ bonus: 2, advantage: 0 });
    expect(sheet.hp?.name).toBe("Hit Points");
    expect(sheet.tempHp?.name).toBe("Temporary Hit Points");
  });

  it("orders abilities and saves", () => {
    expect(sheet.abilities.map((a) => a.variableName)).toEqual(["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"]);
    expect(sheet.saves.map((s) => s.ability)).toEqual(["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"]);
    expect(sheet.skills.map((s) => s.name)).toEqual(["Acrobatics", "Arcana", "Athletics", "Perception", "Stealth"]);
    expect(passiveScore(propByName(char, "Perception"))).toBe(13);
    expect(passiveScore(propByName(char, "Stealth"))).toBe(10 + 8 - 5);
  });

  it("hides utility attributes and zero-total slots", () => {
    expect(sheet.spellSlots.map((s) => s.name)).toEqual(["1st Level Spell Slots", "2nd Level Spell Slots"]);
    expect([...sheet.stats, ...sheet.modifiers, ...sheet.resources].some((p) => p.variableName === "carryCapacity")).toBe(false);
    expect(sheet.resources.map((r) => r.name)).toEqual(["Superiority Dice"]);
    expect(sheet.hitDice.map((r) => r.name)).toEqual(["Hit Dice"]);
  });

  it("groups actions by type and finds events", () => {
    expect(Object.keys(sheet.actions).sort()).toEqual(["action", "attack", "bonus", "free"]);
    expect(sheet.actions.attack.map((a) => a.name)).toEqual(["Longsword", "Longbow"]);
    expect(sheet.events.map((e) => e.name)).toEqual(["Dawn"]);
  });

  it("lists spells by spell list, including unprepared ones", () => {
    expect(sheet.spellGroups.length).toBe(1);
    expect(sheet.spellGroups[0].list?.name).toBe("Wizard Spells");
    expect(sheet.spellGroups[0].spells.map((s) => s.name)).toEqual(["Fire Bolt", "Burning Hands", "Shield", "Detect Magic"]);
  });

  it("sorts the inventory", () => {
    expect(sheet.equipped.map((i) => i.name)).toEqual(["Longsword", "Chain Mail"]);
    expect(sheet.containers[0].container.name).toBe("Backpack");
    expect(sheet.containers[0].items.map((i) => i.name)).toEqual(["Arrow", "Gold piece", "Potion of Healing"]);
    expect(sheet.coins.gp).toBe(25);
  });

  it("finds toggles, buffs, defenses, features and notes", () => {
    expect(sheet.toggles.map((t) => t.name)).toEqual(["Raging"]);
    expect(sheet.buffs.map((b) => b.name)).toEqual(["Blessed"]);
    expect(sheet.multipliers.resistances).toEqual(["poison"]);
    expect(sheet.features.map((f) => f.name)).toEqual(["Darkvision", "Fighting Style: Defense", "Action Surge"]);
    expect(sheet.notes.map((n) => n.name)).toEqual(["Backstory"]);
    expect(sheet.languages.map((l) => l.name)).toEqual(["Common"]);
  });
});
