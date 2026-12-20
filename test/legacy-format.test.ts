/**
 * dicecloud.com sends calculations with their effects listed inline, keeps
 * constants' values only in the variables document, and leaves ammunition
 * unpicked on thrown weapons. These tests use a small hand-made character in
 * that format (real exports aren't checked in because they're personal).
 */
import { describe, expect, it } from "vitest";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import type { ApiCreatureResponse } from "../src/dicecloud/types";
import { buildSheet } from "../src/sheet/model";
import { CharacterScope, compiledCalc, truthyCalc } from "../src/engine/scope";
import { EvalContext, toPrimitiveOrString } from "../src/engine/expr";
import { RandomDice } from "../src/engine/dice";
import { makeExecutor } from "./helpers";

const CREATURE = "LegacyCreature01";
const anc = (...ids: string[]) => [{ collection: "creatures", id: CREATURE }, ...ids.map((id) => ({ collection: "creatureProperties", id }))];
const parent = (id?: string) => (id ? { collection: "creatureProperties", id } : { collection: "creatures", id: CREATURE });
const calc = (calculation: string, value: unknown, extra: Record<string, unknown> = {}) => ({
  calculation,
  _key: "x",
  type: "_calculation",
  errors: [],
  value,
  ...extra,
});

function legacyCharacter(): ApiCreatureResponse {
  const props: any[] = [
    {
      _id: "strengthAttr0001",
      type: "attribute",
      attributeType: "ability",
      name: "Strength",
      variableName: "strength",
      baseValue: calc("16", 16),
      total: 16,
      value: 16,
      modifier: 3,
      parent: parent(),
      ancestors: anc(),
      order: 1,
      tags: [],
    },
    {
      _id: "hitPointsBar0001",
      type: "attribute",
      attributeType: "healthBar",
      name: "Hit Points",
      variableName: "hitPoints",
      total: 30,
      value: 25,
      damage: 5,
      healthBarDamageOrder: 1,
      parent: parent(),
      ancestors: anc(),
      order: 2,
      tags: [],
    },
    {
      _id: "tempHpBar0000001",
      type: "attribute",
      attributeType: "healthBar",
      name: "Temporary Hit Points",
      variableName: "tempHP",
      hide: true,
      hideWhenValueZero: true,
      hideWhenTotalZero: true,
      healthBarNoHealing: true,
      healthBarDamageOrder: 0,
      total: 0,
      value: 0,
      parent: parent(),
      ancestors: anc(),
      order: 3,
      tags: [],
    },
    {
      _id: "rageConstant0001",
      type: "constant",
      name: "rageEnabled",
      variableName: "rageEnabled",
      calculation: "true",
      parent: parent(),
      ancestors: anc(),
      order: 4,
      tags: [],
    },
    {
      _id: "rageToggle000001",
      type: "toggle",
      name: "Raging?",
      condition: calc("rageEnabled", true),
      parent: parent(),
      ancestors: anc(),
      order: 5,
      tags: [],
    },
    {
      _id: "handaxeItem00001",
      type: "item",
      name: "Handaxe",
      quantity: 2,
      equipped: true,
      tags: ["simple weapon", "handaxe"],
      parent: parent(),
      ancestors: anc(),
      order: 6,
    },
    {
      _id: "handaxeThrow0001",
      type: "action",
      actionType: "attack",
      name: "Handaxe (Throwing)",
      target: "singleTarget",
      resources: {
        itemsConsumed: [{ _id: "consumed00000001", tag: "handaxe", quantity: calc("1", 1) }],
        attributesConsumed: [],
      },
      attackRoll: calc("0", 5, {
        baseValue: 0,
        effects: [{ _id: "strMods000000001", name: "Strength Modifiers", operation: "add", amount: { value: 3 } }],
        proficiencies: [{ _id: "simpleWeapons001", name: "Simple Weapons", type: "skill", proficiency: 1, value: 2 }],
        proficiency: 1,
        proficiencyBonus: 2,
      }),
      parent: parent(),
      ancestors: anc(),
      order: 7,
      tags: [],
    },
    {
      _id: "handaxeDamage001",
      type: "damage",
      damageType: "slashing",
      target: "target",
      amount: calc("1d6", "d6", {
        effects: [
          { _id: "strMods000000001", name: "Strength Modifiers", operation: "add", amount: { value: 3 } },
          { _id: "rageDamage000001", name: "Rage Damage", operation: "add", amount: { value: 2 } },
        ],
      }),
      parent: parent("handaxeThrow0001"),
      ancestors: anc("handaxeThrow0001"),
      order: 8,
      tags: [],
      inactive: true,
      deactivatedByAncestor: true,
    },
  ];
  const variables: Record<string, unknown> = {
    _id: "vars",
    _creatureId: CREATURE,
    strength: { ...props[0] },
    hitPoints: { ...props[1] },
    tempHP: { ...props[2] },
    // Constants are full copies whose value is a parse node
    rageEnabled: { ...props[3], value: { parseType: "constant", valueType: "boolean", value: true } },
    proficiencyBonus: { _id: "pbConst000000001", type: "constant", value: { parseType: "constant", valueType: "number", value: 2 } },
    lightArmorEquipped: {},
  };
  return {
    creatures: [{ _id: CREATURE, name: "Legacy Larry", owner: "u1", readers: [], writers: [], public: true } as any],
    creatureProperties: props,
    creatureVariables: [variables],
  } as ApiCreatureResponse;
}

