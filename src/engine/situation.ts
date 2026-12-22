/**
 * What's going on with someone (Bless, Haste, Poisoned, Prone) and what
 * that does to their rolls, damage, Armor Class, speed and hit points. It
 * comes from the turn order's effects, the conditions on their token and the
 * effects their sheet keeps; what each thing does is in the library (rules/).
 *
 * What's always true is counted in: Bless adds its 1d4, Poisoned gives
 * disadvantage. What the player decides on (Guidance, Bardic Inspiration)
 * is offered after the roll. What depends on things nobody told the sheet is
 * said beside the roll.
 *
 * The rules for several at once: the same thing twice counts once, the
 * stronger one; different ones add up; advantage and disadvantage cancel out,
 * however many of each; resistance halves damage once.
 */
import type { Advantage } from "./rollCard";
import {
  type Ability,
  type Active,
  type AttackKind,
  type Cannot,
  type EffectDef,
  type Fx,
  type Params,
  type RollMod,
  type TurnMod,
  condsOf,
  findDef,
  againLine,
  fxLines,
  fxOf,
  keyOf,
  linesOf,
  mineOf,
  paramsOf,
  sameAs,
  stronger,
  titleOf,
} from "../rules";
import { list } from "../rules/build";

/** One thing on someone: a name in any spelling (a condition on a token), or a library entry with what it was told. */
export type On = string | Active;

/** Everything on someone now, repeats included. */
export type Situation = readonly On[];

export type D20Kind = "attack" | "check" | "save";

/** A die added to a d20 roll (Bless), or taken off it (Bane). */
export interface ExtraDie {
  name: string;
  size: number;
  sign: 1 | -1;
}

// ---------------------------------------------------------------------------
// What's on them, sorted out
// ---------------------------------------------------------------------------

/** One thing at work. */
export interface Thing {
  /** The same for things that don't add up. */
  key: string;
  title: string;
  def?: EffectDef;
  p: Params;
  fx: Fx;
  /** The effect it's from, to end it. */
  id?: string;
  /** What it does for the one it's from, while it's on someone else. */
  mine?: boolean;
  /** Came with another: Paralyzed with Hold Person. */
  from?: string;
}

const NO_PARAMS: Params = { pick: "", level: 1, num: 0 };

/** What an entry of a situation is called: "Bull's Strength", "Hex (Wisdom)". */
export function titleOn(on: On): string {
  return typeof on === "string" ? titleOf(on) : titleOf(on.name, on.pick);
}

function thingOf(on: On): Thing | undefined {
  const name = typeof on === "string" ? on : on.name;
  const told: Active = typeof on === "string" ? { name } : on;
  const found = findDef(name);
  if (!found) return told.own ? { key: keyOf(name), title: name, p: NO_PARAMS, fx: told.own, id: told.id } : undefined;
  const { def } = found;
  const p = paramsOf(def, { ...told, pick: told.pick || found.pick });
  const title = titleOf(def.name, p.pick);
  if (told.mine) {
    const fx = mineOf(def, p);
    return fx && { key: `${sameAs(def, p)}>${told.onto ?? ""}`, title: told.onto ? `${title} on ${told.onto}` : title, def, p, fx, id: told.id, mine: true };
  }
  return { key: sameAs(def, p), title, def, p, fx: told.own ?? fxOf(def, p), id: told.id };
}

const known = new WeakMap<Situation, readonly Thing[]>();

/**
 * The things at work, each once: two Blesses still add one die. The sheet's
 * own effects bring the conditions they give; conditions someone can't have
 * now don't count (Heroes' Feast and Frightened).
 */
export function thingsOn(s: Situation | undefined): readonly Thing[] {
  if (!s?.length) return [];
  const had = known.get(s);
  if (had) return had;
  const things = new Map<string, Thing>();
  const add = (t: Thing | undefined) => {
    if (!t) return;
    const other = things.get(t.key);
    if (!other || better(t, other)) things.set(t.key, t);
  };
  for (const on of s) {
    const t = thingOf(on);
    add(t);
    if (typeof on === "string" || on.mine) continue;
    for (const c of on.conds ?? (t?.def ? condsOf(t.def, t.p) : [])) {
      const cond = thingOf(c);
      if (cond && cond.key !== t?.key) add({ ...cond, id: on.id, from: t?.title ?? on.name });
    }
  }
  let out = [...things.values()];
  const cant = new Set(out.flatMap((t) => t.fx.cantBe ?? []));
  if (cant.size) out = out.filter((t) => !(t.def?.kind === "condition" && cant.has(t.def.name.toLowerCase())));
  // Nobody dodges while they're stunned or held
  if (out.some((t) => t.def?.needsFeet) && out.some((t) => t.fx.cant?.includes("act") || t.fx.speed === 0)) out = out.filter((t) => !t.def?.needsFeet);
  known.set(s, out);
  return out;
}

