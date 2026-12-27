import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ABILITIES,
  type EffectDef,
  type Fx,
  type Hit,
  LIBRARY,
  SPELL_DEFS,
  againOf,
  concOf,
  condsOf,
  diceAt,
  endsOf,
  findDef,
  fxOf,
  hitOf,
  isInstant,
  keyOf,
  lastsLine,
  linesOf,
  marksOf,
  mineOf,
  mostOf,
  noteOf,
  numText,
  paramsOf,
  roundsOf,
  sameEffect,
  searchLibrary,
  titleOf,
} from "../src/rules";
import { DAMAGE_TYPES, list } from "../src/rules/build";
import { CONDITIONS } from "../src/dm/monster";
import { normalizeMarkerName } from "../src/dm/conditionNames";
import { summaryOf } from "../src/ui/effects/words";

/** What Condition Markers has pictures of, by the names its API takes. */
const MARKERS = new Set("Blinded,Concentrating,Charmed,Deafened,Exhausted,Frightened,Grappled,Incapacitated,Invisible,Paralyzed,Petrified,Poisoned,Prone,Restrained,Stunned,Unconscious,Advantage,Baned,Bleeding Out,Blessed,Disadvantage,Dodge,Flying,Hastened,Hexblades Curse,Hexed,Holding Action,Hunters Mark,Inspired,Mage Armor,Raging,Reaction Used,Armor of Agathys,Blink,Blur,Confused,Insightful Fighting,Mirror Image,On Fire,Possessed,Sanctuary,Shield of Faith,Spirit Guardians,Summoning,Symbiotic Entity,Shifted,Truesight,Warding Bond,Ancestral Protectors,Cause of Fear,Compelled Duel,Divine Favor,Highlighted,Slayers Prey,Stabilized,Shell Defense,Bears Endurance,Bulls Strength,Cats Grace,Eagles Splendor,Foxs Cunning,Owls Wisdom".split(","));
const CLASSES = ["artificer", "barbarian", "bard", "cleric", "druid", "fighter", "monk", "paladin", "ranger", "rogue", "sorcerer", "warlock", "wizard"];

/** Every way an entry can be put on someone: each choice, each slot level. */
function* ways(def: EffectDef) {
  const levels = def.kind === "spell" && def.scales ? Array.from({ length: 10 - Math.max(1, def.lv ?? 1) }, (_, i) => Math.max(1, def.lv ?? 1) + i) : [def.lv ?? 1];
  for (const pick of def.picks ?? [""]) for (const level of levels) for (const num of def.num ? [def.numDefault ?? 0, 1, 7] : [undefined]) yield paramsOf(def, { pick, level, num });
  if (def.picks) yield paramsOf(def);
}

const TYPES = new Set<string>(DAMAGE_TYPES);
const typeOk = (t: string) => t === "all" || t === "all*" || /^all but [a-z]+( and [a-z]+)?$/.test(t) || TYPES.has(t.replace("*", ""));
const DICE = /^[+-]?\d+(d\d+)?(\s*[+-]\s*\d+(d\d+)?)*$/;
const SKILLS = new Set(["acrobatics", "animal handling", "arcana", "athletics", "deception", "history", "insight", "intimidation", "investigation", "medicine", "nature", "perception", "performance", "persuasion", "religion", "sleight of hand", "stealth", "survival"]);
const of = new Set<string>([...ABILITIES, ...SKILLS, "initiative", "death", "concentration"]);
const KINDS = new Set<string>(["weapon", "spell", "melee", "ranged", "unarmed", ...ABILITIES]);

