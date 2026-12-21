import { describe, expect, it } from "vitest";
import { emptyCombat, type CombatState } from "../src/dm/combat";
import { FightSync, LIVE_GRACE_MS, fromBroadcast, fromScene, sceneChanged } from "../src/dm/fightSync";

function fight(id: string, rev: number): CombatState {
  return { ...emptyCombat(id, 0), rev };
}
const live = (f: CombatState) => ({ fight: f, id: f.id, rev: f.rev });
const ended = (id: string, rev: number) => ({ fight: null, id, rev });

describe("which copy of the fight a frame shows", () => {
  it("takes the newer revision, whichever way it came", () => {
    let s: FightSync = {};
    s = fromBroadcast(s, live(fight("a", 5)), 0);
    s = fromScene(s, fight("a", 4), 10); // the scene is a step behind
    expect(s.fight?.rev).toBe(5);
    s = fromScene(s, fight("a", 6), 20);
    expect(s.fight?.rev).toBe(6);
    s = fromBroadcast(s, live(fight("a", 6)), 30);
    expect(s.fight?.rev).toBe(6);
  });

  it("keeps a fight that ended ended, whatever older copy arrives later", () => {
    let s: FightSync = {};
    s = fromBroadcast(s, live(fight("a", 9)), 0);
    s = fromBroadcast(s, ended("a", 10), 100);
    expect(s.fight).toBeUndefined();
    // The scene's copy from the last turn shows up after the end
    s = fromScene(s, fight("a", 9), 200);
    expect(s.fight).toBeUndefined();
    s = fromBroadcast(s, live(fight("a", 8)), 300);
    expect(s.fight).toBeUndefined();
    // ...then the scene catches up
    s = fromScene(s, undefined, 400);
    expect(s.fight).toBeUndefined();
  });

  it("brings an ended fight back when the GM undoes the end", () => {
    let s: FightSync = { fight: fight("a", 9) };
    s = fromBroadcast(s, ended("a", 10), 0);
    s = fromBroadcast(s, live(fight("a", 11)), 50);
    expect(s.fight?.rev).toBe(11);
    // The scene still says no fight for a moment
    s = fromScene(s, undefined, 100);
    expect(s.fight?.rev).toBe(11);
  });

  it("doesn't drop a fight just started because the scene hasn't saved it yet", () => {
    let s: FightSync = {};
    s = fromBroadcast(s, live(fight("b", 1)), 1000);
    s = fromScene(s, undefined, 1500);
    expect(s.fight?.id).toBe("b");
    // ...but does if the scene never gets it
    s = fromScene(s, undefined, 1000 + LIVE_GRACE_MS + 1);
    expect(s.fight).toBeUndefined();
  });

  it("starts a new fight after one ended, and old copies of the old one don't replace it", () => {
    let s: FightSync = { fight: fight("a", 3) };
    s = fromBroadcast(s, ended("a", 4), 0);
    s = fromBroadcast(s, live(fight("b", 1)), 10);
    s = fromScene(s, fight("a", 3), 20);
    expect(s.fight?.id).toBe("b");
  });

  it("an end for another fight leaves this one alone", () => {
    let s: FightSync = { fight: fight("b", 2) };
    s = fromBroadcast(s, ended("a", 7), 0);
    expect(s.fight?.id).toBe("b");
  });

  it("forgets the fight when the scene closes, but remembers what ended", () => {
    let s: FightSync = { fight: fight("a", 2), live: { id: "a", at: 0 } };
    s = fromBroadcast(s, ended("a", 3), 0);
    s = sceneChanged(s);
    expect(s).toEqual({ ended: { id: "a", rev: 3 } });
    // Another scene with its own fight
    s = fromScene(s, fight("c", 12), 10);
    expect(s.fight?.id).toBe("c");
  });

  it("a scene that just opened shows its own fight, not the last scene's", () => {
    let s: FightSync = { fight: fight("a", 2), live: { id: "a", at: 0 } };
    s = fromScene(sceneChanged(s), undefined, 10);
    expect(s.fight).toBeUndefined();
  });
});
