/** Reading an entry of the library: what it is and does, once its choices are made. */
import { NEXT_END, list } from "./build";
import type { Ability, Active, Again, DamageMod, EffectDef, Ending, Fx, Hit, Params, RollMod, TurnMod } from "./types";

type OrFn<T> = T | ((p: Params) => T);
const get = <T>(x: OrFn<T> | undefined, p: Params): T | undefined => (typeof x === "function" ? (x as (p: Params) => T)(p) : x);

/** What an effect was told, with what it falls back on. */
export function paramsOf(def: EffectDef, told: Pick<Active, "pick" | "level" | "num"> = {}): Params {
  const level = told.level ?? def.lv ?? 1;
  return { pick: told.pick ?? "", level: Math.max(level, def.lv ?? 0), num: told.num ?? def.numDefault ?? 0 };
}

export const fxOf = (def: EffectDef, p: Params): Fx => get(def.fx, p) ?? {};
export const mineOf = (def: EffectDef, p: Params): Fx | undefined => get(def.mine, p);
export const condsOf = (def: EffectDef, p: Params): readonly string[] => get(def.conds, p) ?? [];
export const marksOf = (def: EffectDef, p: Params): readonly string[] => get(def.marks, p) ?? [];
export const roundsOf = (def: EffectDef, p: Params): number | undefined => get(def.rounds as OrFn<number | undefined>, p);
export const concOf = (def: EffectDef, p: Params): boolean => !!get(def.conc, p);
export const againOf = (def: EffectDef, p: Params): Again | undefined => get(def.again as OrFn<Again | undefined>, p);
export const endsOf = (def: EffectDef, p: Params): readonly Ending[] => get(def.ends, p) ?? [];
export const noteOf = (def: EffectDef, p: Params): string => get(def.note, p) ?? "";
export const hitOf = (def: EffectDef, p: Params): Hit | undefined => get(def.hit, p);
/** Whether a higher slot makes a difference. */
export const growsWithSlot = (def: EffectDef, p: Params): boolean => def.kind === "spell" && !!def.lv && (!!def.scales || !!hitOf(def, p)?.up);
export const saveOf = (def: EffectDef, p: Params): Ability | undefined => get(def.save, p);
/** How many creatures; undefined: as many as there are. */
export const mostOf = (def: EffectDef, level: number): number | undefined => (typeof def.most === "function" ? def.most(level) : def.most);
export const turnsOf = (fx: Fx): readonly TurnMod[] => list(fx.turn);

/** Whether all an effect does is offered, not counted (Divine Fury's extra damage). */
export function onlyOffers(def: EffectDef, told: Pick<Active, "pick" | "level" | "num"> = {}): boolean {
  const fx = fxOf(def, paramsOf(def, { ...told, pick: told.pick ?? def.picks?.[0] }));
  const mods = [fx.attack, fx.check, fx.save, fx.damage].flatMap((m) => list<{ offer?: boolean }>(m));
  return mods.length > 0 && mods.every((m) => m.offer) && Object.keys(fx).every((k) => ["attack", "check", "save", "damage"].includes(k));
}

/** It's over at once: it can't be on anyone. With `p`: with this choice (Symbol's death), where it depends on one. */
export const isInstant = (def: EffectDef, p?: Params): boolean => (p ? roundsOf(def, p) : def.rounds) === 0;

/**
 * The number an effect asks for, as its source has it: "5 + 2 * cleric" is
 * "11" for a level 3 cleric, "1d10 + warlock" is "1d10 + 5" (to be rolled).
 * `vars`: modifiers by ability, levels by class. Undefined if one is missing.
 */
export function numText(from: string | undefined, vars: Readonly<Record<string, number | undefined>>): string | undefined {
  if (!from) return undefined;
  const dice: string[] = [];
  let sum = 0;
  for (const term of from.split("+")) {
    const m = /^\s*(?:(\d+)\s*\*\s*)?([a-z]+|\d+d\d+|\d+)\s*(?:\/\s*(\d+))?\s*$/.exec(term);
    if (!m) return undefined;
    if (/^\d+d\d+$/.test(m[2])) {
      dice.push(m[2]);
      continue;
    }
    const value = /^\d+$/.test(m[2]) ? Number(m[2]) : vars[m[2]];
    if (value === undefined) return undefined;
    sum += Math.floor((value * Number(m[1] ?? 1)) / Number(m[3] ?? 1));
  }
  if (!dice.length) return String(sum);
  return `${dice.join(" + ")}${sum ? ` ${sum < 0 ? "-" : "+"} ${Math.abs(sum)}` : ""}`;
}

