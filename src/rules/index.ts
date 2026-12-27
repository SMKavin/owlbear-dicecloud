/** The effects library, whole: finding an entry by any of its names, and searching it. */
import { CONDITION_DEFS, SITUATION_DEFS } from "./conditions";
import { FEATURE_DEFS } from "./features";
import { FEATURES_MORE } from "./features-more";
import { ITEM_DEFS } from "./items";
import { ITEMS_MORE } from "./items-more";
import { MONSTER_DEFS } from "./monsters";
import { SPELLS_A } from "./spells-a";
import { SPELLS_H } from "./spells-h";
import { SPELLS_MORE } from "./spells-more";
import { againOf, condsOf, endsOf, linesOf, paramsOf } from "./read";
import type { Active, Again, EffectDef, EffectKind, Ending } from "./types";

export * from "./types";
export * from "./read";

export const SPELL_DEFS: readonly EffectDef[] = [...SPELLS_A, ...SPELLS_H, ...SPELLS_MORE];
export const LIBRARY: readonly EffectDef[] = [...CONDITION_DEFS, ...SITUATION_DEFS, ...SPELL_DEFS, ...FEATURE_DEFS, ...FEATURES_MORE, ...MONSTER_DEFS, ...ITEM_DEFS, ...ITEMS_MORE];

/** One key for a name, however it's written: "Hunter’s Mark", "hunters mark". */
export function keyOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/[’'ʼ`]/g, "")
    .replace(/[^a-z0-9+−-]+/g, " ")
    .replace(/(^|\s)-+(?=\s|$)/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(?<=[a-z])-(?=[a-z])/g, " ");
}

export interface Found {
  def: EffectDef;
  /** The choice the name itself makes: "Bull's Strength" is Enhance Ability. */
  pick?: string;
}

const NAMES = new Map<string, Found>();
/** Entries' own names first: another's alias never takes one. */
for (const def of LIBRARY) if (!NAMES.has(keyOf(def.name))) NAMES.set(keyOf(def.name), { def });
for (const def of LIBRARY) {
  if (!def.pickIsName) continue;
  for (const pick of def.picks ?? []) if (!NAMES.has(keyOf(pick))) NAMES.set(keyOf(pick), { def, pick });
}
for (const def of LIBRARY) for (const other of def.also ?? []) if (!NAMES.has(keyOf(other))) NAMES.set(keyOf(other), { def, pick: pickOf(def, other) });
for (const def of LIBRARY) {
  const marks = Array.isArray(def.marks) ? def.marks : [];
  for (const mark of marks) if (!NAMES.has(keyOf(mark))) NAMES.set(keyOf(mark), { def });
}

/** The choice of an entry a name stands for: "Enlarged" is Enlarge/Reduce's Enlarge. */
function pickOf(def: EffectDef, name: string): string | undefined {
  if (!def.picks) return undefined;
  const key = keyOf(name);
  return def.picks.find((p) => keyOf(p) === key) ?? (def.pickIsName ? def.picks.find((p) => key.startsWith(keyOf(p).slice(0, -1))) : undefined);
}

const cache = new Map<string, Found | undefined>();

/**
 * The entry a name stands for: its own, another name for it ("Blessed"), a
 * choice that's a name by itself ("Bull's Strength"), or one with its choice
 * behind it ("Hex (Strength)", "Exhaustion 3").
 */
export function findDef(name: string | undefined): Found | undefined {
  if (!name) return undefined;
  if (cache.has(name)) return cache.get(name);
  const found = lookUp(name);
  if (cache.size > 2000) cache.clear();
  cache.set(name, found);
  return found;
}

function lookUp(name: string): Found | undefined {
  const whole = NAMES.get(keyOf(name));
  if (whole) return whole;
  const split = /^(.+?)\s*(?:\(([^()]+)\)|:\s*(.+)|\s(\d+))$/.exec(name.trim());
  if (!split) return undefined;
  const found = NAMES.get(keyOf(split[1]));
  if (!found) return undefined;
  const said = split[2] ?? split[3] ?? split[4];
  const key = keyOf(said);
  const pick = found.def.picks?.find((p) => keyOf(p) === key);
  if (pick) return { def: found.def, pick };
  // "Goblin 3" isn't an entry with a 3: a number has to be one of its choices
  return split[4] ? undefined : found;
}

/** Whether two names stand for the same thing ("Acid Arrow" and "Melf's Acid Arrow"). */
export function sameEffect(a: string, b: string): boolean {
  if (a === b || keyOf(a) === keyOf(b)) return true;
  const x = findDef(a)?.def;
  return !!x && x === findDef(b)?.def;
}

