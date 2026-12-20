import { describe, expect, it } from "vitest";
import {
  Combatant,
  CombatState,
  Effect,
  addCombatants,
  addEffect,
  emptyCombat,
  moveCombatant,
  nextTurn,
  previousTurn,
  publicView,
  removeCombatant,
  removeEffect,
  sortCombatants,
  startCombat,
  turnOrder,
} from "../src/dm/combat";

let n = 0;
function c(name: string, initiative?: number, extra: Partial<Combatant> = {}): Combatant {
  return { id: name.toLowerCase().replace(/\s+/g, "-"), kind: "character", name, initiative, initBonus: 0, order: ++n, conditions: [], tokenId: "t-" + name, ...extra };
}

function fight(...list: Combatant[]): CombatState {
  const s = emptyCombat("f1", 0);
  addCombatants(s, list);
  return s;
}

function effect(e: Partial<Effect> & { name: string }): Effect {
  return { id: e.name, targets: [], concentration: false, conditions: [], when: "start", round: 1, ...e };
}

const names = (s: CombatState) => turnOrder(s).map((x) => x.name);

describe("the turn order", () => {
  it("goes by initiative, then bonus, then the DM's order; unrolled last", () => {
    const list = [c("Ann", 12), c("Bob", 18), c("Cat", 12, { initBonus: 3 }), c("Dan"), c("Eve", 12)];
    expect(sortCombatants(list).map((x) => x.name)).toEqual(["Bob", "Cat", "Ann", "Eve", "Dan"]);
  });

  it("doesn't add a token twice", () => {
    const s = fight(c("Ann", 10));
    const added = addCombatants(s, [c("Ann", 10), c("Bob", 5)]);
    expect(added.map((x) => x.name)).toEqual(["Bob"]);
    expect(s.combatants).toHaveLength(2);
  });

  it("moves someone past a neighbour, taking their initiative so the order holds", () => {
    const s = fight(c("Ann", 20), c("Bob", 15), c("Cat", 15), c("Dan", 3));
    moveCombatant(s, "dan", -1);
    expect(names(s)).toEqual(["Ann", "Bob", "Dan", "Cat"]);
    expect(s.combatants.find((x) => x.id === "dan")!.initiative).toBe(15);
    moveCombatant(s, "dan", -1);
    expect(names(s)).toEqual(["Ann", "Dan", "Bob", "Cat"]);
    moveCombatant(s, "ann", 1);
    expect(names(s)).toEqual(["Dan", "Ann", "Bob", "Cat"]);
    moveCombatant(s, "cat", 1); // already last
    expect(names(s)).toEqual(["Dan", "Ann", "Bob", "Cat"]);
  });
});

describe("turns and rounds", () => {
  it("starts at the top in round 1 and wraps into new rounds", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    const ev = startCombat(s);
    expect([s.round, s.turn, ev.started, ev.newRound]).toEqual([1, "ann", "ann", 1]);
    nextTurn(s);
    nextTurn(s);
    expect(s.turn).toBe("cat");
    const wrap = nextTurn(s);
    expect([s.round, s.turn, wrap.newRound, wrap.finished]).toEqual([2, "ann", 2, "cat"]);
  });

  it("passes over skipped combatants and those out of the fight", () => {
    const s = fight(c("Ann", 20), c("Bob", 10, { skip: true }), c("Cat", 5), c("Dan", 1));
    const down = new Set(["cat"]);
    startCombat(s, (x) => down.has(x.id));
    nextTurn(s, (x) => down.has(x.id));
    expect(s.turn).toBe("dan");
    nextTurn(s, (x) => down.has(x.id));
    expect([s.turn, s.round]).toEqual(["ann", 2]);
  });

  it("goes back a turn, across rounds, but not before the first turn", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    previousTurn(s);
    expect([s.turn, s.round]).toEqual(["ann", 1]);
    nextTurn(s);
    nextTurn(s);
    expect([s.turn, s.round]).toEqual(["ann", 2]);
    previousTurn(s);
    expect([s.turn, s.round]).toEqual(["bob", 1]);
  });

  it("passes the turn on when the current combatant leaves", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    nextTurn(s);
    removeCombatant(s, "bob");
    expect(s.turn).toBe("cat");
    removeCombatant(s, "cat");
    expect([s.turn, s.round]).toEqual(["ann", 2]);
  });
});

