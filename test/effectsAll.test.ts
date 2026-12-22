/**
 * Every effect of the library, one by one and in pairs, against a second,
 * plain-spoken reading of its entry: what it says it does has to be what
 * the sheet's numbers and rolls do.
 */
import { describe, expect, it } from "vitest";
import { ABILITIES, type Active, type AttackKind, type EffectDef, type Fx, LIBRARY, type Params, type RollMod, condsOf, findDef, fxOf, mineOf, paramsOf, sameAs } from "../src/rules";
import { list } from "../src/rules/build";
import { type D20What, type On, acWith, changesNumbers, combineAdvantage, d20Mods, damageMods, damageTaken, maxHpWith, speedWith, thingsOn, waysToMove } from "../src/engine/situation";

const ATTACKS: AttackKind[][] = [
  ["weapon", "melee", "strength"],
  ["weapon", "melee", "dexterity"],
  ["weapon", "ranged", "dexterity"],
  ["weapon", "melee", "unarmed", "strength"],
  ["spell", "ranged", "charisma"],
  ["spell", "melee", "wisdom"],
];
const ROLLS: D20What[] = [
  ...ATTACKS.map((attack): D20What => ({ kind: "attack", attack })),
  ...ABILITIES.flatMap((ability): D20What[] => [
    { kind: "check", ability },
    { kind: "save", ability },
  ]),
  { kind: "check", ability: "dexterity", skill: "stealth" },
  { kind: "check", ability: "dexterity", skill: "initiative" },
  { kind: "check", ability: "wisdom", skill: "perception" },
  { kind: "check", ability: "charisma", skill: "persuasion" },
  { kind: "check", ability: "strength", skill: "athletics" },
  { kind: "save", ability: "constitution", skill: "concentration" },
  { kind: "save", ability: "death" },
];

interface Way {
  def: EffectDef;
  p: Params;
  on: Active;
}
/** Each entry with each of its choices, at its own level and with a 9th-level slot. */
function ways(): Way[] {
  const out: Way[] = [];
  for (const def of LIBRARY) {
    for (const pick of def.picks ?? [""]) {
      for (const level of def.scales ? [def.lv ?? 1, 9] : [def.lv ?? 1]) {
        const on: Active = { name: def.name, pick: pick || undefined, level, id: `${def.name}-${pick}-${level}` };
        out.push({ def, p: paramsOf(def, on), on });
      }
    }
  }
  return out;
}
const ALL = ways();

/** Everything one of them does: its own, and its conditions' (unless it keeps them off itself). */
function parts(w: Way): Fx[] {
  const fx = fxOf(w.def, w.p);
  const conds = condsOf(w.def, w.p)
    .filter((c) => !fx.cantBe?.includes(c) && c !== w.def.name.toLowerCase())
    .map((c) => findDef(c)!.def);
  return [fx, ...conds.map((d) => fxOf(d, paramsOf(d)))];
}

function fits(m: RollMod, roll: D20What): boolean {
  if (roll.kind === "attack") return (m.by ?? []).every((k) => roll.attack!.includes(k));
  return !m.of || m.of.length === 0 || m.of.includes(roll.ability!) || (!!roll.skill && m.of.includes(roll.skill));
}

/** What a d20 roll should get from these. */
function expected(all: Fx[], roll: D20What) {
  const mods = all.flatMap((fx) => list(fx[roll.kind])).filter((m) => fits(m, roll) && !m.offer);
  const up = mods.some((m) => m.adv === 1);
  const down = mods.some((m) => m.adv === -1);
  return {
    advantage: up === down ? 0 : up ? 1 : -1,
    dice: mods.flatMap((m) => (m.die ? Array<number>(m.dice ?? 1).fill(m.die) : [])).sort(),
    bonus: mods.reduce((s, m) => s + (m.bonus ?? 0), 0),
    fails: mods.some((m) => m.fail),
    least: Math.max(0, ...mods.map((m) => m.least ?? 0)),
  };
}
function got(on: On[], roll: D20What) {
  const m = d20Mods(on, roll);
  return {
    advantage: combineAdvantage(0, m),
    dice: m.dice.map((d) => d.size * d.sign).sort(),
    bonus: m.bonus.reduce((s, b) => s + b.value, 0),
    fails: m.fails.length > 0,
    least: m.least?.value ?? 0,
  };
}

