// @vitest-environment jsdom
/**
 * The monster library and the DM's monsters: checking monsters from JSON,
 * the shipped data, searching, your own monsters, copies on the map with
 * their own HP, and monster rolls.
 */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MONSTER_TEMPLATE,
  Monster,
  adjustDamage,
  averageOf,
  checkMonster,
  crLabel,
  exportMonsters,
  parseCr,
  parseMonsterJson,
  proficiencyForCr,
  saveBonus,
  skillBonus,
  textRolls,
  xpForCr,
} from "../src/dm/monster";
import { damage, heal, healthTier, newInstance, nextNumber, setTempHp, undoHp } from "../src/dm/instances";
import { attackCard, damageCard, rechargeCard, rollDice, saveActionCard, saveCard } from "../src/dm/rolls";
import { FixedDice } from "../src/engine/dice";
import { clear, createStore } from "idb-keyval";

const PUBLIC = join(__dirname, "..", "public", "monsters");
const readJson = (name: string) => JSON.parse(readFileSync(join(PUBLIC, name), "utf8"));

const goblin: Monster = {
  id: "srd-2024:goblin-warrior",
  source: "srd-2024",
  name: "Goblin Warrior",
  size: "small",
  type: "fey",
  ac: 15,
  hp: 10,
  hitDice: "3d6",
  speed: { walk: 30 },
  abilities: { str: 8, dex: 15, con: 10, int: 10, wis: 8, cha: 8 },
  skills: { stealth: 6 },
  cr: 0.25,
  actions: [
    {
      name: "Scimitar",
      desc: "Melee Attack Roll: +4, reach 5 ft. 5 (1d6 + 2) Slashing damage.",
      attacks: [{ toHit: 4, reach: 5, damage: [{ dice: "1d6 + 2", type: "slashing" }] }],
    },
  ],
};

