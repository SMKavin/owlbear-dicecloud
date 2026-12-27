/**
 * Effects a character's sheet keeps itself: Mage Armor cast in the morning,
 * a potion drunk on the road, a condition while there's no token. They count
 * without a fight, a token or a DiceCloud login. In a fight the turn order
 * shows them with its own, and they count down on the character's turns.
 */
import { RandomDice } from "../engine/dice";
import { type On, situationKey } from "../engine/situation";
import type { SheetNote } from "../obr/inbox";
import { type Active, type Again, type Fx, type TurnMod, concOf, endsOf, findDef, fxOf, growsWithSlot, keyOf, paramsOf, roundsOf, sameEffect } from "../rules";
import { HOURS, list as listed } from "../rules/build";

export interface OwnEffect extends Active {
  id: string;
  /** Rounds left; undefined: until it's removed. */
  left?: number;
  /** Counted at the start (default) or the end of the character's turns. */
  when?: "start" | "end";
  /** Ends with somebody's concentration: the character's own, or that of who it's from. */
  conc?: boolean;
  /** The DC of a save against it. */
  dc?: number;
  /** Who it's from, when it's not the character: another one (by id, to know when they stop concentrating), or just a name. */
  by?: { id?: string; name: string };
  /** Since when they concentrate on it, by their own sheet: cast once more on somebody else, this one is over. */
  since?: number;
  /** What somebody wrote about it. */
  note?: string;
  /** It's on a place (a wall of stone): only how long it lasts is kept here. */
  place?: boolean;
  /** Temporary hit points it gave: they go when it ends. */
  temp?: number;
  /** Saves against it so far, where one isn't enough; `over`: no more are due. */
  saves?: { ok: number; bad: number; over?: boolean };
  /** When it was put on. */
  at: number;
  /** The last turn it was counted on, so two tabs don't count one twice. */
  turn?: string;
}

