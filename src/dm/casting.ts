/**
 * The damage and healing of a spell from the library: rolled at the level
 * it's cast, and dealt to whoever it's on (half on a save, if it says so).
 * For monsters' spells, and for anything a sheet has no dice for.
 */
import type { Dealt, Shot, Whose } from "../obr/ask";
import { publishCard } from "../obr/rollLog";
import { applyToTokens } from "../obr/tokens";
import { type EffectDef, type Hit, type Params, diceAt, hitOf, paramsOf } from "../rules";
import { type HpDone, scaledHit } from "./calls";
import { type HpChange, changeHpOf, loadCombat, whoIs } from "./fightStore";
import type { RollCard, RollEntry } from "../engine/rollCard";
import { reachedBy } from "./reach";
import { type Roller, cardOf, rollDice } from "./rolls";

export { reachedBy };

export interface HitTold {
  pick?: string;
  level?: number;
  num?: number;
  /** For a cantrip's dice. */
  characterLevel?: number;
}

export interface HitRoll {
  /** One for each ray or dart, or one for everybody. */
  rolls: { total: number; breakdown: string; type?: string; heal?: boolean; crit?: boolean; and?: { total: number; breakdown: string; type?: string } }[];
  hit: Hit;
}

const levelAbove = (def: EffectDef, p: Params) => Math.max(0, p.level - (def.lv ?? p.level));

/** The dice in words, as they'll be rolled: "8d6 fire", "3 × 1d4 + 1 force". */
export function hitText(def: EffectDef, told: HitTold): string | undefined {
  const p = paramsOf(def, told);
  const hit = hitOf(def, p);
  if (!hit) return undefined;
  const say = (h: Hit) => {
    const { dice, times } = diceAt(h, { above: levelAbove(def, p), characterLevel: told.characterLevel, num: p.num });
    return `${times > 1 ? `${times} × ` : ""}${dice.replace(/-/g, "−")} ${h.what ?? (h.heal ? "hit points" : (h.type ?? "damage"))}`;
  };
  return hit.and ? `${say(hit)} and ${say(hit.and)}` : say(hit);
}

/** Roll dice with nothing left to work out (see scaledHit). `crits`: which of its rays hit critically (for one roll: the first). */
export function rollScaled(hit: Hit, crits: readonly (boolean | undefined)[] = []): HitRoll | undefined {
  const rolls: HitRoll["rolls"] = [];
  for (let i = 0; i < Math.max(1, hit.times ?? 1); i++) {
    const crit = !!crits[i] && !hit.heal && !hit.what;
    const r = rollDice(hit.dice, crit);
    if (!r) return undefined;
    const and = hit.and ? rollDice(hit.and.dice, crit) : undefined;
    rolls.push({ ...r, type: hit.type, heal: hit.heal, crit, and: and && { ...and, type: hit.and!.type } });
  }
  return { rolls, hit };
}

/** The same for an entry of the library, at the level it's cast. */
export function rollHit(def: EffectDef, told: HitTold, crits: readonly (boolean | undefined)[] = []): HitRoll | undefined {
  const hit = scaledHit(def, told);
  return hit && rollScaled(hit, crits);
}

/** A roll as shots, like the ones that come from a sheet. */
export const shotsFrom = (r: HitRoll): Shot[] => r.rolls.map((x) => ({ crit: x.crit || undefined, full: [{ amount: x.total, type: x.type, heal: x.heal || undefined }, ...(x.and ? [{ amount: x.and.total, type: x.and.type }] : [])] }));

/** The rolls, for a card. */
export function hitEntries(r: HitRoll): RollEntry[] {
  return r.rolls.flatMap((x, i): RollEntry[] => {
    const label = r.rolls.length > 1 ? `${i + 1}` : undefined;
    const kind = r.hit.what ? ("roll" as const) : x.heal ? ("healing" as const) : ("damage" as const);
    return [
      { kind, label: kind === "roll" ? r.hit.what : label, breakdown: x.breakdown, total: x.total, damageType: x.type, crit: x.crit || undefined, stat: r.hit.save && !i ? r.hit.save.replace(/^./, (c) => c.toUpperCase()) : undefined, saveNote: r.hit.save && !i ? (r.hit.half ? "half on a success" : "none on a success") : undefined },
      ...(x.and ? [{ kind: "damage" as const, breakdown: x.and.breakdown, total: x.and.total, damageType: x.and.type }] : []),
    ];
  });
}

export interface HitTarget {
  whose: Whose;
  /** It made its save, or the attack missed. */
  saved?: boolean;
  /** The attack on it was a critical hit. */
  crit?: boolean;
}

/** How many attacks, rays or darts it is: a roll for each. 1: one roll for everybody. */
export function timesOf(def: EffectDef, told: HitTold): number {
  const p = paramsOf(def, told);
  const hit = hitOf(def, p);
  return hit ? Math.max(1, diceAt(hit, { above: levelAbove(def, p), characterLevel: told.characterLevel, num: p.num }).times) : 1;
}

/** What each of them takes: rays and darts one after the other, everything else for all alike. */
export function sharesOf(r: HitRoll, targets: readonly HitTarget[]): { amount: number; type?: string; heal?: boolean }[][] {
  const out: { amount: number; type?: string; heal?: boolean }[][] = targets.map(() => []);
  if (!targets.length) return out;
  const one = (x: { total: number; type?: string; heal?: boolean }, t: number) => {
    const amount = targets[t].saved && !x.heal ? (r.hit.half ? Math.floor(x.total / 2) : 0) : x.total;
    if (amount > 0) out[t].push({ amount, type: x.type, heal: x.heal });
  };
  r.rolls.forEach((x, i) => {
    const whom = r.rolls.length > 1 ? [i % targets.length] : targets.map((_, t) => t);
    for (const t of whom) {
      one(x, t);
      if (x.and) one(x.and, t);
    }
  });
  return out;
}

