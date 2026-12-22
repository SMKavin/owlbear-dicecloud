/** Reading what a monster's action does to people from its words. */
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type ActionUse, condsLabel, readAction, usesOf } from "../src/dm/actionEffects";
import { againOf, condsOf, findDef, fxOf, hitOf, paramsOf, roundsOf } from "../src/rules";
import { BASIC_CONDITIONS } from "../src/dm/conditionNames";

interface M {
  name: string;
  [k: string]: unknown;
}
const GROUPS = ["traits", "actions", "bonusActions", "reactions", "legendaryActions"] as const;
const dir = new URL("../public/monsters/", import.meta.url);
const book = (f: string): M[] => {
  const d = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  return d.monsters ?? d.list ?? d;
};
const srd = book("srd-2014.json");
const uses = (monster: string, action: string): ActionUse[] => {
  const m = srd.find((x) => x.name === monster)!;
  const a = GROUPS.flatMap((g) => (m[g] as { name: string; desc: string }[] | undefined) ?? []).find((x) => x.name === action)!;
  return usesOf(a, monster);
};
const said = (u: ActionUse, pick = u.def?.picks?.[0] ?? "") => {
  const def = u.def!;
  const p = paramsOf(def, { pick });
  return { conds: [...condsOf(def, p)], rounds: roundsOf(def, p), again: againOf(def, p), fx: fxOf(def, p), save: def.save, dc: def.dc, when: def.when, countOn: def.countOn };
};

