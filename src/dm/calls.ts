/**
 * Rolls that decide something, and what hangs on them: a spell somebody
 * cast, a sword that swings, a dragon's breath, a check the DM asks for.
 * Whoever did it only says who it's on. The DM rolls for the monsters, each
 * player for their own character on their own screen, and once everyone has,
 * it's dealt to and put on those it got.
 *
 * Pure functions on a plain record. callStore.ts keeps the records in the
 * DM's browser (what a monster rolls isn't for players) and does what
 * follows; what players still have to roll is on the scene (obr/openCalls.ts).
 */
import type { Cast, Dealt, Harm, Shot, Whose } from "../obr/ask";
import type { OpenCall } from "../obr/openCalls";
import { type Ability, type EffectDef, type Hit, type Params, diceAt, findDef, hitOf, isInstant, paramsOf, saveOf, titleOf } from "../rules";
import type { Advantage } from "../engine/rollCard";
import type { OwnEffect } from "../sheet/ownEffects";
import type { Ended } from "./fightStore";
import { reachedBy } from "./reach";

/** What they roll. */
export interface CallAsk {
  kind: "save" | "check";
  ability: Ability;
  /** A check with a skill: "perception", "sleight of hand". */
  skill?: string;
  /** ...or this one, if it's better at that (a contest). */
  or?: { ability: Ability; skill: string };
  adv?: Advantage;
  /** It's against a spell: Magic Resistance counts. */
  magic?: boolean;
}

/** One of those it's about. (Each ray of several is one of its own, also on the same creature.) */
export interface Called {
  whose: Whose;
  /** Its player rolls for it, on their own sheet: who that is. Without one the DM does. */
  player?: { id: string; name: string };
  /** Its player would, but isn't in the room. */
  away?: boolean;
  /** Which of several attacks this is. */
  ray?: number;
  /** The attack on it, and whether that missed. */
  toHit?: number;
  crit?: boolean;
  missed?: boolean;
  /** What it rolled itself. */
  total?: number;
  /** It saved, or its check is enough. Undefined: nobody knows yet. */
  ok?: boolean;
  /** Legendary Resistances it could still turn that into a success with. */
  legendary?: number;
  /** ...and it did. */
  resisted?: boolean;
  /** Sleep had too few hit points left for it. */
  spared?: boolean;
  /** It has Evasion (or what a stat block calls that): no damage instead of half, and half instead of all. */
  evasion?: string;
}

/** Hit points somebody lost or got, to give them back. */
export interface HpDone {
  token: string;
  name: string;
  hp: [before: number, after: number];
  temp?: [before: number, after: number];
  /** What kinds of damage it was: given back, a troll never burned. */
  kinds?: string[];
  /** Death saves a character failed because of it. */
  struck?: number;
}

/** Where an effect went, to take it back. */
export type Made =
  /** `who`: only these joined it, by their ids in the turn order. */
  | { on: "fight"; id: string; who?: string[] }
  /** Not where it went, but what it took the place of in the turn order: the spell its caster held before. */
  | { on: "instead"; of: Ended }
  /** `was`: what it took the place of there, the same one from before or another level of it. */
  | { on: "monster"; token: string; id: string; was?: OwnEffect[] }
  | { on: "sheet"; token?: string; character: string; player?: string; id: string; was?: OwnEffect[] }
  /** A condition on a token without a sheet or a stat block. */
  | { on: "condition"; token: string; key: string }
  /** Not an effect: whoever it's from concentrates on it now, as their sheet was told. */
  | { on: "held"; source: Whose; player: string; name: string }
  /** ...or stopped concentrating on it, as the DM said no. */
  | { on: "focus"; source: Whose; player: string; name: string };

/** Whose a character is, when only the DM can say (handOver.ts). */
export interface WhoseAsk {
  character: string;
  /** What it's called. */
  name: string;
  /** Whose its token is so far: the DM's, a player's who isn't here, or one's who doesn't have the character any more. */
  from: { id: string; name?: string; is: "dm" | "away" | "without" };
  /** Those who have it. */
  to: { id: string; name: string }[];
}

export interface CallDone {
  at: number;
  /** What came of it, a line for each. */
  lines: string[];
  made?: Made[];
  hp?: HpDone[];
  /** What a player asked for: who it's on now, as far as players see them. */
  on?: string[];
  /** The DM said no. */
  refused?: boolean;
  undone?: boolean;
}

