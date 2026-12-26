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
  effectChips,
  giveTurn,
  situationIn,
  removeCombatant,
  retargetEffect,
  removeEffect,
  sortCombatants,
  startCombat,
  turnOrder,
  placeCombatant,
  characterConcentration,
  readCombat,
  isCombat,
  fightView,
} from "../src/dm/combat";
import type { Item } from "@owlbear-rodeo/sdk";
import { MONSTER_KEY } from "../src/dm/instances";
import { BUBBLES_KEY, FIGHT_KEY, LINK_KEY, VITALS_KEY } from "../src/obr/ids";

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

describe("leaving the turn order", () => {
  it("passes over whoever is down, into the next round if need be", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    nextTurn(s); // Bob
    const r = removeCombatant(s, "bob", (x) => x.id === "cat");
    expect([s.turn, s.round, r.events?.started, r.events?.newRound]).toEqual(["ann", 2, "ann", 2]);
  });

  it("out of turn, it changes nobody's turn", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    expect(removeCombatant(s, "cat").events).toBeUndefined();
    expect([s.turn, s.round]).toEqual(["ann", 1]);
    expect(removeCombatant(s, "nobody")).toEqual({ ended: [], conditions: [] });
  });

  it("when the last one leaves, it hasn't started any more, and can start again", () => {
    const s = fight(c("Ann", 20));
    startCombat(s);
    nextTurn(s);
    expect(s.round).toBe(2);
    removeCombatant(s, "ann");
    expect([s.started, s.round, s.turn]).toEqual([false, 0, undefined]);
    addCombatants(s, [c("Bob", 3)]);
    expect(startCombat(s).started).toBe("bob");
    expect(s.round).toBe(1);
  });

  it("a fight that's on always has someone's turn: the first who can act gets it", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    expect(giveTurn(s)).toBeUndefined(); // not started
    startCombat(s);
    expect(giveTurn(s)).toBeUndefined(); // Ann has it
    s.turn = "gone";
    expect(giveTurn(s, (x) => x.id === "ann")).toBe("bob");
    expect(s.turn).toBe("bob");
  });
});

