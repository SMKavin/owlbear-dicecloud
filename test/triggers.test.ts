/**
 * Triggers the way dicecloud.com (DiceCloud 2.0.55) runs them: it doesn't
 * store which triggers fire on which property, so the sheet works it out
 * from the trigger's event, property type, timing and tags. The character
 * below copies how the user's real characters are built (Rage applying its
 * buff through "Rage Trigger", Guidance ending itself after an ability check).
 */
import { describe, expect, it } from "vitest";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import { effectivePropTags, triggerMatchTags } from "../src/dicecloud/triggers";
import type { ApiCreatureResponse, DCProp } from "../src/dicecloud/types";
import { rollSkill } from "../src/engine/checks";
import { buildSheet } from "../src/sheet/model";
import { makeExecutor } from "./helpers";

const CREATURE = "TriggerCreature1";
const anc = (...ids: string[]) => [
  { collection: "creatures", id: CREATURE },
  ...ids.map((id) => ({ collection: "creatureProperties", id })),
];
const parent = (id?: string) => (id ? { collection: "creatureProperties", id } : { collection: "creatures", id: CREATURE });
const calc = (calculation: string, value: unknown) => ({ calculation, _key: "x", type: "_calculation", errors: [], value });

let order = 0;
function prop(fields: Record<string, unknown>, ...ancestors: string[]) {
  return {
    tags: [],
    parent: parent(ancestors[ancestors.length - 1]),
    ancestors: anc(...ancestors),
    order: ++order,
    ...fields,
  };
}

function character(): ApiCreatureResponse {
  order = 0;
  const props = [
    prop({ _id: "strength00000001", type: "attribute", attributeType: "ability", name: "Strength", variableName: "strength", total: 16, value: 16, modifier: 3, tags: ["abilityCheck"] }),
    prop({ _id: "athletics0000001", type: "skill", skillType: "skill", name: "Athletics", variableName: "athletics", ability: "strength", value: 5, tags: ["abilityCheck"] }),
    prop({ _id: "strengthSave0001", type: "skill", skillType: "save", name: "Strength Save", variableName: "strengthSave", ability: "strength", value: 5 }),
    // The action: tagged so the feature's trigger picks it out
    prop({ _id: "rageAction000001", type: "action", actionType: "bonus", name: "Rage", target: "self", tags: ["rageAction"], uses: calc("3", 3), usesUsed: 0, usesLeft: 3 }),
    // The Rage feature holds the trigger, which holds the buff (a template, so inactive)
    prop({ _id: "rageFeature00001", type: "feature", name: "Rage" }),
    prop({ _id: "rageTrigger00001", type: "trigger", name: "Rage Trigger", event: "doActionProperty", actionPropertyType: "action", timing: "after", targetTags: ["rageAction"], extraTags: [] }, "rageFeature00001"),
    prop({ _id: "rageBuff00000001", type: "buff", name: "Rage", target: "self", inactive: true, tags: ["rageBuff"] }, "rageFeature00001", "rageTrigger00001"),
    // A higher-level feature that isn't active yet
    prop({ _id: "fanaticalTrig001", type: "trigger", name: "Fanatical Focus", event: "doActionProperty", actionPropertyType: "action", timing: "after", targetTags: ["rageAction"], inactive: true }),
    prop({ _id: "fanaticalAdj0001", type: "adjustment", target: "self", stat: "strength", operation: "increment", amount: calc("1", 1), inactive: true }, "fanaticalTrig001"),
    // A trigger whose condition is false
    prop({ _id: "condTrigger00001", type: "trigger", name: "Only when bloodied", event: "doActionProperty", actionPropertyType: "action", timing: "before", targetTags: ["rageAction"], condition: calc("false", false) }),
    prop({ _id: "condNote00000001", type: "note", name: "Bloodied rage" }, "condTrigger00001"),
    // An applied Guidance buff that ends after the next ability check
    prop({ _id: "guidanceBuff0001", type: "buff", name: "Guidance", target: "target" }),
    prop({ _id: "guidanceTrig0001", type: "trigger", event: "check", timing: "after", targetTags: ["abilityCheck"] }, "guidanceBuff0001"),
    prop({ _id: "guidanceRemove01", type: "buffRemover", targetParentBuff: true, target: "target" }, "guidanceBuff0001", "guidanceTrig0001"),
    // An action inside the applied buff that ends it
    prop({ _id: "endGuidance00001", type: "action", actionType: "free", name: "End Guidance", target: "target" }, "guidanceBuff0001"),
    prop({ _id: "endGuidanceRem01", type: "buffRemover", name: "End Guidance", targetParentBuff: true, target: "target" }, "guidanceBuff0001", "endGuidance00001"),
    // A trigger that would set itself off again
    prop({ _id: "loopAction000001", type: "action", actionType: "action", name: "Echo", target: "self", tags: ["echo"] }),
    prop({ _id: "loopTrigger00001", type: "trigger", name: "Echoing", event: "doActionProperty", actionPropertyType: "note", timing: "after", targetTags: ["echo"] }),
    prop({ _id: "loopNote00000001", type: "note", name: "Echo note", tags: ["echo"] }, "loopAction000001"),
    prop({ _id: "loopNote00000002", type: "note", name: "Echo again", tags: ["echo"] }, "loopTrigger00001"),
  ];
  return {
    creatures: [{ _id: CREATURE, name: "Bob" }],
    creatureProperties: props,
    creatureVariables: [{ _creatureId: CREATURE, strength: { value: 16, modifier: 3 } }],
  } as unknown as ApiCreatureResponse;
}