describe("a stat block's own words", () => {
  it("reads the condition, the save, how long and what ends it", () => {
    const [ghast] = uses("Ghast", "Claws");
    expect(ghast.label).toBe("Paralyzed");
    expect(said(ghast)).toMatchObject({ conds: ["paralyzed"], rounds: 10, save: "constitution", dc: 10, again: { save: "constitution", at: "end" } });
    const [vrock] = uses("Vrock", "Stunning Screech");
    expect(said(vrock)).toMatchObject({ conds: ["stunned"], rounds: 2, when: "end", countOn: "source", dc: 14 });
    const [aura] = uses("Pit Fiend", "Fear Aura");
    expect(said(aura)).toMatchObject({ conds: ["frightened"], rounds: 1, when: "start", countOn: "target", dc: 21 });
  });

  it("reads grapples with the DC to get out", () => {
    const [snake] = uses("Giant Constrictor Snake", "Constrict");
    expect(snake.label).toBe("Grappled and restrained");
    expect(said(snake)).toMatchObject({ conds: ["grappled", "restrained"], rounds: undefined, save: undefined, dc: 16, again: { check: "strength", at: "action" } });
  });

  it("knows a worse failure from an ordinary one", () => {
    const [sting] = uses("Pseudodragon", "Sting");
    expect(sting.def!.picks).toEqual(["Poisoned", "Poisoned and unconscious (failed by 5 or more)"]);
    expect(said(sting, sting.def!.picks![1])).toMatchObject({ conds: ["poisoned", "unconscious"], rounds: 600 });
    const [bite] = uses("Homunculus", "Bite");
    expect(said(bite, bite.def!.picks![1])).toMatchObject({ conds: ["poisoned", "unconscious"], rounds: 50 });
  });

  it("takes the damage of the save, not of the attack or of each turn", () => {
    const [wing] = uses("Adult Red Dragon", "Wing Attack");
    const hit = hitOf(wing.def!, paramsOf(wing.def!))!;
    expect(hit).toMatchObject({ dice: "2d6+8", type: "bludgeoning", save: "dexterity", plain: true });
    expect(hit.half).toBeUndefined();
    expect(wing.label).toBe("Prone");
    const [spider, venom] = uses("Giant Spider", "Bite");
    expect(spider).toMatchObject({ damageOnly: true, label: "2d8 poison" });
    expect(hitOf(spider.def!, paramsOf(spider.def!))).toMatchObject({ dice: "2d8", type: "poison", half: true });
    expect(venom.name).toBe("Paralyzed by venom");
    expect(uses("Wolf", "Bite").map((u) => u.label)).toEqual(["Prone"]);
    expect(hitOf(uses("Wolf", "Bite")[0].def!, { pick: "", level: 1, num: 0 })).toBeUndefined();
    const [slam] = uses("Otyugh", "Tentacle Slam");
    expect(hitOf(slam.def!, paramsOf(slam.def!))).toMatchObject({ dice: "2d6+3", half: true });
  });

  it("splits a dragon's two breaths, and a sphinx's roars", () => {
    expect(uses("Adult Gold Dragon", "Breath Weapons").map((u) => u.label)).toEqual(["Fire Breath", "Weakening Breath"]);
    expect(uses("Adult Silver Dragon", "Breath Weapons").map((u) => [u.name ?? u.def!.name, u.dc])).toEqual([["Cold Breath", 20], ["Paralyzing Breath", 20]]);
    expect(uses("Brass Dragon Wyrmling", "Breath Weapons")[1]).toMatchObject({ name: "Sleep Breath", dc: 11, rounds: 10 });
    const roars = uses("Androsphinx", "Roar");
    expect(roars.map((u) => u.label)).toEqual(["First Roar", "Second Roar", "Third Roar"]);
    expect(said(roars[1]).conds).toEqual(["deafened", "frightened", "paralyzed"]);
  });

  it("uses the library where it knows more, with the stat block's DC", () => {
    expect(uses("Adult Red Dragon", "Frightful Presence")).toEqual([expect.objectContaining({ name: "Frightful Presence", dc: 19 })]);
    expect(uses("Giant Toad", "Swallow")[0]).toMatchObject({ name: "Swallowed", pick: "3d6" });
    expect(uses("Horned Devil", "Tail")[0]).toMatchObject({ name: "Infernal wound", pick: "3d6", dc: 17 });
    expect(uses("Medusa", "Petrifying Gaze")[0]).toMatchObject({ name: "Turning to stone", dc: 14 });
    expect(uses("Ettercap", "Web")[0]).toMatchObject({ name: "Caught in a web", dc: 11 });
    // Its save is 15, getting out of it 14
    expect(uses("Water Elemental", "Whelm").map((u) => [u.label, u.dc])).toEqual([["2d8 + 4 bludgeoning", 15], ["Whelmed", 14]]);
    expect(uses("Drow", "Hand Crossbow")[0]).toMatchObject({ name: "Drow Poison", dc: 13 });
    expect(uses("Shadow", "Strength Drain")[0]).toMatchObject({ name: "Ability score lowered", pick: "Strength" });
  });

  it("leaves alone what does nothing to others", () => {
    for (const [m, a] of [
      ["Knight", "Brave"],
      ["Mage", "Spellcasting"],
      ["Bearded Devil", "Steadfast"],
      ["Wolf", "Pack Tactics"],
      ["Raven", "Mimicry"],
      ["Goat", "Sure-Footed"],
      ["Kraken", "Freedom of Movement"],
      ["Stone Giant", "Rock Catching"],
    ])
      expect(uses(m, a), `${m}: ${a}`).toEqual([]);
  });

  it("reads speed, reactions, healing, disadvantage and damage each turn", () => {
    expect(readAction("The target must succeed on a DC 13 Constitution saving throw or its speed is halved and it can't take reactions until the end of its next turn.").outcomes).toEqual([
      expect.objectContaining({ conds: [], fx: { speed: 0.5, cant: ["react"] }, rounds: 1, when: "end", countOn: "target" }),
    ]);
    expect(readAction("The target must succeed on a DC 15 Constitution saving throw or be poisoned for 1 minute. While poisoned in this way, the target can't regain hit points and takes 7 (2d6) poison damage at the start of each of its turns.").outcomes[0]).toMatchObject({
      conds: ["poisoned"],
      rounds: 10,
      fx: { cant: ["heal"], turn: { at: "start", damage: "2d6", type: "poison" } },
    });
    const weak = readAction("Each creature in that area must succeed on a DC 21 Strength saving throw or have disadvantage on Strength-based attack rolls, Strength checks, and Strength saving throws for 1 minute.").outcomes[0];
    expect(weak).toMatchObject({ rounds: 10, fx: { attack: [{ adv: -1, by: ["strength"] }], check: [{ adv: -1, of: ["strength"] }], save: [{ adv: -1, of: ["strength"] }] } });
    expect(readAction("A creature must make a DC 14 Constitution saving throw. On a failure, it has disadvantage on Dexterity checks and saving throws for 1 minute.").outcomes[0].fx).toEqual({ check: [{ adv: -1, of: ["dexterity"] }], save: [{ adv: -1, of: ["dexterity"] }] });
  });

  it("reads the newer rules' wording, too", () => {
    const r = readAction("Constitution Saving Throw: DC 15, each creature in a 20-foot Emanation originating from the vrock (demons succeed automatically). Failure: 10 (3d6) Thunder damage, and the target has the Stunned condition until the end of the vrock's next turn.");
    expect(r).toMatchObject({ save: "constitution", dc: 15, hit: { dice: "3d6", type: "thunder" }, outcomes: [{ conds: ["stunned"], rounds: 2, when: "end", countOn: "source" }] });
    const breath = readAction("Dexterity Saving Throw: DC 21, each creature in a 60-foot Cone. Failure: 59 (17d6) Fire damage. Success: Half damage.");
    expect(breath).toMatchObject({ hit: { dice: "17d6", type: "fire", half: true }, outcomes: [] });
  });

  it("says something that can be put on somebody for every monster there is", () => {
    const known = new Set<string>(BASIC_CONDITIONS);
    let n = 0;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".json") || f === "index.json") continue;
      for (const m of book(f)) {
        for (const g of GROUPS) {
          for (const a of (m[g] as { name: string; desc: string }[] | undefined) ?? []) {
            for (const u of usesOf(a, m.name)) {
              const at = `${m.name}: ${a.name}`;
              n++;
              expect(u.label, at).toBeTruthy();
              if (u.dc !== undefined) expect(u.dc, at).toBeGreaterThan(0);
              if (u.name) {
                const def = findDef(u.name)?.def;
                expect(def, at).toBeTruthy();
                if (u.pick !== undefined) expect(def!.picks, at).toContain(u.pick);
                continue;
              }
              const def = u.def!;
              expect(findDef(def.name), `${at} goes by a name of the library`).toBeUndefined();
              if (def.picks) expect(new Set(def.picks).size, at).toBe(def.picks.length);
              for (const pick of def.picks ?? [""]) {
                const p = paramsOf(def, { pick });
                const conds = condsOf(def, p);
                for (const c of conds) expect(known.has(c), `${at}: ${c}`).toBe(true);
                if (conds.length) expect(condsLabel(conds), at).not.toMatch(/undefined|NaN/);
                const rounds = roundsOf(def, p);
                if (rounds !== undefined) expect(Number.isInteger(rounds) && rounds >= 0, `${at}: ${rounds}`).toBe(true);
                const hit = hitOf(def, p);
                for (const h of [hit, hit?.and]) if (h) expect(h.dice, at).toMatch(/^\d+d\d+([+-]\d+)?$/);
                // Something comes of it
                expect(conds.length || Object.keys(fxOf(def, p)).length || hit, at).toBeTruthy();
              }
            }
          }
        }
      }
    }
    expect(n).toBeGreaterThan(3000);
  });
});