function numbers(all: Fx[], own: { ac: number; dex: number; speed: number; hp: number }) {
  const bests = all.flatMap((f) => (f.acFrom === undefined ? [] : [f.acFrom + own.dex]));
  let ac = Math.max(own.ac, ...bests);
  for (const f of all) ac += f.ac ?? 0;
  for (const f of all) ac = Math.max(ac, f.acLeast ?? 0);
  let speed = own.speed;
  for (const f of all) speed += f.feet ?? 0;
  for (const f of all) speed *= f.speed ?? 1;
  speed = Math.max(0, Math.floor(speed));
  for (const f of all) speed = Math.min(speed, f.speedMost ?? Infinity);
  let hp = own.hp;
  for (const f of all) hp += f.maxHp ?? 0;
  for (const f of all) hp = Math.floor(hp * (f.maxHpTimes ?? 1));
  return { ac, speed, hp: Math.max(0, hp) };
}

const OWN = { ac: 14, dex: 2, speed: 30, hp: 60 };
const TYPES = ["fire", "psychic", "force", "slashing", "radiant", "poison", "thunder", ""];

function taken(all: Fx[], type: string, magical: boolean): number {
  const has = (which: "resist" | "immune" | "weak") =>
    all.some((f) =>
      (f[which] ?? []).some((t) => {
        if (t.endsWith("*")) return !magical && (t === "all*" || t === `${type}*`);
        if (t === "all") return true;
        if (t.startsWith("all but")) return type !== "" && !t.includes(type);
        return t === type;
      }),
    );
  if (has("immune")) return 0;
  let n = 31;
  if (has("resist")) n = Math.floor(n / 2);
  if (has("weak")) n *= 2;
  return n;
}

describe("every effect does what its entry says", () => {
  it(`there are plenty of them (${ALL.length} ways to have ${LIBRARY.length} effects)`, () => {
    expect(LIBRARY.length).toBeGreaterThan(850);
    expect(ALL.length).toBeGreaterThan(1200);
  });

  it("to attack rolls, checks and saving throws", () => {
    for (const w of ALL) {
      const all = parts(w);
      for (const roll of ROLLS) expect(got([w.on], roll), `${w.on.id}: ${JSON.stringify(roll)}`).toEqual(expected(all, roll));
    }
  });

  it("to AC, speed and maximum hit points", () => {
    for (const w of ALL) {
      const want = numbers(parts(w), OWN);
      expect(acWith([w.on], OWN.ac, OWN.dex).value, `${w.on.id}: AC`).toBe(want.ac);
      expect(speedWith([w.on], OWN.speed).value, `${w.on.id}: speed`).toBe(want.speed);
      expect(maxHpWith([w.on], OWN.hp).value, `${w.on.id}: hit points`).toBe(want.hp);
    }
  });

  it("to the damage they deal and take", () => {
    for (const w of ALL) {
      const all = parts(w);
      for (const attack of ATTACKS) {
        const fit = all.flatMap((f) => list(f.damage)).filter((d) => (d.by ?? ["weapon"]).every((k) => attack.includes(k)));
        const m = damageMods([w.on], attack);
        expect(m.extra.map((x) => [x.dice, x.bonus, x.type]), `${w.on.id}: ${attack.join()}`).toEqual(fit.filter((d) => !d.offer && !d.half).map((d) => [d.dice, d.bonus, d.type]));
        expect(m.half.length > 0, w.on.id).toBe(fit.some((d) => d.half));
        expect(m.offers.length, w.on.id).toBe(fit.filter((d) => d.offer).length);
      }
      for (const type of TYPES) for (const magical of [false, true]) expect(damageTaken(31, type, [w.on], {}, magical).amount, `${w.on.id}: ${type} ${magical}`).toBe(taken(all, type, magical));
    }
  });

  it("counts exactly when it changes a number", () => {
    for (const w of ALL) {
      const plain = JSON.stringify([ROLLS.map((r) => got([], r)), numbers([], OWN), ATTACKS.map((a) => damageMods([], a).extra), TYPES.map((t) => damageTaken(31, t, []).amount), []]);
      const now = JSON.stringify([ROLLS.map((r) => got([w.on], r)), { ac: acWith([w.on], OWN.ac, OWN.dex).value, speed: speedWith([w.on], OWN.speed).value, hp: maxHpWith([w.on], OWN.hp).value }, ATTACKS.map((a) => damageMods([w.on], a).extra), TYPES.map((t) => damageTaken(31, t, [w.on]).amount), waysToMove([w.on], OWN.speed).map((x) => x.way)]);
      // (Scores and half damage aren't in these numbers)
      if (now !== plain) expect(changesNumbers(w.on), `${w.on.id} changes numbers`).toBe(true);
    }
  });

  it("does nothing to the one it's from but what's meant for them", () => {
    for (const w of ALL) {
      const mine: On = { ...w.on, mine: true, onto: "Goblin" };
      const fx = mineOf(w.def, w.p);
      expect(thingsOn([mine]).length, w.on.id).toBe(fx ? 1 : 0);
      if (!fx) expect(acWith([mine], 14, 2).value, w.on.id).toBe(14);
    }
  });
});

