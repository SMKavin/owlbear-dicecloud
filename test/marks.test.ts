// @vitest-environment jsdom
/**
 * What the turn order keeps on tokens (in the fight or not, AC with its
 * effects), initiative rolls that count once, and names.
 */
import { describe, expect, it } from "vitest";
import type { Item } from "@owlbear-rodeo/sdk";
import { type CombatState, type Effect, addCombatants, addEffect, emptyCombat } from "../src/dm/combat";
import { isNewRoll, newKind, rememberRolls } from "../src/dm/fightStore";
import { MONSTER_KEY, type MonsterInstance, readInstance } from "../src/dm/instances";
import { applyDifference, changeInstanceOn } from "../src/dm/instanceStore";
import { outdatedMarks } from "../src/dm/tokenMarks";
import { plural } from "../src/engine/format";
import { readBubbleStats, readShownAc, showAc, writeBubbleStats } from "../src/obr/bubbles";
import { BUBBLES_KEY, IN_FIGHT_KEY, LINK_KEY, VITALS_KEY, pluginId } from "../src/obr/ids";

const ROLL_KEY = pluginId("initiative");

function token(id: string, metadata: Record<string, unknown>, name = id): Item {
  return { id, type: "IMAGE", name, visible: true, metadata } as unknown as Item;
}
const ac = (n: number) => ({ [BUBBLES_KEY]: { health: 10, "max health": 12, "armor class": n } });
const linked = { [LINK_KEY]: { characterId: "bob", name: "Bob", ownerId: "p1" } };
const monster = { [MONSTER_KEY]: { v: 2, u: "u1", t: "orc", m: "srd:orc", mn: "Orc", n: "Orc 1", c: 0 } };

function fight(...tokens: string[]): CombatState {
  const s = emptyCombat("f1", 1000);
  addCombatants(s, tokens.map((t) => ({ id: `c-${t}`, kind: "character" as const, name: t, tokenId: t, initBonus: 0, order: 0, conditions: [] })));
  return s;
}
const give = (s: CombatState, name: string, on: string, more: Partial<Effect> = {}) =>
  addEffect(s, { id: name, name, targets: [`c-${on}`], concentration: false, conditions: [], when: "start", round: 1, ...more });
const nothing = () => [];

describe("AC on the map", () => {
  it("shows the fight's, and keeps the token's own under it", () => {
    const m: Record<string, unknown> = ac(15);
    showAc(m, 17);
    expect((m[BUBBLES_KEY] as Record<string, unknown>)["armor class"]).toBe(17);
    expect(readBubbleStats(m)).toMatchObject({ ac: 15, hp: 10 });
    // A new AC of its own keeps the +2
    writeBubbleStats(m, { ac: 16 });
    expect([(m[BUBBLES_KEY] as Record<string, unknown>)["armor class"], readBubbleStats(m).ac]).toEqual([18, 16]);
    showAc(m, undefined);
    expect([(m[BUBBLES_KEY] as Record<string, unknown>)["armor class"], readShownAc(m)]).toEqual([16, undefined]);
  });

  it("changed by hand in Stat Bubbles, that's its own AC from then on", () => {
    const m: Record<string, unknown> = ac(15);
    showAc(m, 17);
    (m[BUBBLES_KEY] as Record<string, unknown>)["armor class"] = 12;
    expect(readBubbleStats(m).ac).toBe(12);
  });
});

describe("marks on tokens", () => {
  it("say who's in the fight, and only what's out of date", () => {
    const s = fight("bob");
    const bob = token("bob", { ...linked, ...ac(15) });
    const other = token("zed", { [IN_FIGHT_KEY]: true });
    expect([...outdatedMarks([bob, other], s, nothing)]).toEqual([
      ["bob", { inFight: true }],
      ["zed", { inFight: false }],
    ]);
    bob.metadata[IN_FIGHT_KEY] = true;
    delete other.metadata[IN_FIGHT_KEY];
    expect(outdatedMarks([bob, other], s, nothing).size).toBe(0);
    // No fight any more
    expect([...outdatedMarks([bob], undefined, nothing)]).toEqual([["bob", { inFight: false }]]);
  });

  it("put the fight's AC on the map, and take it off again after", () => {
    const s = fight("bob");
    give(s, "Haste", "bob");
    const bob = token("bob", { ...linked, ...ac(15), [IN_FIGHT_KEY]: true });
    expect(outdatedMarks([bob], s, nothing).get("bob")).toEqual({ ac: 17 });
    showAc(bob.metadata, 17);
    expect(outdatedMarks([bob], s, nothing).size).toBe(0);
    s.effects = [];
    expect(outdatedMarks([bob], s, nothing).get("bob")).toEqual({ ac: null });
  });

  it("show players no secret on a character, and count what its sheet has once", () => {
    const s = fight("bob", "orc");
    give(s, "Slow", "bob", { secret: true });
    give(s, "Bane", "orc", { secret: true });
    give(s, "Slow", "orc", { secret: true, id: "Slow2" });
    const bob = token("bob", { ...linked, ...ac(15), [IN_FIGHT_KEY]: true });
    const orc = token("orc", { ...monster, ...ac(13), [IN_FIGHT_KEY]: true });
    // A monster's AC is only on the DM's screen, so there it counts
    expect([...outdatedMarks([bob, orc], s, nothing)]).toEqual([["orc", { ac: 11 }]]);
    const t = fight("bob");
    give(t, "Haste", "bob");
    bob.metadata[VITALS_KEY] = { has: ["haste"], updatedAt: 1 };
    expect(outdatedMarks([bob], t, nothing).size).toBe(0);
  });

  it("leave a plain token's AC alone", () => {
    const s = fight("chest");
    give(s, "Shield of Faith", "chest");
    expect(outdatedMarks([token("chest", { ...ac(10), [IN_FIGHT_KEY]: true })], s, nothing).size).toBe(0);
  });
});