export interface Call {
  id: string;
  at: number;
  /** The room it's for: this browser may be the GM's of several. */
  room?: string;
  /** "Fireball", "Greataxe", "Perception check". */
  title: string;
  /** Whoever did it. */
  source?: Whose;
  /** The player whose character that is. */
  player?: { id: string; name: string };
  /** It has to hit. `bonus`: for the DM to roll it, when it isn't rolled yet. */
  attack?: { how: "melee" | "ranged" | "weapon"; bonus?: number };
  asked?: CallAsk;
  dc?: number;
  /** So many hit points of creatures, the ones with the fewest first (Sleep). */
  pool?: { dice?: string; total?: number };
  who: Called[];
  /** What it puts on those it gets. */
  cast?: Omit<Cast, "targets" | "dealt" | "ask" | "strike" | "fresh">;
  /** What it does to their hit points. */
  harm?: Harm;
  /** The save is only against its damage: it's on them anyway (whoever jumps back from a wall of fire is still in it). */
  stays?: boolean;
  /** The effect's number is what the damage came to. */
  numFromHarm?: boolean;
  /** The DM doesn't want its damage taken off. */
  keepHp?: boolean;
  /** Only the DM knows of it. */
  secret?: boolean;
  /** Whoever did it is hidden on the map: players aren't told who it was. */
  unseen?: boolean;
  /** The DM asked for it: nothing follows, only how everyone did. */
  plain?: boolean;
  /** Not a roll: the DM calls a rest, and each character's player takes it. */
  rest?: "shortRest" | "longRest";
  /** For a monster that lost hit points: what a failure means. */
  then?: "concentration" | "fortitude";
  /** ...and how many it had before that: once it has them back, there's nothing to save against. */
  was?: number;
  /** It came by itself (an aura, a troll's regeneration), and only the DM can say whether it applies: "Only if they can see it." Nobody is asked before that. */
  maybe?: string;
  /** A player wants this on somebody who isn't theirs: the DM puts it on them, changes it, or says no (requests.ts). `maybe` is what the DM is told. */
  request?: boolean;
  /** ...and on their own character it is already: that effect of the turn order, which the others join. `apart`: beside it, as the DM changed something about it. */
  joins?: string;
  apart?: boolean;
  /** ...and the DM made something else of it: what the player had asked for. */
  wanted?: Wanted;
  /** Not a roll: whose a character's tokens are. */
  whose?: WhoseAsk;
  /** An aura: how near they are to it. */
  near?: number;
  /** ...and what's remembered of whoever saves: they're safe from it for a day. */
  aura?: string;
  /** What its stat block says about it. */
  words?: string;
  /** The DM decides by hand: nothing happens by itself any more. */
  held?: boolean;
  /** Whoever cast it hears how it went right away, so they needn't be told apart. */
  quiet?: boolean;
  /** What follows is being done right now, since when. */
  busy?: number;
  done?: CallDone;
}

/** What a request is about: the DM may change all of it. */
export type Wanted = Pick<Call, "title" | "source" | "dc" | "who" | "cast" | "harm" | "secret" | "joins" | "apart">;

/** What has to be known before something is on somebody, or hurts them. */
export interface Parts {
  attack?: Call["attack"];
  asked?: CallAsk;
  pool?: Call["pool"];
  harm?: Harm;
  stays?: boolean;
}

/** An entry's dice as they'll be rolled, with nothing left to work out: "8d6", three rays of "2d6". */
export function scaledHit(def: EffectDef, told: { pick?: string; level?: number; num?: number; characterLevel?: number }): Hit | undefined {
  const p = paramsOf(def, told);
  const hit = hitOf(def, p);
  if (!hit) return undefined;
  const at = { above: Math.max(0, p.level - (def.lv ?? p.level)), characterLevel: told.characterLevel, num: p.num };
  const one = (h: Hit): Hit => {
    const { dice, times } = diceAt(h, at);
    const out: Hit = { ...h, dice, times: times > 1 ? times : undefined, and: h.and && one(h.and) };
    delete out.up;
    delete out.every;
    delete out.cantrip;
    delete out.timesUp;
    return out;
  };
  return plainly(one(hit));
}