/** `spared`: "saved", or "missed". */
const changeText = (name: string, c: HpChange | Error | undefined, spared?: string) =>
  c === undefined
    ? `${name}: nothing${spared ? ` (${spared})` : ""}.`
    : c instanceof Error
      ? c.message
      : `${name}: ${c.after < c.before ? `${c.before - c.after} damage` : c.after > c.before ? `${c.after - c.before} hit points` : c.temp && c.temp[1] < c.temp[0] ? `${c.temp[0] - c.temp[1]} off its temporary hit points` : "nothing"}${spared ? ` (${spared})` : ""}${c.note ? ` (${c.note})` : ""}${c.after <= 0 && c.before > 0 ? ", down" : ""}${c.dc ? `, concentration save DC ${c.dc}` : ""}.`;

/** What somebody takes, or gets. */
export interface Share {
  whose: Whose;
  parts: readonly Dealt[];
  /** Why it isn't all of it: "saved", "missed". */
  spared?: string;
  /** From a critical hit. */
  crit?: boolean;
}

const kindsOf = (parts: readonly Dealt[]) => {
  const kinds = [...new Set(parts.flatMap((p) => (p.type && !p.heal && p.amount > 0 ? [p.type] : [])))];
  return kinds.length ? kinds : undefined;
};

/** Take it off their hit points (or give it), in the turn order or on their tokens. A line for each, and how to undo it. */
export async function dealTo(list: readonly Share[], magical = true): Promise<{ lines: string[]; hp: HpDone[] }> {
  const lines: string[] = [];
  const hp: HpDone[] = [];
  const state = await loadCombat();
  const ids = list.map((s) => (state ? whoIs(state, s.whose)?.id : undefined));
  const inFight = await changeHpOf(ids.flatMap((id, i) => (id ? list[i].parts.filter((p) => p.amount > 0).map((p) => ({ id, amount: p.amount, kind: p.heal ? ("healing" as const) : ("damage" as const), harm: { type: p.type, magical, crit: list[i].crit } })) : [])));
  const told = new Set<string>();
  for (const [i, s] of list.entries()) {
    const id = ids[i];
    const name = s.whose.name ?? "Someone";
    if (id) {
      // (Several rays on one creature: what they did together)
      const spared = ids.every((x, k) => x !== id || list[k].spared) ? s.spared : undefined;
      if (told.has(id)) continue;
      told.add(id);
      const c = inFight.get(id);
      lines.push(changeText(name, c, spared));
      if (c && !(c instanceof Error) && c.token && (c.before !== c.after || (c.temp && c.temp[0] !== c.temp[1]) || c.struck)) hp.push({ token: c.token, name, hp: [c.before, c.after], temp: c.temp, struck: c.struck, kinds: kindsOf(list.flatMap((x, k) => (ids[k] === id ? x.parts : []))) });
      continue;
    }
    if (!s.whose.token) {
      lines.push(`${name} has no token here to take it.`);
      continue;
    }
    if (!s.parts.length) lines.push(`${name}: nothing${s.spared ? ` (${s.spared})` : ""}.`);
    for (const [k, p] of s.parts.entries()) {
      // (Steel and fire in one blow: it's hurt once)
      for (const x of await applyToTokens([s.whose.token], p.amount, p.heal ? "healing" : "damage", p.type, magical, s.crit, k > 0)) {
        lines.push(x.skipped ? `${x.name}: ${x.skipped}.` : `${x.name}: ${x.before} → ${x.after} hit points${s.spared ? ` (${s.spared})` : ""}${x.note ? ` (${x.note})` : ""}.`);
        if (x.before !== undefined && x.after !== undefined) hp.push({ token: s.whose.token, name, hp: [x.before, x.after], temp: x.tempBefore !== undefined && x.tempAfter !== undefined ? [x.tempBefore, x.tempAfter] : undefined, struck: x.struck, kinds: kindsOf([p]) });
      }
    }
  }
  return { lines, hp };
}

/** Roll a spell's dice, deal them to these creatures, and put it all on one card. Returns what became of each. */
export async function castHit(roller: Roller, title: string, def: EffectDef, told: HitTold, targets: readonly HitTarget[], subtitle?: string): Promise<{ card: RollCard; lines: string[]; total: number } | undefined> {
  const r = rollHit(
    def,
    told,
    targets.map((t) => t.crit),
  );
  if (!r) return undefined;
  const shares = sharesOf(r, targets);
  const { lines } = targets.length && !r.hit.what ? await dealTo(targets.map((t, i) => ({ whose: t.whose, parts: shares[i], spared: t.saved ? (r.hit.attack ? "missed" : "saved") : undefined })), !r.hit.plain) : { lines: [] };
  const card = cardOf(roller, title, [...hitEntries(r), ...lines.map((text): RollEntry => ({ kind: "info", text, why: true }))], subtitle);
  void publishCard(card, roller.player);
  return { card, lines, total: r.rolls.reduce((s, x) => s + x.total + (x.and?.total ?? 0), 0) };
}