describe("effects", () => {
  it("run out on the turns of someone who's passed over, without a word to the DM", () => {
    const s = fight(c("Ann", 20), c("Orc", 10), c("Cat", 5));
    startCombat(s);
    const down = (x: Combatant) => x.id === "orc";
    addEffect(s, effect({ name: "Entangle", targets: ["cat"], source: "orc", on: "orc", turnsLeft: 2, remind: true, conditions: ["restrained"] }));
    let ev = nextTurn(s, down); // past the orc, to Cat
    expect([s.turn, s.effects[0].turnsLeft, ev.due.length]).toEqual(["cat", 1, 0]);
    nextTurn(s, down); // Ann
    ev = nextTurn(s, down); // past the orc again
    expect(ev.ended.map((e) => e.name)).toEqual(["Entangle"]);
    expect(ev.conditions).toEqual([{ combatant: "cat", remove: ["restrained"] }]);
  });

  it("counted on its targets' turns, each of them is reminded on their own", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    addEffect(s, effect({ name: "Hold Monster", source: "ann", targets: ["bob", "cat"], on: "bob", when: "end", remind: true, turnsLeft: 10 }));
    nextTurn(s); // Bob
    const bob = nextTurn(s); // Cat; Bob's turn ended
    const cat = nextTurn(s); // Ann; Cat's turn ended
    const ann = nextTurn(s);
    expect([bob, cat, ann].map((e) => e.due.map((r) => [r.who, r.kind, r.when]))).toEqual([[["bob", "again", "end"]], [["cat", "again", "end"]], []]);
    // ...but it counts down once a round
    expect(s.effects[0].turnsLeft).toBe(9);
  });

  it("on somebody who has left isn't started; on some who have, only for the others", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    expect(addEffect(s, effect({ name: "Bless", targets: ["gone"], source: "ann" })).effect).toBeUndefined();
    expect(s.effects).toEqual([]);
    const r = addEffect(s, effect({ name: "Bane", targets: ["gone", "bob", "bob"], source: "gone", on: "gone", concentration: true }));
    expect(r.effect).toMatchObject({ targets: ["bob"], on: "bob", concentration: false });
    expect(r.effect!.source).toBeUndefined();
  });

  it("changing who it's on hands a condition over to another effect that gives it", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    addEffect(s, effect({ name: "Web", targets: ["bob", "cat"], conditions: ["restrained"] }));
    addEffect(s, effect({ name: "Net", targets: ["bob"], conditions: ["restrained"] }), (id) => id === "bob");
    const r = retargetEffect(s, "Web", ["ann", "cat"]);
    expect(r).toMatchObject({ gone: ["bob"], added: ["ann"], conditions: [{ combatant: "ann", add: ["restrained"] }] });
    expect(removeEffect(s, "Net")).toEqual([{ combatant: "bob", remove: ["restrained"] }]);
    // On nobody: left as it is
    expect(retargetEffect(s, "Web", ["gone"]).effect).toBeUndefined();
    expect(s.effects[0].targets).toEqual(["ann", "cat"]);
  });

  it("a secret one doesn't keep a condition another effect gave on the token", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    addEffect(s, effect({ name: "Web", targets: ["bob"], conditions: ["restrained"] }));
    addEffect(s, effect({ name: "Curse", targets: ["bob"], conditions: ["restrained"], secret: true }));
    expect(removeEffect(s, "Web")).toEqual([{ combatant: "bob", remove: ["restrained"] }]);
  });

  it("that is a condition and nothing else is listed once", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    addEffect(s, effect({ name: "Blinded", targets: ["bob"], conditions: ["blinded"] }));
    addEffect(s, effect({ name: "Hold Person", targets: ["bob"], conditions: ["paralyzed"] }));
    const { effects, pictures } = effectChips(s, "bob", true);
    expect(effects.map((e) => e.name)).toEqual(["Blinded", "Hold Person"]);
    // Paralyzed comes with the spell: that's worth its own chip
    expect([...pictures]).toEqual(["blinded"]);
  });

  it("on a place and on those in it is one thing to whoever made it", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    addEffect(s, effect({ name: "Moonbeam", source: "ann", targets: ["bob", "cat"], concentration: true, turnsLeft: 9 }));
    const own = [{ id: "o1", name: "Moonbeam", at: 0, place: true, conc: true, left: 9 }];
    expect(effectChips(s, "ann", true, own).effects.map((e) => [e.name, e.place, e.onto, e.left])).toEqual([["Moonbeam", true, "Bob, Cat", 9]]);
    // Without her sheet's part of it, it's still hers
    expect(effectChips(s, "ann", true).effects.map((e) => [e.name, e.source, e.onto])).toEqual([["Moonbeam", true, "Bob, Cat"]]);
    expect(effectChips(s, "bob", true).effects.map((e) => [e.name, e.place, e.from])).toEqual([["Moonbeam", undefined, "Ann"]]);
  });

  it("only the DM knows of put nothing on tokens", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    const r = addEffect(s, effect({ name: "Curse", targets: ["bob"], conditions: ["poisoned"], secret: true }));
    expect(r.conditions).toEqual([]);
    expect(removeEffect(s, "Curse")).toEqual([]);
    addEffect(s, effect({ name: "Mind Spike", targets: ["bob"], conditions: ["prone"], secret: true }));
    // For the DM it counts all the same
    expect(situationIn(s, "bob", ["blinded"], true)).toMatchObject([{ name: "Mind Spike", conds: ["prone"] }, "blinded"]);
    expect(situationIn(s, "bob", ["blinded"], false)).toEqual(["blinded"]);
    expect(effectChips(s, "bob", false).effects).toEqual([]);
  });

  it("lasts a number of its source's turns, counted at the start of them", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    addEffect(s, effect({ name: "Bless", source: "ann", targets: ["ann", "bob"], turnsLeft: 2 }));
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
    addEffect(s, effect({ name: "Hold Person", source: "ann", targets: ["bob"], on: "bob", when: "end", remind: true, conditions: ["paralyzed"] }));
    const ev = nextTurn(s); // Bob's turn starts: nothing is due yet (it's at the end)
    expect(ev.due).toEqual([]);
    const end = nextTurn(s); // Bob's turn ends
    expect(end.due.map((r) => [r.what.name, r.when, r.who])).toEqual([["Hold Person", "end", "bob"]]);
    expect(s.todo).toEqual(end.due);
    expect(s.effects).toHaveLength(1);
  });

  it("gives conditions, and takes them away only when no other effect gives them", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    const a = addEffect(s, effect({ name: "Web", targets: ["bob"], conditions: ["restrained"] }));
    expect(a.conditions).toEqual([{ combatant: "bob", add: ["restrained"] }]);
    addEffect(s, effect({ name: "Net", targets: ["bob"], conditions: ["restrained"] }));
    expect(removeEffect(s, "Web")).toEqual([]);
    expect(removeEffect(s, "Net")).toEqual([{ combatant: "bob", remove: ["restrained"] }]);
  });

  it("a new concentration effect ends the source's old one", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    addEffect(s, effect({ name: "Hold Person", source: "ann", targets: ["bob"], concentration: true, conditions: ["paralyzed"] }));
    const r = addEffect(s, effect({ name: "Bless", source: "ann", targets: ["ann", "cat"], concentration: true }));
    expect(r.ended.map((e) => e.name)).toEqual(["Hold Person"]);
    expect(r.conditions).toEqual([{ combatant: "bob", remove: ["paralyzed"] }]);
    expect(s.effects.map((e) => e.name)).toEqual(["Bless"]);
  });

  it("ends a leaving source's concentration effects and effects on the one who left", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    addEffect(s, effect({ name: "Bane", source: "ann", targets: ["bob", "cat"], concentration: true }));
    addEffect(s, effect({ name: "Mark", source: "bob", targets: ["cat"] }));
    addEffect(s, effect({ name: "Shield", source: "cat", targets: ["cat"] }));
    removeCombatant(s, "cat");
    expect(s.effects.map((e) => [e.name, e.targets])).toEqual([["Bane", ["bob"]]]);
    const r = removeCombatant(s, "ann");
    expect(r.ended.map((e) => e.name)).toEqual(["Bane"]);
    expect(s.effects).toEqual([]);
  });
});

