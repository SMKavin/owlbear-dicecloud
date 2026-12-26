/**
 * What the map says in a fight: how far apart tokens are, whose turn it is,
 * who's down; and what stat blocks say about auras and legendary actions.
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));

import { type Aura, aurasOf } from "../src/dm/auras";
import { MONSTER_KEY } from "../src/dm/instances";
import type { Monster } from "../src/dm/monster";
import { DEFAULT_DM_SETTINGS } from "../src/dm/tokens";
import { rulesOf } from "../src/dm/tableRules";
import { type Grid, feetBetween, feetPerSquare } from "../src/obr/distance";
import { TABLE_KEY, USUAL_RULES, rulesToKeep } from "../src/obr/openCalls";
import { crossPoints, marksFor } from "../src/obr/turnMarks";
import { refersTo } from "../src/ui/dm/BetweenTurns";
import { takesReaction } from "../src/ui/effects/reaction";
import { AUTOMATION } from "../src/ui/views/DmSettings";

/** A token of so many squares at a square of the map; pictures come in other sizes than the grid's. */
const token = (id: string, x: number, y: number, size = 1, more: Record<string, unknown> = {}) =>
  ({ id, type: "IMAGE", name: id, visible: true, layer: "CHARACTER", metadata: {}, position: { x: (x + size / 2) * 150, y: (y + size / 2) * 150 }, scale: { x: size, y: size }, grid: { dpi: 300, offset: { x: 150, y: 150 } }, image: { url: "", width: 300, height: 300, mime: "image/png" }, ...more }) as unknown as Item;
const grid: Grid = { dpi: 150, feet: 5, measurement: "CHEBYSHEV" };

describe("distances", () => {
  const far = (a: Item, b: Item, m = "CHEBYSHEV") => feetBetween(a, b, { ...grid, measurement: m });

  it("count squares the way the scene does, from the nearest ones", () => {
    const ann = token("ann", 0, 0);
    expect([far(ann, token("b", 1, 0)), far(ann, token("b", 1, 1)), far(ann, token("b", 2, 0)), far(ann, token("b", 6, 3))]).toEqual([5, 5, 10, 30]);
    expect(far(ann, token("b", 4, 4), "ALTERNATING")).toBe(30);
    expect(far(ann, token("b", 3, 4), "MANHATTAN")).toBe(35);
    expect(far(ann, token("b", 3, 4), "EUCLIDEAN")).toBe(25);
    // A dragon of 4 by 4 squares: from its edge
    expect([far(ann, token("dragon", 1, 0, 4)), far(ann, token("dragon", 3, 2, 4)), far(ann, token("dragon", 0, 0, 4))]).toEqual([5, 15, 0]);
  });

  it("bear with tokens that aren't quite on the grid", () => {
    expect(far(token("a", 0, 0), token("b", 1.2, 0.1))).toBe(5);
    expect(far(token("a", 0, 0), token("b", 0.9, 0))).toBe(5);
    expect(far(token("a", 0, 0), token("b", 1.8, 0))).toBe(10);
  });

  it("know feet and metres, and leave maps of miles alone", () => {
    expect([feetPerSquare({ multiplier: 5, unit: "ft" }), feetPerSquare({ multiplier: 10, unit: "ft" }), feetPerSquare({ multiplier: 1.5, unit: "m" }), feetPerSquare({ multiplier: 1, unit: "" }), feetPerSquare(undefined)]).toEqual([5, 10, 5, 5, 5]);
    expect([feetPerSquare({ multiplier: 6, unit: "mi" }), feetPerSquare({ multiplier: 10, unit: "km" })]).toEqual([undefined, undefined]);
    expect(feetBetween(token("a", 0, 0), undefined, grid)).toBeUndefined();
    expect(feetBetween(token("a", 0, 0), token("b", 1, 0), undefined)).toBeUndefined();
  });
});

describe("marks on the map", () => {
  const goblin = (id: string, hp: number, more: Record<string, unknown> = {}, ri?: 1) => token(id, 2, 1, 1, { metadata: { [MONSTER_KEY]: { v: 2, u: id, t: id, m: "x", mn: "Goblin", n: id, c: 0, hp, max: 7, tmp: 0, ac: 15, ri } }, ...more });
  const fight = (turn: string, started = true) => ({ started, turn, combatants: [{ id: "c1", tokenId: "ann" }, { id: "c2", tokenId: "gob" }, { id: "c3" }] });
  const at = (items: Item[], turn: string, gm: boolean, metadata: Record<string, unknown> = {}, started = true) => marksFor({ items, metadata, fight: fight(turn, started) }, gm, 150).map((m) => m.id);

  it("ring whoever's turn it is, and cross out who's down", () => {
    const items = [token("ann", 0, 0), goblin("gob", 0)];
    expect(at(items, "c1", false)).toEqual(["ann-dcs-turn", "gob-dcs-down"]);
    expect(at(items, "c2", false)).toEqual(["gob-dcs-turn", "gob-dcs-down"]);
    expect(at(items, "c1", false, {}, false)).toEqual(["gob-dcs-down"]);
    // An entry without a token, somebody still up, a troll that gets up again
    expect(at([token("ann", 0, 0), goblin("gob", 3)], "c3", true)).toEqual([]);
    expect(at([goblin("gob", 0, {}, 1)], "c1", true)).toEqual([]);
  });

  it("say nothing to players about what they can't see, and nothing when switched off", () => {
    const items = [token("ann", 0, 0), goblin("gob", 0, { visible: false })];
    expect(at(items, "c2", false)).toEqual([]);
    expect(at(items, "c2", true)).toEqual(["gob-dcs-turn", "gob-dcs-down"]);
    const off = rulesToKeep(rulesOf({ ...DEFAULT_DM_SETTINGS, turnRing: false, downMarks: false }));
    expect(at(items, "c2", true, { [TABLE_KEY]: off })).toEqual([]);
  });

  it("sit in the middle of the token, attached to it, and can't be clicked", () => {
    const [ring] = marksFor({ items: [token("ann", 2, 1, 2)], metadata: {}, fight: fight("c1") }, false, 150);
    expect(ring.item).toMatchObject({ attachedTo: "ann", position: { x: 450, y: 300 }, disableHit: true, locked: true });
    // It's drawn again when the token moves or grows
    const [moved] = marksFor({ items: [token("ann", 3, 1, 2)], metadata: {}, fight: fight("c1") }, false, 150);
    expect(moved.look).not.toBe(ring.look);
    const points = crossPoints(100, 10);
    expect(points).toHaveLength(12);
    expect(Math.max(...points.map((p) => Math.abs(p.x)))).toBeLessThan(50);
  });
});

