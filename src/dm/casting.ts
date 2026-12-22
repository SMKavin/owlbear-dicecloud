/**
 * The damage and healing of a spell from the library: rolled at the level
 * it's cast, and dealt to whoever it's on (half on a save, if it says so).
 * For monsters' spells, and for anything a sheet has no dice for.
 */
import type { Whose } from "../obr/ask";
import { publishCard } from "../obr/rollLog";
import { applyToTokens } from "../obr/tokens";
import { type EffectDef, type Hit, type Params, diceAt, hitOf, paramsOf } from "../rules";
import { type HpChange, changeHpOf, loadCombat, whoIs } from "./fightStore";
import type { RollCard, RollEntry } from "../engine/rollCard";
import { type Roller, cardOf, rollDice } from "./rolls";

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

/** Roll it. `crits`: which of its rays hit critically (for one roll: the first). */
export function rollHit(def: EffectDef, told: HitTold, crits: readonly (boolean | undefined)[] = []): HitRoll | undefined {
  const p = paramsOf(def, told);
  const hit = hitOf(def, p);
  if (!hit) return undefined;
  const at = { above: levelAbove(def, p), characterLevel: told.characterLevel, num: p.num };
  const { dice, times } = diceAt(hit, at);
  const rolls: HitRoll["rolls"] = [];
  for (let i = 0; i < Math.max(1, times); i++) {
    const crit = !!crits[i] && !hit.heal && !hit.what;
    const r = rollDice(dice, crit);
    if (!r) return undefined;
    const and = hit.and ? rollDice(diceAt(hit.and, at).dice, crit) : undefined;
    rolls.push({ ...r, type: hit.type, heal: hit.heal, crit, and: and && { ...and, type: hit.and!.type } });
  }
  return { rolls, hit };
}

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

/**
 * Who a spell like Sleep reaches: it has so many hit points of creatures,
 * and takes the ones with the fewest first. Someone at 0 is out already.
 */
export function reachedBy(pool: number, hp: readonly (number | undefined)[]): boolean[] {
  const out = hp.map(() => false);
  let left = pool;
  const order = hp.flatMap((v, i) => (v !== undefined && v > 0 ? [{ v, i }] : [])).sort((a, b) => a.v - b.v);
  for (const { v, i } of order) {
    if (v > left) break;
    out[i] = true;
    left -= v;
  }
  return out;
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
      : `${name}: ${c.after < c.before ? `${c.before - c.after} damage` : c.after > c.before ? `${c.after - c.before} hit points` : "nothing"}${spared ? ` (${spared})` : ""}${c.note ? ` (${c.note})` : ""}${c.after <= 0 && c.before > 0 ? ", down" : ""}${c.dc ? `, concentration save DC ${c.dc}` : ""}.`;

/** Roll a spell's dice, deal them to these creatures, and put it all on one card. Returns what became of each. */
export async function castHit(roller: Roller, title: string, def: EffectDef, told: HitTold, targets: readonly HitTarget[], subtitle?: string): Promise<{ card: RollCard; lines: string[]; total: number } | undefined> {
  const r = rollHit(
    def,
    told,
    targets.map((t) => t.crit),
  );
  if (!r) return undefined;
  const lines: string[] = [];
  if (targets.length && !r.hit.what) {
    const state = await loadCombat();
    const shares = sharesOf(r, targets);
    const ids = targets.map((t) => (state ? whoIs(state, t.whose)?.id : undefined));
    const inFight = await changeHpOf(ids.flatMap((id, i) => (id ? shares[i].map((s) => ({ id, amount: s.amount, kind: s.heal ? ("healing" as const) : ("damage" as const), harm: { type: s.type, magical: !r.hit.plain } })) : [])));
    const told = new Set<string>();
    for (const [i, t] of targets.entries()) {
      const id = ids[i];
      const name = t.whose.name ?? "Someone";
      if (id) {
        // (Several rays on one creature: what they did together)
        const spared = ids.every((x, k) => x !== id || targets[k].saved);
        if (!told.has(id)) lines.push(changeText(name, inFight.get(id), spared ? (r.hit.attack ? "missed" : "saved") : undefined));
        told.add(id);
        continue;
      }
      if (!t.whose.token) {
        lines.push(`${name} has no token here to take it.`);
        continue;
      }
      for (const s of shares[i]) lines.push(...(await applyToTokens([t.whose.token], s.amount, s.heal ? "healing" : "damage", s.type, !r.hit.plain)).map((x) => (x.skipped ? `${x.name}: ${x.skipped}.` : `${x.name}: ${x.before} → ${x.after} hit points${x.note ? ` (${x.note})` : ""}.`)));
    }
  }
  const card = cardOf(roller, title, [...hitEntries(r), ...lines.map((text): RollEntry => ({ kind: "info", text, why: true }))], subtitle);
  void publishCard(card, roller.player);
  return { card, lines, total: r.rolls.reduce((s, x) => s + x.total + (x.and?.total ?? 0), 0) };
}
