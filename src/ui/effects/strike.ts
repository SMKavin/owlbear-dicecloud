/**
 * An attack, a blast or a cure that was just rolled, on its way to whoever
 * it's for: what the card says it deals, and what the DM's browser is told
 * once somebody says who that is (effects/Against.tsx asks).
 */
import type { ActionUse } from "../../dm/actionEffects";
import type { RollCard } from "../../engine/rollCard";
import type { Cast, CastAsk, Dealt, Shot, Whose } from "../../obr/ask";
import type { RollAftermath } from "../../obr/makeRoll";
import { type AttackKind, findDef, hitOf, isInstant, paramsOf } from "../../rules";
import type { CharacterStore } from "../../sheet/store";
import { askOf, perRay, readShots } from "../../sheet/shots";
import { readJSON, writeJSON } from "../../storage";
import { entryFor, followOf } from "./after";
import { casterOfSheet, dcFor } from "./caster";
import type { Creature } from "./creatures";

export interface Strike {
  /** The card it's from. */
  card: string;
  title: string;
  /** The spell of the library it is, if it's one. */
  spell?: string;
  level?: number;
  pick?: string;
  shots: Shot[];
  ask?: CastAsk;
  dc?: number;
  heals?: boolean;
  /** Whoever struck, when it isn't the open sheet's character: a monster. */
  by?: Whose;
  /** What else its action does to whoever it hits: poison, a grapple. */
  uses?: readonly ActionUse[];
  /** Sent already, and what came back: who it's for, and the DM's record of it. */
  sent?: { text: string; about?: string; roll?: string; targets: Whose[] };
}

/** A weapon that's magic, as DiceCloud's own resistances tell: by a tag, or by its +1. */
function isMagic(store: CharacterStore, propId: string | undefined): boolean {
  let at = propId ? store.char?.byId.get(propId) : undefined;
  for (let i = 0; at && i < 12; i++) {
    if ((at.tags ?? []).some((t: unknown) => /\bmagic(al)?\b/i.test(String(t))) || /(^|\s)\+[1-3]\b/.test(String(at.name ?? ""))) return true;
    at = at.parentId ? store.char?.byId.get(at.parentId) : undefined;
  }
  return false;
}

/** What a roll from a sheet deals to somebody who hasn't been named yet. Undefined: nothing, or its effect's window asks for them already. */
export function strikeOf(after: Pick<RollAftermath, "did" | "applied">, card: Pick<RollCard, "id" | "title" | "entries">, store: CharacterStore, withEffect: boolean): Strike | undefined {
  const read = readShots(card);
  if (!read.shots.length) return undefined;
  const { did } = after;
  const found = did && entryFor(did.name);
  const spell = did?.kind === "spell" ? found?.def : undefined;
  if (withEffect && followOf(after, card, store)?.how === "ask") return undefined;
  const p = spell && paramsOf(spell, { pick: found!.pick ?? spell.picks?.[0], level: did!.level });
  const hit = spell?.kind === "spell" && p ? hitOf(spell, p) : undefined;
  const isSpell = did?.kind === "spell";
  const ask = askOf(read, undefined, isSpell);
  if (ask && !isSpell && isMagic(store, did?.propId)) delete ask.plain;
  return {
    card: card.id,
    title: did?.name ?? card.title,
    spell: hit && isInstant(spell!, p) ? spell!.name : undefined,
    level: did?.level,
    pick: found?.pick,
    shots: perRay(read.shots, hit && !hit.heal ? (hit.times ?? 1) + (hit.timesUp ?? 0) * Math.max(0, (did?.level ?? spell!.lv ?? 1) - (spell!.lv ?? 1)) : 1),
    ask: ask ?? (isSpell || isMagic(store, did?.propId) ? undefined : { plain: true }),
    dc: read.dc ?? (hit?.save ? dcFor(spell, casterOfSheet(store, did?.propId)) : undefined),
    heals: read.heals,
  };
}

