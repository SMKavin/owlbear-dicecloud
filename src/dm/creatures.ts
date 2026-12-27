/**
 * The creatures a location key speaks of: "2x Goblin", "2 Goblins (one
 * asleep)" or, in its "Creatures:" part, just "Goblin". Finds them in the
 * monster library by their name, in the singular or the plural. Several
 * books have a goblin: the DM's own monsters come first, then the free
 * 2014 rules, then the others.
 */
import { plural } from "../engine/format";
import type { MonsterEntry } from "./library";
import { type KeyText, plainWords } from "./keyText";

export interface Creature {
  count: number;
  /** As the library writes it, or as the key does when it isn't there. */
  name: string;
  /** What the key says besides: "in the ropes", "one asleep under the cart". */
  note: string;
  /** Everything in the library with this name, the best first. Empty: it isn't there. */
  found: MonsterEntry[];
  /** The part of the key it's in, unless that's the one about creatures. */
  where?: string;
}

export interface CreatureList {
  creatures: Creature[];
  /** What the creatures' part says that isn't about one of them. */
  rest: string;
}

/** Letters and numbers only, in lower case: "Will-o'-Wisp" → "will o wisp". */
function norm(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Not a name on its own: "Meerkats, Swarm". */
const NOT_ALONE = /^(?:swarm|lesser|greater|young|adult|ancient|wyrmling|giant|elder)$/i;

/** The other ways to write a name: "Elf, Drow" is a drow, "Succubus/Incubus" either of them. */
function alsoCalled(name: string): string[] {
  const out: string[] = [];
  const comma = /^([^,]+),\s*(.+)$/.exec(name);
  if (comma) out.push(`${comma[2]} ${comma[1]}`);
  if (comma && !NOT_ALONE.test(comma[2])) out.push(comma[2]);
  const paren = /^(.*?)\s*\(([^)]+)\)$/.exec(name);
  if (paren) out.push(paren[1], paren[2]);
  if (name.includes("/")) out.push(...name.split("/"));
  if (/^npc:/i.test(name)) out.push(name.slice(4));
  return out;
}

export type NameIndex = Map<string, MonsterEntry[]>;