describe("dicecloud.com's calculation format", () => {
  it("reads constants from the variables document", () => {
    const char = normalizeCharacter(legacyCharacter());
    const toggle = char.byId.get("rageToggle000001")!;
    const scope = new CharacterScope(char, (p) => p, undefined, toggle);
    expect(truthyCalc({ calculation: "rageEnabled" }, scope, new EvalContext({ dice: new RandomDice() }))).toBe(true);
    expect(truthyCalc({ calculation: "lightArmorEquipped" }, scope, new EvalContext({ dice: new RandomDice() }))).toBe(false);
  });

  it("adds inline effects and proficiency to attack rolls and damage", () => {
    const char = normalizeCharacter(legacyCharacter());
    const action = char.byId.get("handaxeThrow0001")!;
    const damage = char.byId.get("handaxeDamage001")!;
    const scope = new CharacterScope(char, (p) => p, undefined, action);
    const ctx = new EvalContext({ dice: new RandomDice() });
    expect(toPrimitiveOrString(compiledCalc(action.attackRoll, scope, ctx))).toBe(5);
    expect(toPrimitiveOrString(compiledCalc(damage.amount, scope.withProp(damage), ctx))).toBe("d6 + 5");
  });

  it("throws the only matching item when no ammunition was picked", async () => {
    const char = normalizeCharacter(legacyCharacter());
    const { exec } = makeExecutor(char, { 20: [15], 6: [4] });
    await exec.useAction(char.byId.get("handaxeThrow0001")!);
    expect(exec.entries.find((e) => e.kind === "error")).toBeUndefined();
    const attack = exec.entries.find((e) => e.kind === "attack")!;
    expect(attack.total).toBe(20);
    expect(attack.breakdown).toBe("1d20 [15] + 5");
    const damage = exec.entries.find((e) => e.kind === "damage")!;
    expect(damage.total).toBe(9);
    expect(exec.changes).toContainEqual({ kind: "itemQuantity", propId: "handaxeItem00001", delta: -1 });
  });

  it("asks which item to use when several match", async () => {
    const raw = legacyCharacter();
    raw.creatureProperties.push({ ...(raw.creatureProperties[5] as any), _id: "handaxeItem00002", name: "Silvered Handaxe", order: 9 });
    const char = normalizeCharacter(raw);
    const { exec } = makeExecutor(char, { 20: [15], 6: [4] }, { choose: (ids) => [ids[1]] });
    await exec.useAction(char.byId.get("handaxeThrow0001")!);
    expect(exec.changes).toContainEqual({ kind: "itemQuantity", propId: "handaxeItem00002", delta: -1 });
  });

  it("throws anyway when there is nothing to throw, and says so", async () => {
    const raw = legacyCharacter();
    (raw.creatureProperties[5] as any).tags = ["simple weapon"];
    const char = normalizeCharacter(raw);
    const { exec } = makeExecutor(char, { 20: [15], 6: [4] });
    await exec.useAction(char.byId.get("handaxeThrow0001")!);
    expect(exec.entries.find((e) => e.kind === "warning")?.text).toBe("No Handaxe in the inventory, so none was used up.");
    expect(exec.entries.some((e) => e.kind === "attack")).toBe(true);
    expect(exec.changes.some((c) => c.kind === "itemQuantity")).toBe(false);
  });

  it("reads ~target as the character itself and its roll results", async () => {
    const raw = legacyCharacter();
    raw.creatureProperties.push(
      {
        _id: "tollAction000001",
        type: "action",
        actionType: "action",
        name: "Toll the Dead",
        target: "singleTarget",
        parent: parent(),
        ancestors: anc(),
        order: 20,
        tags: [],
      } as any,
      {
        _id: "tollRoll00000001",
        type: "roll",
        name: "Toll the Dead Damage",
        variableName: "tollTheDeadDamage",
        roll: calc("(floor((~target.level+1)/6)+1)d8", "(floor((~target.level + 1) / 6) + 1)d8"),
        parent: parent("tollAction000001"),
        ancestors: anc("tollAction000001"),
        order: 21,
        tags: [],
        inactive: true,
      } as any,
      {
        _id: "tollDamage000001",
        type: "damage",
        damageType: "necrotic",
        target: "target",
        amount: calc("~target.tollTheDeadDamage", "~target.tollTheDeadDamage"),
        parent: parent("tollAction000001"),
        ancestors: anc("tollAction000001"),
        order: 22,
        tags: [],
        inactive: true,
      } as any,
    );
    (raw.creatureVariables as any)[0].level = { _id: "levelConst000001", type: "constant", value: { parseType: "constant", valueType: "number", value: 5 } };
    (raw.creatureVariables as any)[0]["~target"] = {};
    const char = normalizeCharacter(raw);
    const { exec } = makeExecutor(char, { 8: [6, 3] });
    await exec.useAction(char.byId.get("tollAction000001")!);
    const roll = exec.entries.find((e) => e.kind === "roll")!;
    expect(roll.breakdown).toBe("2d8 [6, 3]"); // level 5 cantrip scaling
    expect(exec.entries.find((e) => e.kind === "damage")?.total).toBe(9);
  });

  it("finds temporary hit points even while the library hides them", () => {
    const char = normalizeCharacter(legacyCharacter());
    const sheet = buildSheet(char, (p) => p);
    expect(sheet.hp?._id).toBe("hitPointsBar0001");
    expect(sheet.tempHp?._id).toBe("tempHpBar0000001");
    expect(sheet.proficiencyBonus).toBe(2);
  });
});
