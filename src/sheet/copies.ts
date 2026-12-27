/**
 * DiceCloud's copies of what was used from Owlbear.
 *
 * Casting Shield here makes DiceCloud copy the buff inside the spell onto the
 * character, and nothing there ever takes it off again. So the sheet
 * remembers every copy it has asked for, and after each change looks whether
 * its effect is still on: among the sheet's own effects, in the turn order, or
 * as what the character concentrates on. What was on and isn't any more goes
 * in DiceCloud too, whatever it was that ended it, and what's on again after
 * an Undo comes back there. A buff nobody asked for here isn't in the list, so
 * it's never touched.
 *
 * These are the rules; the sheet's store keeps the list and talks to DiceCloud.
 */
import { activeCopies, changesTheSheet, sameEffect as sameBuff } from "../dicecloud/effects";
import { ancestors, descendants, propTitle } from "../dicecloud/normalize";
import type { CharacterData, DCProp } from "../dicecloud/types";
import { findDef, isInstant, keyOf, paramsOf, roundsOf, sameEffect } from "../rules";
import { DAY, HOUR, MIN } from "../rules/build";
import type { OwnEffect } from "./ownEffects";

/** Where a copy's effect is on, if not in a fight: the sheet itself has it. */
export const SHEET = "sheet";

export interface Copy {
  /** The buff inside the spell or the feature, which DiceCloud copies. */
  of: string;
  /** Its name, and what was used, as the library calls it ("Channel Divinity: Twilight Sanctuary" is Twilight Sanctuary). */
  name: string;
  from?: string;
  /** The slot level it was cast with. */
  level?: number;
  /** When it was used. */
  at: number;
  /** The copy on the character, once DiceCloud has sent it, and since when it has to be in what DiceCloud says. */
  id?: string;
  since?: number;
  /** Where its effect was last on: on the sheet, or in the fight with this id as this token. Not known yet right after casting: the window may still ask who it's on. */
  seen?: string;
  token?: string;
  /** It's on others only. */
  others?: boolean;
  /** It was on already as this was used, and nobody here knows from what: they're one once this is on the character too. */
  was?: boolean;
  /** The effect the sheet has only for its time, because nobody said who it's on. */
  kept?: string;
  /** Since when it's over. */
  off?: number;
  /** Used again since: an Undo doesn't bring this one back. */
  past?: boolean;
  /** Somebody ended the copy itself: what's left of it here has to end as well. */
  gone?: boolean;
  /** When DiceCloud had it off. */
  out?: number;
  /** When DiceCloud was asked for a change, until it answers. 0: it's to be asked for the buff again. */
  asked?: number;
  /** Why that didn't work. */
  why?: string;
  /** A buff that didn't come from here, and was taken off by hand. */
  hand?: boolean;
}

/** An effect, as far as telling which copy it is goes. */
export interface Named {
  name: string;
  pick?: string;
}

/** What a fight has on a character, and from the character on others. */
export interface InFight {
  id: string;
  /** The character's token in it. */
  token?: string;
  on: readonly Named[];
  from: readonly Named[];
}

/** Everything that can keep a copy on. */
export interface NowOn {
  own: readonly OwnEffect[];
  /** What the character concentrates on. */
  conc?: string;
  /** The fight on this scene, for who has looked at it. */
  fight?: InFight;
  /** A fight that's over, by its id. */
  over?: string;
  /** The character's tokens on this scene. */
  here?: readonly string[];
}

/** How long DiceCloud may take to answer before it's asked again (by another page: this one may be closed). */
const ANSWER_MS = 60_000;
/** How long a buff that was asked for counts as on while DiceCloud sends it. */
export const COMING_MS = 15_000;
/** After it has brought a buff back or taken one off, what it says may be a little behind. */
const BEHIND_MS = 10_000;
/** From when on it can't be, whoever has read it. */
export const sureAt = (c: Copy): number => (c.since ?? c.at) + 3 * BEHIND_MS;
/** The window that asks who a spell is on isn't there any more after this long. */
export const UNANSWERED_MS = 600_000;
/** How long an ended copy is remembered, for an Undo. */
const UNDO_MS = 3600_000;

/** Whether an effect is what a copy is of: by the buff's name, or by what was used. */
export function isFor(copy: Pick<Copy, "name" | "from">, effect: Named): boolean {
  const mine = findDef(copy.name);
  const theirs = findDef(effect.name);
  // Enlarged isn't reduced, though both are Enlarge/Reduce
  if (mine && mine.def === theirs?.def) {
    const pick = effect.pick ?? theirs.pick;
    return !mine.pick || !pick || keyOf(mine.pick) === keyOf(pick);
  }
  return sameEffect(copy.name, effect.name) || (!!copy.from && sameEffect(copy.from, effect.name));
}