export function newEffectId(): string {
  return `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** An effect as it's told to whoever keeps it (see obr/ask.ts for the rest of a Cast). */
export interface Told {
  name: string;
  pick?: string;
  level?: number;
  num?: number;
  dc?: number;
  own?: Fx;
  again?: Again;
  note?: string;
  /** How long, if not as the library says (null: until it's removed). */
  rounds?: number | null;
  /** Whether it needs concentration, if not as the library says. */
  conc?: boolean;
  when?: "start" | "end";
  /** Conditions it gives, if not as the library says. */
  conds?: string[];
  place?: boolean;
}

/** An effect for a sheet (or a monster) to keep; `by`: who it's from, if it's somebody else. */
export function ownFrom(told: Told, by?: OwnEffect["by"]): Omit<OwnEffect, "id" | "at"> {
  const found = findDef(told.name);
  const def = found?.def;
  const pick = told.pick ?? found?.pick;
  const p = def && paramsOf(def, { ...told, pick });
  const rounds = told.rounds !== undefined ? told.rounds : def && p ? roundsOf(def, p) : undefined;
  const effect: Omit<OwnEffect, "id" | "at"> = {
    name: def?.name ?? told.name,
    pick: pick || undefined,
    level: def && p && growsWithSlot(def, p) ? told.level : undefined,
    num: def?.num !== undefined ? p?.num : undefined,
    own: told.own,
    again: told.again,
    left: rounds || undefined,
    when: (told.when ?? def?.when) === "end" ? "end" : undefined,
    conc: (told.conc ?? (def && p ? concOf(def, p) : false)) || undefined,
    dc: told.dc,
    by,
    note: told.note || undefined,
    conds: told.conds,
    place: told.place || undefined,
  };
  return JSON.parse(JSON.stringify(effect)) as typeof effect;
}

/** An effect as the engine takes it. */
export function onOf(e: OwnEffect): Active {
  const { name, pick, level, num, onto, conds, own, again, id } = e;
  return { name, pick, level, num, mine: e.mine || e.place, onto, conds, own, again, id };
}

/** The same thing on the same creature: a newer one takes its place. */
export function same(a: OwnEffect, b: Omit<OwnEffect, "id" | "at">): boolean {
  return situationKey(a) === situationKey(b) && !!a.mine === !!b.mine && !!a.place === !!b.place && (a.onto ?? "") === (b.onto ?? "");
}

/** Put an effect on: the same one again starts over. */
export function putOn(list: readonly OwnEffect[], effect: OwnEffect): OwnEffect[] {
  return [...list.filter((e) => e.id !== effect.id && !same(e, effect)), effect];
}

/** A sheet's effects as they are once it has read these notes (obr/inbox.ts). */
export function afterNotes(list: readonly OwnEffect[], notes: readonly SheetNote[]): readonly OwnEffect[] {
  let out = list;
  for (const n of [...notes].sort((a, b) => a.t - b.t)) {
    for (const e of n.add ?? []) if (!out.some((x) => x.id === e.id)) out = putOn(out, e);
    if (n.end) out = out.filter((e) => !n.end!.includes(e.id));
    if (n.set) {
      const { id, ...change } = n.set;
      const now = Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v ?? undefined]));
      out = out.map((e) => (e.id === id ? { ...e, ...now } : e));
    }
    if (n.pass) out = timePasses(out, n.pass.rounds).list;
  }
  return out;
}

export interface Changed {
  list: OwnEffect[];
  ended: OwnEffect[];
}

/** A turn of the character's started or ended: what counts on it has a round less. `turn` is the same for the same turn. */
export function countDown(list: readonly OwnEffect[], when: "start" | "end", turn: string): Changed {
  const ended: OwnEffect[] = [];
  const next: OwnEffect[] = [];
  for (const e of list) {
    if (e.left === undefined || (e.when ?? "start") !== when || e.turn === turn) {
      next.push(e);
      continue;
    }
    const left = e.left - 1;
    if (left <= 0) ended.push(e);
    else next.push({ ...e, left, turn });
  }
  return { list: next, ended };
}

/** Whether a spell somebody concentrates on can't have lasted that long, whoever it's on and whatever slot it took. */
export function overAfter(name: string, rounds: number): boolean {
  const found = findDef(name);
  if (!found) return false;
  const lasts = roundsOf(found.def, paramsOf(found.def, { pick: found.pick, level: found.def.lv ? 9 : undefined }));
  return lasts !== undefined && lasts <= rounds;
}

/** So many rounds went by, outside a fight. */
export function timePasses(list: readonly OwnEffect[], rounds: number): Changed {
  const ended = list.filter((e) => e.left !== undefined && e.left <= rounds);
  return { list: list.filter((e) => !ended.includes(e)).map((e) => (e.left === undefined ? e : { ...e, left: e.left - rounds })), ended };
}

/**
 * What a rest does: an hour goes by, or eight. A long rest also ends what
 * lasts until one, takes a level of exhaustion away and wears off the
 * penalty of coming back from the dead.
 */
export function afterRest(list: readonly OwnEffect[], rest: "shortRest" | "longRest"): Changed {
  const gone = rest === "longRest" ? HOURS(8) : HOURS(1);
  const ended: OwnEffect[] = [];
  const next: OwnEffect[] = [];
  for (const e of list) {
    const def = findDef(e.name)?.def;
    const less = rest === "longRest" ? easier(e) : undefined;
    if (less === null) ended.push(e);
    else if (less) next.push(less);
    else if (e.left !== undefined && e.left <= gone) ended.push(e);
    else if (rest === "longRest" && def && endsOf(def, paramsOf(def, e)).includes("rest")) ended.push(e);
    // Nobody concentrates through eight hours of sleep
    else if (rest === "longRest" && e.conc && !e.by) ended.push(e);
    else next.push(e.left === undefined ? e : { ...e, left: e.left - gone });
  }
  return { list: next, ended };
}

/** One level less; null: that was the last; undefined: it isn't that kind of thing. */
function easier(e: OwnEffect): OwnEffect | null | undefined {
  if (sameEffect(e.name, "Exhaustion")) {
    const level = Number(e.pick) || 1;
    return level > 1 ? { ...e, pick: String(level - 1) } : null;
  }
  if (sameEffect(e.name, "Back from the dead")) {
    const penalty = Number(String(e.pick ?? "4").replace(/\D/g, "")) || 4;
    return penalty > 1 ? { ...e, pick: `−${penalty - 1}` } : null;
  }
  return undefined;
}

/** Dice an effect gives when it starts ("1d4 + 4"), rolled. */
export function rollGift(dice: string | number, roller = new RandomDice()): { total: number; text: string } {
  if (typeof dice === "number") return { total: Math.max(0, dice), text: String(dice) };
  let total = 0;
  const text = dice.replace(/([+-]?)\s*(\d+)(?:d(\d+))?/g, (_m, sign: string, n: string, size: string | undefined) => {
    const values = size ? roller.roll(Number(n), Number(size)) : [Number(n)];
    const sum = values.reduce((a, b) => a + b, 0);
    total += sign === "-" ? -sum : sum;
    return `${sign ? `${sign === "-" ? "−" : "+"} ` : ""}${size ? `${n}d${size} [${values.join(", ")}]` : n}`;
  });
  return { total: Math.max(0, total), text };
}

/** Whether something on a turn happens by itself: hit points, with nothing to roll against or decide. */
export function byItself(t: TurnMod): boolean {
  return (t.heal !== undefined || t.temp !== undefined) && !t.damage && !t.save && !t.say;
}

/** What an effect does by itself at a point of its turn. */
export function turnsByItself(e: Pick<Active, "name" | "pick" | "level" | "num" | "own">, when: "start" | "end"): TurnMod[] {
  const found = findDef(e.name);
  const fx = e.own ?? (found ? fxOf(found.def, paramsOf(found.def, { ...e, pick: e.pick ?? found.pick })) : {});
  return listed(fx.turn).filter((t) => t.at === when && byItself(t));
}

/** The effects of a list that count: not the ones the player switched off, nor those DiceCloud's numbers have already. */
export function countingOf(list: readonly OwnEffect[], skip: readonly string[]): On[] {
  const off = new Set(skip.flatMap((n) => [keyOf(n), situationKey(n)]));
  return list.filter((e) => !e.place && !off.has(situationKey(e)) && !off.has(keyOf(findDef(e.name)?.def.name ?? e.name))).map(onOf);
}