describe("checking a monster from JSON", () => {
  it("accepts the template", () => {
    const r = checkMonster(MONSTER_TEMPLATE);
    expect(r.errors).toEqual([]);
    expect(r.monster).toMatchObject({ name: "Mossback Lurker", size: "large", ac: 14, hp: 59, cr: 3, source: "custom" });
    expect(r.monster!.actions![1].attacks![0]).toEqual({ toHit: 6, reach: 5, damage: [{ dice: "2d6 + 4", type: "piercing" }] });
  });

  it("needs a name, AC and HP", () => {
    const r = checkMonster({ size: "huge" });
    expect(r.monster).toBeUndefined();
    expect(r.errors.join(" ")).toMatch(/needs a "name"/);
    expect(r.errors.join(" ")).toMatch(/"ac"/);
    expect(r.errors.join(" ")).toMatch(/"hp"/);
  });

  it("fills in what it can and says so", () => {
    const r = checkMonster({ name: "Blob", ac: "11", hitDice: "4d8 + 4", cr: "1/2", size: "Enormous", colour: "green", resistances: ["fire", "nonmagical slashing"] });
    expect(r.errors).toEqual([]);
    expect(r.monster).toMatchObject({ ac: 11, hp: 22, cr: 0.5, size: "medium", resistances: ["fire"], abilities: { str: 10, cha: 10 } });
    const notes = r.warnings.join("\n");
    expect(notes).toMatch(/average of 4d8 \+ 4 \(22\)/);
    expect(notes).toMatch(/size "Enormous"/);
    expect(notes).toMatch(/"colour"/);
    expect(notes).toMatch(/nonmagical slashing/);
  });

  it("refuses numbers that make no sense, and bad dice", () => {
    const r = checkMonster({ name: "X", ac: 99, hp: 0, abilities: { str: 60 }, cr: 50, actions: [{ name: "Bite", attacks: [{ toHit: 3, damage: [{ dice: "two d six" }] }] }] });
    expect(r.monster).toBeUndefined();
    const all = r.errors.join("\n");
    for (const bit of [/"ac" 99/, /"hp" 0/, /STR 60/, /"cr" 50/, /"two d six"/]) expect(all).toMatch(bit);
  });

  it("only keeps https images", () => {
    expect(checkMonster({ name: "A", ac: 10, hp: 5, image: "javascript:alert(1)" }).monster!.image).toBeUndefined();
    expect(checkMonster({ name: "A", ac: 10, hp: 5, image: "https://example.com/a.png" }).monster!.image).toBe("https://example.com/a.png");
  });

  it("reads one monster, a list, or an exported file, and reports each problem", () => {
    expect(parseMonsterJson(JSON.stringify(MONSTER_TEMPLATE)).monsters).toHaveLength(1);
    const list = parseMonsterJson(JSON.stringify([MONSTER_TEMPLATE, { name: "Broken" }]));
    expect(list.monsters.map((m) => m.name)).toEqual(["Mossback Lurker"]);
    expect(list.errors.some((e) => e.includes("Broken"))).toBe(true);
    const round = parseMonsterJson(exportMonsters([{ ...checkMonster(MONSTER_TEMPLATE).monster!, id: "custom:abc" }]));
    expect(round.errors).toEqual([]);
    expect(round.monsters[0]).toMatchObject({ id: "custom:abc", name: "Mossback Lurker" });
    expect(parseMonsterJson("{nope").errors[0]).toMatch(/isn't valid JSON/);
  });
});

describe("numbers from a stat block", () => {
  it("works out saves, skills, CR and XP", () => {
    expect(saveBonus(goblin, "dex")).toBe(2);
    expect(saveBonus({ ...goblin, saves: { dex: 4 } }, "dex")).toBe(4);
    expect(skillBonus(goblin, "stealth")).toBe(6);
    expect(skillBonus(goblin, "perception")).toBe(-1);
    expect([crLabel(0.125), crLabel(0.5), crLabel(5)]).toEqual(["1/8", "1/2", "5"]);
    expect([parseCr("1/4"), parseCr("3"), parseCr(2), parseCr("x")]).toEqual([0.25, 3, 2, undefined]);
    expect([proficiencyForCr(0), proficiencyForCr(5), proficiencyForCr(17), proficiencyForCr(30)]).toEqual([2, 3, 6, 9]);
    expect([xpForCr(0.25), xpForCr(17)]).toEqual([50, 18000]);
    expect([averageOf("3d6"), averageOf("19d12+133"), averageOf("7"), averageOf("lots")]).toEqual([10, 256, 7, undefined]);
  });

  it("applies resistance, vulnerability and immunity", () => {
    const m = { resistances: ["fire", "slashing"], vulnerabilities: ["cold"], immunities: ["poison"], resistanceNote: "fire; bludgeoning, piercing, and slashing from nonmagical attacks" };
    expect(adjustDamage(m, 15, "fire")).toMatchObject({ amount: 7, reason: "resistant" });
    expect(adjustDamage(m, 10, "cold")).toMatchObject({ amount: 20, reason: "vulnerable" });
    expect(adjustDamage(m, 10, "poison")).toMatchObject({ amount: 0, reason: "immune" });
    expect(adjustDamage(m, 10, "slashing")).toMatchObject({ amount: 5, reason: "resistant" });
    // "from nonmagical attacks": a magic sword cuts through
    expect(adjustDamage(m, 10, "slashing", true)).toEqual({ amount: 10 });
    expect(adjustDamage(m, 10, undefined)).toEqual({ amount: 10 });
    // Halved, then doubled: 11 comes to 10
    expect(adjustDamage({ resistances: ["fire"], vulnerabilities: ["fire"] }, 11, "fire").amount).toBe(10);
    // What's on it counts too, once
    expect(adjustDamage(m, 10, "slashing", false, ["Stoneskin"]).amount).toBe(5);
    expect(adjustDamage(undefined, 9, "slashing", false, ["Stoneskin"])).toEqual({ amount: 4, reason: "resistant", because: "resistant: Stoneskin" });
  });

  it("finds the save DC and damage in an action's text", () => {
    const r = textRolls("Dexterity Saving Throw: DC 21, each creature in a 60-foot Cone. Failure: 59 (17d6) Fire damage. Success: Half damage.");
    expect(r).toEqual({ dc: { value: 21, ability: "dex" }, damage: [{ dice: "17d6", type: "fire" }] });
    expect(textRolls("Hit: 13 (1d10 + 8) Slashing damage plus 5 (2d4) Fire damage.").damage).toEqual([
      { dice: "1d10 + 8", type: "slashing" },
      { dice: "2d4", type: "fire" },
    ]);
  });
});

describe("the shipped monster data", () => {
  const index = readJson("index.json");

  it("lists every monster once, with each source's file", () => {
    const ids = index.list.map((e: unknown[]) => e[0]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(3000);
    for (const s of index.sources) {
      const file = readJson(`${s.id}.json`);
      expect(file.monsters).toHaveLength(s.count);
    }
    expect(index.version).toMatch(/^[0-9a-f]{12}$/);
  });

  it("has monsters that read as monsters, with rollable attacks", () => {
    let attacks = 0;
    const problems: string[] = [];
    for (const s of index.sources) {
      for (const m of readJson(`${s.id}.json`).monsters as Monster[]) {
        const r = checkMonster({ ...m, id: undefined });
        if (!r.monster) problems.push(`${m.id}: ${r.errors.join("; ")}`);
        for (const group of [m.actions, m.bonusActions, m.reactions, m.legendaryActions]) {
          for (const a of group ?? []) {
            for (const atk of a.attacks ?? []) {
              attacks++;
              for (const d of atk.damage) if (!rollDice(d.dice)) problems.push(`${m.id} ${a.name}: can't roll ${d.dice}`);
            }
          }
        }
      }
    }
    expect(problems.slice(0, 10)).toEqual([]);
    expect(attacks).toBeGreaterThan(4000);
  });

  it("has the 2024 goblin and a dragon with legendary actions", () => {
    const srd = readJson("srd-2024.json").monsters as Monster[];
    const goblinWarrior = srd.find((m) => m.name === "Goblin Warrior")!;
    expect(goblinWarrior).toMatchObject({ ac: 15, hp: 10, cr: 0.25, size: "small", skills: { stealth: 6 } });
    const dragon = srd.find((m) => m.name === "Adult Red Dragon")!;
    expect(dragon).toMatchObject({ legendaryCount: 3, legendaryResistance: 3, immunities: ["fire"], saves: { dex: 6, wis: 7 } });
    expect(dragon.actions!.find((a) => a.name === "Fire Breath")!.uses).toEqual({ recharge: 5 });
  });
});

describe("the library and your own monsters", () => {
  beforeEach(async () => {
    vi.resetModules();
    await clear(createStore("dicecloud-sheets-dm", "dm"));
    const files: Record<string, unknown> = {
      "monsters/index.json": {
        v: 1,
        version: "aaaaaaaaaaaa",
        sources: [{ id: "srd-2024", name: "SRD 5.2 (2024)", license: "CC-BY-4.0", count: 1 }],
        list: [["srd-2024:goblin-warrior", "Goblin Warrior", 0.25, "fey", "small", 10, 15, 0]],
      },
      "monsters/srd-2024.json": { v: 1, monsters: [goblin] },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const key = Object.keys(files).find((k) => String(url).endsWith(k));
        return key ? new Response(JSON.stringify(files[key])) : new Response("missing", { status: 404 });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("loads the list and the stat blocks, and keeps a copy", async () => {
    const lib = await import("../src/dm/library");
    const index = await lib.loadIndex();
    expect(index.entries[0]).toMatchObject({ id: "srd-2024:goblin-warrior", source: "srd-2024", cr: 0.25 });
    expect((await lib.getMonster("srd-2024:goblin-warrior"))!.name).toBe("Goblin Warrior");
    // Offline later: the saved copies still work
    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    const again = await import("../src/dm/library");
    expect((await again.loadIndex()).entries).toHaveLength(1);
    expect((await again.getMonster("srd-2024:goblin-warrior"))!.hp).toBe(10);
  });

  it("searches by every word of the name, with filters and sorting", async () => {
    const { searchMonsters } = await import("../src/dm/library");
    const entries = [
      { id: "a", name: "Goblin Boss", cr: 1, type: "fey", size: "small", hp: 21, ac: 17, source: "srd-2024" },
      { id: "b", name: "Goblin Warrior", cr: 0.25, type: "fey", size: "small", hp: 10, ac: 15, source: "srd-2024" },
      { id: "c", name: "Hobgoblin Captain", cr: 3, type: "fey", size: "medium", hp: 58, ac: 17, source: "srd-2024" },
      { id: "d", name: "Adult Red Dragon", cr: 17, type: "dragon", size: "huge", hp: 256, ac: 19, source: "srd-2024" },
      { id: "e", name: "Goblin Shaman", cr: 2, type: "humanoid", size: "small", hp: 20, ac: 12, source: "custom", custom: true },
    ];
    expect(searchMonsters(entries, { text: "gob" }).map((e) => e.id)).toEqual(["e", "a", "b", "c"]);
    expect(searchMonsters(entries, { text: "goblin war" }).map((e) => e.id)).toEqual(["b"]);
    expect(searchMonsters(entries, { crMin: 1, crMax: 3 }).map((e) => e.id).sort()).toEqual(["a", "c", "e"]);
    expect(searchMonsters(entries, { types: ["dragon"] }).map((e) => e.id)).toEqual(["d"]);
    expect(searchMonsters(entries, { sizes: ["medium"] }).map((e) => e.id)).toEqual(["c"]);
    expect(searchMonsters(entries, { sources: ["custom"] }).map((e) => e.id)).toEqual(["e"]);
    expect(searchMonsters(entries, { sort: "cr" }).map((e) => e.id)).toEqual(["b", "a", "e", "c", "d"]);
  });

  it("makes, edits, deletes, restores and imports your monsters", async () => {
    const lib = await import("../src/dm/library");
    const saved = await lib.saveCustom({ ...checkMonster(MONSTER_TEMPLATE).monster!, id: "" });
    expect(saved.id).toMatch(/^custom:/);
    expect(await lib.getMonster(saved.id)).toMatchObject({ name: "Mossback Lurker", source: "custom" });
    await lib.saveCustom({ ...saved, hp: 70 });
    expect((await lib.listCustom()).map((m) => m.hp)).toEqual([70]);
    await expect(lib.saveCustom({ ...saved, name: "" })).rejects.toThrow(/name/);
    await lib.deleteCustom(saved.id);
    expect(await lib.listCustom()).toEqual([]);
    await lib.restoreCustom(saved);
    expect(await lib.listCustom()).toHaveLength(1);
    // Import: same name replaces (keeping its id), new ones are added
    const r = await lib.importCustom([{ ...saved, hp: 99 }, { ...saved, name: "Second" }], true);
    expect(r).toEqual({ added: 1, replaced: 1 });
    const list = await lib.listCustom();
    expect(list.find((m) => m.name === "Mossback Lurker")).toMatchObject({ id: saved.id, hp: 99 });
    expect(list).toHaveLength(2);
    // A copy of a library monster becomes yours to change
    expect(lib.copyAsCustom(goblin)).toMatchObject({ id: "", source: "custom", name: "Goblin Warrior (copy)" });
  });
});

describe("a monster on the map", () => {
  it("has its own HP: average, or rolled from its hit dice", () => {
    expect(newInstance(goblin, { number: 2 })).toMatchObject({ name: "Goblin Warrior 2", hp: 10, maxHp: 10, ac: 15, conditions: [] });
    for (let i = 0; i < 20; i++) {
      const rolled = newInstance(goblin, { hpMode: "roll" });
      expect(rolled.hp).toBeGreaterThanOrEqual(3);
      expect(rolled.hp).toBeLessThanOrEqual(18);
    }
    expect(nextNumber(goblin.id, [newInstance(goblin), newInstance(goblin, { number: 3 })])).toBe(4);
  });

  it("takes damage through temporary HP and its resistances, and can undo", () => {
    const inst = newInstance({ ...goblin, resistances: ["fire"] });
    setTempHp(inst, 3);
    const r = damage(inst, { ...goblin, resistances: ["fire"] }, 10, "fire");
    expect(r).toMatchObject({ dealt: 5, reason: "resistant", absorbed: 3, dropped: false });
    expect([inst.hp, inst.tempHp]).toEqual([8, 0]);
    expect(healthTier(inst)).toBe("hurt");
    damage(inst, goblin, 4);
    expect(healthTier(inst)).toBe("bloodied");
    const down = damage(inst, goblin, 50);
    expect(down.dropped).toBe(true);
    expect(inst.hp).toBe(0);
    expect(healthTier(inst)).toBe("down");
    expect(undoHp(inst)).toBe(true);
    expect(inst.hp).toBe(4);
    heal(inst, 100);
    expect(inst.hp).toBe(10);
    expect(healthTier(inst)).toBe("unhurt");
  });

  it("asks for a concentration save when it takes damage while concentrating", () => {
    const inst = { ...newInstance(goblin), concentration: "Hold Person" };
    expect(damage(inst, goblin, 4).concentrationDc).toBe(10);
    expect(damage({ ...newInstance(goblin), concentration: "x", hp: 100, maxHp: 100 }, goblin, 30).concentrationDc).toBe(15);
    expect(damage(newInstance(goblin), goblin, 4).concentrationDc).toBeUndefined();
  });
});

describe("monster rolls", () => {
  const roller = { inst: { id: "m1", name: "Goblin Warrior 2" }, player: { id: "gm", name: "GM", color: "#fff", role: "GM" as const, roomId: "r" }, visibility: "self" as const };

  it("rolls dice, doubling them on a critical hit", () => {
    expect(rollDice("1d6 + 2", false, new FixedDice([4]))).toEqual({ total: 6, breakdown: "1d6 [4] + 2" });
    expect(rollDice("1d6 + 2", true, new FixedDice([4, 5]))!.total).toBe(11);
    expect(rollDice("2d20kh1", false, new FixedDice([3, 17]))!.total).toBe(17);
    expect(rollDice("nonsense")).toBeUndefined();
  });

  it("rolls an attack with its damage, from the monster's side of the log", () => {
    const card = attackCard(roller, goblin.actions![0], goblin.actions![0].attacks![0], 0);
    expect(card.character).toMatchObject({ id: "monster:m1", name: "Goblin Warrior 2" });
    expect(card.visibility).toBe("self");
    expect(card.entries[0]).toMatchObject({ kind: "attack", label: "To hit" });
    const dmg = card.entries.find((e) => e.kind === "damage")!;
    expect(dmg.damageType).toBe("slashing");
    expect(dmg.crit).toBe(card.entries[0].crit);
    expect(damageCard(roller, "Scimitar", [{ dice: "1d6+2", type: "slashing" }], true).subtitle).toBe("critical hit");
  });

  it("posts a saving-throw action's DC and damage, and rolls recharges", () => {
    const breath = { name: "Fire Breath", desc: "Dexterity Saving Throw: DC 21. Failure: 59 (17d6) Fire damage. Success: Half damage.", uses: { recharge: 5 } };
    const card = saveActionCard(roller, breath);
    expect(card.entries[0]).toEqual({ kind: "dc", dc: 21, stat: "Dexterity" });
    expect(card.entries[1]).toMatchObject({ kind: "damage", damageType: "fire" });
    expect(card.entries[2].text).toMatch(/Half damage/);
    const r = rechargeCard(roller, breath);
    expect(r.recharged).toBe((r.card.entries[0].total as number) >= 5);
    expect(saveCard(roller, goblin, "dex", 1).entries[0]).toMatchObject({ kind: "save", advantage: 1, label: "Advantage" });
  });
});

describe("where new tokens go", () => {
  it("starts at the middle and rings around it, skipping squares other tokens stand on", async () => {
    const { pickSpots } = await import("../src/dm/tokens");
    const taken = [{ x: 100, y: 100 }, { x: 200, y: 100 }];
    const spots = pickSpots({ x: 100, y: 100 }, 3, 100, taken);
    expect(spots).toHaveLength(3);
    for (const s of spots) expect(taken.some((t) => t.x === s.x && t.y === s.y)).toBe(false);
    expect(new Set(spots.map((s) => `${s.x},${s.y}`)).size).toBe(3);
    // All in the first ring around the middle
    expect(spots.every((s) => Math.abs(s.x - 100) <= 100 && Math.abs(s.y - 100) <= 100)).toBe(true);
  });
  it("uses the middle when it's free, and big tokens step by their size", async () => {
    const { pickSpots } = await import("../src/dm/tokens");
    expect(pickSpots({ x: 0, y: 0 }, 4, 300, [])).toEqual([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 0, y: 300 }, { x: -300, y: 0 }]);
  });
});

describe("where new tokens go, around big tokens", () => {
  it("keeps clear of a big token's whole area", async () => {
    const { pickSpots } = await import("../src/dm/tokens");
    // A 2×2 token (half 100) at the middle, with 100-wide squares
    const spots = pickSpots({ x: 0, y: 0 }, 1, 100, [{ x: 0, y: 0, half: 100 }]);
    expect(Math.max(Math.abs(spots[0].x), Math.abs(spots[0].y))).toBeGreaterThanOrEqual(200);
  });
});

describe("the shipped attacks", () => {
  interface Act {
    name: string;
    desc: string;
    attacks?: { toHit?: number; reach?: number; range?: number; label?: string; damage: { dice: string; type?: string }[] }[];
  }
  const every = (source: string): { monster: string; action: Act }[] =>
    (readJson(`${source}.json`).monsters as (Record<string, Act[]> & { name: string })[]).flatMap((m) =>
      ["actions", "bonusActions", "reactions", "legendaryActions"].flatMap((g) => (m[g] ?? []).filter((a) => a.attacks).map((action) => ({ monster: m.name, action }))),
    );
  const of = (source: string, monster: string, action: string) => every(source).find((x) => x.monster === monster && x.action.name === action)!.action.attacks!;

  it("deal what their words say, bonus and all", () => {
    let n = 0;
    for (const source of ["srd-2014", "srd-2024", "tob-2023", "tob2", "ccdx", "bfrd", "a5e-mm"]) {
      for (const { monster, action } of every(source)) {
        const words = action.desc.replace(/[*_]/g, "");
        const said = /(?:Hit:|Attack Roll:.*?(?:ft\.|feet)[^.]*?\.?)\s*(?:\d+\s*\((\d+d\d+(?:\s*[+\-−]\s*\d+)?)\)|(\d+))\s+(?:magical )?(\w+) damage/i.exec(words);
        if (!said) continue;
        n++;
        const first = action.attacks!.find((a) => a.label !== "two hands") ?? action.attacks![0];
        // (Thrown and swung alike, unless the words tell them apart)
        if (/in melee|make a melee attack/i.test(words)) continue;
        expect(first.damage[0]?.dice.replace(/\s/g, ""), `${monster}: ${action.name}`).toBe((said[1] ?? said[2]).replace(/\s/g, "").replace("−", "-"));
      }
    }
    expect(n).toBeGreaterThan(3000);
  });

  it("have every kind of damage, and each way to use them", () => {
    expect(of("srd-2014", "Adult Red Dragon", "Claw")[0].damage).toEqual([{ dice: "2d6 + 8", type: "slashing" }]);
    expect(of("srd-2014", "Adult Red Dragon", "Bite")[0].damage).toEqual([
      { dice: "2d10 + 8", type: "piercing" },
      { dice: "2d6", type: "fire" },
    ]);
    expect(of("srd-2014", "Acolyte", "Club")[0].damage).toEqual([{ dice: "1d4", type: "bludgeoning" }]);
    expect(of("srd-2014", "Salamander", "Spear").map((a) => [a.label, a.damage.map((d) => d.dice).join(" + "), !!a.reach])).toEqual([
      ["melee", "2d6 + 4 + 1d6", true],
      ["two hands", "2d8 + 4 + 1d6", true],
      ["ranged", "2d6 + 4 + 1d6", false],
    ]);
    expect(of("srd-2014", "Swarm of Rats", "Bites").map((a) => [a.label, a.damage[0].dice])).toEqual([
      [undefined, "2d6"],
      ["half its hit points or fewer", "1d6"],
    ]);
    // Only what the bite does: the poison has a save, and a button of its own
    expect(of("srd-2014", "Giant Spider", "Bite")[0].damage).toEqual([{ dice: "1d8 + 3", type: "piercing" }]);
    expect(of("srd-2014", "Guardian Naga", "Spit Poison")[0].damage).toEqual([]);
    expect(of("srd-2024", "Goblin Warrior", "Scimitar").map((a) => a.label)).toEqual([undefined, "with advantage"]);
  });

  it("can all be rolled", () => {
    for (const source of ["srd-2014", "srd-2024", "tob-2023", "tob2", "ccdx", "bfrd", "a5e-mm"])
      for (const { monster, action } of every(source)) for (const a of action.attacks!) for (const d of a.damage) expect(rollDice(d.dice)?.total, `${monster}: ${action.name}: ${d.dice}`).toBeGreaterThanOrEqual(0);
  });
});