const load = () => normalizeCharacter(character());
const byId = (char: ReturnType<typeof load>, id: string) => char.byId.get(id) as DCProp;

describe("trigger tags", () => {
  it("adds DiceCloud's implied tags", () => {
    const char = load();
    expect(effectivePropTags(byId(char, "rageAction000001"))).toEqual(["rageAction", "#action", "bonus"]);
    expect(effectivePropTags(byId(char, "athletics0000001"))).toEqual(["abilityCheck", "#skill", "athletics", "skill"]);
    expect(effectivePropTags({ _id: "h", type: "damage", damageType: "healing", left: 0, tags: [] })).toEqual(["#healing", "healing"]);
  });

  it("matches target tags, OR groups and NOT groups", () => {
    const action = { _id: "a", type: "action", actionType: "bonus", left: 0, tags: ["rageAction", "barbarian"] } as DCProp;
    const t = (fields: Record<string, unknown>) => ({ _id: "t", type: "trigger", left: 0, ...fields }) as DCProp;
    expect(triggerMatchTags(t({}), action)).toBe(true);
    expect(triggerMatchTags(t({ targetTags: ["rageAction", "bonus"] }), action)).toBe(true);
    expect(triggerMatchTags(t({ targetTags: ["rageAction", "spell"] }), action)).toBe(false);
    expect(triggerMatchTags(t({ targetTags: ["spell"], extraTags: [{ operation: "OR", tags: ["barbarian"] }] }), action)).toBe(true);
    expect(triggerMatchTags(t({ targetTags: ["rageAction"], extraTags: [{ operation: "NOT", tags: ["barbarian"] }] }), action)).toBe(false);
  });
});

describe("linking triggers", () => {
  it("links action triggers by type and tags when the server doesn't", () => {
    const char = load();
    expect(byId(char, "rageAction000001").triggerIds).toEqual({
      before: ["condTrigger00001"],
      after: ["rageTrigger00001", "fanaticalTrig001"],
    });
    // A trigger for notes doesn't land on actions
    expect(byId(char, "loopAction000001").triggerIds).toBeUndefined();
    expect(byId(char, "loopNote00000001").triggerIds).toEqual({ after: ["loopTrigger00001"] });
  });

  it("leaves characters from servers that store triggerIds alone", () => {
    const data = character();
    (data.creatureProperties as any[])[3].triggerIds = { after: ["somethingElse001"] };
    const char = normalizeCharacter(data);
    expect(byId(char, "rageAction000001").triggerIds).toEqual({ after: ["somethingElse001"] });
    expect(byId(char, "loopNote00000001").triggerIds).toBeUndefined();
  });
});

describe("running triggers", () => {
  it("Rage spends a use and applies its buff through the trigger", async () => {
    const char = load();
    const { exec } = makeExecutor(char, {});
    await exec.useAction(byId(char, "rageAction000001"));
    expect(exec.changes).toEqual([
      { kind: "uses", propId: "rageAction000001", delta: 1 },
      { kind: "applyProp", propId: "rageBuff00000001", title: "Rage" },
    ]);
    // The inactive trigger and the trigger whose condition is false don't fire
    expect(exec.entries.some((e) => e.label === "Bloodied rage")).toBe(false);
    expect(exec.entries.some((e) => e.label === "Gains: Rage")).toBe(true);
  });

  it("doesn't let a trigger set itself off again", async () => {
    const char = load();
    const { exec } = makeExecutor(char, {});
    await exec.useAction(byId(char, "loopAction000001"));
    const labels = exec.entries.map((e) => e.label);
    expect(labels.filter((l) => l === "Echo note")).toHaveLength(1);
    expect(labels.filter((l) => l === "Echo again")).toHaveLength(1);
  });

  it("ends Guidance after an ability check, but not after a save", async () => {
    const char = load();
    let { exec } = makeExecutor(char, { 20: [11] });
    await rollSkill(exec, byId(char, "athletics0000001"), 0);
    expect(exec.changes).toEqual([{ kind: "applyProp", propId: "guidanceRemove01", title: expect.any(String) }]);

    ({ exec } = makeExecutor(char, { 20: [11] }));
    await rollSkill(exec, byId(char, "strengthSave0001"), 0);
    expect(exec.changes).toEqual([]);
  });

  it("removes the parent buff from this character whatever the remover's target", async () => {
    const char = load();
    const { exec } = makeExecutor(char, {});
    await exec.useAction(byId(char, "endGuidance00001"));
    expect(exec.changes).toEqual([{ kind: "applyProp", propId: "endGuidanceRem01", title: "End Guidance" }]);
  });
});