/** Numbers in a choice ("+2", "d8", "3 duplicates"): the same thing, only stronger. */
const strength = (pick: string) => Number(/\d+/.exec(pick)?.[0] ?? NaN);

/** What tells two of an effect apart: Hex on Strength and on Wisdom both count, Rage +2 and +3 don't add up. */
export function sameAs(def: EffectDef, p: Params): string {
  if (def.group) return def.group;
  if (def.as) return def.as;
  return p.pick && Number.isNaN(strength(p.pick)) ? `${def.name}|${p.pick}` : def.name;
}

/** Whether one of them is the stronger: that one counts. */
export function stronger(a: Params, b: Params): boolean {
  const s = (strength(a.pick) || 0) - (strength(b.pick) || 0);
  return (s || a.level - b.level || a.num - b.num) > 0;
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const and = (words: readonly string[], last = "and") => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} ${last} ${words[words.length - 1]}`);
const signed = (n: number) => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);

const ABILITY_SET = new Set<string>(["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"]);
const titled = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase()).replace(" Of ", " of ");

/** "melee weapon", "ranged spell"; and the ability it has to use: " with Strength" */
function attackWords(by: readonly string[] | undefined): { which: string; using: string } {
  const which = ["melee", "ranged", "unarmed", "weapon", "spell"].filter((k) => by?.includes(k)).join(" ");
  const ability = by?.find((b) => ABILITY_SET.has(b));
  return { which: which ? `${which} ` : "", using: ability ? ` with ${cap(ability)}` : "" };
}

/** "attack rolls", "Strength and Dexterity checks"; one of them: "attack roll" */
function rollName(kind: "attack" | "check" | "save", m: RollMod, one = false): string {
  const s = one ? "" : "s";
  if (kind === "attack") {
    const { which, using } = attackWords(m.by);
    return `${which}attack roll${s}${using}`;
  }
  const of = m.of ?? [];
  if (kind === "check") {
    if (!of.length) return `ability check${s}`;
    if (of.length === 1 && of[0] === "initiative") return `initiative roll${s}`;
    return `${and(of.map(titled), one ? "or" : "and")} check${s}`;
  }
  if (!of.length) return `saving throw${s}`;
  if (of.length === 1 && of[0] === "concentration") return one ? "save to keep concentrating" : "saves to keep concentrating";
  return `${and(of.map((x) => (x === "death" ? "death" : titled(x))), one ? "or" : "and")} saving throw${s}`;
}

/** What a modifier does, without what it's to: "advantage", "+1d4". */
function modWords(m: RollMod): string | undefined {
  const parts: string[] = [];
  if (m.adv) parts.push(m.adv > 0 ? "advantage" : "disadvantage");
  if (m.die) parts.push(`${m.die < 0 ? "−" : "+"}${m.dice ?? 1}d${Math.abs(m.die)}`);
  if (m.bonus) parts.push(signed(m.bonus));
  return parts.length ? and(parts) : undefined;
}

const KINDS = ["attack", "check", "save"] as const;
type Named = { kind: (typeof KINDS)[number]; m: RollMod };

/** Several kinds of roll: "attack rolls with Strength or Dexterity", "Strength checks and saving throws". */
function rollNames(to: readonly Named[]): string {
  const attacks = to.filter((t) => t.kind === "attack");
  const sameButAbility = attacks.length > 1 && new Set(attacks.map((t) => attackWords(t.m.by).which)).size === 1;
  const out = sameButAbility ? [`${attackWords(attacks[0].m.by).which}attack rolls with ${and(attacks.map((t) => attackWords(t.m.by).using.slice(6)), "or")}`] : attacks.map((t) => rollName("attack", t.m));
  const check = to.filter((t) => t.kind === "check");
  const save = to.filter((t) => t.kind === "save");
  if (check.length === 1 && save.length === 1 && check[0].m.of?.length && check[0].m.of.join() === save[0].m.of?.join()) out.push(`${rollName("check", check[0].m)} and saving throws`);
  else out.push(...[...check, ...save].map((t) => rollName(t.kind, t.m)));
  return and(out);
}

function rollLines(fx: Fx): string[] {
  const said: string[] = [];
  // The same to several kinds of roll is one line: "+1d4 to attack rolls and saving throws"
  const groups = new Map<string, { m: RollMod; to: Named[] }>();
  for (const kind of KINDS) {
    for (const m of list(fx[kind])) {
      if (!modWords(m) && !m.fail && m.least === undefined) {
        if (m.say) said.push(m.of?.length || /^a /.test(m.say) ? cap(m.say) : `${cap(rollName(kind, m))}: ${m.say}`);
        continue;
      }
      const key = JSON.stringify([m.adv, m.die, m.dice, m.bonus, m.fail, m.least, m.offer, m.once, m.say]);
      const g = groups.get(key) ?? { m, to: [] };
      g.to.push({ kind, m });
      groups.set(key, g);
    }
  }
  const lines = [...groups.values()].map(({ m, to }) => {
    const all = rollNames(to);
    const one = and(
      to.map((t) => rollName(t.kind, t.m, true)),
      "or",
    );
    const what = cap(modWords(m) ?? "");
    const on = m.adv ? "on" : "to";
    if (m.fail) return `Fails ${all}`;
    if (m.least !== undefined) return `A d20 roll below ${m.least} counts as ${m.least} on ${all}`;
    if (m.offer) return `${what} ${on} ${m.once ? "one" : /^[aeiou]/i.test(one) ? "an" : "a"} ${one}${m.say ? ` ${m.say}` : ""}, when it likes`;
    if (m.once) return `${what} ${on} its next ${one}`;
    return `${what} ${on} ${all}`;
  });
  return [...lines, ...said];
}

function damageLine(d: DamageMod): string {
  const { which, using } = attackWords(d.by ?? ["weapon"]);
  if (d.half) return `Half damage with ${which}attacks${using}`;
  const dice = d.dice ? (d.dice.startsWith("-") ? `−${d.dice.slice(1)}` : `+${d.dice}`) : "";
  const amount = [dice, d.bonus ? signed(d.bonus) : ""].filter(Boolean).join(" ");
  const where = d.once ? `on one ${which}hit${using}` : d.offer ? `on a ${which}hit${using}` : `with ${which}attacks${using}`;
  // "on the first hit against it each turn" says it all
  return `${amount} ${d.type ? `${d.type} ` : ""}damage ${d.when?.startsWith("on ") ? d.when : `${where}${d.when ? ` ${d.when}` : ""}`}`;
}

function types(listed: readonly string[]): string {
  const PHYSICAL = ["bludgeoning*", "piercing*", "slashing*"];
  if (listed.includes("all")) return "all damage";
  if (listed.includes("all*")) return "nonmagical damage";
  const but = listed.find((t) => t.startsWith("all but "));
  if (but) return `all damage except ${but.slice(8)}`;
  if (PHYSICAL.every((t) => listed.includes(t))) {
    const rest = listed.filter((t) => !PHYSICAL.includes(t));
    return and([...rest.map((t) => t.replace("*", "")), "nonmagical bludgeoning", "piercing", "slashing"]) + " damage";
  }
  return `${and(listed.map((t) => t.replace("*", "")))} damage`;
}

function speedLines(fx: Fx): string[] {
  const out: string[] = [];
  if (fx.speed === 0) out.push(fx.fly || fx.swim || fx.climb || fx.burrow ? "Can't walk" : "Speed 0");
  else if (fx.speed === 0.5) out.push("Half speed");
  else if (fx.speed === 2) out.push("Double speed");
  if (fx.free) out.push("Magic and difficult terrain can't slow it");
  if (fx.feet) out.push(`${fx.feet < 0 ? "−" : "+"}${Math.abs(fx.feet)} feet of speed`);
  if (fx.speedMost !== undefined) out.push(`Speed ${fx.speedMost} feet at most`);
  const ways = [
    ["fly", "Flies"],
    ["swim", "Swims"],
    ["climb", "Climbs"],
    ["burrow", "Burrows"],
  ] as const;
  for (const [k, verb] of ways) {
    const v = fx[k];
    if (v !== undefined) out.push(v === "speed" ? `${verb} as fast as it walks` : `${verb} ${v} feet`);
  }
  return out;
}

const CANT: Record<string, string> = {
  act: "take actions",
  react: "take reactions",
  move: "move",
  speak: "speak",
  cast: "cast spells",
  attack: "attack",
  concentrate: "concentrate",
  heal: "regain hit points",
  see: "see",
  hear: "hear",
};

export function turnLine(t: TurnMod): string {
  const when = `at the ${t.at} of each of its turns`;
  const save = t.save ? ` (${cap(t.save)} save ${t.half ? "for half" : "for none"}${t.ends ? ", and it ends" : ""})` : "";
  const parts: string[] = [];
  if (t.damage) parts.push(`Takes ${t.damage}${t.type ? ` ${t.type}` : ""} damage ${when}${save}`);
  if (t.heal !== undefined) parts.push(`Regains ${t.heal} hit point${String(t.heal) === "1" ? "" : "s"} ${when}`);
  if (t.temp !== undefined) parts.push(`${t.temp} temporary hit points ${when}`);
  if (t.say) parts.push(parts.length ? t.say : `${cap(when)}: ${t.say}`);
  return parts.join("; ");
}

/** What it does to whoever it's on, a line for each thing. */
export function fxLines(fx: Fx): string[] {
  const out: string[] = [];
  if (fx.ac) out.push(`${signed(fx.ac)} AC`);
  if (fx.acFrom !== undefined) out.push(`AC ${fx.acFrom} + Dexterity modifier, without armor`);
  if (fx.acLeast !== undefined) out.push(`AC at least ${fx.acLeast}`);
  out.push(...rollLines(fx));
  const damage = list(fx.damage);
  for (const d of damage) {
    // Hex is the same for weapon attacks and spell attacks: once is enough
    const rest = JSON.stringify({ ...d, by: undefined });
    const both = d.by?.length === 1 && damage.find((x) => x !== d && x.by?.length === 1 && JSON.stringify({ ...x, by: undefined }) === rest);
    if (!both) out.push(damageLine(d));
    else if (d.by![0] === "weapon") out.push(damageLine({ ...d, by: [] }));
  }
  for (const h of list(fx.hitBy)) {
    const have = h.adv > 0 ? "advantage" : "disadvantage";
    // "Attacks against it from within 5 feet have advantage", "...have disadvantage if the attacker can't see it"
    const before = h.when && /^(by|from|with) /.test(h.when);
    if (h.when === "from opportunity attacks") {
      out.push(`Opportunity attacks against it have ${have}`);
      continue;
    }
    if (h.once) out.push(`The next attack against it${h.when ? ` ${h.when}` : ""} has ${have}`);
    else out.push(`Attacks against it ${before ? `${h.when} ` : ""}have ${have}${h.when && !before ? ` ${h.when}` : ""}`);
  }
  if (fx.maxHp) out.push(`${signed(fx.maxHp)} maximum hit points`);
  if (fx.maxHpTimes === 0.5) out.push("Half its maximum hit points");
  if (fx.temp !== undefined) out.push(`${fx.temp} temporary hit points`);
  if (fx.resist?.length) out.push(`Resists ${types(fx.resist)}`);
  if (fx.immune?.length) out.push(`Immune to ${types(fx.immune)}`);
  if (fx.weak?.length) out.push(`Vulnerable to ${types(fx.weak)}`);
  if (fx.cantBe?.length) out.push(`Can't be ${and(fx.cantBe, "or")}`);
  out.push(...speedLines(fx));
  for (const [a, n] of Object.entries(fx.scoreLeast ?? {}) as [Ability, number][]) out.push(`${cap(a)} ${n}, if it's lower`);
  for (const [a, n] of Object.entries(fx.scoreAdd ?? {}) as [Ability, number][]) if (n) out.push(`${signed(n)} ${cap(a)}`);
  const to = Object.entries(fx.scoreTo ?? {}) as [Ability, number][];
  if (to.length) out.push(`${and(to.map(([a]) => cap(a)))} ${to[0][1]}`);
  for (const t of list(fx.turn)) out.push(turnLine(t));
  if (fx.senses?.length) out.push(cap(and(fx.senses)));
  const cant = fx.cant?.filter((c) => c !== "see" && c !== "hear") ?? [];
  // "Can't take actions or reactions, move or speak"
  const both = cant.includes("act") && cant.includes("react");
  const can = cant.filter((c) => !(both && c === "react")).map((c) => (both && c === "act" ? "take actions or reactions" : CANT[c]));
  if (can.length) out.push(`Can't ${both && can.length === 2 ? can.join(", or ") : and(can, "or")}`);
  if (fx.cant?.includes("see")) out.push("Can't see");
  if (fx.cant?.includes("hear")) out.push("Can't hear");
  return out;
}