describe("conditions effects give", () => {
  it("only takes away what it gave: a target that was already prone stays prone", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    const has = (id: string, cond: string) => id === "bob" && cond === "prone";
    const r = addEffect(s, effect({ name: "Laughter", targets: ["bob"], conditions: ["prone", "incapacitated"] }), has);
    expect(r.conditions).toEqual([{ combatant: "bob", add: ["incapacitated"] }]);
    expect(removeEffect(s, "Laughter")).toEqual([{ combatant: "bob", remove: ["incapacitated"] }]);
  });

  it("hands a condition over to another effect that gives it too", () => {
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    addEffect(s, effect({ name: "Web", targets: ["bob"], conditions: ["restrained"] }));
    const has = (id: string, cond: string) => id === "bob" && cond === "restrained";
    addEffect(s, effect({ name: "Net", targets: ["bob"], conditions: ["restrained"] }), has);
    expect(removeEffect(s, "Web")).toEqual([]);
    expect(removeEffect(s, "Net")).toEqual([{ combatant: "bob", remove: ["restrained"] }]);
  });

  it("a combatant who leaves loses what effects on others gave them", () => {
    const s = fight(c("Ann", 20), c("Bob", 10), c("Cat", 5));
    startCombat(s);
    addEffect(s, effect({ name: "Web", targets: ["bob", "cat"], conditions: ["restrained"] }));
    const r = removeCombatant(s, "cat");
    expect(r.conditions).toEqual([{ combatant: "cat", remove: ["restrained"] }]);
    expect(s.effects[0].targets).toEqual(["bob"]);
  });
});

describe("placing in the order", () => {
  it("moves someone to a place, one step at a time", () => {
    const s = fight(c("Ann", 20), c("Bob", 15), c("Cat", 10), c("Dan", 5));
    placeCombatant(s, "dan", 0);
    expect(names(s)).toEqual(["Dan", "Ann", "Bob", "Cat"]);
    placeCombatant(s, "dan", 2);
    expect(names(s)).toEqual(["Ann", "Bob", "Dan", "Cat"]);
    placeCombatant(s, "ann", 99);
    expect(names(s)).toEqual(["Bob", "Dan", "Cat", "Ann"]);
  });
});

describe("a character's concentration", () => {
  it("comes from their sheet, unless the DM changed it since", () => {
    expect(characterConcentration({}, { conc: "Bless", concAt: 10 })).toBe("Bless");
    expect(characterConcentration({ concentration: undefined, concAt: 20 }, { conc: "Bless", concAt: 10 })).toBeUndefined();
    expect(characterConcentration({ concentration: "Hex", concAt: 5 }, { conc: "Bless", concAt: 10 })).toBe("Bless");
    expect(characterConcentration({ concentration: "Hex", concAt: 5 }, undefined)).toBe("Hex");
    expect(characterConcentration({}, { conc: "Bless" })).toBe("Bless");
  });
});