describe("initiative rolls on tokens", () => {
  const rolled = (id: string, t: number) => token(id, { [ROLL_KEY]: { v: 12, t } });

  it("count once each, so someone taken out isn't brought back by the same roll", () => {
    const s = fight();
    s.rolls = { bob: 5000 };
    expect(isNewRoll(s, "bob", { t: 5000 })).toBe(false);
    // Another roll, even one with an earlier time (the player's clock may be off)
    expect(isNewRoll(s, "bob", { t: 4000 })).toBe(true);
    expect(isNewRoll(s, "ann", { t: 1 })).toBe(true);
  });

  it("a new fight starts by knowing the rolls already on the map", () => {
    const s = emptyCombat("f2", 9000);
    rememberRolls(s, [rolled("bob", 5000), rolled("late", 12_000), token("none", {})]);
    expect(s.rolls).toEqual({ bob: 5000, late: 12_000 });
  });

  it("a fight from an older version takes over which rolls it has used", () => {
    const s = fight("bob");
    s.rev = 7;
    s.combatants[0].initAt = 5000;
    rememberRolls(s, [rolled("bob", 5000), rolled("ann", 20_000), rolled("old", 500)]);
    expect(s.rolls).toEqual({ bob: 5000, old: 500 });
    expect(isNewRoll(s, "ann", { t: 20_000 })).toBe(true);
  });
});

describe("a combatant follows its token", () => {
  it("made a monster or linked in the middle of a fight", () => {
    const c = { ...fight("x").combatants[0], kind: "other" as const };
    expect(newKind(c, token("x", monster))).toMatchObject({ kind: "monster", monsterId: "srd:orc", name: "Orc 1" });
    expect(newKind(c, token("x", linked))).toMatchObject({ kind: "character", characterId: "bob", name: "Bob" });
    expect(newKind(c, token("x", {}))).toBeUndefined();
    expect(newKind({ ...c, kind: "monster", monsterId: "srd:orc", name: "Orc 1" }, token("x", monster))).toBeUndefined();
    // Renamed on its sheet: the turn order calls it that too
    expect(newKind({ ...c, kind: "monster", monsterId: "srd:orc", name: "Orc" }, token("x", monster))).toMatchObject({ kind: "monster", name: "Orc 1" });
    expect(newKind({ ...c, kind: "character", characterId: "bob", name: "Bob" }, token("x", {}, "Orc"))).toMatchObject({ kind: "other", name: "Orc" });
    // Off the map (another scene, deleted): it stays what it was
    expect(newKind({ ...c, kind: "monster" }, undefined)).toBeUndefined();
  });
});

describe("a monster changed twice at once", () => {
  it("keeps the damage that came while the turn moved on", () => {
    const orc = token("orc", { ...monster, [BUBBLES_KEY]: { health: 15, "max health": 15, "armor class": 13, hide: true } });
    const before = readInstance(orc)!;
    // The turn moves on: its legendary actions come back
    const after: MonsterInstance = { ...before, legendaryUsed: 0, concentration: undefined, spent: { Breath: 1 } };
    // Meanwhile someone hits it
    changeInstanceOn(orc, (m) => void (m.hp = 6));
    changeInstanceOn(orc, (m) => applyDifference(m, before, after));
    expect(readInstance(orc)).toMatchObject({ hp: 6, spent: { Breath: 1 } });
    expect(readBubbleStats(orc.metadata).hp).toBe(6);
  });

  it("takes away what's gone", () => {
    const before = { id: "a", hp: 5, concentration: "Bless", name: "Orc" } as unknown as MonsterInstance;
    const now = { ...before, hp: 3 };
    applyDifference(now, before, { ...before, concentration: undefined, name: "Grom" });
    expect(now).toEqual({ id: "a", hp: 3, concentration: undefined, name: "Grom" });
  });
});

describe("plurals", () => {
  it("are right for monsters' names", () => {
    const words = { Goblin: "Goblins", Wolf: "Wolves", Dwarf: "Dwarves", Thief: "Thieves", Mummy: "Mummies", Human: "Humans", Shaman: "Shamans", "Fish Man": "Fish Men", Lich: "Liches", Ape: "Apes", Donkey: "Donkeys", Octopus: "Octopuses", "Swarm of Rats": "Swarms of Rats" };
    for (const [one, many] of Object.entries(words)) expect(plural(one)).toBe(many);
  });
});
