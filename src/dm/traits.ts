/**
 * What a stat block's traits do by themselves in a fight, read from their
 * words: Magic Resistance, Regeneration, Undead Fortitude and the like.
 */
import type { Monster } from "./monster";
import type { Ability } from "../rules";
import { DAMAGE_TYPES } from "../rules/build";

export interface Regeneration {
  /** What the trait is called. */
  name: string;
  amount: number;
  /** Not on the turn after it took one of these. */
  unless: string[];
  /** Only while it has at least 1 hit point (a troll gets up again without that). */
  alive: boolean;
  /** Only somewhere, or somehow: "it is in snowy terrain". The DM says whether that's so. */
  when?: string;
  /** Not somewhere: "in sunlight or running water". */
  not?: string;
}

export interface Traits {
  /** Advantage on saves against spells and other magic. `only`: with these abilities (Gnome Cunning). */
  magicResistance?: { name: string; only?: Ability[] };
  regeneration?: Regeneration;
  /** At 0 hit points: a Constitution save (DC so much and the damage), and it's at 1 instead. Not after damage of these kinds, or a critical hit. */
  fortitude?: { name: string; dc: number; unless: string[] };
  /** Damage that would drop it takes it to 1 instead, once: only so much damage or less, or any but these kinds. */
  relentless?: { name: string; most?: number; unless?: string[]; /** What that leaves it with: "falls prone, and is stunned…" */ then?: string };
  /** Its weapon attacks are magical. */
  magicWeapons?: string;
  /** Half damage on a save becomes none, and full becomes half. `dex`: only against Dexterity saves; `magic`: only against magic. */
  evasion?: { name: string; dex?: boolean; magic?: boolean };
}

const kindsIn = (text: string) => DAMAGE_TYPES.filter((t) => new RegExp(`\\b${t}\\b`, "i").test(text));
const plainName = (name: string) => name.replace(/\s*\(.*$/, "").trim();
const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+/);

/** One way of saying it: books leave apostrophes out, or write "hp". */
const plainWords = (desc: string) =>
  desc
    .replace(/[*_]+/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/\b(doesn|isn|hasn|can|don|won)t\b/g, "$1't")
    .replace(/\bhit\. point/gi, "hit point")
    .replace(/\bhp\b/gi, "hit points")
    .replace(/\b1\+ hit points?/gi, "at least 1 hit point")
    .replace(/\bCon save\b/gi, "Constitution saving throw");