/** Without what's undefined: a record is compared and stored as it is. */
export function plainly<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** What decides who something of the library gets: the attack, the save, or how far its hit points reach. Nothing, for those who want it. */
export function decidesOf(def: EffectDef | undefined, p: Params | undefined, hit: Pick<Hit, "attack" | "save" | "what"> | undefined): { attack?: "melee" | "ranged" | "weapon"; save?: Ability; pool?: boolean } {
  if (!def || !p || def.on === "self" || def.on === "ally") return {};
  return { attack: hit?.attack ?? def.attack, save: saveOf(def, p) ?? hit?.save, pool: !!hit?.what || undefined };
}

/**
 * What a cast needs before it's on anyone, and what it deals them. What the
 * library knows comes from there; the rest from the card of whoever rolled it.
 */
export function partsOf(cast: Pick<Cast, "name" | "pick" | "level" | "num" | "own" | "dealt" | "ask" | "rolled" | "strike">): Parts {
  const found = cast.own ? undefined : findDef(cast.name);
  // (A net or a club may be called like something else in there)
  const def = cast.strike && found?.def.kind !== "spell" ? undefined : found?.def;
  const told = { ...cast, pick: cast.pick ?? found?.pick };
  const p = def && paramsOf(def, told);
  const hit = def && p ? hitOf(def, p) : undefined;
  const d = decidesOf(def, p, hit);
  const save = d.save ?? cast.ask?.save;
  const attack = d.attack ?? cast.ask?.attack;
  const out: Parts = {};
  if (attack) out.attack = { how: attack };
  if (save) out.asked = { kind: "save", ability: save, magic: def?.kind === "spell" || undefined };
  if (cast.ask?.contest) out.asked = { kind: "check", ability: "strength", skill: "athletics", or: { ability: "dexterity", skill: "acrobatics" } };
  if (def && p && d.save && !saveOf(def, p) && !isInstant(def, p)) out.stays = true;
  if (d.pool) out.pool = { total: cast.rolled?.pool };
  if (cast.dealt?.length && !hit?.what) {
    // (A weapon that also asks for a save: the save isn't against the sword)
    const by = hit?.attack ? "attack" : hit?.save ? "save" : attack ? "attack" : save ? "save" : undefined;
    out.harm = plainly({ by, dealt: cast.dealt, half: hit?.half ?? cast.ask?.half, plain: hit ? hit.plain : cast.ask?.plain });
  }
  return out;
}

/** Whether anything has to be known first. */
export const decidesAnything = (p: Parts): boolean => !!(p.attack || p.asked || p.pool);

/** What the attacks on each came to, against what each has: hit points for a pool, AC for an attack. */
export function judged(call: Pick<Call, "attack" | "pool" | "harm">, who: readonly Called[], known: readonly ({ ac?: number; hp?: number } | undefined)[]): Called[] {
  const reach = call.pool?.total !== undefined ? reachedBy(call.pool.total, known.map((k) => k?.hp)) : undefined;
  return who.map((w, i) => {
    const out = { ...w };
    const k = known[i];
    if (reach && k?.hp !== undefined) out.spared = !reach[i];
    const shot = call.harm?.dealt?.[(w.ray ?? 1) - 1] ?? (call.harm?.dealt?.length === 1 ? call.harm.dealt[0] : undefined);
    if (call.attack && out.toHit === undefined && shot?.toHit !== undefined) {
      out.toHit = shot.toHit;
      out.crit = shot.crit || undefined;
      if (shot.fumble) out.missed = true;
    }
    if (call.attack && out.toHit !== undefined && out.missed === undefined) {
      if (out.crit) out.missed = false;
      else if (k?.ac !== undefined) out.missed = out.toHit < k.ac;
    }
    return out;
  });
}

/** Nobody knows yet how it goes for this one. */
export function undecided(call: Pick<Call, "attack" | "asked" | "pool" | "rest">, w: Called): boolean {
  if (call.rest) return w.ok === undefined;
  if (call.pool) return w.spared === undefined;
  if (call.attack && w.missed === undefined) return true;
  return !!call.asked && !w.missed && w.ok === undefined;
}