/** "Wisdom save at the end of each of its turns" */
export function againLine(a: Again | undefined, dc?: number): string | undefined {
  if (!a) return undefined;
  const against = dc !== undefined ? `DC ${dc} ` : "";
  const what = a.save ? `${against}${cap(a.save)} save` : a.check ? `${against}${cap(a.check)} check` : "";
  const when = a.at === "action" ? "an action" : a.at === "hurt" ? "each time it's hurt" : `at the ${a.at} of each of its turns`;
  const times = a.times && a.times > 1 ? ` (${a.times} successes)` : "";
  if (a.at === "action") return what ? `Can use an action to end it: ${what}${times}` : "Someone can use an action to end it";
  const fails = a.fails ? `; ${a.fails === 1 ? "on a failure" : `${a.fails} failures and`} it ${a.worse ? `is ${a.worse}` : "stays for good"}` : "";
  return `${what} ${when}${a.hurt ? ", and with advantage each time it's hurt," : ""} to end it${times}${fails}`;
}

/** How long, in the words of the rules: "1 minute", "until the end of its next turn". */
export function lasts(rounds: number | undefined): string {
  if (rounds === undefined) return "until it's removed";
  if (rounds === 0) return "over at once";
  if (rounds === 1) return "1 round";
  if (rounds < 10) return `${rounds} rounds`;
  const units: [number, string][] = [
    [14400, "day"],
    [600, "hour"],
    [10, "minute"],
  ];
  for (const [size, name] of units) {
    if (rounds % size === 0) {
      const n = rounds / size;
      return `${n} ${name}${n === 1 ? "" : "s"}`;
    }
  }
  return `${rounds} rounds`;
}