function regenerationIn(fullName: string, desc: string): Regeneration | undefined {
  const text = plainWords(desc);
  const gains = /\b(?:regains?|gains?) (?:only )?(\d+) hit points?\b/i;
  const atStart = /\bat (?:the )?(?:start|beginning) of (?:each of )?(?:its|their|his|her) turns?\b/i;
  const sentence = sentencesOf(text).find((s) => gains.test(s) && (atStart.test(s) || /starts (?:its|their|his|her) turn/i.test(s)));
  if (!sentence || /\bfor each\b/i.test(sentence)) return undefined;
  const alive = /at least 1 hit points?/i.test(sentence);
  const recent = /\bhas(?:n't| not) taken ([^.]+?) damage since/i.exec(sentence);
  // What else has to be so: what's left once the usual words are gone
  const rest = sentence
    .replace(/,? ?(?:and )?has(?:n't| not) taken [^.]+? damage since (?:its|their|his|her) last turn/i, " ")
    .replace(/\b(?:if|as long as|while) (?:it|he|she|they|the [a-z' -]+?) ha(?:s|ve) at least 1 hit points?(?: and)?/i, " ")
    .replace(/\band ha(?:s|ve) at least 1 hit points?/i, " ")
    .replace(new RegExp(gains.source, "i"), " ")
    .replace(new RegExp(atStart.source, "i"), " ")
    .replace(/\s+/g, " ")
    .replace(/[.\s]+$/, "")
    .trim();
  // ("While the tarrasque is bloodied, it" and "in sunlight the witchalder": whoever regains them isn't part of it)
  const trimmed = (s: string | undefined) => s?.replace(/(?:,|(?<!\b(?:of|to|with|by|near|around|from|on|in|at|touching))) (?:it|he|she|they|the [a-z' -]+)$/i, "").trim() || undefined;
  const not = /\b(?:isn't|is not|not) ((?:in|within|touching) .+)$/i.exec(rest)?.[1];
  const only = /\(([^)]*\bonly)\)/i.exec(fullName)?.[1];
  const when = not ? undefined : (/\b(?:while|when|if|as long as) (.+)$/i.exec(rest)?.[1] ?? /\b(it is .+|it's .+|there (?:is|are) .+)$/i.exec(rest)?.[1] ?? only?.toLowerCase());
  const stops = sentencesOf(text).find((s) => /doesn't (?:function|work)|does not (?:function|work)|can't regain/i.test(s) && /\btakes?\b/i.test(s));
  return { name: plainName(fullName), amount: Number(gains.exec(sentence)![1]), unless: kindsIn(stops ?? recent?.[1] ?? ""), alive, when: trimmed(when), not: not || undefined };
}

const NOT_DAMAGE = /unless (?:the damage is|it(?:'s| is)) ([^.]*)/i;

export function traitsOf(m: Pick<Monster, "traits"> | null | undefined): Traits {
  const out: Traits = {};
  for (const t of m?.traits ?? []) {
    const name = plainName(t.name);
    const desc = plainWords(t.desc ?? "");
    if (!out.magicResistance && /advantage/i.test(desc) && !/\bnext sav/i.test(desc)) {
      const mind = /advantage on (?:intelligence|int),? (?:wisdom|wis),? and (?:charisma|cha) sav\w*(?: throws?)? against (?:magic|spells)/i.test(desc);
      const all = /advantage on (?:all )?sav\w*(?: throws?)? (?:against|vs\.?) (?:all other )?spells,? (?:and|or) (?:other )?magic(?:al)? effects?(?=[.,;:]|$| and against)/i.test(desc);
      // ("Advantage: spell/magic effect saves.")
      if (all || (/^magic resistance$/i.test(name) && /\bsav/i.test(desc))) out.magicResistance = { name };
      else if (mind) out.magicResistance = { name, only: ["intelligence", "wisdom", "charisma"] };
    }
    if (/\bweapon attacks are (?:[a-z ]+ and )?magical|\battacks (?:are|count as) magical/i.test(desc)) out.magicWeapons ??= name;
    if (/regenerat/i.test(name)) out.regeneration ??= regenerationIn(t.name, t.desc ?? "");
    else if (/fortitude$/i.test(name)) {
      const base = /DC (?:of |equal to )?(\d+)\s*(?:\+|plus)\s*the damage/i.exec(desc);
      if (base && /constitution saving throw/i.test(desc) && /\b1 hit points?\b/i.test(desc)) out.fortitude = { name, dc: Number(base[1]), unless: kindsIn(NOT_DAMAGE.exec(desc)?.[1] ?? "") };
      else if (/reduced to 1 hit point/i.test(desc)) out.relentless = { name, unless: kindsIn(/damage that isn't ([^,.]*)/i.exec(desc)?.[1] ?? ""), then: /reduced to 1 hit point,? (?:and )?([^.]+)/i.exec(desc)?.[1]?.replace(/,? appearing to be dead$/i, "") };
    } else if (/^relentless$/i.test(name)) {
      const most = /takes? (\d+) (?:damage or less|or less damage)/i.exec(desc);
      if (most) out.relentless = { name, most: Number(most[1]) };
    } else if (/^evasion$/i.test(name) || (/\bno damage (?:if|on)\b/i.test(desc) && /\bhalf\b[^.]*\bfail/i.test(desc) && /\bsav/i.test(desc) && !/vs\.? dragon breath/i.test(desc))) {
      out.evasion ??= plain({ name, dex: /^evasion$/i.test(name) || /dexterity saving throw/i.test(desc) || undefined, magic: /subjected to a spell or magical effect/i.test(desc) || undefined });
    }
  }
  return out;
}

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