/**
 * What a monster's attack, breath or other damage deals, from its card.
 * `magic`: its attacks count as magical. Undefined: nothing in it hurts.
 */
export function strikeOfMonster(card: Pick<RollCard, "id" | "title" | "entries">, by: Whose, kinds: readonly AttackKind[] | undefined, magic: boolean, uses?: readonly ActionUse[]): Strike | undefined {
  const read = readShots(card);
  if (!read.shots.length) return undefined;
  const spell = !!kinds?.includes("spell");
  const ask = askOf(read, kinds, spell);
  return { card: card.id, title: card.title, shots: read.shots, ask: magic && ask ? { ...ask, plain: undefined } : (ask ?? (magic ? undefined : { plain: true })), dc: read.dc, heals: read.heals, by, uses: uses?.length ? uses : undefined };
}

/** What the DM's browser is told: who it's for, one for each ray or everybody alike. */
export function castOfStrike(s: Strike, source: Whose | undefined, targets: readonly Whose[]): Cast {
  return { name: s.spell ?? s.title, pick: s.pick, level: s.level, dc: s.dc, dealt: s.shots, ask: s.ask, strike: true, fresh: true, source, targets: [...targets] };
}

/** Whether one creature is asked for at a time: an attack, or a ray after the other. */
export const isAimed = (s: Pick<Strike, "shots">): boolean => s.shots.length > 1 || s.shots[0]?.toHit !== undefined;

/** The save against it, in a word. */
export function saveOfStrike(s: Strike): string | undefined {
  const def = s.spell ? findDef(s.spell)?.def : undefined;
  return s.ask?.save ?? (def ? hitOf(def, paramsOf(def, { pick: s.pick, level: s.level }))?.save : undefined);
}

/** More for an attack that's still to be aimed: Bardic Inspiration on its roll, Sneak Attack's dice on its damage. */
export function withMore(s: Strike, more: { toHit?: number; dealt?: readonly Dealt[] }): Strike {
  const [first, ...rest] = s.shots;
  if (!first) return s;
  return { ...s, shots: [{ ...first, ...(more.toHit !== undefined ? { toHit: more.toHit } : {}), full: [...first.full, ...(more.dealt ?? [])] }, ...rest] };
}

// ---------------------------------------------------------------------------
// Who was struck last: most often it's the same one again
// ---------------------------------------------------------------------------

const KEY = "strikes.last";
const KEEP = 12;

/** The creatures somebody struck last, newest first, by token (or character). */
export function lastTargets(by: string | undefined): string[] {
  return by ? (readJSON<Record<string, string[]>>(KEY, {})[by] ?? []) : [];
}

export function rememberTargets(by: string | undefined, targets: readonly Whose[]) {
  if (!by) return;
  const all = readJSON<Record<string, string[]>>(KEY, {});
  const ids = targets.flatMap((t) => t.token ?? t.character ?? []);
  const next = { ...all, [by]: [...new Set([...ids, ...(all[by] ?? [])])].slice(0, 6) };
  // (Only the last few who struck anyone)
  writeJSON(KEY, Object.fromEntries(Object.entries(next).slice(-KEEP)));
}

const idOf = (c: Creature) => c.token ?? c.whose.character ?? c.key;

/** Who it's most likely for, first: those struck last, then foes for a blow and friends for a cure. */
export function likely(creatures: readonly Creature[], s: Pick<Strike, "heals">, by: Creature | undefined, last: readonly string[]): Creature[] {
  const foe = (c: Creature) => c.kind !== (by?.kind ?? "character");
  const rank = (c: Creature) => (last.includes(idOf(c)) && !c.out ? last.indexOf(idOf(c)) : 100) + (c.out ? 1000 : 0) + (foe(c) === !s.heals ? 0 : 200) + (c.fighting ? 0 : 50);
  // (Nobody swings a sword at themselves)
  return creatures.filter((c) => s.heals || c.key !== by?.key).map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
}