describe("death saves kept in DiceCloud", () => {
  // Tameran's Library: attributes that count successes and failures, and an
  // event action that rolls the save and adjusts them (active only at 0 HP)
  function dyingCharacter() {
    order = 100;
    const props = [
      prop({ _id: "hitPoints0000001", type: "attribute", attributeType: "healthBar", name: "Hit Points", variableName: "hitPoints", total: 20, value: 0, damage: 20, tags: [] }),
      prop({ _id: "dsSuccesses00001", type: "attribute", attributeType: "spellSlot", name: "Succeeded Saves", variableName: "deathSaveSuccesses", total: 3, value: 0, damage: 3 }),
      prop({ _id: "dsFails000000001", type: "attribute", attributeType: "spellSlot", name: "Failed Saves", variableName: "deathSaveFails", total: 3, value: 1, damage: 2 }),
      prop({ _id: "dsSkill000000001", type: "skill", skillType: "save", name: "Death Save", variableName: "deathSave", value: 0 }),
      prop({ _id: "dsAction00000001", type: "action", actionType: "event", name: "Death Save", target: "singleTarget" }),
      prop({ _id: "dsSave0000000001", type: "savingThrow", target: "self", stat: "deathSave", dc: calc("10", 10) }, "dsAction00000001"),
      prop({ _id: "dsFailBranch0001", type: "branch", branchType: "failedSave" }, "dsAction00000001", "dsSave0000000001"),
      prop({ _id: "dsFailAdj0000001", type: "adjustment", target: "self", stat: "deathSaveFails", operation: "increment", amount: calc("-1", -1) }, "dsAction00000001", "dsSave0000000001", "dsFailBranch0001"),
      prop({ _id: "dsWinBranch00001", type: "branch", branchType: "successfulSave" }, "dsAction00000001", "dsSave0000000001"),
      prop({ _id: "dsWinAdj00000001", type: "adjustment", target: "self", stat: "deathSaveSuccesses", operation: "increment", amount: calc("-1", -1) }, "dsAction00000001", "dsSave0000000001", "dsWinBranch00001"),
      prop({ _id: "dsNat20Branch001", type: "branch", branchType: "if", condition: calc("~saveDiceRoll = 20", false) }, "dsAction00000001", "dsSave0000000001"),
      prop({ _id: "dsNat20Adj000001", type: "adjustment", target: "self", stat: "hitPoints", operation: "set", amount: calc("1", 1) }, "dsAction00000001", "dsSave0000000001", "dsNat20Branch001"),
      prop({ _id: "dsNat1Branch0001", type: "branch", branchType: "if", condition: calc("~saveDiceRoll = 1", false) }, "dsAction00000001", "dsSave0000000001"),
      prop({ _id: "dsNat1Adj0000001", type: "adjustment", target: "self", stat: "deathSaveFails", operation: "increment", amount: calc("-1", -1) }, "dsAction00000001", "dsSave0000000001", "dsNat1Branch0001"),
    ];
    return normalizeCharacter({
      creatures: [{ _id: CREATURE, name: "Bob" }],
      creatureProperties: props,
      // As DiceCloud has them while the character is dying: copies of the active properties
      creatureVariables: [
        {
          _creatureId: CREATURE,
          ...Object.fromEntries(
            props.filter((p: any) => p.variableName).map((p: any) => [p.variableName, { ...p }]),
          ),
        },
      ],
    } as unknown as ApiCreatureResponse);
  }

  it("finds the counters and the action, and keeps the action out of the event buttons", () => {
    const char = dyingCharacter();
    const sheet = buildSheet(char, (p) => p);
    expect(sheet.deathSaves?.successes._id).toBe("dsSuccesses00001");
    expect(sheet.deathSaves?.failures._id).toBe("dsFails000000001");
    expect(sheet.deathSaves?.action?._id).toBe("dsAction00000001");
    expect(sheet.events.map((e) => e._id)).not.toContain("dsAction00000001");
  });

  const adjustments = (changes: any[]) =>
    changes.filter((c) => c.kind === "attribute").map((c) => `${c.propId}:${c.operation}:${c.value}`);

  it("a success adds a success", async () => {
    const char = dyingCharacter();
    const { exec } = makeExecutor(char, { 20: [14] });
    await exec.useAction(byId(char, "dsAction00000001"));
    expect(adjustments(exec.changes)).toEqual(["dsSuccesses00001:increment:-1"]);
  });

  it("a natural 1 adds two failures", async () => {
    const char = dyingCharacter();
    const { exec } = makeExecutor(char, { 20: [1] });
    await exec.useAction(byId(char, "dsAction00000001"));
    expect(adjustments(exec.changes)).toEqual(["dsFails000000001:increment:-1", "dsFails000000001:increment:-1"]);
  });

  it("a natural 20 brings the character back with 1 HP", async () => {
    const char = dyingCharacter();
    const { exec } = makeExecutor(char, { 20: [20] });
    await exec.useAction(byId(char, "dsAction00000001"));
    expect(adjustments(exec.changes)).toEqual(["dsSuccesses00001:increment:-1", "hitPoints0000001:set:1"]);
  });
});