/** The entry an action or a spell of a sheet stands for: "Channel Divinity: Sacred Weapon" is Sacred Weapon. */
export function entryFor(name: string): Found | undefined {
  return findDef(name) ?? findDef(name.replace(/^(channel divinity|maneuvers?|battle master|cunning action|ki|action|bonus action|reaction)\s*[:\-–]\s*/i, ""));
}

/** What it's called with its choice made: "Bull's Strength", "Hex (Strength)", "Exhaustion 3". */
export function titleOf(name: string, pick?: string): string {
  const found = findDef(name);
  const chosen = pick || found?.pick;
  if (!chosen) return found?.def.name && keyOf(found.def.name) === keyOf(name) ? found.def.name : name;
  const def = found?.def;
  if (!def) return `${name} (${chosen})`;
  if (def.pickIsName) return chosen;
  if (def.kind === "condition") return `${def.name} ${chosen}`;
  // A feature's bonus is in what it does already
  if (def.kind === "feature" && /^[+−]?\d+$/.test(chosen)) return def.name;
  return `${def.name} (${chosen})`;
}

/** Entries that only follow from another, and which: "Burning from a smite" is Searing Smite's. */
const PARENTS = new Map<EffectDef, EffectDef>();
for (const def of LIBRARY) {
  const next = def.then && NAMES.get(keyOf(def.then))?.def;
  if (next && next.kind === def.kind) PARENTS.set(next, def);
}

/** The entry this one only follows from, if it does. */
export const parentOf = (def: EffectDef | undefined): EffectDef | undefined => def && PARENTS.get(def);

/** What whoever it's from concentrates on while it lasts: Searing Smite, for its burning. */
export function heldBy(name: string): string {
  const def = findDef(name)?.def;
  return (def?.conc && parentOf(def)?.name) || def?.name || name;
}

/** Whether an effect ends with this: an attack, a spell, being hurt. */
export function endsWith(e: Pick<Active, "name" | "pick" | "level" | "num">, what: Ending): boolean {
  const found = findDef(e.name);
  return !!found && endsOf(found.def, paramsOf(found.def, { ...e, pick: e.pick ?? found.pick })).includes(what);
}

/** The save or check that ends one on somebody: the one it was given, or the library's. */
export function againFor(e: Pick<Active, "name" | "pick" | "level" | "num" | "again">): Again | undefined {
  if (e.again) return e.again;
  const found = findDef(e.name);
  return found && againOf(found.def, paramsOf(found.def, { ...e, pick: e.pick ?? found.pick }));
}

/** After a smite the target burns for as long as its caster concentrates: using it up doesn't end that. */
export function leavesMore(name: string): boolean {
  const def = findDef(name)?.def;
  return !!def?.then && !!findDef(def.then)?.def.conc;
}

export type Section = "all" | "condition" | "situation" | "spell" | "feature" | "item";

export interface SearchHit {
  def: EffectDef;
  pick?: string;
  title: string;
  /** Nothing is spelled that way: this one is close to it. */
  near?: boolean;
}

const kindOrder: Record<EffectKind, number> = { condition: 0, situation: 1, spell: 2, feature: 3, item: 4 };

/** Spells' entries that only follow from another ("Burning from a smite"): found by name, not listed. */
const FOLLOW_UPS = new Set(LIBRARY.flatMap((d) => [d.then, d.after]).filter((n) => n && NAMES.get(keyOf(n))?.def.kind === "spell"));

/** What an entry gives and does with one of its choices, in words to look for. */
interface Said {
  pick?: string;
  conds: readonly string[];
  /** Whose it is, its names and that choice. */
  who: string;
  does: string;
}

/** For every entry: made when somebody first searches. */
let said: Map<EffectDef, readonly Said[]> | undefined;
function saidOf(def: EffectDef): readonly Said[] {
  said ??= new Map(
    LIBRARY.map((d) => [
      d,
      (d.picks ?? [undefined]).map((pick) => {
        const p = paramsOf(d, { pick });
        return { pick, conds: condsOf(d, p), who: ` ${keyOf([d.name, ...(d.also ?? []), d.from, pick && d.pickName, pick].filter(Boolean).join(" "))}`, does: ` ${keyOf(linesOf(d, p).join(" "))}` };
      }),
    ]),
  );
  return said.get(def)!;
}

/** How many letters are wrong, missing, too many or swapped, up to `most`. */
function mistakes(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > most) return most + 1;
    before = last;
    last = row;
  }
  return last[b.length];
}

