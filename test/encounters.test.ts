// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Item } from "@owlbear-rodeo/sdk";
import { encounterDifficulty, levelFromSummary } from "../src/dm/difficulty";
import { Encounter, encountersRecord, nextEncounterName, readEncounters, summarizeEncounters } from "../src/dm/encounterModel";
import { emptyCombat } from "../src/dm/combat";
import { MONSTER_KEY } from "../src/dm/instances";
import { BUBBLES_KEY, ENCOUNTERS_KEY, ENCOUNTER_KEY } from "../src/obr/ids";
import { MLK_KEY, locationKeys, nearestLocation, readLocationKey, setLocationShared } from "../src/obr/locationKeys";

function tok(id: string, enc: string | undefined, opts: { visible?: boolean; hp?: number } = {}): Item {
  const metadata: Record<string, unknown> = {};
  if (enc) metadata[ENCOUNTER_KEY] = enc;
  if (opts.hp !== undefined) {
    metadata[MONSTER_KEY] = { v: 2, u: "u" + id, t: id, m: "srd:goblin", mn: "Goblin", n: id, c: 0 };
    metadata[BUBBLES_KEY] = { health: opts.hp, "max health": 7, "armor class": 15, hide: true };
  }
  return { id, type: "IMAGE", name: id, layer: "CHARACTER", visible: opts.visible ?? false, metadata, position: { x: 0, y: 0 } } as unknown as Item;
}

describe("encounters", () => {
  const encs: Encounter[] = [
    { id: "e1", name: "Guard room", at: 1 },
    { id: "e2", name: "Crypt", at: 2 },
    { id: "e3", name: "Empty", at: 3 },
    { id: "e4", name: "Done", at: 4 },
  ];

  it("reads only well-formed lists from the scene", () => {
    expect(readEncounters({ [ENCOUNTERS_KEY]: encountersRecord(encs) }).map((e) => e.name)).toEqual(["Guard room", "Crypt", "Empty", "Done"]);
    expect(readEncounters({ [ENCOUNTERS_KEY]: { v: 2, list: encs } })).toEqual([]);
    expect(readEncounters({ [ENCOUNTERS_KEY]: { v: 1, list: [{ id: 3 }, ...encs.slice(0, 1)] } }).map((e) => e.id)).toEqual(["e1"]);
    expect(readEncounters(undefined)).toEqual([]);
  });

  it("knows how each stands: hidden, partly revealed, in the fight, defeated", () => {
    const items = [
      tok("g1", "e1", { hp: 7 }),
      tok("g2", "e1", { hp: 7, visible: true }),
      tok("c1", "e2", { hp: 3 }),
      tok("d1", "e4", { hp: 0, visible: true }),
      tok("loose", undefined, { hp: 7 }),
    ];
    const fight = emptyCombat("f", 0);
    fight.combatants.push({ id: "x", kind: "monster", name: "c1", tokenId: "c1", initBonus: 0, order: 1, conditions: [] });
    const s = summarizeEncounters(encs, items, undefined);
    expect(s.map((x) => [x.enc.id, x.status, x.members.length, x.hidden])).toEqual([
      ["e1", "partly", 2, 1],
      ["e2", "hidden", 1, 1],
      ["e3", "empty", 0, 0],
      ["e4", "defeated", 1, 0],
    ]);
    expect(summarizeEncounters(encs, items, fight)[1].status).toBe("fighting");
    expect(s[0].monsters.map((m) => m.hp)).toEqual([7, 7]);
  });

  it("names new ones Encounter 1, 2… without repeating a name", () => {
    expect(nextEncounterName([])).toBe("Encounter 1");
    expect(nextEncounterName([{ id: "a", name: "Encounter 2", at: 0 }])).toBe("Encounter 3");
    expect(nextEncounterName([{ id: "a", name: "Encounter 2", at: 0 }, { id: "b", name: "x", at: 0 }])).toBe("Encounter 3");
  });

  it("links to a Map Location Key", () => {
    const loc = { id: "k1", type: "TEXT", name: "", layer: "TEXT", visible: true, position: { x: 500, y: 500 }, metadata: { [MLK_KEY]: { locationKey: "Smells of goblin.", isPlayerVisible: false } }, text: { plainText: "1. Guard room", richText: [] } } as unknown as Item;
    const s = summarizeEncounters([{ id: "e1", name: "Guard room", loc: "k1", at: 0 }], [loc], undefined);
    expect([s[0].location?.name, s[0].location?.description]).toEqual(["1. Guard room", "Smells of goblin."]);
  });
});