/** The same with what the rules say about a round: "until the start of the caster's next turn". */
export function lastsLine(def: EffectDef, p: Params): string {
  const rounds = roundsOf(def, p);
  const whose = def.countOn === "target" || def.on === "self" ? "its" : def.kind === "spell" ? "the caster's" : "its source's";
  if (rounds === 1 && def.when === "end" && def.countOn !== "target") return "until the end of the turn";
  if (rounds === 1) return `until the ${def.when ?? "start"} of ${whose} next turn`;
  if (rounds === NEXT_END && def.when === "end") return `until the end of ${whose} next turn`;
  return lasts(rounds);
}

const ENDS: Record<Ending, string> = {
  attack: "it attacks",
  cast: "it casts a spell",
  harm: "it casts a harmful spell",
  hurt: "it takes damage",
  temp: "its temporary hit points are gone",
  down: "it drops to 0 hit points",
  rest: "it takes a long rest",
};

export function endsLine(ends: readonly Ending[]): string | undefined {
  if (!ends.length) return undefined;
  const words = ends.map((e, i) => (i ? ENDS[e].replace(/^it /, "") : ENDS[e]));
  return `Ends when ${and(words, "or")}`;
}

/** Hit points somebody gets on a turn, for a button: "1d6 + 3 temporary hit points". */
export function giftLine(t: TurnMod): string | undefined {
  if (t.damage) return undefined;
  const say = (n: string | number, what: string) => `${String(n).replace(/-/g, "−")} ${what}${String(n) === "1" ? "" : "s"}`;
  return [t.temp !== undefined ? say(t.temp, "temporary hit point") : "", t.heal !== undefined ? say(t.heal, "hit point") : ""].filter(Boolean).join(" and ") || undefined;
}