/** Entries whose names are nearly what's typed: "guidence", "holdperson". */
function nearly(q: string, section: Section): SearchHit[] {
  const typed = q.replace(/ /g, "");
  if (typed.length < 4) return [];
  const most = typed.length < 8 ? 1 : typed.length < 12 ? 2 : 3;
  const out: { hit: SearchHit; off: number }[] = [];
  for (const def of LIBRARY) {
    if (section !== "all" && def.kind !== section) continue;
    if (FOLLOW_UPS.has(def.name)) continue;
    let best: { hit: SearchHit; off: number } | undefined;
    const names: { name: string; pick?: string }[] = [{ name: def.name }, ...(def.also ?? []).map((name) => ({ name })), ...(def.pickIsName ? (def.picks ?? []).map((pick) => ({ name: pick, pick })) : [])];
    for (const { name, pick } of names) {
      const words = keyOf(name).split(" ");
      // From any word on: "maek" is close to Hunter's Mark
      for (let i = 0; i < words.length; i++) {
        const from = words.slice(i).join("");
        for (const length of new Set([from.length, typed.length, typed.length - 1, typed.length + 1])) {
          if (length > from.length) continue;
          // (Only the start of it typed so far is a little worse than all of it)
          const off = mistakes(typed, from.slice(0, length), most) + (length < from.length ? 0.3 : 0) + (i ? 0.2 : 0);
          if (off <= most + 0.5 && (!best || off < best.off)) best = { hit: { def, pick, title: pick ?? def.name, near: true }, off };
        }
      }
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => a.off - b.off || a.hit.title.localeCompare(b.hit.title)).slice(0, 8).map((x) => x.hit);
}

/**
 * Entries that match what's typed, best first: the name, then the start of
 * it, then a word in it, then with one of its choices ("hex wis"), then its
 * other names, then the condition it gives, whose it is, and last what it
 * does ("resist fire", with the choice that does). If nothing does, those
 * spelled nearly like it.
 */
export function searchLibrary(query: string, section: Section = "all"): SearchHit[] {
  const q = keyOf(query);
  const out: { hit: SearchHit; score: number }[] = [];
  const words = q.split(" ");
  const has = (text: string, list = words) => list.every((w) => text.includes(` ${w}`));
  // "Resistance" also finds "resists fire damage"
  const stems = words.map((w) => (w.length > 6 ? w.replace(/(ances?|ing|ed|s)$/, "") : w));
  const score = (name: string): number => {
    const k = keyOf(name);
    if (k === q) return 0;
    if (k.startsWith(q)) return 1;
    if (k.split(" ").some((w) => w.startsWith(q))) return 2;
    if (words.length > 1 && has(` ${k}`)) return 2;
    return k.includes(q) && q.length > 2 ? 3 : 9;
  };
  // "Exhaustion 3", "Hex (Strength)": with its choice
  const whole = q ? findDef(query) : undefined;
  if (whole?.pick && !whole.def.pickIsName && (section === "all" || whole.def.kind === section)) out.push({ hit: { ...whole, title: titleOf(whole.def.name, whole.pick) }, score: -1 });
  for (const def of LIBRARY) {
    if (section !== "all" && def.kind !== section) continue;
    if (!q) {
      if (!FOLLOW_UPS.has(def.name)) out.push({ hit: { def, title: def.name }, score: 0 });
      continue;
    }
    const own = score(def.name);
    const byPick = def.pickIsName ? (def.picks ?? []).map((p) => ({ p, s: score(p) })).filter((x) => x.s < 4) : [];
    for (const { p, s } of byPick) if (own > 1 || s < own) out.push({ hit: { def, pick: p, title: p }, score: s + 0.1 });
    if (own < 4) {
      out.push({ hit: { def, title: def.name }, score: own });
      continue;
    }
    if (byPick.length) continue;
    const add = (score: number, pick?: string) => out.push({ hit: { def, pick, title: pick ? titleOf(def.name, pick) : def.name }, score });
    /** With the choice that has it, if not all of them do. */
    const some = (test: (s: Said) => boolean, score: number): boolean => {
      const those = saidOf(def).filter(test);
      const pick = those.length < saidOf(def).length ? those[0]?.pick : undefined;
      if (those.length && !(whole?.pick && whole.def === def && whole.pick === pick)) add(score, pick);
      return those.length > 0;
    };
    const other = Math.min(9, ...(def.also ?? []).map(score));
    if (other < 4) add(other + 1.5);
    else if (q.length < 3 || FOLLOW_UPS.has(def.name)) continue;
    else if (words.length > 1 && some((s) => has(s.who), 2.5 + 0.1 * keyOf(def.name).split(" ").filter((n) => !words.some((w) => n.startsWith(w))).length)) continue;
    else if (some((s) => s.conds.some((c) => score(c) < 2), 5)) continue;
    else if (def.from && score(def.from) < 4) add(6);
    else if (!def.pickIsName && some((s) => !!s.pick && score(s.pick) < 2, 7)) continue;
    else some((s) => has(s.does, stems), 8);
  }
  if (!out.length) return nearly(q, section);
  return out.sort((a, b) => a.score - b.score || kindOrder[a.hit.def.kind] - kindOrder[b.hit.def.kind] || a.hit.title.localeCompare(b.hit.title)).map((x) => x.hit);
}