describe("the fight on the scene", () => {
  it("reads only this version's fights", () => {
    const s = emptyCombat("f9", 0);
    expect(readCombat({ [FIGHT_KEY]: s })?.id).toBe("f9");
    expect(readCombat({ [FIGHT_KEY]: { v: 1, id: "old", list: [] } })).toBeUndefined();
    expect(readCombat({})).toBeUndefined();
    expect(isCombat({ ...s, combatants: "x" })).toBe(false);
  });

  it("puts right what an older version could leave behind", () => {
    // Everyone taken out in round 1: it went on with nobody
    const empty = { ...emptyCombat("f9", 0), started: true, round: 1, effects: [effect({ name: "Haste" })] };
    expect(readCombat({ [FIGHT_KEY]: empty })).toMatchObject({ started: false, round: 0, turn: undefined, effects: [] });
    const s = fight(c("Ann", 20), c("Bob", 10));
    startCombat(s);
    s.effects = [effect({ name: "Bless", targets: ["ann", "gone"] }), effect({ name: "Bane", targets: ["gone"] }), effect({ name: "Hex", targets: [] })];
    s.turn = "gone";
    const read = readCombat({ [FIGHT_KEY]: s })!;
    expect(read.turn).toBeUndefined();
    // (One the DM never said a target for is still there to be given one)
    expect(read.effects.map((e) => [e.name, e.targets])).toEqual([["Bless", ["ann"]], ["Hex", []]]);
    const fine = fight(c("Ann", 20));
    expect(readCombat({ [FIGHT_KEY]: fine })).toBe(fine);
  });
});

// ---------------------------------------------------------------------------
// What the DM and the players see
// ---------------------------------------------------------------------------

function token(id: string, opts: { name?: string; visible?: boolean; monster?: { hp: number; max: number; ac: number; conc?: string }; bubbles?: Record<string, unknown>; owner?: string; conc?: string } = {}): Item {
  const metadata: Record<string, unknown> = {};
  if (opts.monster) {
    metadata[MONSTER_KEY] = { v: 2, u: "u-" + id, t: id, m: "srd:orc", mn: "Orc", n: opts.name ?? id, c: 0, conc: opts.monster.conc };
    metadata[BUBBLES_KEY] = { health: opts.monster.hp, "max health": opts.monster.max, "armor class": opts.monster.ac, hide: true };
  }
  if (opts.bubbles) metadata[BUBBLES_KEY] = opts.bubbles;
  if (opts.owner) metadata[LINK_KEY] = { characterId: "ch-" + id, name: id, ownerId: opts.owner };
  if (opts.conc) metadata[VITALS_KEY] = { conc: opts.conc, concAt: 1, updatedAt: 1 };
  return { id, type: "IMAGE", name: id, visible: opts.visible ?? true, metadata, layer: "CHARACTER", image: { url: `https://x/${id}.png`, width: 10, height: 10, mime: "image/png" } } as unknown as Item;
}

function viewOf(s: CombatState, role: "GM" | "PLAYER", tokens: Item[], conditions: [string, string[]][] = []) {
  return fightView(s, { role, tokens: new Map(tokens.map((t) => [t.id, t])), conditions: new Map(conditions) });
}