/** Damage or healing in words: "8d6 fire damage (Dexterity save for half)". `num`: what the number in its dice is. */
export function hitLine(h: Hit | undefined, num = "spellcasting modifier"): string | undefined {
  if (!h) return undefined;
  const dice = h.dice.replace(/\s*\+\s*num\b/, ` + ${num}`).replace(/-/g, "−");
  const what = `${h.times && h.times > 1 ? `${h.times} × ` : ""}${dice} ${h.what ?? (h.heal ? "hit points" : `${h.type ? `${h.type} ` : ""}damage`)}`;
  const how = h.attack ? `${h.attack} attack` : h.save ? `${cap(h.save)} save ${h.half ? "for half" : "for none"}` : "";
  return `${what}${how ? ` (${how})` : ""}${h.and ? ` and ${hitLine(h.and, num)}` : ""}`;
}

/** Everything an effect does, a line for each thing: what the numbers say, then its note. */
export function linesOf(def: EffectDef, p: Params, dc?: number): string[] {
  const out = fxLines(fxOf(def, p));
  const again = againLine(againOf(def, p), dc ?? def.dc);
  if (again) out.push(again);
  const ends = endsLine(endsOf(def, p));
  if (ends) out.push(ends);
  if (def.wakes && condsOf(def, p).includes("unconscious")) out.push("Damage wakes it");
  const mine = mineOf(def, p);
  if (mine) out.push(...fxLines(mine).map((l) => `For whoever it's from: ${l.charAt(0) === "+" ? l : l.charAt(0).toLowerCase() + l.slice(1)}`));
  const note = noteOf(def, p);
  if (note) out.push(note);
  return out;
}