/** Of two of the same, whether this is the one that counts. */
function better(a: Thing, b: Thing): boolean {
  if (a.def && b.def && a.def !== b.def) {
    // The better cover; a bear totem's rage before a plain one; of two totems' always the same one
    const ac = (a.fx.ac ?? 0) - (b.fx.ac ?? 0);
    if (ac || !a.def.as !== !b.def.as) return ac ? ac > 0 : !!a.def.as;
    return a.def.name < b.def.name;
  }
  if (stronger(a.p, b.p)) return true;
  return !!b.from && !a.from && !stronger(b.p, a.p);
}

/** Conditions on them that don't count, and why: "Frightened": "Heroes' Feast". */
export function suppressed(s: Situation | undefined): { title: string; by: string }[] {
  const all = (s ?? []).map(thingOf).filter((t): t is Thing => !!t);
  return all.flatMap((t) => {
    if (t.def?.kind !== "condition") return [];
    const by = all.find((x) => x.fx.cantBe?.includes(t.def!.name.toLowerCase()));
    return by ? [{ title: t.title, by: by.title }] : [];
  });
}

/** One key for each thing, however it's written: for lists of what not to count. */
export function situationKey(on: On): string {
  const name = typeof on === "string" ? on : on.name;
  const found = findDef(name);
  if (!found) return keyOf(name);
  const pick = (typeof on === "string" ? undefined : on.pick) || found.pick;
  return keyOf(sameAs(found.def, paramsOf(found.def, { pick })));
}

/**
 * What's left when the ones a sheet already counts are taken out: DiceCloud's
 * own Haste on the character has its +2 AC in the numbers, so the fight's
 * Haste mustn't add another.
 */
export function withoutThose<T extends On>(on: readonly T[], counted: readonly string[]): T[] {
  if (!counted.length) return [...on];
  const skip = new Set(counted.flatMap((n) => [keyOf(n), situationKey(n)]));
  return on.filter((x) => {
    const found = findDef(typeof x === "string" ? x : x.name);
    // Hex (Wisdom) is there as Hex
    return !skip.has(situationKey(x)) && !(found && skip.has(keyOf(found.def.name)));
  });
}