describe("what players see", () => {
  const make = () => {
    const s = fight(
      c("Ann", 20, { tokenId: "ann-t" }),
      c("Orc", 15, { kind: "monster", tokenId: "orc-t" }),
      c("Lurker", 12, { kind: "monster", tokenId: "lurker-t" }),
      c("Lair", 20, { tokenId: undefined, kind: "other", hidden: true, initBonus: -1 }),
    );
    const tokens = [
      token("ann-t", { owner: "p1", conc: "Bless", bubbles: { health: 9, "max health": 12, "armor class": 16 } }),
      token("orc-t", { name: "Orc", monster: { hp: 4, max: 15, ac: 13, conc: "Hex" } }),
      token("lurker-t", { name: "Lurker", visible: false, monster: { hp: 30, max: 30, ac: 15 } }),
    ];
    return { s, tokens };
  };

  it("leaves out hidden creatures and entries, monster numbers and concentration, and secret effects", () => {
    const { s, tokens } = make();
    startCombat(s);
    addEffect(s, effect({ name: "Bless", targets: ["ann"], turnsLeft: 10 }));
    addEffect(s, effect({ name: "Mind link", targets: ["orc"], secret: true }));
    const v = viewOf(s, "PLAYER", tokens, [["orc-t", ["prone"]]]);
    expect(v.rows.map((r) => r.name)).toEqual(["Ann", "Orc"]);
    const orc = v.rows[1];
    expect(orc.health).toBe("bloodied");
    expect([orc.hp, orc.maxHp, orc.ac, orc.concentration]).toEqual([undefined, undefined, undefined, undefined]);
    expect(orc.conditions).toEqual(["prone"]);
    expect(orc.effects).toEqual([]);
    const ann = v.rows[0];
    expect([ann.hp, ann.maxHp, ann.ac, ann.concentration, ann.owner]).toEqual([9, 12, 16, "Bless", "p1"]);
    expect(ann.effects.map((e) => [e.name, e.left])).toEqual([["Bless", 10]]);
    expect(JSON.stringify(v)).not.toMatch(/Lurker|lurker|Mind link|Lair|Hex/);
    expect(v.hiddenCount).toBe(0);
  });

  it("doesn't tell players whose a hidden creature's spell is, nor who else a spell is on that they can't see", () => {
    const { s, tokens } = make();
    startCombat(s);
    addEffect(s, effect({ name: "Hold Person", targets: ["ann"], source: "lurker" }));
    addEffect(s, effect({ name: "Bless", targets: ["ann", "lurker"], source: "ann", concentration: true }));
    const chips = (role: "GM" | "PLAYER") => viewOf(s, role, tokens).rows.find((r) => r.name === "Ann")!.effects.map((e) => [e.name, e.from, e.onto]);
    expect(chips("GM")).toEqual([
      ["Hold Person", "Lurker", undefined],
      ["Bless", "Ann", "Lurker"],
    ]);
    expect(chips("PLAYER")).toEqual([
      ["Hold Person", undefined, undefined],
      ["Bless", "Ann", undefined],
    ]);
    expect(JSON.stringify(viewOf(s, "PLAYER", tokens))).not.toMatch(/Lurker/);
  });

  it("shows the GM everything, marking what players can't see", () => {
    const { s, tokens } = make();
    startCombat(s);
    addEffect(s, effect({ name: "Mind link", targets: ["orc"], secret: true }));
    const v = viewOf(s, "GM", tokens);
    expect(v.rows.map((r) => [r.name, r.hidden])).toEqual([
      ["Ann", false],
      ["Lair", true],
      ["Orc", false],
      ["Lurker", true],
    ]);
    const orc = v.rows.find((r) => r.name === "Orc")!;
    expect([orc.hp, orc.maxHp, orc.ac, orc.concentration]).toEqual([4, 15, 13, "Hex"]);
    expect(orc.effects.map((e) => [e.name, e.secret])).toEqual([["Mind link", true]]);
    expect(v.hiddenCount).toBe(2);
  });

  it("shows an AC with what the fight adds, and why; a secret effect only to the DM", () => {
    const s = fight(c("Ann", 20, { tokenId: "ann-t" }), c("Orc", 10, { kind: "monster", tokenId: "orc-t" }));
    const tokens = [token("ann-t", { owner: "p1", bubbles: { health: 9, "max health": 12, "armor class": 16 } }), token("orc-t", { name: "Orc", monster: { hp: 4, max: 15, ac: 13 } })];
    addEffect(s, effect({ name: "Haste", targets: ["ann"] }));
    addEffect(s, effect({ name: "Slow", targets: ["ann"], secret: true }));
    addEffect(s, effect({ name: "Shield of Faith", targets: ["orc"] }));
    const mine = viewOf(s, "PLAYER", tokens).rows;
    expect([mine[0].ac, mine[0].acOwn, mine[0].acWhy]).toEqual([18, 16, ["Haste +2"]]);
    expect(mine[1].ac).toBeUndefined();
    const dm = viewOf(s, "GM", tokens).rows;
    expect([dm[0].ac, dm[0].acWhy]).toEqual([16, ["Haste +2", "Slow −2"]]);
    expect([dm[1].ac, dm[1].acOwn]).toEqual([15, 13]);
    // Haste on the character's own DiceCloud sheet is in its AC already
    tokens[0].metadata[VITALS_KEY] = { ac: 18, has: ["haste"], updatedAt: 1 };
    expect(viewOf(s, "PLAYER", tokens).rows[0]).toMatchObject({ ac: 18 });
    expect(viewOf(s, "PLAYER", tokens).rows[0].acWhy).toBeUndefined();
  });

  it("doesn't list an effect's Condition Markers picture beside the effect", () => {
    const s = fight(c("Ann", 20, { tokenId: "ann-t" }));
    addEffect(s, effect({ name: "Bless", targets: ["ann"], markers: ["Blessed"] }));
    const row = viewOf(s, "PLAYER", [token("ann-t")], [["ann-t", ["blessed", "prone"]]]).rows[0];
    expect([row.effects.map((e) => e.name), row.conditions]).toEqual([["Bless"], ["prone"]]);
  });

  it("shows players nobody's turn while a hidden creature acts, and who's next", () => {
    const s = fight(c("Lurker", 25, { kind: "monster", tokenId: "l" }), c("Ann", 20, { tokenId: "a" }), c("Bob", 10, { tokenId: "b" }), c("Ghost", 5, { kind: "monster", tokenId: "g" }));
    const tokens = [token("l", { visible: false }), token("a"), token("b"), token("g", { visible: false })];
    startCombat(s); // Lurker
    let v = viewOf(s, "PLAYER", tokens);
    expect([v.turn, v.round, v.next]).toEqual([undefined, 1, "ann"]);
    nextTurn(s); // Ann
    v = viewOf(s, "PLAYER", tokens);
    expect([v.turn, v.round, v.next]).toEqual(["ann", 1, "bob"]);
    nextTurn(s); // Bob
    nextTurn(s); // Ghost: Bob's player isn't told it's still their turn
    v = viewOf(s, "PLAYER", tokens);
    expect([v.turn, v.round, v.next]).toEqual([undefined, 1, "ann"]);
    expect(v.rows.some((r) => r.turn)).toBe(false);
    nextTurn(s); // Lurker, round 2
    v = viewOf(s, "PLAYER", tokens);
    expect([v.turn, v.round, v.next]).toEqual([undefined, 2, "ann"]);
    nextTurn(s); // Ann, round 2
    v = viewOf(s, "PLAYER", tokens);
    expect([v.turn, v.round, v.next]).toEqual(["ann", 2, "bob"]);
    // The GM sees the real turn, and the hidden ones in what's next
    nextTurn(s); // Bob
    expect([viewOf(s, "GM", tokens).turn, viewOf(s, "GM", tokens).next]).toEqual(["bob", "ghost"]);
  });

  it("skips those who are skipped or out when saying who's next", () => {
    const s = fight(c("Ann", 20, { tokenId: "a" }), c("Orc", 15, { kind: "monster", tokenId: "o" }), c("Bob", 10, { tokenId: "b" }));
    const tokens = [token("a"), token("o", { monster: { hp: 0, max: 15, ac: 13 } }), token("b")];
    startCombat(s);
    expect(viewOf(s, "PLAYER", tokens).next).toBe("bob");
    s.combatants.find((x) => x.id === "bob")!.skip = true;
    // Only Ann is left to act: she's next after herself
    expect(viewOf(s, "PLAYER", tokens).next).toBe("ann");
  });

  it("a revealed token shows up for players at once, and a monster at 0 HP is out", () => {
    const s = fight(c("Orc", 15, { kind: "monster", tokenId: "o" }));
    const hidden = [token("o", { visible: false, monster: { hp: 0, max: 15, ac: 13 } })];
    expect(viewOf(s, "PLAYER", hidden).rows).toEqual([]);
    const shown = [token("o", { name: "Orc 2", visible: true, monster: { hp: 0, max: 15, ac: 13 } })];
    const row = viewOf(s, "PLAYER", shown).rows[0];
    // The monster's own (renamed) name wins over the turn order's copy
    expect([row.name, row.health, row.out]).toEqual(["Orc 2", "down", true]);
  });

  it("keeps a character's HP from players when Stat Bubbles hides it", () => {
    const s = fight(c("Ann", 20, { tokenId: "a" }));
    const v = viewOf(s, "PLAYER", [token("a", { bubbles: { health: 5, "max health": 10, "armor class": 12, hide: true } })]);
    expect([v.rows[0].hp, v.rows[0].ac]).toEqual([undefined, undefined]);
  });
});