// ---------------------------------------------------------------------------
// Dice
// ---------------------------------------------------------------------------

interface Term {
  count: number;
  /** 1: a plain number. */
  size: number;
}

function termsOf(dice: string, num: number): Term[] {
  const out: Term[] = [];
  for (const m of dice.replace(/\bnum\b/g, String(num)).replace(/−/g, "-").matchAll(/([+-]?)\s*(\d+)(?:d(\d+))?/g)) out.push({ count: (m[1] === "-" ? -1 : 1) * Number(m[2]), size: m[3] ? Number(m[3]) : 1 });
  return out;
}

function sum(terms: readonly Term[]): string {
  const sizes = [...new Set(terms.map((t) => t.size))].sort((a, b) => (a === 1 ? 1 : 0) - (b === 1 ? 1 : 0));
  let text = "";
  for (const size of sizes) {
    const n = terms.filter((t) => t.size === size).reduce((s, t) => s + t.count, 0);
    if (!n) continue;
    const word = `${Math.abs(n)}${size === 1 ? "" : `d${size}`}`;
    text += text ? ` ${n < 0 ? "-" : "+"} ${word}` : `${n < 0 ? "-" : ""}${word}`;
  }
  return text || "0";
}

/** How many times a cantrip's dice are rolled at a character level: more from levels 5, 11 and 17. */
export const cantripDice = (characterLevel: number): number => (characterLevel >= 17 ? 4 : characterLevel >= 11 ? 3 : characterLevel >= 5 ? 2 : 1);

/**
 * The dice of a spell's damage or healing: with a higher slot (`above`: how
 * many levels above its own), as a cantrip at a character level, and with the
 * caster's modifier in ("1d8+num").
 */
export function diceAt(hit: Hit, opts: { above?: number; characterLevel?: number; num?: number } = {}): { dice: string; times: number } {
  const steps = Math.floor(Math.max(0, opts.above ?? 0) / (hit.every ?? 1));
  let terms = termsOf(hit.dice, opts.num ?? 0);
  // Eldritch Blast has more beams instead of more dice
  const grow = hit.cantrip ? cantripDice(opts.characterLevel ?? 1) : 1;
  const beams = hit.times !== undefined ? grow : 1;
  if (beams === 1) terms = terms.map((t) => (t.size === 1 ? t : { ...t, count: t.count * grow }));
  if (hit.up) terms = [...terms, ...termsOf(hit.up, 0).map((t) => ({ ...t, count: t.count * steps }))];
  return { dice: sum(terms), times: (hit.times ?? 1) * beams + (hit.timesUp ?? 0) * steps };
}