function checkFx(name: string, fx: Fx) {
  for (const kind of ["attack", "check", "save"] as const) {
    for (const m of list(fx[kind])) {
      const does = m.adv || m.die || m.bonus !== undefined || m.fail || m.least || m.say;
      expect(does, `${name}: ${kind} does nothing`).toBeTruthy();
      for (const x of m.of ?? []) expect(of.has(x), `${name}: ${x}`).toBe(true);
      for (const x of m.by ?? []) expect(KINDS.has(x), `${name}: ${x}`).toBe(true);
      if (kind === "attack") expect(m.of, `${name}: attacks go by kind`).toBeUndefined();
      else expect(m.by, `${name}: ${kind}s go by ability`).toBeUndefined();
      if (m.die) expect([3, 4, 6, 8, 10, 12, 20]).toContain(Math.abs(m.die));
    }
  }
  for (const d of list(fx.damage)) {
    expect(d.dice || d.bonus || d.half, `${name}: damage does nothing`).toBeTruthy();
    if (d.dice) expect(d.dice, name).toMatch(DICE);
    if (d.type) expect(TYPES.has(d.type), `${name}: ${d.type}`).toBe(true);
    for (const x of d.by ?? []) expect(KINDS.has(x), `${name}: ${x}`).toBe(true);
  }
  for (const t of [...(fx.resist ?? []), ...(fx.immune ?? []), ...(fx.weak ?? [])]) expect(typeOk(t), `${name}: ${t}`).toBe(true);
  for (const c of fx.cantBe ?? []) expect(CONDITIONS, `${name}: ${c}`).toContain(c);
  for (const t of list(fx.turn)) {
    expect(t.damage || t.heal || t.temp !== undefined || t.say, `${name}: nothing happens on its turns`).toBeTruthy();
    if (t.damage) expect(t.damage, name).toMatch(DICE);
    if (t.temp !== undefined) expect(String(t.temp), name).toMatch(DICE);
    if (t.type) expect(TYPES.has(t.type), `${name}: ${t.type}`).toBe(true);
  }
  if (fx.temp !== undefined) expect(String(fx.temp), name).toMatch(DICE);
  for (const s of [fx.scoreLeast, fx.scoreTo, fx.scoreAdd]) for (const a of Object.keys(s ?? {})) expect(ABILITIES, `${name}: ${a}`).toContain(a);
}

function checkHit(name: string, h: Hit) {
  expect(diceAt(h, { num: 3 }).dice, name).toMatch(DICE);
  if (h.up) expect(h.up, name).toMatch(DICE);
  if (h.type) expect(TYPES.has(h.type), `${name}: ${h.type}`).toBe(true);
  if (h.and) checkHit(name, h.and);
}

