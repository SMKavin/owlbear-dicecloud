/**
 * What the small window beside a token's menu offers (TokenEffects.tsx), and
 * what one click in it means: the effect as the rules have it, from whoever
 * it's most likely from. Only what nobody can know is asked first: which
 * level of exhaustion, whether a caster gives up the spell they hold.
 */
import type { Cast } from "../../obr/ask";
import { type EffectDef, LIBRARY, type Params, againOf, concOf, condsOf, findDef, fxOf, growsWithSlot, heldBy, hitOf, isInstant, paramsOf, sameEffect, saveOf, searchLibrary } from "../../rules";
import type { SearchHit } from "../../rules";
import { rollGift } from "../../sheet/ownEffects";
import type { CharacterStore } from "../../sheet/store";
import { type Caster, casterOfSheet, dcFor, numFor, pickFor } from "./caster";
import { type Creature, sheetCreature } from "./creatures";

/** Every condition, always in the same order. */
const CONDITIONS: readonly EffectDef[] = LIBRARY.filter((d) => d.kind === "condition");

/** Put on most, until this browser knows better: conditions, and spells and the rest. */
const OFTEN = {
  conditions: ["Prone", "Poisoned", "Grappled", "Frightened", "Restrained"],
  others: ["Bane", "Bless", "Dodge", "Faerie Fire", "Half cover", "Haste", "Hex", "Hold Person", "Hunter's Mark", "Invisibility", "Rage", "Shield of Faith"],
};

/** Whether one click can put it on: it isn't a place nobody has to be in, nor over at once. For those there's the full window. */
export const oneClick = (def: EffectDef): boolean => def.on !== "none" && !isInstant(def, paramsOf(def));

/**
 * The list before anything's typed: on top what was put on last, filled up
 * with what's put on most; every condition; and spells and the rest.
 */
export function shortList(recent: readonly string[], onlyConditions = false): { title: string; defs: EffectDef[] }[] {
  const defsOf = (names: readonly string[]) => [...new Set(names.flatMap((n) => findDef(n)?.def ?? []))].filter((d) => oneClick(d) && (!onlyConditions || d.kind === "condition"));
  const top = defsOf([...recent, ...OFTEN.conditions]).slice(0, 5);
  const rest = defsOf(OFTEN.others).filter((d) => !top.includes(d));
  return [
    { title: "Often used", defs: top },
    { title: "Conditions", defs: [...CONDITIONS] },
    { title: "Spells and more", defs: rest },
  ].filter((g) => g.defs.length > 0);
}

/** What a few letters find. Those that start with them first: conditions, what was used last, whatever one click puts on. */
export function quickHits(query: string, recent: readonly string[], onlyConditions = false): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const rank = ({ def, title }: SearchHit) => {
    const can = oneClick(def) ? 0 : 4;
    if (!title.toLowerCase().startsWith(q)) return 10;
    return can + (def.kind === "condition" ? 0 : recent.includes(def.name) ? 1 : 2);
  };
  const found = searchLibrary(query, onlyConditions ? "condition" : "all");
  // (A token that can only have conditions has no levels of them)
  const hits = onlyConditions ? [...new Set(found.map((h) => h.def))].map((def): SearchHit => ({ def, title: def.name })) : found;
  return hits
    .map((hit, i) => ({ hit, i, r: rank(hit) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.hit);
}

/** A place that does something to those in it: Moonbeam, a wall of fire. */
export const reachesInto = (def: EffectDef, p: Params): boolean => !!fxOf(def, p).turn || condsOf(def, p).length > 0 || !!hitOf(def, p);

/**
 * Who it's most likely from: one of the open sheet's own spells from its
 * character; a place nobody has to be in from the one it's added for; and
 * for the GM a spell from whoever's turn it is, if they're on the right side
 * of it: friends for a blessing, foes for a curse. Not on somebody hidden:
 * players would see its caster concentrate on it.
 */
export function likelyFrom(def: EffectDef, on: readonly Creature[], o: { creatures: readonly Creature[]; store?: CharacterStore; gm: boolean; pick?: string }): Creature | undefined {
  if (def.on === "self") return undefined;
  const { store } = o;
  const own = store ? sheetCreature(o.creatures, store.id) : on.length === 1 ? on[0] : undefined;
  // (A cleric's sanctuary is the cleric's)
  const mine = !!store?.sheet?.spellGroups.some((g) => g.spells.some((s) => sameEffect(String(s.name ?? ""), def.name))) || (def.kind === "feature" && !!casterOfSheet(store).classes?.[(def.from ?? "").split(/[ (]/)[0].toLowerCase()]);
  if (own && (mine || (def.on === "none" && !reachesInto(def, paramsOf(def, { pick: o.pick ?? def.picks?.[0] }))))) return own;
  if (!o.gm || def.kind !== "spell") return undefined;
  const up = o.creatures.find((c) => c.turn);
  const fits = (t: Creature) => (!t.hidden || !!up!.hidden) && (def.on === "foe" ? t.kind !== up!.kind : def.on !== "ally" || t.kind === up!.kind);
  return up && on.every(fits) ? up : undefined;
}

/** What somebody chose so far. `from`: who it's from; null, nobody in particular. */
export interface Want {
  def: EffectDef;
  pick?: string;
  num?: number;
  from?: Creature | null;
}

/** What still has to be said: its choice, a number it comes with, or whether its caster gives up what they concentrate on. */
export type Question = { of: "pick" } | { of: "num"; label: string; start: number } | { of: "from"; who: Creature; stops: string };

export function asksOf(w: Want, likely: Creature | undefined, caster: Caster): Question | undefined {
  const { def } = w;
  if (def.picks && w.pick === undefined && !pickFor(def, caster)) return { of: "pick" };
  if (def.num !== undefined && w.num === undefined && numFor(def, caster) === undefined) return { of: "num", label: def.num, start: def.numDefault ?? 0 };
  const stops = w.from === undefined && likely?.concentration;
  if (stops && concOf(def, paramsOf(def, { pick: w.pick })) && !sameEffect(stops, heldBy(def.name))) return { of: "from", who: likely, stops };
  return undefined;
}

/** What's put on: everything it doesn't say is as the rules have it. */
export function castOf(w: Want, source: Creature | undefined, caster: Caster): Omit<Cast, "targets"> {
  const { def } = w;
  const pick = w.pick ?? pickFor(def, caster);
  const text = def.num === undefined || w.num !== undefined ? undefined : numFor(def, caster);
  // ("1d10 + 5" is rolled as it's put on)
  const num = def.num === undefined ? undefined : (w.num ?? (text === undefined ? def.numDefault : rollGift(text).total));
  const p = paramsOf(def, { pick, num });
  const saves = !!saveOf(def, p) || !!hitOf(def, p)?.save || !!againOf(def, p);
  return { name: def.name, pick, level: growsWithSlot(def, p) ? p.level : undefined, num, dc: saves ? dcFor(def, caster) : undefined, source: source?.whose };
}
