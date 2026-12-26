/**
 * What a roll from a sheet does to others, read from its card: each attack
 * with its damage, or one blast for everybody, and the save it asks for.
 */
import type { RollCard, RollEntry } from "../engine/rollCard";
import type { CastAsk, Dealt, Shot } from "../obr/ask";
import { ABILITIES, type Ability, type AttackKind } from "../rules";

export interface ShotsRead {
  shots: Shot[];
  /** The save against it, and its DC, if the card says so. */
  save?: Ability;
  dc?: number;
  /** Half damage on a successful save. */
  half?: boolean;
  /** It heals, and does nothing else. */
  heals?: boolean;
}

const abilityOf = (stat: string | undefined): Ability | undefined => ABILITIES.find((a) => !!stat && a.startsWith(stat.trim().toLowerCase().slice(0, 3)));

const dealt = (e: RollEntry): Dealt | undefined => {
  if ((e.kind !== "damage" && e.kind !== "healing") || e.appliedToSelf) return undefined;
  const amount = typeof e.total === "number" ? e.total : NaN;
  if (!Number.isFinite(amount) || amount < 0) return undefined;
  return e.kind === "healing" ? { amount, heal: true } : { amount, type: e.damageType || undefined };
};

export function readShots(card: Pick<RollCard, "entries">): ShotsRead {
  const out: ShotsRead = { shots: [] };
  let shot: Shot | undefined;
  /** Under "On miss" or "On successful save": only for those it doesn't get. */
  let spared = false;
  const now = () => {
    if (!shot) {
      shot = { full: [] };
      out.shots.push(shot);
    }
    return shot;
  };
  for (const e of card.entries) {
    if (e.kind === "attack" && typeof e.total === "number") {
      shot = { toHit: e.total, crit: e.crit || undefined, fumble: e.fumble || undefined, full: [] };
      out.shots.push(shot);
      spared = false;
    } else if (e.kind === "branch") {
      spared = /miss|successful save/i.test(e.label ?? "");
      if (spared) now().spared ??= [];
    } else if (e.kind === "dc") {
      out.dc ??= e.dc;
      out.save ??= abilityOf(e.stat);
      spared = false;
    } else {
      const d = dealt(e);
      if (!d) continue;
      const s = now();
      if (spared) {
        s.spared = [...(s.spared ?? []), d];
        continue;
      }
      s.full.push(d);
      if (e.dc === undefined && !e.saveNote) continue;
      // "half (14) on a successful save", "no damage on a successful save", "7 on a successful save"
      out.dc ??= e.dc;
      out.save ??= abilityOf(e.stat);
      if (/^half/i.test(e.saveNote ?? "")) out.half = true;
      const some = /^(\d+) on a successful save/i.exec(e.saveNote ?? "");
      if (some) s.spared = [...(s.spared ?? []), { ...d, amount: Number(some[1]) }];
    }
  }
  out.shots = out.shots.filter((s) => s.toHit !== undefined || s.full.length || s.spared?.length);
  const all = out.shots.flatMap((s) => s.full);
  if (all.length && all.every((d) => d.heal)) out.heals = true;
  return out;
}

/** What the DM's browser is told of it, for what the library doesn't know. */
export function askOf(read: ShotsRead, kinds: readonly AttackKind[] | undefined, spell: boolean): CastAsk | undefined {
  const attack = read.shots.some((s) => s.toHit !== undefined) ? (kinds?.includes("ranged") ? ("ranged" as const) : spell ? ("melee" as const) : ("weapon" as const)) : undefined;
  if (!attack && !read.save) return undefined;
  return { attack, save: read.save, half: read.half, plain: spell ? undefined : true };
}

/**
 * What a sheet rolled, ray by ray. Some cards have one number for all the
 * darts of Magic Missile: then each has its part of it.
 */
export function perRay(dealt: readonly Shot[], rays: number): Shot[] {
  const [one] = dealt;
  if (dealt.length !== 1 || rays < 2 || one.toHit !== undefined || one.spared || !one.full.length) return [...dealt];
  if (one.full.length === rays) return one.full.map((d) => ({ full: [d] }));
  if (one.full.length > 1) return [...dealt];
  const { amount, ...rest } = one.full[0];
  return Array.from({ length: rays }, (_, i) => ({ full: [{ ...rest, amount: Math.floor(amount / rays) + (i < amount % rays ? 1 : 0) }] }));
}