describe("every pair of effects works together", () => {
  // Those with something in them for the numbers; the others can't get in each other's way
  const some = ALL.filter((w) => w.p.level < 9 || !w.def.scales).filter((w) => changesNumbers(w.on) || (fxOf(w.def, w.p).cantBe?.length ?? 0) > 0);
  const base = some.map((w) => ({ w, key: sameAs(w.def, w.p), all: parts(w) }));

  /** The rules for two at once, spelled out. */
  function together(a: (typeof base)[number], b: (typeof base)[number]): Fx[] {
    const things = new Map<string, Fx>();
    for (const x of [a, b]) {
      things.set(x.key, fxOf(x.w.def, x.w.p));
      for (const c of condsOf(x.w.def, x.w.p)) if (!things.has(c) && c !== x.w.def.name.toLowerCase()) things.set(c, fxOf(findDef(c)!.def, paramsOf(findDef(c)!.def)));
    }
    // A condition by itself is the same as one that came along
    for (const x of [a, b]) if (x.w.def.kind === "condition") things.delete(x.w.def.name.toLowerCase());
    const cant = new Set([...things.values()].flatMap((f) => f.cantBe ?? []));
    for (const x of [a, b]) if (x.w.def.kind === "condition" && cant.has(x.w.def.name.toLowerCase())) things.delete(x.key);
    for (const c of cant) things.delete(c);
    const all = [...things.entries()];
    const held = all.some(([, f]) => f.cant?.includes("act") || f.speed === 0);
    return all.filter(([k]) => !(held && [a, b].some((x) => x.key === k && x.w.def.needsFeet))).map(([, f]) => f);
  }

  it(`in either order, and adding up as the rules say (${(base.length * (base.length - 1)) / 2} pairs)`, () => {
    let looked = 0;
    const rolls = [ROLLS[0], ROLLS[4], ROLLS[7], ROLLS[9]];
    for (let i = 0; i < base.length; i++) {
      for (let j = i + 1; j < base.length; j++) {
        const [a, b] = [base[i], base[j]];
        const one: On[] = [a.w.on, b.w.on];
        const other: On[] = [b.w.on, a.w.on];
        const ac = acWith(one, OWN.ac, OWN.dex).value;
        const speed = speedWith(one, OWN.speed).value;
        const hp = maxHpWith(one, OWN.hp).value;
        const d20 = rolls.map((r) => got(one, r));
        const name = `${a.w.on.id} + ${b.w.on.id}`;
        if (ac !== acWith(other, OWN.ac, OWN.dex).value || speed !== speedWith(other, OWN.speed).value || hp !== maxHpWith(other, OWN.hp).value) throw new Error(`${name}: the order matters`);
        if (JSON.stringify(d20) !== JSON.stringify(rolls.map((r) => got(other, r)))) throw new Error(`${name}: the order matters for a roll`);
        looked++;
        // The same thing twice, or Freedom of Movement: other tests
        if (a.key === b.key || [a, b].some((x) => fxOf(x.w.def, x.w.p).free)) continue;
        const all = together(a, b);
        const want = numbers(all, OWN);
        if (ac !== want.ac || speed !== want.speed || hp !== want.hp) throw new Error(`${name}: AC ${ac}, speed ${speed}, HP ${hp}; should be ${JSON.stringify(want)}`);
        const should = rolls.map((r) => expected(all, r));
        if (JSON.stringify(d20) !== JSON.stringify(should)) throw new Error(`${name}: ${JSON.stringify(d20)} should be ${JSON.stringify(should)}`);
      }
    }
    expect(looked).toBeGreaterThan(50_000);
  }, 120_000);

  it("the same one twice counts once, the stronger one", () => {
    for (const w of ALL.filter((x) => x.def.scales)) {
      const weak = { ...w.on, level: w.def.lv ?? 1, id: "weak" };
      const strong = { ...w.on, level: 9, id: "strong" };
      for (const on of [[weak, strong], [strong, weak]]) {
        expect(maxHpWith(on, 60).value, w.on.id).toBe(maxHpWith([strong], 60).value);
        expect(acWith(on, 14, 2).value, w.on.id).toBe(acWith([strong], 14, 2).value);
        expect(d20Mods(on, ROLLS[0]).dice.length, w.on.id).toBe(d20Mods([strong], ROLLS[0]).dice.length);
      }
    }
  });
});