describe("the effects library", () => {
  it("has a name for each thing, and finds it by any of its names", () => {
    const seen = new Map<string, string>();
    for (const def of LIBRARY) {
      const names = [def.name, ...(def.also ?? []), ...(def.pickIsName ? (def.picks ?? []) : [])];
      for (const n of names) {
        expect(seen.get(keyOf(n)), `${n} (${def.name})`).toBeUndefined();
        seen.set(keyOf(n), def.name);
        expect(findDef(n)?.def.name, n).toBe(def.name);
      }
    }
  });

  it("makes sense in every way each entry can be put on someone", () => {
    for (const def of LIBRARY) {
      for (const p of ways(def)) {
        const name = titleOf(def.name, p.pick);
        checkFx(name, fxOf(def, p));
        const mine = mineOf(def, p);
        if (mine) checkFx(name, mine);
        const hit = hitOf(def, p);
        if (hit) checkHit(name, hit);
        for (const c of condsOf(def, p)) expect(CONDITIONS, `${name}: ${c}`).toContain(c);
        for (const m of marksOf(def, p)) expect(MARKERS.has(normalizeMarkerName(m)), `${name}: Condition Markers has no "${m}"`).toBe(true);
        const rounds = roundsOf(def, p);
        if (rounds !== undefined) expect(Number.isInteger(rounds) && rounds >= 0, `${name}: ${rounds} rounds`).toBe(true);
        const again = againOf(def, p);
        if (again) expect(again.save || again.check || again.at === "action", name).toBeTruthy();
        expect(endsOf(def, p).every((e) => ["attack", "cast", "harm", "hurt", "temp", "down", "rest"].includes(e)), name).toBe(true);
        const most = mostOf(def, p.level);
        if (most !== undefined) expect(most, name).toBeGreaterThan(0);
        expect(noteOf(def, p), name).not.toMatch(/undefined|NaN/);
        const lines = linesOf(def, p);
        expect(lines.join(" "), name).not.toMatch(/undefined|NaN|\[object/);
        expect(lastsLine(def, p), name).not.toMatch(/undefined|NaN/);
        // Something to say about it: what it does, a condition, or damage
        if (p.pick || !def.picks) expect(lines.length || condsOf(def, p).length || hit, `${name} says nothing`).toBeTruthy();
      }
      if (def.after) expect(findDef(def.after)?.def.name, def.name).toBe(def.after);
      if (def.then) expect(findDef(def.then)?.def.name, def.name).toBe(def.then);
      if (def.num) expect(def.numDefault, `${def.name}: what its number starts at`).toBeDefined();
    }
  });

  it("numbers and choices that come from the sheet name things a sheet has", () => {
    const vars = Object.fromEntries([...ABILITIES, ...CLASSES, "spell", "proficiency", "level", "damage"].map((w) => [w, 9]));
    for (const def of LIBRARY) {
      if (def.numFrom) {
        expect(def.num, def.name).toBeDefined();
        expect(numText(def.numFrom, vars), `${def.name}: ${def.numFrom}`).toMatch(/^(\d+|\d+d\d+( \+ \d+)?)$/);
      }
      if (def.pickAt) {
        expect(CLASSES, def.name).toContain(def.pickAt.of);
        expect(def.pickAt.levels.length, def.name).toBe(def.picks!.length);
        expect([...def.pickAt.levels].sort((a, b) => a - b), def.name).toEqual(def.pickAt.levels);
      }
    }
    expect([numText("5 + 2 * cleric", { cleric: 3 }), numText("1d10 + warlock", { warlock: 5 }), numText("barbarian / 2", { barbarian: 5 }), numText("charisma + level", { charisma: -1, level: 1 })]).toEqual(["11", "1d10 + 5", "2", "0"]);
    expect([numText("cleric", {}), numText(undefined, {}), numText("1d8 + charisma", { charisma: -1 })]).toEqual([undefined, undefined, "1d8 - 1"]);
  });

  it("is found by name, choice, condition, whose it is, and what it does", () => {
    const top = (q: string, n = 4) => searchLibrary(q).slice(0, n).map((h) => h.title);
    expect(top("bless", 1)).toEqual(["Bless"]);
    expect(top("paralyzed", 5)).toEqual(["Paralyzed", "Paralyzed by venom", "Ghoul's touch", "Hold Monster", "Hold Person"]);
    expect(top("exhaustion 3", 1)).toEqual(["Exhaustion 3"]);
    expect(searchLibrary("hex (strength)")[0]).toMatchObject({ pick: "Strength", title: "Hex (Strength)" });
    expect(top("bulls", 1)).toEqual(["Bull's Strength"]);
    expect(top("twilight", 1)).toEqual(["Twilight Sanctuary"]);
    expect(searchLibrary("temporary hit points").length).toBeGreaterThan(5);
    expect(searchLibrary("rage", "spell").every((h) => h.def.kind === "spell")).toBe(true);
    expect(searchLibrary("").length).toBeGreaterThan(850);
    expect(searchLibrary("zzzz")).toEqual([]);
  });

  it("only scales what a higher slot changes, and says so when it does", () => {
    for (const def of SPELL_DEFS) {
      const lv = def.lv ?? 0;
      if (lv < 1 || lv > 8) continue;
      const pick = def.picks?.[0];
      const at = (level: number) => {
        const p = paramsOf(def, { pick, level });
        const hit = hitOf(def, p);
        return JSON.stringify([fxOf(def, p), mineOf(def, p), roundsOf(def, p), concOf(def, p), mostOf(def, level), hit && diceAt(hit, { above: level - lv })]);
      };
      const levels = Array.from({ length: 9 - lv }, (_, i) => lv + 1 + i);
      const changes = levels.some((l) => at(l) !== at(lv));
      const onlyDice = levels.every((l) => {
        const p = paramsOf(def, { pick, level: l });
        const q = paramsOf(def, { pick, level: lv });
        return JSON.stringify([fxOf(def, p), mineOf(def, p), roundsOf(def, p), mostOf(def, l)]) === JSON.stringify([fxOf(def, q), mineOf(def, q), roundsOf(def, q), mostOf(def, lv)]);
      });
      // What lasts and changes with the slot has to ask for the level
      if (changes && !onlyDice) expect(def.scales, `${def.name} changes with the slot`).toBe(true);
    }
  });

  it("knows other spellings, and choices behind a name", () => {
    expect(findDef("Hunter’s Mark")?.def.name).toBe("Hunter's Mark");
    expect(findDef("hunters mark")?.def.name).toBe("Hunter's Mark");
    expect(findDef("Blessed")?.def.name).toBe("Bless");
    expect(findDef("Bull's Strength")).toMatchObject({ def: { name: "Enhance Ability" }, pick: "Bull's Strength" });
    expect(findDef("bulls strength")?.pick).toBe("Bull's Strength");
    expect(findDef("Enlarged")).toMatchObject({ def: { name: "Enlarge/Reduce" }, pick: "Enlarge" });
    expect(findDef("Reduced")?.pick).toBe("Reduce");
    expect(findDef("Hex (Wisdom)")).toMatchObject({ def: { name: "Hex" }, pick: "Wisdom" });
    expect(findDef("Protection from Energy: Fire")?.pick).toBe("Fire");
    expect(findDef("Exhaustion 3")).toMatchObject({ def: { name: "Exhaustion" }, pick: "3" });
    expect(findDef("exhaustion")?.pick).toBeUndefined();
    expect(findDef("Acid Arrow")?.def.name).toBe("Melf's Acid Arrow");
    expect(sameEffect("Hideous Laughter", "Tasha's Hideous Laughter")).toBe(true);
    expect(sameEffect("Bless", "Bane")).toBe(false);
    expect(sameEffect("My own thing", "my own  thing")).toBe(true);
    expect(findDef("Goblin 3")).toBeUndefined();
    expect(findDef("Something of my own")).toBeUndefined();
    expect(findDef("")).toBeUndefined();
    expect(titleOf("Enhance Ability", "Cat's Grace")).toBe("Cat's Grace");
    expect(titleOf("exhaustion", "2")).toBe("Exhaustion 2");
    expect(titleOf("Hex", "Strength")).toBe("Hex (Strength)");
    expect(titleOf("Rage", "+2")).toBe("Rage");
    expect(titleOf("bless")).toBe("Bless");
    expect(titleOf("My own thing")).toBe("My own thing");
  });

  it("finds what's typed, best first", () => {
    const first = (q: string) => searchLibrary(q)[0]?.title;
    expect(first("bless")).toBe("Bless");
    expect(first("haste")).toBe("Haste");
    expect(first("hold")).toMatch(/^Hold/);
    expect(first("bull")).toBe("Bull's Strength");
    expect(first("poison")).toBe("Poisoned");
    expect(first("prone")).toBe("Prone");
    expect(first("cover")).toMatch(/cover/i);
    expect(first("guidance")).toBe("Guidance");
    expect(searchLibrary("barbarian").some((h) => h.title === "Rage")).toBe(true);
    expect(searchLibrary("giant strength").map((h) => h.title)).toContain("Potion of Giant Strength");
    expect(searchLibrary("zzzz")).toEqual([]);
    expect(searchLibrary("", "condition")).toHaveLength(15);
    // What only follows from another isn't in the way
    expect(searchLibrary("").some((h) => h.title === "Burning from a smite")).toBe(false);
    expect(first("burning from")).toBe("Burning from a smite");
  });

  it("finds a choice by name, and by what it does", () => {
    const first = (q: string) => searchLibrary(q)[0]?.title;
    const all = (q: string) => searchLibrary(q).map((h) => h.title);
    expect(first("hex wis")).toBe("Hex (Wisdom)");
    expect(first("level 3 exhaustion")).toBe("Exhaustion 3");
    expect(first("barbarian rage")).toBe("Rage");
    expect(all("exhaustion 3").filter((t) => t.startsWith("Exhaustion"))).toEqual(["Exhaustion 3"]);
    expect(all("resist fire")).toEqual(expect.arrayContaining(["Potion of Resistance (Fire)", "Protection from Energy (Fire)", "Absorb Elements (Fire)"]));
    expect(all("lightning resistance")).toContain("Protection from Energy (Lightning)");
    expect(searchLibrary("potion fire").find((h) => h.def.name === "Potion of Resistance")).toMatchObject({ pick: "Fire" });
    // (All of its choices do this: it's not one of them that's found)
    expect(searchLibrary("necrotic damage on a hit").find((h) => h.def.name === "Hex")).toMatchObject({ title: "Hex", pick: undefined });
    // Nothing twice
    for (const q of ["fire", "charmed", "resist", "damage", "rage", "advantage"]) {
      const titles = searchLibrary(q).map((h) => `${h.def.kind} ${h.title}`);
      expect(new Set(titles).size, q).toBe(titles.length);
    }
  });

  it("forgives typing mistakes", () => {
    for (const [typed, meant] of [["guidence", "Guidance"], ["holdperson", "Hold Person"], ["hold prson", "Hold Person"], ["eldrich blast", "Eldritch Blast"], ["misty stpe", "Misty Step"], ["polymorf", "Polymorph"], ["fierball", "Fireball"], ["hunters maek", "Hunter's Mark"], ["paralised", "Paralyzed"]]) {
      const hit = searchLibrary(typed)[0];
      expect(hit?.title, typed).toBe(meant);
      expect(hit?.near, typed).toBe(true);
    }
    // (Only when nothing is spelled that way, and not too far off)
    expect(searchLibrary("bless").some((h) => h.near)).toBe(false);
    for (const q of ["zzzz", "xyzzy", "owlbear", "my own thing"]) expect(searchLibrary(q), q).toEqual([]);
    expect(searchLibrary("guidence", "item")).toEqual([]);
  });

  it("says in a line what each one does", () => {
    for (const def of LIBRARY) {
      const line = summaryOf(def);
      expect(line, def.name).toMatch(/\S/);
      expect(line, def.name).not.toMatch(/undefined|NaN|\bnum\b|\.\.|\s\s/);
    }
    const line = (name: string, pick?: string) => summaryOf(findDef(name)!.def, pick);
    expect(line("Hold Person")).toMatch(/^Paralyzed\. Wisdom save at the end of each of its turns/);
    expect(line("Fireball")).toBe("8d6 fire damage (Dexterity save for half)");
    expect(line("Potion of Resistance")).toMatch(/^Acid: Resists acid damage\. Or Cold, Fire, /);
    expect(line("Potion of Resistance", "Fire")).toBe("Resists fire damage");
    expect(line("Exhaustion")).toMatch(/^Level 1: Disadvantage on ability checks/);
    expect(line("Bless")).toMatch(/^\+1d4 to attack rolls and saving throws/);
  });
});

// ---------------------------------------------------------------------------
// Against the free rules (SRD 5.1), as facts: level, duration, dice
// ---------------------------------------------------------------------------

interface Fact {
  n: string;
  l: number;
  d: string;
  c?: 1;
  s?: string;
  h?: string;
  t?: string;
  m?: Record<string, string>;
  k?: 1;
  x?: { t: string; m: Record<string, string> }[];
  r?: Record<string, string>;
  a?: string;
}
const FACTS = JSON.parse(readFileSync(new URL("./fixtures/srd-spells.json", import.meta.url), "utf8")) as Fact[];
const SAVE: Record<string, string> = { str: "strength", dex: "dexterity", con: "constitution", int: "intelligence", wis: "wisdom", cha: "charisma" };

function roundsIn(d: string): number | undefined {
  if (/instant/i.test(d)) return 0;
  const m = /(\d+) (round|minute|hour|day)/i.exec(d);
  return m ? Number(m[1]) * { round: 1, minute: 10, hour: 600, day: 14400 }[m[2].toLowerCase() as "round"]! : undefined;
}

/** Where the library says more than the table: how long what's left on the target lasts, or a save the table leaves out. */
const LONGER: Record<string, string> = {
  "Color Spray": "until the end of the caster's next turn (errata)",
  "Divine Word": "what it does lasts by hit points",
  Feeblemind: "until it's cured",
  "Guiding Bolt": "the next attack before the end of the caster's next turn",
  Harm: "1 hour",
  "Heroes' Feast": "24 hours",
  Message: "over at once",
  Sending: "over at once",
  "Power Word Stun": "until it saves",
  "Prismatic Spray": "until it saves",
  "Ray of Frost": "until the caster's next turn",
  "Secret Chest": "until dispelled",
  "Shocking Grasp": "until its next turn",
  Sunburst: "1 minute",
  Symbol: "what it does, not how long it waits",
  "True Strike": "the caster's next turn",
  "Vicious Mockery": "its next turn",
};

describe("the free rules' spells", () => {
  it("are all there, with their level, concentration and duration", () => {
    expect(FACTS).toHaveLength(319);
    for (const f of FACTS) {
      const found = findDef(f.n);
      expect(found?.def.kind, f.n).toBe("spell");
      const def = found!.def;
      const p = paramsOf(def, { pick: found!.pick ?? def.picks?.[0] });
      expect(def.lv, `${f.n}: level`).toBe(f.l);
      expect(concOf(def, p), `${f.n}: concentration`).toBe(!!f.c);
      if (!LONGER[f.n]) expect(roundsOf(def, p), `${f.n}: ${f.d}`).toBe(roundsIn(f.d));
    }
  });

  it("deal and heal what they should with every slot, and take the right saves", () => {
    const same = (dice: string) => dice.replace(/\s/g, "").replace(/\+MOD/i, "+num");
    let checked = 0;
    for (const f of FACTS) {
      const found = findDef(f.n)!;
      const def = found.def;
      const p = paramsOf(def, { pick: found.pick ?? def.picks?.[0] });
      const hit = hitOf(def, p);
      if (f.s && def.save) expect(def.save, `${f.n}: save`).toBe(SAVE[f.s]);
      const table = f.m ?? f.r;
      if (!table || !hit) continue;
      if (f.t && hit.type) expect(hit.type, `${f.n}: type`).toBe(f.t);
      if (f.s && hit.save) expect(hit.save, `${f.n}: save`).toBe(SAVE[f.s]);
      if (f.h === "half" && hit.save) expect(hit.half, `${f.n}: half`).toBe(true);
      if (f.h === "none" && f.m) expect(hit.half, `${f.n}: nothing on a success`).toBeFalsy();
      if (f.a && !def.attack) expect(hit.attack, `${f.n}: attack`).toBe(f.a);
      for (const [level, dice] of Object.entries(table)) {
        // "4d6 OR 5d6": the caster decides; Eldritch Blast's beams each deal the same
        if (/OR/.test(dice)) continue;
        const at = f.k ? { characterLevel: Number(level) } : { above: Number(level) - f.l };
        const want = same(dice);
        const now = diceAt(hit, { ...at, num: 0 });
        // Magic Missile's darts, added up
        const got = same(f.n === "Magic Missile" ? diceAt({ dice: Array(now.times).fill(now.dice).join(" + ") }).dice : now.dice);
        if (f.n === "Eldritch Blast") {
          expect(got, f.n).toBe("1d10");
          continue;
        }
        expect(got, `${f.n} at level ${level}`).toBe(want.replace("+num", ""));
        checked++;
      }
      for (const [i, x] of (f.x ?? []).entries()) {
        const more = i === 0 ? hit.and : undefined;
        expect(more?.type, `${f.n}: second damage`).toBe(x.t);
        if (!/OR/.test(Object.values(x.m).join())) for (const [level, dice] of Object.entries(x.m)) expect(same(diceAt(more!, { above: Number(level) - f.l }).dice), `${f.n} at level ${level}`).toBe(same(dice));
      }
    }
    expect(checked).toBeGreaterThan(270);
  });
});

// ---------------------------------------------------------------------------
// Nothing missing: every spell of the 2014 rules, by book and level
// ---------------------------------------------------------------------------

const BOOKS: Record<string, Record<number, string[]>> = {
  "Player's Handbook (not in the free rules)": {
    0: ["Blade Ward", "Friends", "Thorn Whip"],
    1: ["Armor of Agathys", "Arms of Hadar", "Chromatic Orb", "Compelled Duel", "Dissonant Whispers", "Ensnaring Strike", "Hail of Thorns", "Hex", "Ray of Sickness", "Searing Smite", "Thunderous Smite", "Witch Bolt", "Wrathful Smite"],
    2: ["Beast Sense", "Cloud of Daggers", "Cordon of Arrows", "Crown of Madness", "Phantasmal Force"],
    3: ["Aura of Vitality", "Blinding Smite", "Conjure Barrage", "Crusader's Mantle", "Elemental Weapon", "Feign Death", "Hunger of Hadar", "Lightning Arrow"],
    4: ["Aura of Life", "Aura of Purity", "Grasping Vine", "Staggering Smite"],
    5: ["Banishing Smite", "Circle of Power", "Conjure Volley", "Destructive Wave", "Swift Quiver"],
    6: ["Arcane Gate"],
    8: ["Telepathy", "Tsunami"],
    9: ["Power Word Heal"],
  },
  "Xanathar's Guide to Everything": {
    0: ["Control Flames", "Create Bonfire", "Frostbite", "Gust", "Infestation", "Magic Stone", "Mold Earth", "Primal Savagery", "Shape Water", "Thunderclap", "Toll the Dead", "Word of Radiance"],
    1: ["Absorb Elements", "Beast Bond", "Catapult", "Cause Fear", "Ceremony", "Chaos Bolt", "Earth Tremor", "Ice Knife", "Snare", "Zephyr Strike"],
    2: ["Aganazzar's Scorcher", "Dragon's Breath", "Dust Devil", "Earthbind", "Healing Spirit", "Maximilian's Earthen Grasp", "Mind Spike", "Pyrotechnics", "Shadow Blade", "Skywrite", "Snilloc's Snowball Swarm", "Warding Wind"],
    3: ["Catnap", "Enemies Abound", "Erupting Earth", "Flame Arrows", "Life Transference", "Melf's Minute Meteors", "Summon Lesser Demons", "Thunder Step", "Tidal Wave", "Tiny Servant", "Wall of Sand", "Wall of Water"],
    4: ["Charm Monster", "Elemental Bane", "Find Greater Steed", "Guardian of Nature", "Shadow of Moil", "Sickening Radiance", "Storm Sphere", "Summon Greater Demon", "Vitriolic Sphere", "Watery Sphere"],
    5: ["Control Winds", "Danse Macabre", "Dawn", "Enervation", "Far Step", "Holy Weapon", "Immolation", "Infernal Calling", "Maelstrom", "Negative Energy Flood", "Skill Empowerment", "Steel Wind Strike", "Synaptic Static", "Transmute Rock", "Wall of Light", "Wrath of Nature"],
    6: ["Bones of the Earth", "Create Homunculus", "Druid Grove", "Investiture of Flame", "Investiture of Ice", "Investiture of Stone", "Investiture of Wind", "Mental Prison", "Primordial Ward", "Scatter", "Soul Cage", "Tenser's Transformation"],
    7: ["Crown of Stars", "Power Word Pain", "Temple of the Gods", "Whirlwind"],
    8: ["Abi-Dalzim's Horrid Wilting", "Illusory Dragon", "Maddening Darkness", "Mighty Fortress"],
    9: ["Invulnerability", "Mass Polymorph", "Psychic Scream"],
  },
  "Tasha's Cauldron of Everything": {
    0: ["Booming Blade", "Green-Flame Blade", "Lightning Lure", "Mind Sliver", "Sword Burst"],
    1: ["Tasha's Caustic Brew"],
    2: ["Summon Beast", "Tasha's Mind Whip"],
    3: ["Intellect Fortress", "Spirit Shroud", "Summon Fey", "Summon Shadowspawn", "Summon Undead"],
    4: ["Summon Aberration", "Summon Construct", "Summon Elemental"],
    5: ["Summon Celestial"],
    6: ["Summon Fiend", "Tasha's Otherworldly Guise"],
    7: ["Dream of the Blue Veil"],
    9: ["Blade of Disaster"],
  },
  "Explorer's Guide to Wildemount": {
    0: ["Sapping Sting"],
    1: ["Gift of Alacrity", "Magnify Gravity"],
    2: ["Fortune's Favor", "Immovable Object", "Wristpocket"],
    3: ["Pulse Wave"],
    4: ["Gravity Sinkhole"],
    5: ["Temporal Shunt"],
    6: ["Gravity Fissure"],
    7: ["Tether Essence"],
    8: ["Dark Star", "Reality Break"],
    9: ["Ravenous Void", "Time Ravage"],
  },
  "Fizban's Treasury of Dragons": { 2: ["Nathair's Mischief", "Rime's Binding Ice"], 3: ["Ashardalon's Stride"], 4: ["Raulothim's Psychic Lance"], 5: ["Summon Draconic Spirit"], 6: ["Fizban's Platinum Shield"], 7: ["Draconic Transformation"] },
  Strixhaven: { 1: ["Silvery Barbs"], 2: ["Borrowed Knowledge", "Kinetic Jaunt", "Vortex Warp", "Wither and Bloom"] },
  "Adventures and other settings": {
    0: ["Encode Thoughts"],
    1: ["Distort Value", "Frost Fingers", "Jim's Magic Missile"],
    2: ["Air Bubble", "Flock of Familiars", "Gift of Gab", "Jim's Glowing Coin", "Spray of Cards"],
    3: ["Antagonize", "Fast Friends", "Galder's Tower", "Incite Greed", "Motivational Speech"],
    4: ["Galder's Speedy Courier", "Spirit of Death"],
    5: ["Create Spelljamming Helm"],
    7: ["Create Magen"],
  },
};

describe("the other books' spells", () => {
  for (const [book, levels] of Object.entries(BOOKS)) {
    it(`${book}: all there, at their level`, () => {
      for (const [lv, names] of Object.entries(levels)) for (const n of names) expect(findDef(n)?.def, n).toMatchObject({ name: n, kind: "spell", lv: Number(lv) });
    });
  }

  it("leaves nothing out, and nothing unaccounted for", () => {
    const named = new Set([...FACTS.map((f) => findDef(f.n)!.def.name), ...Object.values(BOOKS).flatMap((l) => Object.values(l).flat())]);
    const followUps = new Set(LIBRARY.flatMap((d) => [d.then, d.after]).filter(Boolean));
    const others = SPELL_DEFS.filter((d) => !named.has(d.name) && !followUps.has(d.name)).map((d) => d.name);
    expect(others).toEqual([]);
    expect(named.size).toBeGreaterThan(500);
  });

  it("are on somebody, or say they leave nothing", () => {
    for (const def of SPELL_DEFS) {
      const p = paramsOf(def, { pick: def.picks?.[0] });
      if (isInstant(def)) expect(condsOf(def, p), def.name).toEqual([]);
    }
  });
});