describe("effects", () => {
  it("lasts a number of its source's turns, counted at the start of them", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    addEffect(s, effect({ name: "Bless", source: "ann", targets: ["ann", "bob"], turnsLeft: 2 }), () => undefined);
    nextTurn(s); // Bob
    expect(s.effects).toHaveLength(1);
    let ev = nextTurn(s); // Ann, round 2: 1 left
    expect(ev.ended).toEqual([]);
    expect(s.effects[0].turnsLeft).toBe(1);
    nextTurn(s); // Bob
    ev = nextTurn(s); // Ann, round 3: ends
    expect(ev.ended.map((e) => e.name)).toEqual(["Bless"]);
    expect(s.effects).toEqual([]);
  });

  it("can end at the end of someone's turn, and reminds the DM", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    addEffect(s, effect({ name: "Hold Person", source: "ann", targets: ["bob"], on: "bob", when: "end", remind: true, conditions: ["paralyzed"] }), () => undefined);
    const ev = nextTurn(s); // Bob's turn starts: no reminder yet (counted at the end)
    expect(ev.reminders).toEqual([]);
    const end = nextTurn(s); // Bob's turn ends
    expect(end.reminders.map((r) => [r.effect.name, r.when, r.who])).toEqual([["Hold Person", "end", "bob"]]);
    expect(s.effects).toHaveLength(1);
  });

  it("gives conditions, and takes them away only when no other effect gives them", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    const a = addEffect(s, effect({ name: "Web", targets: ["bob"], conditions: ["restrained"] }), () => undefined);
    expect(a.conditions).toEqual([{ combatant: "bob", add: ["restrained"] }]);
    addEffect(s, effect({ name: "Net", targets: ["bob"], conditions: ["restrained"] }), () => undefined);
    expect(removeEffect(s, "Web")).toEqual([]);
    expect(removeEffect(s, "Net")).toEqual([{ combatant: "bob", remove: ["restrained"] }]);
  });

  it("a new concentration effect ends the source's old one", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    addEffect(s, effect({ name: "Hold Person", source: "ann", targets: ["bob"], concentration: true, conditions: ["paralyzed"] }), () => undefined);
    const r = addEffect(s, effect({ name: "Bless", source: "ann", targets: ["ann", "cat"], concentration: true }), () => "Hold Person");
    expect(r.ended.map((e) => e.name)).toEqual(["Hold Person"]);
    expect(r.conditions).toEqual([{ combatant: "bob", remove: ["paralyzed"] }]);
    expect(s.effects.map((e) => e.name)).toEqual(["Bless"]);
  });

  it("ends a leaving source's concentration effects and effects on the one who left", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    addEffect(s, effect({ name: "Bane", source: "ann", targets: ["bob", "cat"], concentration: true }), () => undefined);
    addEffect(s, effect({ name: "Mark", source: "bob", targets: ["cat"] }), () => undefined);
    addEffect(s, effect({ name: "Shield", source: "cat", targets: ["cat"] }), () => undefined);
    removeCombatant(s, "cat");
    expect(s.effects.map((e) => [e.name, e.targets])).toEqual([["Bane", ["bob"]]]);
    const r = removeCombatant(s, "ann");
    expect(r.ended.map((e) => e.name)).toEqual(["Bane"]);
    expect(s.effects).toEqual([]);
  });
});

describe("what players see", () => {
  const vis = (hidden: string[] = []) => ({
    visible: (x: Combatant) => !hidden.includes(x.id),
    health: (x: Combatant) => (x.kind === "monster" ? ("bloodied" as const) : undefined),
    conditions: (x: Combatant) => (x.id === "orc" ? ["prone"] : []),
    concentration: () => "Bless",
  });

  it("leaves out hidden combatants, monster HP and concentration, and secret effects", () => {
    const s = fight(c("Ann", 20), c("Orc", 15, { kind: "monster", instanceId: "i1" }), c("Lurker", 12, { kind: "monster" }));
    startCombat(s);
    addEffect(s, effect({ name: "Bless", targets: ["ann"], turnsLeft: 10 }), () => undefined);
    addEffect(s, effect({ name: "Mind link", targets: ["orc"], secret: true }), () => undefined);
    const v = publicView(s, vis(["lurker"]));
    expect(v.list.map((x) => x.name)).toEqual(["Ann", "Orc"]);
    const orc = v.list[1];
    expect(orc).toEqual({ id: "orc", name: "Orc", kind: "monster", tokenId: "t-Orc", init: 15, health: "bloodied", conditions: ["prone"], effects: [] });
    expect(v.list[0].concentration).toBe("Bless");
    expect(v.list[0].effects).toEqual([{ name: "Bless", left: 10 }]);
    expect(JSON.stringify(v)).not.toMatch(/Lurker|lurker|Mind link|"hp"|instanceId|i1/);
  });

  it("keeps the turn marker on the last revealed combatant while a hidden one acts", () => {
    const s = fight(c("Lurker", 25, { kind: "monster" }), c("Ann", 20), c("Bob", 10), c("Ghost", 5, { kind: "monster" }));
    startCombat(s);
    let v = publicView(s, vis(["lurker", "ghost"]));
    expect([v.turn, v.round]).toEqual([undefined, 1]);
    nextTurn(s); // Ann
    nextTurn(s); // Bob
    nextTurn(s); // Ghost
    v = publicView(s, vis(["lurker", "ghost"]));
    expect([v.turn, v.round]).toEqual(["bob", 1]);
    nextTurn(s); // Lurker, round 2
    v = publicView(s, vis(["lurker", "ghost"]));
    expect([v.turn, v.round]).toEqual(["bob", 1]);
    nextTurn(s); // Ann, round 2
    v = publicView(s, vis(["lurker", "ghost"]));
    expect([v.turn, v.round]).toEqual(["ann", 2]);
  });
});