describe("auras in stat blocks", () => {
  const read = (desc: string, name = "Aura", monster = "Ghast") => aurasOf({ name: monster, traits: [{ name, desc }] } as unknown as Monster)[0] as Aura | undefined;

  it("who they bite, how far they reach, and what only the DM can say", () => {
    expect(read("Any creature that starts its turn within 5 feet of the ghast must succeed on a DC 10 Constitution saving throw or be poisoned until the start of its next turn. On a successful saving throw, the creature is immune to the ghast's Stench for 24 hours.")).toMatchObject({ feet: 5, turn: "theirs", safe: {}, maybe: undefined });
    expect(read("Constitution Saving Throw: DC 10, any creature that starts its turn in a 5-foot Emanation originating from the ghast. Failure: The target has the Poisoned condition until the start of its next turn.")).toMatchObject({ feet: 5, turn: "theirs" });
    expect(read("At the start of each of the balor's turns, each creature within 5 feet of it takes 10 (3d6) fire damage.", "Fire Aura", "Balor")).toMatchObject({ feet: 5, turn: "own", harm: { dice: "3d6", type: "fire" } });
    expect(read("When a creature that can see the basilisk's eyes starts its turn within 30 feet of the basilisk, the basilisk can force it to make a DC 12 Constitution saving throw if the basilisk isn't incapacitated and can see the creature. On a failed save, the creature magically begins to turn to stone and is restrained.", "Petrifying Gaze", "Basilisk")?.maybe).toBe("if the basilisk wants to, and they can see each other");
  });

  it("aren't what happens to the monster itself, or when it dies", () => {
    expect(read("If the swarm starts its turn within 60 feet of a magic item, it must move toward it.", "Drawn to Magic", "Spark Swarm")).toBeUndefined();
    expect(read("When it dies, it explodes. Each creature that starts its turn within 5 feet of it takes 7 (2d6) fire damage.", "Death Burst", "Magmin")).toBeUndefined();
    expect(read("The golem has advantage on saving throws against spells.", "Magic Resistance")).toBeUndefined();
  });

  it("are found all over the books", () => {
    let n = 0;
    let used = 0;
    for (const f of ["srd-2014", "srd-2024", "a5e-mm", "tob-2023", "tob2", "ccdx", "bfrd"]) {
      const d = JSON.parse(readFileSync(new URL(`../public/monsters/${f}.json`, import.meta.url), "utf8")) as Monster[] | { monsters: Monster[] };
      for (const m of Array.isArray(d) ? d : d.monsters) {
        for (const a of aurasOf(m)) {
          n += 1;
          expect(a.feet, `${m.name}: ${a.name}`).toBeGreaterThan(0);
          expect(a.feet, `${m.name}: ${a.name}`).toBeLessThanOrEqual(300);
          if (a.uses.length || a.harm) used += 1;
        }
      }
    }
    expect(n).toBeGreaterThan(150);
    expect(used / n).toBeGreaterThan(0.65);
  });
});

describe("the switches", () => {
  it("there's one for everything that's done by itself, all on to begin with", () => {
    const keys = AUTOMATION.flatMap((g) => g.of.map((x) => x.key));
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(DEFAULT_DM_SETTINGS[k], k).toBe(true);
    expect(rulesOf(DEFAULT_DM_SETTINGS)).toEqual(USUAL_RULES);
    expect(rulesToKeep(rulesOf(DEFAULT_DM_SETTINGS))).toBeUndefined();
  });

  it("knows a reaction, and the action a legendary one stands for", () => {
    expect([takesReaction({ type: "action", actionType: "reaction" }), takesReaction({ type: "spell", castingTime: "1 reaction, which you take when you're hit" }), takesReaction({ type: "spell", castingTime: "1 action" }), takesReaction({ type: "action", actionType: "bonus" }), takesReaction(undefined)]).toEqual([true, true, false, false, false]);
    const dragon = { actions: [{ name: "Bite", desc: "", attacks: [{ toHit: 14, damage: [] }] }, { name: "Tail", desc: "", attacks: [{ toHit: 14, damage: [] }] }, { name: "Multiattack", desc: "It makes a bite and a tail attack" }] } as unknown as Monster;
    expect(refersTo({ name: "Tail Attack", desc: "The dragon makes a tail attack." }, dragon)?.name).toBe("Tail");
    expect(refersTo({ name: "Detect", desc: "The dragon makes a Wisdom (Perception) check." }, dragon)).toBeUndefined();
  });
});
