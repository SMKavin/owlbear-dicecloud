// @vitest-environment jsdom
/**
 * The table features: applying damage to tokens, who sees which log card,
 * the party info budget, and the copy of a sheet the owner sends the GM.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyHpChange, describeApplied } from "../src/obr/tokens";
import { canSee, cleanCard, loadLog, mergeIntoLog } from "../src/obr/rollLog";
import { fitParty, type PartyInfo } from "../src/obr/party";
import { gunzip, gzip, trimForSharing } from "../src/obr/sheetShare";
import { normalizeCharacter } from "../src/dicecloud/normalize";
import type { ApiCreatureResponse } from "../src/dicecloud/types";
import type { RollCard } from "../src/engine/rollCard";

describe("applying damage and healing to tokens", () => {
  it("takes temporary hit points first", () => {
    expect(applyHpChange({ hp: 20, tempHp: 5, maxHp: 30 }, 8, "damage")).toEqual({ hp: 17, tempHp: 0 });
    expect(applyHpChange({ hp: 20, tempHp: 5, maxHp: 30 }, 3, "damage")).toEqual({ hp: 20, tempHp: 2 });
  });

  it("stops at 0 HP", () => {
    expect(applyHpChange({ hp: 4, maxHp: 30 }, 50, "damage")).toEqual({ hp: 0, tempHp: 0 });
  });

  it("heals up to the maximum and leaves temp HP alone", () => {
    expect(applyHpChange({ hp: 25, tempHp: 3, maxHp: 30 }, 10, "healing")).toEqual({ hp: 30, tempHp: 3 });
    expect(applyHpChange({ hp: 2, maxHp: 30 }, 5, "healing")).toEqual({ hp: 7, tempHp: 0 });
  });

  it("doesn't lower HP that's already above the maximum when healing", () => {
    expect(applyHpChange({ hp: 35, maxHp: 30 }, 5, "healing")).toEqual({ hp: 35, tempHp: 0 });
  });

  it("heals tokens with no maximum without a cap", () => {
    expect(applyHpChange({ hp: 5 }, 5, "healing")).toEqual({ hp: 10, tempHp: 0 });
  });

  it("describes what changed", () => {
    expect(
      describeApplied([
        { name: "Goblin", before: 7, after: 0 },
        { name: "Orc", before: 15, after: 15, tempBefore: 5, tempAfter: 2 },
        { name: "Tree", skipped: "it has no HP (Stat Bubbles)" },
      ]),
    ).toBe("Goblin 7 → 0 HP, Orc 15 → 15 HP (temp 5 → 2), Tree: skipped, it has no HP (Stat Bubbles)");
  });
});

describe("who sees a log card", () => {
  const card = (visibility: RollCard["visibility"], playerId = "p1") =>
    ({ id: "c", time: 1, title: "Stealth", entries: [], visibility, player: { id: playerId, name: "Kavin", color: "#fff" }, character: { name: "Bob" } }) as unknown as RollCard;
  const gm = { id: "gm", role: "GM" as const };
  const other = { id: "p2", role: "PLAYER" as const };
  const roller = { id: "p1", role: "PLAYER" as const };

  it("everyone sees public cards", () => {
    expect([gm, other, roller].map((p) => canSee(card("public"), p))).toEqual([true, true, true]);
  });
  it("GM-only cards go to the GM and the roller", () => {
    expect([gm, other, roller].map((p) => canSee(card("gm"), p))).toEqual([true, false, true]);
  });
  it("private cards stay with the roller", () => {
    expect([gm, other, roller].map((p) => canSee(card("self"), p))).toEqual([false, false, true]);
  });
});

describe("the order of the log", () => {
  const card = (id: string, time: number, more: Partial<RollCard> = {}): RollCard => ({
    v: 1,
    id,
    time,
    title: id,
    entries: [],
    visibility: "public",
    player: { id: "p2", name: "Riya", color: "#fff" },
    character: { name: "Bob" },
    ...more,
  });
  const NOW = 1_800_000_000_000;
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const titles = () => loadLog("room").map((c) => c.title);

  it("goes by when a roll arrived, not by the roller's clock", () => {
    // Riya's clock is ten minutes fast, Sam's an hour slow
    mergeIntoLog("room", [cleanCard(card("fast", NOW + 600_000), NOW + 600_000)]);
    vi.advanceTimersByTime(1000);
    mergeIntoLog("room", [cleanCard(card("slow", NOW - 3_600_000), NOW - 3_600_000)]);
    vi.advanceTimersByTime(1000);
    mergeIntoLog("room", [card("mine", Date.now())]);
    expect(titles()).toEqual(["mine", "slow", "fast"]);
  });

  it("a card from the future, kept by an older version, doesn't stay on top", () => {
    localStorage.setItem("dcs.log.room", JSON.stringify([card("future", NOW + 9_000_000)]));
    mergeIntoLog("room", [card("mine", NOW)]);
    expect(titles()).toEqual(["mine", "future"]);
  });

  it("history keeps its ages, in this computer's time", () => {
    const theirs = NOW + 600_000;
    const old = cleanCard(card("old", theirs - 5 * 60_000), theirs);
    expect(old.time).toBe(NOW - 5 * 60_000);
    // From a version that doesn't say what its clock was
    expect(cleanCard(card("x", NOW - 1000), undefined).time).toBe(NOW - 1000);
    expect(cleanCard(card("y", NOW + 1000), undefined).time).toBe(NOW);
  });

  it("when the browser's storage is full, other rooms' logs make way, then the oldest cards", () => {
    localStorage.setItem("dcs.log.other", JSON.stringify([card("elsewhere", NOW)]));
    localStorage.setItem("dcs.state.bob", "{}");
    mergeIntoLog("room", Array.from({ length: 100 }, (_, i) => card(`c${i}`, NOW - 1000 - i)));
    const real = Storage.prototype.setItem;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === "dcs.log.room" && (this.getItem("dcs.log.other") !== null || JSON.parse(v).length > 60)) throw new DOMException("full", "QuotaExceededError");
      real.call(this, k, v);
    });
    mergeIntoLog("room", [card("new", NOW)]);
    expect(titles().slice(0, 2)).toEqual(["new", "c0"]);
    expect(loadLog("room")).toHaveLength(60);
    expect(localStorage.getItem("dcs.log.other")).toBeNull();
    expect(localStorage.getItem("dcs.state.bob")).toBe("{}");
  });
});

describe("party info", () => {
  it("stays small in player metadata: no session state, no picture data", () => {
    const big = { attrDamage: Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`prop${i}xxxxxxxxxxxxx`, { value: i, base: 0 }])) };
    const info: PartyInfo = {
      v: 1,
      characters: Array.from({ length: 4 }, (_, i) => ({
        id: `char${i}`,
        name: `Hero ${i}`,
        hp: 10,
        maxHp: 10,
        picture: i === 0 ? "data:image/png;base64," + "A".repeat(5000) : `https://example.com/${i}.png`,
        state: big as any,
        updatedAt: i,
      })),
      updatedAt: 1,
    } as PartyInfo;
    const fitted = fitParty(info);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3000);
    expect(fitted.characters).toHaveLength(4);
    expect(fitted.characters.every((c) => c.state === undefined)).toBe(true);
    expect(fitted.characters[0].picture).toBeUndefined();
    expect(fitted.characters[1].picture).toBe("https://example.com/1.png");
  });

  it("drops characters last, when even the short list doesn't fit", () => {
    const info: PartyInfo = {
      v: 1,
      characters: Array.from({ length: 30 }, (_, i) => ({ id: `char${i}`, name: `Hero with a long name number ${i}`, summary: "x".repeat(110), hp: 10, maxHp: 10, updatedAt: i })),
      updatedAt: 1,
    } as PartyInfo;
    const fitted = fitParty(info);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3000);
    expect(fitted.characters.length).toBeGreaterThan(5);
    expect(fitted.characters[0].id).toBe("char0");
  });
});

describe("the GM's copy of a sheet", () => {
  const CREATURE = "ShareCreature001";
  const raw = {
    creatures: [{ _id: CREATURE, name: "Bob", owner: "u1" }],
    creatureProperties: [
      { _id: "folder0000000001", type: "folder", name: "Stuff", parent: { collection: "creatures", id: CREATURE }, ancestors: [{ collection: "creatures", id: CREATURE }], order: 1, tags: [], libraryNodeId: "lib1" },
      { _id: "attr000000000001", type: "attribute", attributeType: "healthBar", name: "Hit Points", variableName: "hitPoints", total: 30, value: 25, damage: 5, parent: { collection: "creatureProperties", id: "folder0000000001" }, ancestors: [{ collection: "creatures", id: CREATURE }, { collection: "creatureProperties", id: "folder0000000001" }], order: 2, tags: [] },
      { _id: "gone000000000001", type: "buff", name: "Old Rage", removed: true, parent: { collection: "creatures", id: CREATURE }, ancestors: [{ collection: "creatures", id: CREATURE }], order: 3, tags: [] },
    ],
    creatureVariables: [{ _creatureId: CREATURE, hitPoints: { _id: "attr000000000001", type: "attribute", value: 25, total: 30 } }],
  } as unknown as ApiCreatureResponse;

  it("drops removed properties and ancestor lists but keeps the tree", () => {
    const trimmed = trimForSharing(raw, CREATURE);
    expect(trimmed.creatureProperties.map((p: any) => p._id)).toEqual(["folder0000000001", "attr000000000001"]);
    expect(JSON.stringify(trimmed)).not.toContain("ancestors");
    const a = normalizeCharacter(raw);
    const b = normalizeCharacter(trimmed);
    expect(b.props.map((p) => [p._id, p.parentId, p.left])).toEqual(a.props.map((p) => [p._id, p.parentId, p.left]));
    expect(b.byId.get("attr000000000001")?.value).toBe(25);
  });

  it("survives compression", async () => {
    const text = JSON.stringify(trimForSharing(raw, CREATURE));
    const packed = await gzip(text);
    expect(await gunzip(packed)).toBe(text);
  });
});

describe("message sizes", () => {
  it("counts UTF-8 bytes, so descriptions with dashes and quotes still fit", async () => {
    const { compactCard, jsonBytes } = await import("../src/engine/rollCard");
    const text = "Reckless — you’re “all in”. ".repeat(900); // lots of 3-byte characters
    const card = {
      v: 1, id: "x", time: 1, kind: "share", title: "Big", visibility: "public",
      player: { id: "p", name: "P", color: "#fff" }, character: { name: "Bob" },
      entries: [{ kind: "note", text }],
    } as any;
    expect(JSON.stringify(card).length).toBeLessThan(jsonBytes(card));
    const small = compactCard(card, 15000);
    expect(jsonBytes(small)).toBeLessThanOrEqual(15000);
    expect(small.entries[0].text?.length ?? 0).toBeGreaterThan(1000);
  });
});