/** The buff a copy is of, or what DiceCloud made of it. */
const buffOf = (char: CharacterData, c: Copy): DCProp | undefined => char.byId.get(c.of) ?? (c.id ? char.byId.get(c.id) : undefined);

const buttonsIn = (char: CharacterData, buff: DCProp) => descendants(char, buff._id).filter((p) => p.type === "action" || p.type === "spell");

/**
 * Whether a copy is there for the caster even when the spell is on somebody
 * else: it only holds what they do with it each turn (Moonbeam), or adds to
 * what they do to an enemy (Hex).
 */
export function helpsCaster(char: CharacterData, c: Copy): boolean {
  const buff = buffOf(char, c);
  if (!buff) return false;
  const numbers = changesTheSheet(char, buff);
  const def = (findDef(c.from) ?? findDef(c.name))?.def;
  return numbers ? def?.on === "foe" : buttonsIn(char, buff).length > 0;
}

/** Something was used: this is DiceCloud's copy of it from now on. */
export function usedAgain(copies: readonly Copy[], copy: Copy): Copy[] {
  const before = copies.flatMap((c) => {
    if (c.off) return [c.of === copy.of || isFor(c, copy) ? { ...c, past: true } : c];
    return c.of === copy.of || (!!c.id && c.id === copy.id) ? [] : [c];
  });
  return [...before, copy];
}

/**
 * What DiceCloud's data says about the copies: which have arrived, which it
 * has taken off, and which somebody took off there. `asOf`: it's at least as
 * new as this; `before`: the data this page had until now.
 */
export function compare(copies: readonly Copy[], char: CharacterData, asOf: number, before?: CharacterData): Copy[] {
  const known = new Set(copies.flatMap((c) => c.id ?? []));
  return copies.flatMap((c): Copy[] => {
    if (!c.id) {
      const buff = asOf >= c.at ? char.byId.get(c.of) : undefined;
      const id = buff && activeCopies(char, buff).find((p) => !known.has(p._id))?._id;
      if (!id) return [c];
      known.add(id);
      return [{ ...c, id, since: asOf, asked: undefined, why: undefined }];
    }
    if (char.byId.has(c.id)) {
      if (!c.out || asOf < c.out + BEHIND_MS) return [c];
      // Somebody has brought it back in DiceCloud itself. If it's over here, it's theirs now
      return c.off ? [] : [{ ...c, out: undefined, gone: undefined, asked: undefined, why: undefined, since: asOf }];
    }
    // (Data that's older than the copy says nothing. Nor does another page's that's a little behind)
    const since = c.since ?? c.at;
    if (c.out || asOf <= since || !(before?.byId.has(c.id) || asOf > sureAt(c))) return [c];
    if (c.was && !c.seen) return [];
    if (c.off) return [{ ...c, out: asOf, asked: undefined, why: undefined }];
    // (Being taken off as an Undo came: it comes back)
    return [{ ...c, out: asOf, gone: c.asked ? undefined : true }];
  });
}

/** Where a copy's effect is on now, if it is. `onSelf`: on the character itself, for certain. */
function whereOn(c: Copy, now: NowOn, helps: boolean): { seen?: string; onSelf?: boolean; onOthers: boolean } {
  const { fight } = now;
  // (Somebody else's Bless isn't the one that was cast here)
  const own = now.own.filter((e) => !e.by && isFor(c, e));
  if (fight?.on.some((e) => isFor(c, e))) return { seen: fight.id, onSelf: true, onOthers: false };
  if (own.some((e) => !e.mine)) return { seen: SHEET, onSelf: true, onOthers: false };
  const theirs = !!fight?.from.some((e) => isFor(c, e));
  const onOthers = theirs || own.length > 0 || !!c.others;
  // A spell on a friend leaves nothing on its caster
  if (onOthers && !helps) return { onOthers };
  if (theirs) return { seen: fight!.id, onOthers };
  return { seen: own.length || (now.conc && isFor(c, { name: now.conc })) ? SHEET : undefined, onOthers };
}