/** Every name in the library, singular and plural, with whoever is called that: the DM's own first, then the 2014 rules. */
export function nameIndex(entries: readonly MonsterEntry[]): NameIndex {
  const ranked = new Map<string, { e: MonsterEntry; rank: number }[]>();
  const add = (names: string[], e: MonsterEntry, less: number) => {
    const rank = (e.custom ? 0 : e.source === "srd-2014" ? 2 : 4) + less;
    for (const key of new Set(names.flatMap((n) => [n, plural(n), `${n}s`]).map(norm))) {
      if (!key) continue;
      const list = ranked.get(key);
      if (!list) ranked.set(key, [{ e, rank }]);
      else if (!list.some((x) => x.e === e)) list.push({ e, rank });
    }
  };
  for (const e of entries) add([e.name], e, 0);
  for (const e of entries) add(alsoCalled(e.name), e, 1);
  const index: NameIndex = new Map();
  for (const [key, list] of ranked) index.set(key, list.sort((x, y) => x.rank - y.rank).map((x) => x.e));
  return index;
}

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const WORD = /[\p{L}\p{N}]+/gu;
/** A name goes on over spaces, hyphens and apostrophes, but not over a full stop or a comma. */
const WITHIN = /^(?:[ \t]+|[-'’]{1,3})$/u;
const LONGEST = 7;
/** Words a name in a sentence ends at: "2x Flour Wisp in the cellar". */
const AFTER_NAME = new Set("in on at with and or who that which hiding behind under near by from to is are has have of the a an one two asleep sleeping waiting armed led per as".split(" "));

interface Mention {
  from: number;
  /** Where its name ends. */
  to: number;
  count: number;
  name: string;
  found: MonsterEntry[];
}

/** The longest name of the library that begins here. */
function nameAt(text: string, at: number, index: NameIndex): { end: number; found: MonsterEntry[] } | undefined {
  // Names with a comma or a bracket in them are read as they stand
  const words = [...text.slice(at, at + 90).matchAll(WORD)].slice(0, LONGEST);
  if (!words.length || words[0].index !== 0) return undefined;
  let best: { end: number; found: MonsterEntry[] } | undefined;
  let end = 0;
  let clean = true;
  for (const w of words) {
    if (end && !WITHIN.test(text.slice(at + end, at + w.index))) clean = false;
    end = w.index + w[0].length;
    const found = index.get(norm(text.slice(at, at + end)));
    if (!found) continue;
    if (clean) best = { end: at + end, found };
    else {
      const close = text[at + end] === ")" ? 1 : 0;
      const exact = found.filter((e) => e.name.toLowerCase() === text.slice(at, at + end + close).toLowerCase());
      if (exact.length) best = { end: at + end + close, found: exact };
    }
  }
  return best;
}

/** A name the library doesn't have: up to a comma, a bracket or a word that can't be part of one. */
function unknownAt(text: string, at: number): { end: number; name: string } | undefined {
  const words = [...text.slice(at, at + 90).matchAll(WORD)].slice(0, LONGEST);
  if (!words.length || words[0].index !== 0 || AFTER_NAME.has(words[0][0].toLowerCase()) || /^\d/.test(words[0][0])) return undefined;
  // "Lord of the Mill": those small words belong to it when a capital follows
  const of = /^\p{Lu}[\p{L}'’-]*(?:[ \t]\p{Lu}[\p{L}'’-]*)*[ \t]of(?:[ \t]the)?(?:[ \t]\p{Lu}[\p{L}'’-]*)+/u.exec(text.slice(at));
  if (of) return { end: at + of[0].length, name: of[0] };
  const capital = /^\p{Lu}/u.test(words[0][0]);
  let end = 0;
  for (const w of words) {
    if (end && (!WITHIN.test(text.slice(at + end, at + w.index)) || AFTER_NAME.has(w[0].toLowerCase()) || (capital && /^\p{Ll}/u.test(w[0])))) break;
    end = w.index + w[0].length;
  }
  return { end: at + end, name: text.slice(at, at + end) };
}

/** "2x ", "2 x ", "2× " in front of a name. Not the 4 of "1d4", and not "50 XP". */
const TIMES = /(?<![\p{L}\p{N}.,/])(\d{1,3})[ \t]*[x×](?!p\b)[ \t]*(?=\p{L})/giu;
/** The next creature of a list can begin here: at its start, after a comma, after "and". */
const ITEM = /(?:^|[,;:.(\n]|\b(?:and|with|or|plus))[ \t]*(?:[-*+•][ \t]+)?$/i;
/** A number after one of these doesn't count creatures: "DC 12", "a level 3 priest". */
const OF_SOMETHING = /(?:^|\P{L})(?:cr|ac|dc|hp|level|lvl|area|room|key|page|round|turn|floor)[.:]?[ \t]*$/iu;

/** "a wolf pelt", "a guard dog", "a mage's staff": there's more to it than the creature. ("an ogre asleep" is one.) */
function partOfAThing(behind: string): boolean {
  const next = /^(?:(['’])|[ \t]+([\p{L}]+))/u.exec(behind);
  if (!next) return false;
  return !!next[1] || !(AFTER_NAME.has(next[2].toLowerCase()) || /^\p{Lu}|(?:ing|ed)$/u.test(next[2]));
}

/** An unknown name is only taken for one where a creature would stand: not the "59 HP" in "(AC 11, 59 HP)". */
function couldBeOne(before: string, name: string): boolean {
  return ITEM.test(before) && before.split("(").length <= before.split(")").length && /^\p{Lu}/u.test(name) && !/^\p{Lu}{1,3}(?!\p{L})/u.test(name);
}

/** Every "2x Goblin" in a text; in the creatures' part also "2 Goblins", "a goblin" and a name alone. */
function mentions(text: string, index: NameIndex, about: boolean): Mention[] {
  const out: Mention[] = [];
  const taken = (at: number) => out.some((m) => at >= m.from && at < m.to);
  for (const m of text.matchAll(TIMES)) {
    const at = m.index + m[0].length;
    const known = nameAt(text, at, index);
    if (known) out.push({ from: m.index, to: known.end, count: Number(m[1]), name: known.found[0].name, found: known.found });
    else if (about) {
      const unknown = unknownAt(text, at);
      if (unknown) out.push({ from: m.index, to: unknown.end, count: Number(m[1]), name: unknown.name, found: [] });
    }
  }
  if (!about) return out;
  // "2 Goblins", "two goblins", "an ogre"
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.,/'’-])(\d{1,3}|[A-Za-z]+)[ \t]+(?=\p{L})/gu)) {
    const count = /^\d/.test(m[1]) ? Number(m[1]) : NUMBERS[m[1].toLowerCase()];
    const before = text.slice(0, m.index);
    if (!count || taken(m.index) || OF_SOMETHING.test(before)) continue;
    // Not "one of them a spy"
    if (count === 1 && !ITEM.test(before)) continue;
    const at = m.index + m[0].length;
    const known = nameAt(text, at, index);
    if (known) {
      if (/^\d/.test(m[1]) || count > 1 || !partOfAThing(text.slice(known.end))) out.push({ from: m.index, to: known.end, count, name: known.found[0].name, found: known.found });
    } else if (/^\d/.test(m[1]) && couldBeOne(before, text.slice(at, at + 40))) {
      const unknown = unknownAt(text, at);
      if (unknown) out.push({ from: m.index, to: unknown.end, count, name: unknown.name, found: [] });
    }
  }
  // A name alone: all there is between two commas, or before a bracket or a colon; "Goblin x2" and "Goblins (2)" too
  for (const m of text.matchAll(/(?:^|[,;\n]|\band\b)[ \t]*(?:[-*+•][ \t]+)?(?=\p{L})/giu)) {
    const at = m.index + m[0].length;
    if (taken(at)) continue;
    const known = nameAt(text, at, index);
    if (!known) continue;
    const behind = text.slice(known.end);
    const times = /^[ \t]*(?:[x×][ \t]*(\d{1,3})\b|\((\d{1,3})\))/i.exec(behind);
    if (!times && !/^[ \t]*(?:$|[,;\n(:.]|and\b)/i.test(behind)) continue;
    out.push({ from: at, to: known.end + (times?.[0].length ?? 0), count: Number(times?.[1] ?? times?.[2] ?? 1), name: known.found[0].name, found: known.found });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** The words around a name, without the commas and brackets that hung on it. */
function tidy(text: string): string {
  let t = plainWords(text).replace(/^(?:[\s,;:.–—-]|and\b)+|(?:[\s,;:–—-]|\b(?:and|with|plus))+$/gi, "");
  if (/^\([^()]*\)[.]?$/.test(t)) t = t.replace(/^\(|\)[.]?$/g, "");
  return t.replace(/[.]$/, "").trim();
}

/** The creatures in one part of a key, line by line. */
function creaturesIn(text: string, index: NameIndex, about: boolean, where?: string): CreatureList {
  const creatures: Creature[] = [];
  const rest: string[] = [];
  for (const line of text.split("\n")) {
    const plain = line.replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").replace(/\*\*|__/g, "");
    const list = mentions(plain, index, about);
    if (!list.length) {
      rest.push(line);
      continue;
    }
    list.forEach((m, i) => {
      const before = i === 0 ? tidy(plain.slice(0, m.from).replace(/^\s*[-*+•]\s+/, "")) : "";
      const after = tidy(plain.slice(m.to, list[i + 1]?.from ?? plain.length));
      creatures.push({ count: Math.max(1, m.count), name: m.name, note: about ? [before, after].filter(Boolean).join(", ") : "", found: m.found, where });
    });
  }
  return { creatures, rest: rest.join("\n").trim() };
}

/** Every creature in a key. In the part about creatures they're found however they're written; elsewhere only "2x Goblin". */
export function findCreatures(key: KeyText, index: NameIndex): CreatureList {
  const out: CreatureList = { creatures: [], rest: "" };
  const main = key.parts.filter((p) => p.kind === "creatures");
  for (const p of main) {
    const r = creaturesIn(p.text, index, true);
    out.creatures.push(...r.creatures);
    out.rest = [out.rest, r.rest].filter(Boolean).join("\n\n");
  }
  for (const p of key.parts) {
    if (p.kind === "creatures" || p.kind === "play" || p.kind === "page") continue;
    out.creatures.push(...creaturesIn(p.text, index, false, p.label || "the text").creatures.filter((c) => c.found.length));
  }
  return out;
}

/** Which monster it is: the one the DM picked for this name, or the best with that name. */
export function chosen(c: Pick<Creature, "name" | "found">, picks: Record<string, string>, entries: readonly MonsterEntry[]): MonsterEntry | undefined {
  const id = picks[pickKey(c.name)];
  return (id && (c.found.find((e) => e.id === id) ?? entries.find((e) => e.id === id))) || c.found[0];
}

/** What a pick is remembered by: the name, however it's written. */
export const pickKey = norm;
