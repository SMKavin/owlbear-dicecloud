/** What a stat block's traits do by themselves, in each book's own wording. */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Monster } from "../src/dm/monster";
import { traitsOf } from "../src/dm/traits";

const dir = "public/monsters/";
const books = new Map(readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "index.json").map((f) => [f.replace(".json", ""), JSON.parse(readFileSync(dir + f, "utf8"))] as const));
const all = [...books].flatMap(([book, b]) => ((Array.isArray(b) ? b : b.monsters) as Monster[]).map((m) => ({ book, m })));
const of = (name: string, book = "srd-2014") => traitsOf(all.find((x) => x.book === book && x.m.name === name)!.m);
const trait = (name: string, desc: string) => traitsOf({ traits: [{ name, desc }] });

describe("traits that do something by themselves", () => {
  it("a troll regenerates even at 0 hit points, unless it burned; a vampire only while it's up, and not in sunlight", () => {
    expect(of("Troll").regeneration).toEqual({ name: "Regeneration", amount: 10, unless: ["acid", "fire"], alive: false });
    expect(of("Troll", "srd-2024").regeneration).toMatchObject({ amount: 15, unless: ["acid", "fire"], alive: false });
    // A book without apostrophes
    expect(of("Troll", "a5e-mm").regeneration).toMatchObject({ amount: 10, unless: ["acid", "fire"], alive: false });
    expect(of("Vampire").regeneration).toEqual({ name: "Regeneration", amount: 20, unless: ["radiant"], alive: true, not: "in sunlight or running water" });
    expect(of("Vampire", "a5e-mm").regeneration).toEqual({ name: "Regeneration", amount: 20, unless: ["radiant"], alive: true });
    expect(of("Oni").regeneration).toEqual({ name: "Regeneration", amount: 10, unless: [], alive: true });
  });

  it("says where it only works", () => {
    expect(of("Snow Giant", "tob2").regeneration).toMatchObject({ amount: 5, when: "it is in snowy terrain" });
    expect(of("Wraith Bear", "tob2").regeneration).toMatchObject({ when: "there are living plants within 5 feet of it" });
    expect(of("Tarrasque", "a5e-mm").regeneration).toMatchObject({ amount: 50, when: "the tarrasque is bloodied" });
    // So many for each of something isn't a number yet
    expect(of("Shurale", "tob2").regeneration).toBeUndefined();
  });

  it("a zombie that won't stay down", () => {
    for (const book of ["srd-2014", "srd-2024", "bfrd"]) expect(of("Zombie", book).fortitude).toEqual({ name: "Undead Fortitude", dc: 5, unless: ["radiant"] });
    // No save in this one, but once a day
    expect(of("Zombie", "a5e-mm")).toMatchObject({ relentless: { name: "Undead Fortitude", unless: ["radiant"], then: "falls prone, and is stunned until the end of its next turn" } });
    expect(of("Zombie", "a5e-mm").fortitude).toBeUndefined();
    expect([of("Boar").relentless, of("Giant Boar").relentless]).toEqual([{ name: "Relentless", most: 7 }, { name: "Relentless", most: 10 }]);
  });

  it("Magic Resistance by any name, and not what only sounds like it", () => {
    expect(of("Lich").magicResistance).toBeUndefined();
    expect(of("Rakshasa").magicResistance).toEqual({ name: "Limited Magic Immunity" });
    expect(of("Deep Gnome (Svirfneblin)").magicResistance).toEqual({ name: "Gnome Cunning", only: ["intelligence", "wisdom", "charisma"] });
    expect(of("Archmage").magicResistance).toEqual({ name: "Magic Resistance" });
    expect(trait("Magic Resistance", "Advantage: spell/magic effect saves.").magicResistance).toEqual({ name: "Magic Resistance" });
    expect(of("Unhatched", "ccdx").magicResistance).toBeUndefined();
    expect(trait("Fey Ancestry", "The elf has advantage on saving throws against being charmed, and magic can't put the elf to sleep.")).toEqual({});
    // Everyone who has the trait by that name has it here
    const missed = all.filter(({ m }) => m.traits?.some((t) => /^magic resistance$/i.test(t.name)) && !traitsOf(m).magicResistance).map(({ m }) => m.name);
    expect(missed).toEqual([]);
  });

  it("Evasion, and what works like it", () => {
    expect(of("Assassin").evasion).toEqual({ name: "Evasion", dex: true });
    expect(of("Demilich", "a5e-mm").evasion).toEqual({ name: "Avoidance" });
    expect(of("Nullicorn", "tob3").evasion).toEqual({ name: "Magic Evasion", magic: true });
    expect(of("Goblin")).toEqual({});
  });
});
