/**
 * Auras that bite: a ghast's stench for whoever starts their turn next to
 * it, a balor's fire for everyone near it as its own turn starts. Read from
 * the words of a stat block's traits, so the DM's browser can point them out
 * when a character is close enough.
 */
import type { Hit } from "../rules";
import { DAMAGE_TYPES } from "../rules/build";
import { type ActionUse, usesOf } from "./actionEffects";
import type { Monster } from "./monster";

export interface Aura {
  name: string;
  desc: string;
  feet: number;
  /** Whose turn it's for: whoever starts theirs in it, or its monster's own, for everyone who's in it then. */
  turn: "theirs" | "own";
  /** Whoever saves is safe from it for a day. `kin`: from every monster of its kind. */
  safe?: { kin?: boolean };
  /** What else has to be so, which only the DM can say. */
  maybe?: string;
  /** What it does; without any (and no `harm`), its words are all there is. */
  uses: ActionUse[];
  /** Damage nobody saves against: a balor's fire. */
  harm?: Hit;
}

const plainWords = (desc: string) =>
  desc
    .replace(/[*_]+/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/(\d+)\s*(?:ft\.?|')(?=[\s,.;:)-]|$)/g, "$1 feet")
    .replace(/\s+/g, " ");

const N = String.raw`(\d+)[- ](?:feet|foot)`;
/** "starts its turn within 5 feet of", "starts its turn in a 5-foot Emanation". */
const THEIRS = new RegExp(String.raw`\bstarts? (?:its|their|his|her) turn (?:there )?(?:within|inside|in) (?:a |the )?${N}`, "i");
/** "starts its turn in the aura": how far that is, is said elsewhere. */
const IN_IT = /\bstarts? (?:its|their|his|her) turn (?:in|inside|within) (?:the|that|its|this) (?:\w+ )?(?:aura|area|emanation|radius)/i;
/** "At the start of each of the balor's turns, each creature within 5 feet of it…". */
const OWN = new RegExp(String.raw`\bat the start of each of (?:its|[^.,]{3,60}?) turns?,? (?:each|any|every|all)?[^.]{0,60}?creatures?[^.]{0,60}? within ${N}`, "i");

const lower = (name: string) => (/^(?:the|a|an) /i.test(name) ? name : `the ${name.toLowerCase()}`);

/** What the DM has to say about it: whether they see it, whether it wants to. (It's only looked at for characters: they aren't constructs, or troglodytes.) */
function doubt(text: string, monster: string): string | undefined {
  if (/\bcan (?:choose to )?force\b/i.test(text)) return `if ${lower(monster)} wants to, and they can see each other`;
  if (/\bcan (?:see|sees)\b|\bthat sees\b/i.test(text)) return "if they can see it";
  if (/\bcan hear\b/i.test(text)) return "if they can hear it";
  for (const m of text.matchAll(/\b(?:while|if|when) (?:it|the [a-z' -]+?) (?:is|has|isn't) ([^.,;]+)/gi)) if (!/incapacitated|\bconscious\b|\balive\b/i.test(m[1])) return m[0].trim().replace(/^[A-Z]/, (c) => c.toLowerCase());
  return undefined;
}

/** "takes 10 (3d6) fire damage". */
function harmIn(text: string): Hit | undefined {
  const m = /\btakes? (?:\d+ )?\(?(\d+d\d+(?: ?[+-] ?\d+)?)\)? ([a-z]+) damage/i.exec(text);
  const type = m?.[2].toLowerCase();
  return m && type && (DAMAGE_TYPES as readonly string[]).includes(type) ? { dice: m[1].replace(/\s+/g, ""), type, plain: true } : undefined;
}

export function aurasOf(m: Pick<Monster, "name" | "traits"> | null | undefined): Aura[] {
  const out: Aura[] = [];
  for (const t of m?.traits ?? []) {
    const text = plainWords(t.desc ?? "");
    const own = OWN.exec(text);
    const theirs = own ? undefined : THEIRS.exec(text);
    const feet = Number(own?.[1] ?? theirs?.[1] ?? (IN_IT.test(text) ? new RegExp(N, "i").exec(text)?.[1] : undefined));
    if (!Number.isFinite(feet) || feet <= 0) continue;
    // Whose turn it is about: "a troll that starts its turn within 5 feet of fire" isn't about an aura of its own
    const word = m!.name.toLowerCase().split(/[ ,]+/).filter((w) => w.length > 3);
    const around = own || !theirs ? true : new RegExp(String.raw`${N} (?:emanation|radius|of (?:it\b|its\b|the |an? |one or more|\S*${word.map((w) => w.replace(/[^a-z]/g, "")).filter(Boolean).join("|\\S*") || "it"}))`, "i").test(text);
    if (!around) continue;
    const at = (own ?? theirs ?? IN_IT.exec(text))!;
    const before = text.slice(0, at.index);
    // "If the swarm starts its turn within 60 feet of a magic item", or what happens when it dies
    if (!own && new RegExp(String.raw`\b(?:it|the (?:${word.map((w) => w.replace(/[^a-z]/g, "")).filter(Boolean).join("|") || "it"}))$`, "i").test(before.trim())) continue;
    if (/\b(?:dies|reduced to 0)\b/i.test(before)) continue;
    // What's said about it afterwards ("if the item is a weapon") is about something else
    const end = text.indexOf(". ", at.index);
    const said = end < 0 ? text : text.slice(0, end);
    // Healing, or what helps its friends, isn't a bite
    if (/\b(?:regains?|gains?) \d* ?(?:\([^)]*\) )?(?:temporary )?hit points?\b/i.test(text) && !/saving throw|\bsave\b|damage/i.test(text)) continue;
    const name = t.name.replace(/\s*\([^)]*\)\s*$/, "").trim();
    const safe = /\bimmune to ([^.]*?)(?:for (?:the next )?(?:24 ?hours?|24 ?hrs?|1 day|a day)|until)/i.exec(text);
    const uses = usesOf({ name: t.name, desc: t.desc ?? "" }, m!.name).filter((u) => !u.landed);
    out.push({ name, desc: t.desc ?? "", feet, turn: own ? "own" : "theirs", safe: safe ? { kin: /\b(?:any|all|every|other)\b/i.test(safe[1]) || undefined } : undefined, maybe: doubt(said, m!.name), uses, harm: uses.length ? undefined : harmIn(text) });
  }
  return out;
}