/** Those somebody still has to roll a save (or a check) for. */
export function toRoll(call: Pick<Call, "attack" | "asked" | "pool" | "rest" | "who">): { w: Called; i: number }[] {
  if (!call.asked && !call.rest) return [];
  // (Whoever the attack missed needn't; whoever it isn't known for might)
  return call.who.flatMap((w, i) => (w.missed || w.spared || w.ok !== undefined || w.total !== undefined || (call.attack && w.missed === undefined) ? [] : [{ w, i }]));
}

/** Nothing is left to roll or to say. (A check the DM asked for without a DC: once everyone has rolled.) */
export const isDecided = (call: Pick<Call, "attack" | "asked" | "pool" | "rest" | "who" | "plain">): boolean => call.who.every((w) => !undecided(call, w) || (!!call.plain && w.total !== undefined));

/** The effect isn't on this one: it was missed, it saved, or it's out of reach. */
export const avoided = (call: Pick<Call, "attack" | "asked" | "pool" | "stays">, w: Called): boolean => (!!call.attack && !!w.missed) || (!!call.asked && !call.stays && !!w.ok) || (!!call.pool && !!w.spared);

/** The damage misses this one, or is less for it. */
export const sparedHarm = (call: Pick<Call, "harm" | "attack" | "asked">, w: Called): boolean => {
  const by = call.harm?.by;
  return by === "attack" ? !!w.missed : by === "save" ? !!w.ok || !!w.missed : false;
};

const halved = (list: readonly Dealt[]) => list.map((d) => (d.heal ? d : { ...d, amount: Math.floor(d.amount / 2) })).filter((d) => d.amount > 0);

/** What a shot deals to one of them, and why that isn't all of it: "saved", "missed", "Evasion". */
export function shareOf(call: Pick<Call, "harm" | "attack" | "asked">, w: Called, shot: Shot | undefined): { parts: Dealt[]; spared?: string } {
  if (!shot || !call.harm) return { parts: [] };
  if (!sparedHarm(call, w)) return w.evasion ? { parts: halved(shot.full), spared: w.evasion } : { parts: shot.full };
  if (w.missed) return { parts: onSpared(call.harm, shot, true), spared: "missed" };
  return w.evasion ? { parts: [], spared: `saved, ${w.evasion}` } : { parts: onSpared(call.harm, shot, false), spared: "saved" };
}

/** What a shot deals to somebody it doesn't get fully. */
export function onSpared(harm: Pick<Harm, "half" | "by">, shot: Shot, missed: boolean): Dealt[] {
  if (shot.spared) return shot.spared;
  if (missed || !harm.half) return [];
  return halved(shot.full);
}

/** Whether a save halves its damage: that's what Evasion is about. */
export const halves = (harm: Harm | undefined): boolean => harm?.by === "save" && (!!harm.half || !!harm.dealt?.some((s) => s.spared?.length));