/** Every copy whose effect is over goes, and one that's on again comes back. */
export function judge(copies: readonly Copy[], now: NowOn, helps: (c: Copy) => boolean, at = Date.now()): Copy[] {
  return copies.flatMap((c): Copy[] => {
    if (c.hand) return [c];
    // Last seen in a fight that isn't here: nobody can tell, unless it's known to be over
    const elsewhere = !!c.seen && c.seen !== SHEET && c.seen !== now.fight?.id;
    if (elsewhere && c.seen !== now.over && !(c.token && now.here?.includes(c.token))) return [c];
    const forCaster = helps(c);
    const { seen, onSelf, onOthers } = whereOn(c, now, forCaster);
    // On a friend only, a buff that was on before has nothing to do with it
    if (c.was && !c.seen && !onSelf && !(seen && forCaster)) return onOthers ? [] : [c];
    if (seen) {
      if (c.past || c.gone) return [c];
      const token = seen === SHEET ? undefined : now.fight?.token;
      if (c.seen === seen && c.token === token && !c.off && !!c.others === onOthers) return [c];
      return [{ ...c, seen, token, others: onOthers || undefined, ...(c.off ? { off: undefined, asked: undefined, why: undefined } : {}) }];
    }
    // Not seen on anybody so far: the window may still be asking who it's on
    if (c.off || !(c.seen || c.gone || (onOthers && !forCaster))) return [c];
    // (That it's on others is remembered: concentrating on it doesn't bring it back)
    return [{ ...ended(c, at), others: onOthers || undefined }];
  });
}

/** What DiceCloud still has to do: put the buff on (that failed the first time), take the copy off, or bring it back. */
export function todo(c: Copy): "on" | "off" | "back" | undefined {
  if (c.off) return c.id && !c.out ? "off" : undefined;
  if (c.id) return c.out && !c.gone ? "back" : undefined;
  return c.why || c.asked === 0 ? "on" : undefined;
}

/** ...and it's time to ask for that: not while it's answering, and after a failure only when the player says so. */
export const isDue = (c: Copy, now: number): boolean => !!todo(c) && !c.why && (!c.asked || now - c.asked > ANSWER_MS);

/** Nobody has said who it's on yet. */
export const isWaiting = (c: Copy): boolean => !c.seen && !c.off && !c.others && !c.hand && !c.gone;

/** It's on, and what DiceCloud says doesn't have it: that's from before it was brought back, or somebody has taken it off since. */
export const isLost = (c: Copy, char: CharacterData): boolean => !!c.id && !c.off && !c.out && !c.gone && !char.byId.has(c.id);

/** When to look at the copies again though nothing changes, in milliseconds: another page may have been closed over its work, or a copy hasn't come. */
export function nextLook(copies: readonly Copy[], now: number, live: boolean, char: CharacterData): number | undefined {
  const waits = copies.flatMap((c) => {
    if (isDue(c, now)) return [1500];
    if (todo(c) && c.asked) return [c.asked + ANSWER_MS - now + 100];
    if (!live && isMissing(c, now)) return [6000];
    // (Once: after that it's known, if DiceCloud answers)
    if (isLost(c, char) && sureAt(c) > now) return [sureAt(c) - now + 100];
    const open = c.at + UNANSWERED_MS - now;
    return isWaiting(c) && open > 0 ? [open + 100] : [];
  });
  return waits.length ? Math.max(100, Math.min(...waits)) : undefined;
}

/** DiceCloud was asked for it a moment ago, and hasn't sent it. */
export const isMissing = (c: Copy, now: number): boolean => !c.id && !c.why && now - (c.asked || c.at) < ANSWER_MS;

/** ...so recently that it counts as on already: a second click mustn't add another. */
export const isComing = (c: Copy, now: number): boolean => !c.off && isMissing(c, now) && now - (c.asked || c.at) < COMING_MS;

/** The GM's browser has to end its effect, which is in the fight: it isn't asked again while it may still answer. */
export const isToEnd = (c: Copy, fight: string | undefined, now: number): boolean => !!c.gone && !!fight && c.seen === fight && !(c.asked && now - c.asked < ANSWER_MS);

/** Two copies of notes are about the same buff. */
export const sameNote = (a: Pick<Copy, "of" | "at">, b: Pick<Copy, "of" | "at">): boolean => a.of === b.of && a.at === b.at;

/** DiceCloud has done what it was asked for. */
export function done(c: Copy, what: ReturnType<typeof todo>, now: number): Copy {
  // (A buff it has put on is still to come: see isComing)
  if (what === "on") return { ...c, why: undefined };
  const next = { ...c, asked: undefined, why: undefined };
  return what === "off" ? { ...next, out: now } : { ...next, out: undefined, since: now + BEHIND_MS };
}

