// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { encounterDifficulty, levelFromSummary, newRoom, roomCounts, roomStatus, setCount } from "../src/dm/rooms";
import type { MonsterInstance } from "../src/dm/instances";

const inst = (id: string, hp: number): MonsterInstance =>
  ({ id, monsterId: "m", monsterName: "M", type: "humanoid", size: "medium", name: id, hp, maxHp: 10, tempHp: 0, ac: 12, conditions: [], createdAt: 0, updatedAt: 0 }) as unknown as MonsterInstance;

describe("rooms", () => {
  it("holds one entry per creature and counts them", () => {
    const r = newRoom("  Room A ", [
      { monsterId: "srd-2014:goblin", count: 3 },
      { monsterId: "srd-2014:wolf", count: 1 },
    ]);
    expect(r.name).toBe("Room A");
    expect(r.creatures).toHaveLength(4);
    expect(new Set(r.creatures.map((c) => c.key)).size).toBe(4);
    expect(roomCounts(r)).toEqual([
      { monsterId: "srd-2014:goblin", count: 3 },
      { monsterId: "srd-2014:wolf", count: 1 },
    ]);
  });

  it("changes counts, keeping creatures that already started", () => {
    let r = newRoom("A", [{ monsterId: "g", count: 3 }]);
    r.creatures[2].instanceId = "i3";
    r = setCount(r, "g", 1);
    expect(r.creatures.map((c) => c.instanceId)).toEqual(["i3"]);
    r = setCount(r, "g", 2);
    expect(r.creatures).toHaveLength(2);
  });

  it("is waiting, then active once revealed, then cleared when all are down", () => {
    const r = newRoom("A", [{ monsterId: "g", count: 2 }]);
    expect(roomStatus(r, new Map())).toBe("waiting");
    r.creatures[0].instanceId = "a";
    r.creatures[0].tokenId = "t";
    r.creatures[1].instanceId = "b";
    const map = new Map([
      ["a", inst("a", 3)],
      ["b", inst("b", 0)],
    ]);
    expect(roomStatus(r, map)).toBe("active");
    map.set("a", inst("a", 0));
    expect(roomStatus(r, map)).toBe("cleared");
    expect(roomStatus({ ...newRoom("B"), cleared: true }, new Map())).toBe("cleared");
  });
});

describe("encounter difficulty (2014 rules)", () => {
  const goblin = { cr: 0.25 };
  it("multiplies XP by the number of monsters and compares with the party's thresholds", () => {
    const d = encounterDifficulty([goblin, goblin, goblin, goblin], [1, 1, 1, 1])!;
    expect([d.xp, d.multiplier, d.adjusted, d.thresholds, d.rating]).toEqual([200, 2, 400, [100, 200, 300, 400], "deadly"]);
    expect(encounterDifficulty([goblin], [3, 3, 3, 3])!.rating).toBe("trivial");
    expect(encounterDifficulty([{ cr: 2 }], [3, 3, 3, 3])!.rating).toBe("easy");
  });
  it("adjusts the multiplier for small and large parties", () => {
    expect(encounterDifficulty([goblin], [1, 1])!.multiplier).toBe(1.5);
    expect(encounterDifficulty([goblin, goblin], [1, 1, 1, 1, 1, 1])!.multiplier).toBe(1);
  });
  it("reads a character's level from its summary", () => {
    expect(levelFromSummary("Dwarf · Fighter 3 / Rogue 2")).toBe(5);
    expect(levelFromSummary("Level 4")).toBe(4);
    expect(levelFromSummary("Elf")).toBeUndefined();
  });
});