/** Each thing once, keeping the first spelling. */
export function uniqueSituation<T extends On>(on: readonly T[]): T[] {
  const seen = new Set<string>();
  return on.filter((n) => {
    const k = situationKey(n);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** What something does to whoever it's on, a line for each thing; empty if it isn't known here. */
export function situationLines(on: On, dc?: number): string[] {
  const t = thingOf(on);
  if (!t) return [];
  const given = typeof on === "string" || t.mine ? undefined : againLine(on.again, dc);
  const lines = !t.def || t.mine || (typeof on !== "string" && on.own) ? fxLines(t.fx) : linesOf(t.def, t.p, dc);
  return given ? [...lines, given] : lines;
}

/** The same as a sentence, for a tooltip. */
export function situationText(on: On): string | undefined {
  const lines = situationLines(on);
  return lines.length ? lines.map((l) => (/[.!?]$/.test(l) ? l : `${l}.`)).join(" ") : undefined;
}

const counts = (m: RollMod) => !m.offer && (m.adv !== undefined || m.die !== undefined || m.bonus !== undefined || !!m.fail || m.least !== undefined);

/** Whether it changes numbers here (rolls, damage, AC, speed, hit points), rather than only being said. */
export function changesNumbers(on: On): boolean {
  const t = thingOf(on);
  if (!t) return false;
  const { fx } = t;
  const conds = typeof on === "string" || !t.def ? [] : (on.conds ?? condsOf(t.def, t.p));
  return (
    [fx.ac, fx.acFrom, fx.acLeast, fx.speed, fx.feet, fx.speedMost, fx.fly, fx.swim, fx.climb, fx.burrow, fx.maxHp, fx.maxHpTimes, fx.scoreLeast, fx.scoreTo, fx.scoreAdd].some((x) => x !== undefined) ||
    !!(fx.resist?.length || fx.immune?.length || fx.weak?.length) ||
    [fx.attack, fx.check, fx.save].some((m) => list(m).some(counts)) ||
    list(fx.damage).some((d) => !d.offer) ||
    conds.some((c) => c !== (t.def?.name.toLowerCase() ?? "") && changesNumbers(c))
  );
}

/** Whether there's something in it for a roll: counted, offered or said. */
export function helpsRolls(on: On): boolean {
  const t = thingOf(on);
  return !!t && [t.fx.attack, t.fx.check, t.fx.save, t.fx.damage].some((m) => list(m as object[]).length > 0);
}

// ---------------------------------------------------------------------------
// d20 rolls
// ---------------------------------------------------------------------------

/** What a d20 roll is, for what counts for it. */
export interface D20What {
  kind: D20Kind;
  /** The full name ("dexterity"), or "death" for a death save. */
  ability?: string;
  /** Skills: "stealth"; "initiative" for an initiative roll. */
  skill?: string;
  /** Attacks: what kind ("weapon", "melee", "strength"). */
  attack?: readonly AttackKind[];
  /** The ability scores on the sheet, for what changes them (a belt of giant strength). */
  scores?: Partial<Record<Ability, number>>;
}

/** Something the player can add after the roll. */
export interface Offer {
  /** "Bardic Inspiration (d8)" */
  title: string;
  /** The effect, to end it once it's used. */
  id?: string;
  /** Good for one roll. */
  once?: boolean;
  /** Roll another d20 and keep the better (or the worse). */
  adv?: 1 | -1;
  /** "1d8", "-1d4", "10" */
  dice?: string;
  /** Damage to add: what kind. */
  damage?: string;
  /** "against the hexed target" */
  when?: string;
  /** What it leaves on the target: "Burning from a smite". */
  then?: string;
}

export interface D20Mods {
  /** Names of what gives advantage and what gives disadvantage. */
  gives: string[];
  takes: string[];
  dice: ExtraDie[];
  bonus: { name: string; value: number }[];
  /** Names of what makes it fail. */
  fails: string[];
  /** A d20 that shows less counts as this. */
  least?: { name: string; value: number };
  says: { name: string; text: string }[];
  offers: Offer[];
  /** Effects this roll uses up. */
  uses: { id: string; title: string }[];
}

export function noMods(): D20Mods {
  return { gives: [], takes: [], dice: [], bonus: [], fails: [], says: [], offers: [], uses: [] };
}

const isAttack = (by: readonly AttackKind[] | undefined, kinds: readonly AttackKind[] | undefined) => !by?.length || (!!kinds && by.every((k) => kinds.includes(k)));

/** Whether a modifier is for this roll. */
function applies(m: RollMod, roll: D20What): boolean {
  if (roll.kind === "attack") return isAttack(m.by, roll.attack);
  return !m.of?.length || m.of.some((x) => x === roll.ability || x === roll.skill);
}

/** The ability an attack or a check is made with. */
function abilityIn(roll: D20What): Ability | undefined {
  const ABILITY = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"] as const;
  if (roll.kind === "attack") return ABILITY.find((a) => roll.attack?.includes(a));
  return ABILITY.find((a) => a === roll.ability);
}

const modifier = (score: number) => Math.floor((score - 10) / 2);
const signedDice = (dice: string) => (dice.startsWith("-") ? `−${dice.slice(1)}` : `+${dice}`);

/** What a situation does to one d20 roll. */
export function d20Mods(s: Situation | undefined, roll: D20What): D20Mods {
  const out = noMods();
  const things = thingsOn(s);
  for (const t of things) {
    for (const m of list(t.fx[roll.kind])) {
      if (!applies(m, roll)) continue;
      const use = m.once && t.id ? { id: t.id, title: t.title } : undefined;
      if (m.offer) {
        const dice = m.die ? `${m.die < 0 ? "-" : ""}${m.dice ?? 1}d${Math.abs(m.die)}` : m.bonus !== undefined ? String(m.bonus) : undefined;
        out.offers.push({ title: t.title, id: t.id, once: m.once, adv: m.adv, dice, when: m.say });
        continue;
      }
      if (m.adv === 1) out.gives.push(t.title);
      if (m.adv === -1) out.takes.push(t.title);
      if (m.die) for (let i = 0; i < (m.dice ?? 1); i++) out.dice.push({ name: t.title, size: Math.abs(m.die), sign: m.die < 0 ? -1 : 1 });
      if (m.bonus) out.bonus.push({ name: t.title, value: m.bonus });
      if (m.fail) out.fails.push(t.title);
      if (m.least !== undefined && m.least > (out.least?.value ?? 0)) out.least = { name: t.title, value: m.least };
      if (m.say) out.says.push({ name: t.title, text: m.say });
      if (use) out.uses.push(use);
    }
    if (roll.kind === "attack" && t.fx.cant?.some((c) => c === "act" || c === "attack")) out.says.push({ name: t.title, text: "can't attack" });
  }
  // A belt of giant strength: what the higher score adds
  const ability = abilityIn(roll);
  const own = ability && roll.scores?.[ability];
  if (ability && own !== undefined) {
    const now = scoreWith(s, ability, own);
    const more = modifier(now.value) - modifier(own);
    if (more) out.bonus.push({ name: now.name, value: more });
  }
  return out;
}

/** Advantage and disadvantage together, however many of each: they cancel out. */
export function combineAdvantage(own: Advantage, mods: Pick<D20Mods, "gives" | "takes">): Advantage {
  const adv = own === 1 || mods.gives.length > 0;
  const dis = own === -1 || mods.takes.length > 0;
  return adv === dis ? 0 : adv ? 1 : -1;
}

const names = (all: string[]) => (all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`);

/** The same mods under another name for some of them (an effect only the GM knows of). */
export function renameMods(mods: D20Mods, rename: (name: string) => string): D20Mods {
  const named = <T extends { name: string }>(all: T[]) => all.map((x) => ({ ...x, name: rename(x.name) }));
  return {
    ...mods,
    gives: mods.gives.map(rename),
    takes: mods.takes.map(rename),
    fails: mods.fails.map(rename),
    dice: named(mods.dice),
    bonus: named(mods.bonus),
    says: named(mods.says),
    least: mods.least && { ...mods.least, name: rename(mods.least.name) },
  };
}

/** The sentence for a roll that fails outright. */
export function failNote(mods: Pick<D20Mods, "fails">, kind: D20Kind): string | undefined {
  return mods.fails.length ? `${names(mods.fails)}: this ${kind} fails, whatever the dice say.` : undefined;
}

/**
 * What the situation did to a roll, for its card: "Bless: +1d4. Poisoned:
 * disadvantage." `own` is the sheet's own advantage, `used` what was rolled,
 * `natural` what the d20 showed.
 */
export function describeMods(mods: D20Mods, own: Advantage, used: Advantage, natural?: number): string | undefined {
  const parts: string[] = [];
  for (const d of mods.dice) parts.push(`${d.name}: ${d.sign < 0 ? "−" : "+"}1d${d.size}`);
  for (const b of mods.bonus) parts.push(`${b.name}: ${b.value < 0 ? "−" : "+"}${Math.abs(b.value)}`);
  if (mods.least && natural !== undefined && natural < mods.least.value) parts.push(`${mods.least.name}: the ${natural} counts as ${mods.least.value}`);
  const due = combineAdvantage(own, mods);
  const { gives, takes } = mods;
  if (gives.length || takes.length) {
    if (used !== due) {
      // The player picked something else for this roll
      const would = [gives.length ? `${names(gives)}: advantage` : "", takes.length ? `${names(takes)}: disadvantage` : ""].filter(Boolean).join(", ");
      parts.push(`${used === 1 ? "Advantage" : "Disadvantage"} as chosen (${would})`);
    } else {
      // The sheet's own, when the fight is against it
      if (due === 0 && own === 1 && !gives.length) parts.push("The sheet: advantage");
      if (due === 0 && own === -1 && !takes.length) parts.push("The sheet: disadvantage");
      if (gives.length) parts.push(`${names(gives)}: advantage`);
      if (takes.length) parts.push(`${names(takes)}: disadvantage`);
      if (due === 0) parts.push("They cancel out");
    }
  }
  const text = parts.map((p) => `${p}.`).join(" ");
  const said = mods.says.map((x) => `${x.name}: ${x.text}.`).join(" ");
  return [text, said].filter(Boolean).join(" ") || undefined;
}

// ---------------------------------------------------------------------------
// Damage they deal
// ---------------------------------------------------------------------------

/** Damage that comes with a hit. */
export interface ExtraDamage {
  title: string;
  /** "1d4", "-1d4"; a critical hit doubles them. */
  dice?: string;
  bonus?: number;
  /** Without one it's the attack's own. */
  type?: string;
}

export interface DamageMods {
  extra: ExtraDamage[];
  /** What halves the attack's damage. */
  half: string[];
  offers: Offer[];
  uses: { id: string; title: string }[];
}

/** What a situation adds to the damage of an attack of this kind that hits. */
export function damageMods(s: Situation | undefined, attack: readonly AttackKind[] | undefined, scores?: D20What["scores"]): DamageMods {
  const out: DamageMods = { extra: [], half: [], offers: [], uses: [] };
  for (const t of thingsOn(s)) {
    for (const d of list(t.fx.damage)) {
      if (!isAttack(d.by ?? ["weapon"], attack)) continue;
      if (d.half) {
        out.half.push(t.title);
        continue;
      }
      if (d.offer) {
        const dice = [d.dice, d.bonus ? String(d.bonus) : ""].filter(Boolean).join(" + ");
        out.offers.push({ title: t.title, id: t.id, once: d.once, dice, damage: d.type ?? "", when: d.when, then: t.def?.then });
        continue;
      }
      out.extra.push({ title: t.title, dice: d.dice, bonus: d.bonus, type: d.type });
      if (d.once && t.id) out.uses.push({ id: t.id, title: t.title });
    }
  }
  const ability = abilityIn({ kind: "attack", attack });
  const own = ability && attack?.includes("weapon") ? scores?.[ability] : undefined;
  if (ability && own !== undefined) {
    const now = scoreWith(s, ability, own);
    const more = modifier(now.value) - modifier(own);
    if (more) out.extra.push({ title: now.name, bonus: more });
  }
  return out;
}

/** "+1d4 radiant", for a button or a badge. */
export function extraText(d: Pick<ExtraDamage, "dice" | "bonus" | "type">): string {
  return [d.dice ? signedDice(d.dice) : "", d.bonus ? `${d.bonus < 0 ? "−" : "+"}${Math.abs(d.bonus)}` : "", d.type ?? ""].filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Numbers on the sheet
// ---------------------------------------------------------------------------

export interface Adjusted {
  value: number;
  /** "Haste +2", "Shield of Faith +2" */
  because: string[];
}

const plus = (n: number) => (n < 0 ? `−${Math.abs(n)}` : `+${n}`);

/** How an Armor Class is made up, as far as it's known. */
export interface AcParts {
  dex?: number;
  /** What it starts from: 10 + Dexterity, or the armor; the rest of it is a shield and other bonuses. */
  base?: number;
  /** It wears armor, so Mage Armor does nothing. */
  armored?: boolean;
}

/** Armor Class with everything on them counted in. */
export function acWith(s: Situation | undefined, own: number, parts: AcParts | number = {}): Adjusted {
  const { dex: dexOwn, base = own, armored } = typeof parts === "number" ? { dex: parts } : parts;
  const things = thingsOn(s);
  // More Dexterity (an ability score raised): only without armor is it all in the AC
  let value = own;
  const because: string[] = [];
  const dex = dexOwn;
  for (const t of things) {
    if (t.fx.acFrom === undefined || dex === undefined || armored) continue;
    const from = t.fx.acFrom + dex + (own - base);
    if (from <= value) continue;
    because.push(`${t.title}: ${t.fx.acFrom} ${dex < 0 ? "−" : "+"} ${Math.abs(dex)}`);
    value = from;
  }
  for (const t of things) {
    if (!t.fx.ac) continue;
    value += t.fx.ac;
    because.push(`${t.title} ${plus(t.fx.ac)}`);
  }
  for (const t of things) {
    if (t.fx.acLeast === undefined || t.fx.acLeast <= value) continue;
    value = t.fx.acLeast;
    because.push(`${t.title}: at least ${t.fx.acLeast}`);
  }
  return { value, because };
}

/** What slows someone down that Freedom of Movement keeps off them. */
const isMagicOrTerrain = (t: Thing) => t.def?.kind === "spell" || t.def?.name === "Difficult terrain" || t.def?.name === "Underwater";

/** Speed with everything on them counted in. */
export function speedWith(s: Situation | undefined, own: number): Adjusted {
  const all = thingsOn(s);
  const free = all.find((t) => t.fx.free);
  const things = free ? all.filter((t) => !(isMagicOrTerrain(t) && ((t.fx.feet ?? 0) < 0 || (t.fx.speed ?? 1) < 1 || t.fx.speedMost !== undefined))) : all;
  const because: string[] = [];
  const held = things.filter((t) => t.fx.speed === 0);
  if (held.length) return { value: 0, because: held.map((t) => `${t.title}: ${t.fx.fly || t.fx.swim || t.fx.climb || t.fx.burrow ? "can't walk" : "can't move"}`) };
  let value = own;
  for (const t of things) {
    if (!t.fx.feet) continue;
    value += t.fx.feet;
    because.push(`${t.title} ${plus(t.fx.feet)}`);
  }
  for (const t of things) {
    if (t.fx.speed === undefined) continue;
    value *= t.fx.speed;
    because.push(`${t.title}: ${t.fx.speed === 2 ? "doubled" : t.fx.speed === 0.5 ? "halved" : `×${t.fx.speed}`}`);
  }
  value = Math.max(0, Math.floor(value));
  for (const t of things) {
    if (t.fx.speedMost === undefined || t.fx.speedMost >= value) continue;
    value = t.fx.speedMost;
    because.push(`${t.title}: ${t.fx.speedMost} at most`);
  }
  return { value, because };
}

export type Way = "fly" | "swim" | "climb" | "burrow";

/** Other ways to move that something gives them: "Flies 60 feet" from Fly. */
export function waysToMove(s: Situation | undefined, walk: number): { way: Way; feet: number; title: string }[] {
  const things = thingsOn(s);
  // Restrained or grappled, nothing helps; a cloud that can't walk still drifts
  if (things.some((t) => t.fx.speed === 0 && !t.fx.fly && !t.fx.swim && !t.fx.climb && !t.fx.burrow)) return [];
  const best = new Map<Way, { way: Way; feet: number; title: string }>();
  const walking = speedWith(things.length ? s : undefined, walk).value;
  for (const t of things) {
    for (const way of ["fly", "swim", "climb", "burrow"] as const) {
      const v = t.fx[way];
      if (v === undefined) continue;
      const feet = v === "speed" ? walking : speedWith(
        (s ?? []).filter((x) => titleOn(x) !== t.title),
        v,
      ).value;
      if (feet > (best.get(way)?.feet ?? 0)) best.set(way, { way, feet, title: t.title });
    }
  }
  return [...best.values()];
}

/** An ability score with everything on them counted in, and what changed it. */
export function scoreWith(s: Situation | undefined, ability: Ability, own: number): { value: number; name: string } {
  let value = own;
  let name = "";
  for (const t of thingsOn(s)) {
    const least = t.fx.scoreLeast?.[ability];
    if (least !== undefined && least > value) {
      value = least;
      name = t.title;
    }
  }
  for (const t of thingsOn(s)) {
    const more = t.fx.scoreAdd?.[ability];
    if (more) {
      value += more;
      name = name ? `${name} and ${t.title}` : t.title;
    }
  }
  for (const t of thingsOn(s)) {
    const to = t.fx.scoreTo?.[ability];
    if (to !== undefined) {
      value = to;
      name = t.title;
    }
  }
  return { value: Math.max(0, value), name };
}

/** Maximum hit points with everything on them counted in (Aid's 5 more, Harm's fewer, half at exhaustion 4). */
export function maxHpWith(s: Situation | undefined, own: number): Adjusted {
  let value = own;
  const because: string[] = [];
  for (const t of thingsOn(s)) {
    if (!t.fx.maxHp) continue;
    value += t.fx.maxHp;
    because.push(`${t.title} ${plus(t.fx.maxHp)}`);
  }
  for (const t of thingsOn(s)) {
    if (t.fx.maxHpTimes === undefined) continue;
    value = Math.floor(value * t.fx.maxHpTimes);
    because.push(`${t.title}: ${t.fx.maxHpTimes === 0.5 ? "halved" : `×${t.fx.maxHpTimes}`}`);
  }
  return { value: Math.max(0, value), because };
}

// ---------------------------------------------------------------------------
// Damage they take
// ---------------------------------------------------------------------------

/** What someone resists, is immune to and is vulnerable to, by themselves. */
export interface Defenses {
  resist?: readonly string[];
  immune?: readonly string[];
  weak?: readonly string[];
}

/** Whether a listed type covers this damage: "all", "all but psychic", "slashing*" (only nonmagical). */
export function covers(listed: string, type: string, magical: boolean): boolean {
  const plain = listed.endsWith("*");
  if (plain && magical) return false;
  const what = plain ? listed.slice(0, -1) : listed;
  if (what === "all") return true;
  if (what.startsWith("all but ")) return !!type && !what.slice(8).split(/, | and /).includes(type);
  return what === type;
}

export interface Taken {
  amount: number;
  reason?: "immune" | "resistant" | "vulnerable";
  /** "resistant: Rage" */
  because?: string;
}

/**
 * The damage someone takes after resistance, immunity and vulnerability:
 * their own and what's on them. Several resistances halve it once.
 */
export function damageTaken(amount: number, type: string | undefined, s: Situation | undefined, own: Defenses = {}, magical = false): Taken {
  amount = Math.max(0, Math.floor(amount));
  const t = (type ?? "").toLowerCase();
  const find = (which: "resist" | "immune" | "weak"): string | undefined => {
    if (own[which]?.some((x) => covers(x, t, magical))) return "";
    return thingsOn(s).find((x) => x.fx[which]?.some((y) => covers(y, t, magical)))?.title;
  };
  const say = (word: string, by: string) => (by ? `${word}: ${by}` : word);
  const immune = find("immune");
  if (immune !== undefined) return { amount: 0, reason: "immune", because: say("immune", immune) };
  const resist = find("resist");
  const weak = find("weak");
  const reasons: string[] = [];
  if (resist !== undefined) {
    amount = Math.floor(amount / 2);
    reasons.push(say("resistant", resist));
  }
  if (weak !== undefined) {
    amount *= 2;
    reasons.push(say("vulnerable", weak));
  }
  if (!reasons.length) return { amount };
  return { amount, reason: resist !== undefined ? "resistant" : "vulnerable", because: reasons.join(", ") };
}

/** Everything they resist, are immune or vulnerable to because of what's on them. */
export function defensesOn(s: Situation | undefined): { resist: { type: string; title: string }[]; immune: { type: string; title: string }[]; weak: { type: string; title: string }[] } {
  const all = (which: "resist" | "immune" | "weak") => thingsOn(s).flatMap((t) => (t.fx[which] ?? []).map((type) => ({ type, title: t.title })));
  return { resist: all("resist"), immune: all("immune"), weak: all("weak") };
}

// ---------------------------------------------------------------------------
// The rest
// ---------------------------------------------------------------------------

/** What keeps them from doing something: the names of it. */
export function cannot(s: Situation | undefined, what: Cannot): string[] {
  return thingsOn(s)
    .filter((t) => t.fx.cant?.includes(what))
    .map((t) => t.title);
}

/** What attackers should know: "advantage (Restrained)", "disadvantage from farther away (Prone)". */
export function attacksAgainst(s: Situation | undefined): { adv: 1 | -1; title: string; when?: string; once?: boolean; id?: string }[] {
  return thingsOn(s).flatMap((t) => list(t.fx.hitBy).map((h) => ({ adv: h.adv, title: t.title, when: h.when, once: h.once, id: t.id })));
}

/** What happens at the start or the end of each of their turns. */
export function turnsFrom(s: Situation | undefined, at: "start" | "end"): { thing: Thing; turn: TurnMod }[] {
  return thingsOn(s).flatMap((thing) =>
    list(thing.fx.turn)
      .filter((turn) => turn.at === at)
      .map((turn) => ({ thing, turn })),
  );
}

/** Senses something gives them: "darkvision 60 feet". */
export function sensesOn(s: Situation | undefined): { sense: string; title: string }[] {
  return thingsOn(s).flatMap((t) => (t.fx.senses ?? []).map((sense) => ({ sense, title: t.title })));
}
