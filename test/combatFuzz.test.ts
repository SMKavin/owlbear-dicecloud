/**
 * Hundreds of made-up fights: adding, removing, skipping, going down, turns
 * back and forth, effects with conditions and concentration. Whatever
 * happens, the turn order has to stay in order.
 */
import { describe, expect, it } from "vitest";
import {
  type Combatant,
  type ConditionChange,
  type Effect,
  addCombatants,
  addEffect,
  doneWith,
  effectFrom,
  emptyCombat,
  endEffects,
  fightView,
  giveTurn,
  moveCombatant,
  nextTurn,
  previousTurn,
  removeCombatant,
  retargetEffect,
  saveAgainst,
  setInitiative,
  turnOrder,
} from "../src/dm/combat";
import { LIBRARY, findDef, heldBy, isInstant, sameEffect } from "../src/rules";

/** The same numbers every run. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CONDS = ["prone", "restrained", "paralyzed", "blinded"];
/** Everything that can be on someone in a fight. */
const REAL = LIBRARY.filter((d) => !isInstant(d) && d.on !== "none");

function play(seed: number) {
  const rnd = random(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
  const s = emptyCombat(`f${seed}`, 0);
  const down = new Set<string>();
  const out = (c: Combatant) => down.has(c.id);
  /** What's on each one, as the tokens would have it; and what the DM put there by hand. */
  const on = new Map<string, Set<string>>();
  const byHand = new Map<string, Set<string>>();
  const conc = new Map<string, string>();
  const apply = (changes: ConditionChange[]) => {
    for (const ch of changes) {
      const set = on.get(ch.combatant)!;
      for (const c of ch.remove ?? []) {
        expect(set.has(c), `takes away ${c}, which isn't there`).toBe(true);
        set.delete(c);
      }
      for (const c of ch.add ?? []) {
        expect(set.has(c), `gives ${c}, which is there`).toBe(false);
        set.add(c);
      }
    }
  };
  let made = 0;
  const steps: string[] = [];
  for (let i = 0; i < 60; i++) {
    const ids = s.combatants.map((c) => c.id);
    const roll = rnd();
    if (roll < 0.2 || !ids.length) {
      const id = `c${made++}`;
      addCombatants(s, [{ id, kind: "other", name: id, initiative: rnd() < 0.1 ? undefined : Math.floor(rnd() * 24), initBonus: Math.floor(rnd() * 4), order: 0, conditions: [] }]);
      on.set(id, new Set());
      byHand.set(id, new Set());
      giveTurn(s, out);
      steps.push(`add ${id}`);
    } else if (roll < 0.28) {
      const id = pick(ids);
      steps.push(`remove ${id}`);
      const r = removeCombatant(s, id, out);
      apply(r.conditions);
      apply(r.events?.conditions ?? []);
      if (!s.effects.some((e) => e.concentration && e.source === id)) conc.delete(id);
      expect([...on.get(id)!].filter((c) => !byHand.get(id)!.has(c)), "leaves with what effects gave").toEqual([]);
    } else if (roll < 0.55) {
      steps.push("next");
      const before = s.round;
      const ev = nextTurn(s, out);
      apply(ev.conditions);
      expect(s.round - before).toBeLessThanOrEqual(1);
    } else if (roll < 0.6) {
      steps.push("back");
      previousTurn(s, out);
    } else if (roll < 0.65) {
      const c = pick(s.combatants);
      c.skip = !c.skip;
      steps.push(`skip ${c.id}`);
    } else if (roll < 0.72) {
      const id = pick(ids);
      if (down.has(id)) down.delete(id);
      else down.add(id);
      steps.push(`down ${id}`);
    } else if (roll < 0.76) {
      setInitiative(s, pick(ids), Math.floor(rnd() * 24));
      steps.push("initiative");
    } else if (roll < 0.8) {
      moveCombatant(s, pick(ids), rnd() < 0.5 ? -1 : 1);
      steps.push("move");
    } else if (roll < 0.84) {
      const id = pick(ids);
      const c = pick(CONDS);
      if (!on.get(id)!.has(c)) {
        on.get(id)!.add(c);
        byHand.get(id)!.add(c);
      }
    } else if (roll < 0.87 && s.effects.length) {
      const e = pick(s.effects);
      steps.push(`end ${e.name}`);
      apply(endEffects(s, [e]));
    } else if (roll < 0.91 && s.effects.length) {
      const e = pick(s.effects);
      const to = [pick(ids), pick(ids), "gone"];
      steps.push(`${e.name} on ${to.join("+")} instead`);
      apply(retargetEffect(s, e.id, to, (id, c) => on.get(id)!.has(c)).conditions);
    } else if (roll < 0.93 && s.todo?.length) {
      // A save that was due: made or not
      const t = pick(s.todo);
      const e = s.effects.find((x) => x.id === t.effect);
      const ok = rnd() < 0.6;
      steps.push(`${t.who} ${ok ? "saves" : "fails"} against ${t.what.name}`);
      doneWith(s, t.id);
      expect(s.todo?.some((x) => x.id === t.id) ?? false).toBe(false);
      if (e && t.kind === "again" && e.targets.includes(t.who)) {
        const r = saveAgainst(e, t.who, ok);
        if (r.saves) e.saves = r.saves;
        if (r.result === "over") apply(e.targets.length > 1 ? retargetEffect(s, e.id, e.targets.filter((x) => x !== t.who)).conditions : endEffects(s, [e]));
        else expect(e.targets).toContain(t.who);
      }
    } else if (roll < 0.97) {
      // Something from the library
      const def = pick(REAL);
      const source = rnd() < 0.8 ? pick(ids) : undefined;
      const told = { pick: def.picks && pick(def.picks), level: def.lv !== undefined ? Math.min(9, def.lv + Math.floor(rnd() * 3)) : undefined };
      for (const [k, made] of effectFrom(def, told, { targets: [...new Set([pick(ids), pick(ids)])], source }, rnd() < 0.15 ? { secret: true } : {}).entries()) {
        steps.push(`${def.name} on ${made.targets.join("+")}`);
        const before = s.effects.length;
        const r = addEffect(s, { ...made, id: `e${i}-${k}`, round: s.round }, (id, c) => on.get(id)!.has(c));
        apply(r.conditions);
        expect(r.effect, def.name).toBeDefined();
        expect(s.effects.length - before, def.name).toBeLessThanOrEqual(1);
        if (r.effect?.concentration) conc.set(r.effect.source!, heldBy(def.name));
      }
    } else {
      // Now and then someone who has just left
      const targets = [pick(ids), pick(ids), rnd() < 0.2 ? "gone" : pick(ids)];
      const source = rnd() < 0.7 ? (rnd() < 0.1 ? "gone" : pick(ids)) : undefined;
      const e: Effect = {
        id: `e${i}`,
        name: `e${i}`,
        targets,
        source,
        concentration: !!source && rnd() < 0.5,
        conditions: CONDS.filter(() => rnd() < 0.3),
        turnsLeft: rnd() < 0.3 ? undefined : 1 + Math.floor(rnd() * 4),
        when: rnd() < 0.5 ? "start" : "end",
        on: rnd() < 0.5 ? targets[0] : source,
        remind: rnd() < 0.3,
        secret: rnd() < 0.2,
        round: s.round,
      };
      steps.push(`effect ${e.name} on ${targets.join("+")}`);
      const r = addEffect(s, e, (id, c) => on.get(id)!.has(c));
      apply(r.conditions);
      if (r.effect?.concentration) conc.set(r.effect.source!, e.name);
    }

    // --- What always holds ---
    const why = `seed ${seed}, after ${steps.slice(-6).join(", ")}`;
    const here = new Set(s.combatants.map((c) => c.id));
    expect(new Set(turnOrder(s).map((c) => c.id)).size, why).toBe(s.combatants.length);
    if (!here.size) expect([s.started, s.turn, s.round, s.effects.length], why).toEqual([false, undefined, 0, 0]);
    if (s.turn) expect(here.has(s.turn), why).toBe(true);
    if (s.started && s.combatants.some((c) => !c.skip && !down.has(c.id))) expect(s.round, why).toBeGreaterThan(0);
    for (const e of s.effects) {
      expect(e.targets.length, why).toBeGreaterThan(0);
      expect(e.targets.every((t) => here.has(t)), why).toBe(true);
      expect(new Set(e.targets).size, why).toBe(e.targets.length);
      expect(Object.keys(e.applied ?? {}).every((t) => e.targets.includes(t)), why).toBe(true);
      expect(!e.source || here.has(e.source), why).toBe(true);
      expect(!e.on || here.has(e.on), why).toBe(true);
      expect(e.turnsLeft === undefined || e.turnsLeft > 0, why).toBe(true);
      if (e.secret) expect(Object.keys(e.applied ?? {}), why).toEqual([]);
      for (const [t, list] of Object.entries(e.applied ?? {})) for (const c of list) expect(on.get(t)?.has(c), `${why}: ${e.name} says it gave ${t} ${c}`).toBe(true);
    }
    // One concentration at a time
    for (const id of here) {
      const held = s.effects.filter((e) => e.concentration && e.source === id);
      expect(held.every((e) => sameEffect(heldBy(e.name), heldBy(held[0].name))), why).toBe(true);
    }
    // The same thing from the same one is on nobody twice (once a source has left, nobody can tell whose it was)
    for (const e of s.effects.filter((x) => x.source)) {
      for (const o of s.effects) {
        if (o === e || o.source !== e.source || !!o.secret !== !!e.secret || !findDef(e.name) || o.name !== e.name || o.pick !== e.pick) continue;
        expect(o.targets.filter((t) => e.targets.includes(t)), `${why}: ${e.name} twice`).toEqual([]);
      }
    }
    // What's due is somebody's here, each once, and not for longer than a turn
    for (const t of s.todo ?? []) expect(here.has(t.who), `${why}: ${t.id}`).toBe(true);
    expect(new Set((s.todo ?? []).map((t) => t.id)).size, why).toBe(s.todo?.length ?? 0);
    if (!s.started) expect(s.todo ?? [], why).toEqual([]);
    // What the DM and players see has the same turn, and nobody twice
    const view = fightView(s, { role: "GM", tokens: new Map(), conditions: new Map() });
    expect(view.rows.length, why).toBe(s.combatants.length);
    if (s.started && s.turn) expect(view.turn, why).toBe(s.turn);
  }
  // Everything ends: only what the DM put on by hand is left
  apply(endEffects(s, [...s.effects]));
  for (const c of s.combatants) expect([...on.get(c.id)!].sort(), `seed ${seed}: left on ${c.id}`).toEqual([...byHand.get(c.id)!].sort());
}

describe("made-up fights", () => {
  it("stay in order whatever happens", () => {
    for (let seed = 1; seed <= Number(process.env.FIGHTS ?? 300); seed++) play(seed);
  }, 600_000);
});