/** It couldn't be done. That only matters while there's still something to do. */
export function failed(c: Copy, why: string): Copy {
  const next = { ...c, asked: undefined, why };
  return todo(next) ? next : { ...next, why: undefined };
}

/** What isn't in DiceCloud yet because it couldn't be saved. */
export const isUnsaved = (c: Copy): boolean => !!c.why && !!todo(c);

/** To be asked for once more. */
export const askAgain = (c: Copy): Copy => (c.why ? { ...c, why: undefined, asked: c.id || c.off ? undefined : 0 } : c);

/** It's over, for whatever reason. */
export const ended = (c: Copy, at: number): Copy => ({ ...c, off: c.off ?? at, gone: undefined, asked: undefined, why: undefined });

/** The notes that are still needed. `asOf`: how new DiceCloud's data is. */
export function stillNeeded(copies: readonly Copy[], now: number, asOf: number): Copy[] {
  return copies
    .filter((c) => {
      if (c.hand && !c.off) return !!todo(c);
      if (c.off && c.out) return now - c.out < UNDO_MS;
      if (c.id || (c.why && !c.off)) return true;
      // DiceCloud never put it on, or it was off again before anybody saw it
      return asOf < Math.max(c.at, c.off ?? 0) + ANSWER_MS;
    })
    .slice(-40);
}

const UNITS: Record<string, number> = { round: 1, minute: MIN, hour: HOUR, day: DAY };

/** "1 minute", "Up to 8 hours", in rounds; 0: it's over at once; undefined: it doesn't say. */
export function roundsIn(words: unknown): number | undefined {
  const text = words && typeof words === "object" ? ((words as { value?: unknown }).value ?? (words as { text?: unknown }).text) : words;
  if (typeof text === "number") return text;
  if (typeof text !== "string") return undefined;
  if (/^\s*instant/i.test(text)) return 0;
  const m = /\b(\d+|an?|one)\s+(round|minute|hour|day)s?\b/i.exec(text);
  return m ? (Number(m[1]) || 1) * UNITS[m[2].toLowerCase()] : undefined;
}

/** The spell a buff is in, or the one a copy was made from. */
function spellOf(char: CharacterData, buff: DCProp): DCProp | undefined {
  const inSpell = (p: DCProp) => ancestors(char, p).find((a) => a.type === "spell");
  return inSpell(buff) ?? char.props.filter((p) => p !== buff && sameBuff(p, buff)).map(inSpell).find((s) => s);
}

/**
 * How long a copy lasts, for keeping its time when nobody said who it's on:
 * as the library says, or its own words in DiceCloud. `place`: it does
 * nothing to the caster (a spell on an enemy); `timer`: it's no effect at
 * all, only there to be used. Undefined: nobody knows.
 */
export function lastsFor(char: CharacterData, c: Copy): { name: string; pick?: string; level?: number; rounds: number; place?: boolean; timer?: boolean } | undefined {
  const buff = buffOf(char, c);
  const found = [c.from, c.name].map(findDef).find((f) => f && !isInstant(f.def));
  if (found) {
    const { def } = found;
    const pick = found.pick ?? def.picks?.[0];
    const rounds = roundsOf(def, paramsOf(def, { pick, level: c.level }));
    return rounds ? { name: def.name, pick, level: c.level, rounds, place: def.on === "foe" || def.on === "none" || undefined } : undefined;
  }
  // (Its library says that it ends by itself)
  if (!buff || buff.hideRemoveButton) return undefined;
  const rounds = roundsIn(buff.duration) || roundsIn(spellOf(char, buff)?.duration);
  if (rounds) return { name: c.name, rounds };
  // Only there for what's done right after casting: each of its buttons takes it off (Toll the Dead's damage)
  const buttons = buttonsIn(char, buff);
  const spent = buttons.length > 0 && buttons.every((a) => descendants(char, a._id).some((p) => p.type === "buffRemover" && p.targetParentBuff));
  return spent ? { name: c.name, rounds: 1, place: true, timer: true } : undefined;
}

/**
 * Whether a buff on the character must be left over from an earlier session:
 * it lasts a while and ends with a rest, like any spell. One that stays until
 * somebody ends it (a note, a familiar, a curse) isn't.
 */
export function isLeftOver(char: CharacterData, buff: DCProp): boolean {
  if (buff.hideRemoveButton) return false;
  const def = findDef(propTitle(buff))?.def;
  if (def) return !!def.conc || def.rounds !== undefined;
  return roundsIn(buff.duration) !== undefined || roundsIn(spellOf(char, buff)?.duration) !== undefined;
}