/** For players' browsers: what of it their characters still have to roll, or that it waits for the DM's yes. Nothing of anybody else, and no DC if they aren't told. */
export function openCallOf(call: Call, showDc: boolean): OpenCall | undefined {
  // (As the player asked for it: what the DM makes of it isn't for them yet)
  if (call.request && call.player && !call.done) {
    const { title, source, who } = call.wanted ?? call;
    return plainly({ id: call.id, at: call.at, title, from: source?.name, who: [], waits: { p: call.player.id, on: who.map((w) => ({ n: w.whose.name ?? "someone", t: w.whose.token, c: w.whose.character })) } });
  }
  if (call.done || call.maybe || !(call.asked || call.rest)) return undefined;
  const who = toRoll(call).flatMap(({ w }) => (w.player && w.whose.character ? [{ p: w.player.id, c: w.whose.character, n: w.whose.name ?? "Your character" }] : []));
  // Two rays on the same one: one roll at a time
  const each = who.filter((x, i) => who.findIndex((y) => y.c === x.c) === i);
  if (!each.length) return undefined;
  const { asked } = call;
  return plainly({
    id: call.id,
    at: call.at,
    title: call.secret ? "Something" : call.title,
    from: call.secret || call.unseen || call.plain ? undefined : call.source?.name,
    asked: asked && { kind: asked.kind, ability: asked.ability, skill: asked.skill, or: asked.or, adv: asked.adv || undefined },
    rest: call.rest,
    dc: showDc && !call.secret ? call.dc : undefined,
    plain: call.plain,
    who: each,
  });
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Dexterity save", "Stealth check", "Athletics or Acrobatics check". */
export const askWords = (a: Pick<CallAsk, "kind" | "ability" | "skill" | "or">): string => (a.skill ? `${cap(a.skill)}${a.or ? ` or ${cap(a.or.skill)}` : ""} check` : `${cap(a.ability)} ${a.kind}`);

/** "28 fire", "9 slashing and 4 fire", "12 hit points". */
export function dealtWords(list: readonly Dealt[]): string {
  const parts = list.map((d) => `${d.amount} ${d.heal ? (d.amount === 1 ? "hit point" : "hit points") : (d.type ?? "damage")}`);
  return parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** An effect that's only damage or healing: nothing of it stays on anyone. */
export function leavesNothing(cast: Pick<Cast, "name" | "own" | "pick" | "level" | "conds" | "strike"> | undefined): boolean {
  if (!cast || cast.strike) return true;
  if (cast.own || cast.conds?.length) return false;
  const found = findDef(cast.name);
  return !found || isInstant(found.def, paramsOf(found.def, { ...cast, pick: cast.pick ?? found.pick }));
}

const listed = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** How it went, for whoever did it: who it got, without a monster's numbers. Undefined: there was nothing to decide. */
export function outcomeText(call: Call): string | undefined {
  const names = (ok: (w: Called) => boolean) => [...new Set(call.who.filter(ok).map((w) => w.whose.name ?? "someone"))];
  const parts: string[] = [];
  if (call.attack) {
    const hit = names((w) => !w.missed);
    // (One ray hit it, and another missed)
    const missed = names((w) => !!w.missed).filter((n) => !hit.includes(n));
    if (hit.length) parts.push(`hits ${listed(hit)}`);
    if (missed.length) parts.push(`misses ${listed(missed)}`);
  }
  if (call.asked) {
    const [failed, saved] = [names((w) => !w.missed && !w.ok), names((w) => !w.missed && !!w.ok)];
    const contest = !!call.asked.or;
    if (failed.length) parts.push(contest ? `it works on ${listed(failed)}` : `${listed(failed)} failed the save`);
    if (saved.length) parts.push(contest ? `${listed(saved)} held out` : `${listed(saved)} saved`);
  }
  if (call.pool) {
    const got = names((w) => !w.spared);
    parts.push(got.length ? `it reaches ${listed(got)}` : "it reaches nobody");
  }
  if (!parts.length && call.harm) parts.push(`${call.harm.dealt?.[0]?.full[0]?.heal ? "heals" : "hits"} ${listed(names(() => true))}`);
  if (!parts.length) return undefined;
  return `${call.title}${call.attack || !(call.asked || call.pool) ? " " : ": "}${parts.join("; ")}.`;
}

/** What a player hears of what they asked the DM for. */
export function answerText(call: Pick<Call, "title" | "who" | "wanted" | "secret" | "done">): string {
  const { title, who } = call.wanted ?? call;
  const asked = `${title} on ${whoOf({ who })}`;
  if (call.done?.refused) return `The GM says no to ${asked}.`;
  const on = call.done?.on ?? [];
  if (call.secret || !on.length) return `The GM takes it from here: ${asked}.`;
  return `The GM put ${call.title} on ${listed([...new Set(on)])}${call.title === title ? "" : ` instead of ${title}`}.`;
}

/** "Goblin 2 and Goblin 3": those it's about, each once. */
export const whoOf = (call: Pick<Call, "who">): string => listed([...new Set(call.who.map((w) => w.whose.name ?? "someone"))]);

/** What a call is called: the spell with its choice. */
export const callTitle = (cast: Pick<Cast, "name" | "pick" | "title">): string => cast.title ?? titleOf(cast.name, cast.pick);

/** How a group did at a check the DM asked for: it succeeds if at least half of it does. */
export function groupResult(call: Pick<Call, "who" | "dc" | "asked" | "plain">): { ok: number; of: number; success: boolean } | undefined {
  if (!call.plain || call.asked?.kind !== "check" || call.dc === undefined || call.who.length < 2 || call.who.some((w) => w.ok === undefined)) return undefined;
  const ok = call.who.filter((w) => w.ok).length;
  return { ok, of: call.who.length, success: ok * 2 >= call.who.length };
}