describe("Map Location Keys", () => {
  const key = (id: string, text: string, x: number, rich = false) =>
    ({
      id,
      type: "TEXT",
      name: "Text",
      layer: "TEXT",
      visible: true,
      position: { x, y: 0 },
      metadata: { [MLK_KEY]: { locationKey: `About ${text}`, playerInfo: "For players", isPlayerVisible: true } },
      text: rich ? { plainText: "", richText: [{ type: "paragraph", children: [{ text }] }] } : { plainText: text, richText: [] },
    }) as unknown as Item;

  it("reads keys and their text, plain or rich", () => {
    const k = readLocationKey(key("a", "Hall", 0, true))!;
    expect([k.name, k.description, k.playerInfo, k.playerVisible]).toEqual(["Hall", "About Hall", "For players", true]);
    expect(readLocationKey({ ...key("b", "x", 0), metadata: {} } as unknown as Item)).toBeUndefined();
  });

  it("sorts them like Map Location Keys does, numbers in order", () => {
    expect(locationKeys([key("a", "10. Vault", 0), key("b", "2. Hall", 0), key("c", "1. Gate", 0)]).map((k) => k.name)).toEqual(["1. Gate", "2. Hall", "10. Vault"]);
  });

  it("finds the key nearest to a group of tokens, if it's close enough", () => {
    const keys = locationKeys([key("a", "A", 0), key("b", "B", 1000)]);
    expect(nearestLocation(keys, [{ x: 900, y: 0 }, { x: 1000, y: 100 }], 300)?.name).toBe("B");
    expect(nearestLocation(keys, [{ x: 500, y: 0 }], 300)).toBeUndefined();
  });

  it("shares a key with players the way its own menu does", () => {
    const meta: Record<string, unknown> = { [MLK_KEY]: { locationKey: "x", isPlayerVisible: false } };
    setLocationShared(meta, true);
    expect(meta[MLK_KEY]).toEqual({ locationKey: "x", isPlayerVisible: true });
    const none: Record<string, unknown> = {};
    setLocationShared(none, true);
    expect(none).toEqual({});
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

describe("changing a monster on its token", () => {
  it("works on Owlbear's drafts (proxies), keeping the rest of the token", async () => {
    const { produce } = await import("immer");
    const { changeInstanceOn } = await import("../src/dm/instanceStore");
    const token = tok("g1", "e1", { hp: 7 });
    (token.metadata[MONSTER_KEY] as Record<string, unknown>).sp = { "Nimble Escape": 1 };
    const next = produce(token, (d) => {
      changeInstanceOn(d as Item, (inst) => {
        inst.concentration = "Hold Person";
        inst.spent = { ...inst.spent, "Nimble Escape": 2 };
      });
    });
    const rec = next.metadata[MONSTER_KEY] as Record<string, unknown>;
    expect([rec.conc, (rec.sp as Record<string, number>)["Nimble Escape"], rec.n]).toEqual(["Hold Person", 2, "g1"]);
    // The original wasn't touched
    expect((token.metadata[MONSTER_KEY] as Record<string, unknown>).conc).toBeUndefined();
    expect(next.metadata[ENCOUNTER_KEY]).toBe("e1");
  });
});
