/**
 * What follows on a roll from a sheet: effects that end because the
 * character attacked, cast a spell or used them up, and the effect the spell
 * or feature itself puts on somebody. (AfterRoll.tsx shows what's left to
 * decide.)
 */
import type { RollCard, RollEntry } from "../../engine/rollCard";
import type { Offer } from "../../engine/situation";
import { did, tellSheet } from "../../dm/fightStore";
import { ask, THE_GM, type Whose } from "../../obr/ask";
import type { RollAftermath } from "../../obr/makeRoll";
import { type AttackKind, type EffectDef, type Ending, type Hit, diceAt, endsWith, findDef, growsWithSlot, hitOf, isInstant, onlyOffers, paramsOf, sameEffect, titleOf } from "../../rules";
import { type ExtraPart, doubled } from "../../sheet/rollJobs";
import { askOf, readShots } from "../../sheet/shots";
import type { CharacterStore } from "../../sheet/store";
import type { OnCharacter } from "../../sheet/onCharacter";
import { rollGift } from "../../sheet/ownEffects";
import { getSceneSnapshot } from "../sceneStore";
import { type Caster, casterOfSheet, dcFor, numFor, pickFor } from "./caster";
import type { EffectStart } from "./EffectWindow";
import { type From, type Placed, placeEffect } from "./place";

/** The entry an action or a spell of the sheet stands for: "Channel Divinity: Sacred Weapon" is Sacred Weapon. */
export function entryFor(name: string) {
  return findDef(name) ?? findDef(name.replace(/^(channel divinity|maneuvers?|battle master|cunning action|ki|action|bonus action|reaction)\s*[:\-–]\s*/i, ""));
}

const totals = (card: Pick<RollCard, "entries">, kinds: readonly RollEntry["kind"][]) => card.entries.flatMap((e) => (kinds.includes(e.kind) && typeof e.total === "number" ? [e.total] : []));

/** What the character did, for what ends with it. */
export function endingsOf(after: Pick<RollAftermath, "attacked" | "did">, card: Pick<RollCard, "entries">): Ending[] {
  const out: Ending[] = after.attacked ? ["attack"] : [];
  if (after.did?.kind !== "spell") return out;
  out.push("cast");
  const def = entryFor(after.did.name)?.def;
  const hit = def && hitOf(def, paramsOf(def));
  const harms = def?.kind === "spell" ? def.on === "foe" || (!!hit && !hit.heal) : card.entries.some((e) => (e.kind === "damage" && !e.appliedToSelf) || e.kind === "dc");
  return harms || after.attacked ? [...out, "harm"] : out;
}

/**
 * End what the roll used up and what ends with an attack or a spell: on the
 * sheet itself, and (the GM's browser does that) in the turn order. Returns
 * what ended, by name.
 */
export async function endAfter(what: readonly Ending[], used: readonly string[], on: Pick<OnCharacter, "combatant" | "tokens">, from: From & { store: CharacterStore }): Promise<string[]> {
  const { store, role } = from;
  if (!what.length && !used.length) return [];
  const own = [...new Set([...store.effects.filter((e) => used.includes(e.id)), ...store.endedBy(what)])];
  const said = own.map((e) => titleOf(e.name, e.pick));
  if (own.length) {
    const ids = own.map((e) => e.id);
    if (store.editable) store.endEffects(ids, "used");
    else if (role === "GM" && on.tokens[0]) await tellSheet(on.tokens[0], { end: ids });
  }
  const here = on.combatant;
  const theirs = here ? (getSceneSnapshot().fight?.effects ?? []).filter((e) => !e.place && !e.secret && e.targets.includes(here) && (used.includes(e.id) || what.some((w) => endsWith(e, w)))) : [];
  if (theirs.length) {
    const who: Whose = { combatant: here, character: store.id };
    if (role === "GM") said.push(...(await did(who, what, used)));
    else {
      // Without a GM here the turn order stays as it is
      const answer = await ask(THE_GM, { op: "did", who, what: [...what], used: [...used] }).catch(() => undefined);
      if (answer?.ok) said.push(...theirs.map((e) => titleOf(e.name, e.pick)));
    }
  }
  return [...new Set(said)];
}

/** What a spell or a feature that was just used puts on somebody. */
export interface Follow {
  def: EffectDef;
  title: string;
  /** `self`: on whoever used it; `place`: only its time is kept; `ask`: somebody says who. */
  how: "self" | "place" | "ask";
  start: EffectStart;
}

export function followOf(after: Pick<RollAftermath, "did" | "applied">, card: Pick<RollCard, "entries">, store: CharacterStore): Follow | undefined {
  const { did: done } = after;
  const found = done && entryFor(done.name);
  // (What only deals or heals leaves nothing on anyone: see strike.ts)
  if (!done || !found || isInstant(found.def)) return undefined;
  const { def } = found;
  // A spell is a spell; an action may use one too (a wand), or be a feature
  if (done.kind === "spell" && def.kind !== "spell") return undefined;
  const caster = casterOfSheet(store, done.propId);
  const pick = found.pick ?? pickFor(def, caster);
  const p = paramsOf(def, { pick: pick ?? def.picks?.[0], level: done.level });
  const attack = card.entries.find((e) => e.kind === "attack" && typeof e.total === "number");
  const hit = hitOf(def, p);
  const damage = totals(card, ["damage"]).reduce((a, b) => a + b, 0);
  const pool = hit?.what ? totals(card, ["roll", "damage", "healing"])[0] : undefined;
  const read = readShots(card);
  const start: EffectStart = {
    name: def.name,
    pick,
    level: growsWithSlot(def, p) ? done.level : undefined,
    dc: card.entries.find((e) => typeof e.dc === "number")?.dc ?? dcFor(def, caster),
    propId: done.propId,
    damage: damage || undefined,
    dealt: def.on !== "self" && def.on !== "none" && read.shots.length ? read.shots : undefined,
    ask: def.on !== "self" && def.on !== "none" ? askOf(read, undefined, done.kind === "spell") : undefined,
    rolled: attack || pool !== undefined ? { hit: attack ? Number(attack.total) : undefined, crit: attack?.crit || undefined, pool } : undefined,
  };
  const title = titleOf(def.name, pick);
  if (def.on === "none") return { def, title, how: def.picks && !pick ? "ask" : "place", start };
  if (def.on !== "self") return { def, title, how: "ask", start };
  // DiceCloud put its own on the character, with its numbers
  if (after.applied.some((n) => sameEffect(n, def.name))) return undefined;
  // The action rolled what the effect would only offer
  if (done.kind === "action" && onlyOffers(def, start) && totals(card, ["damage", "roll"]).length) return undefined;
  return { def, title, how: def.picks && !pick ? "ask" : "self", start };
}

/** An action that stops something: "End Rage". */
export function stoppedBy(after: Pick<RollAftermath, "did">, store: CharacterStore): string[] {
  const m = after.did?.kind === "action" ? /^(?:end|stop|dismiss|drop|leave)\s+(?:the\s+)?(.+)$/i.exec(after.did.name) : null;
  return m ? store.effects.filter((e) => sameEffect(e.name, m[1])).map((e) => e.id) : [];
}

/** Put it on whoever used it, or keep how long it lasts with them if it's on a place. */
export async function putSelf(follow: Follow, me: Whose, from: From & { store: CharacterStore }): Promise<Placed> {
  const { def, start } = follow;
  const text = def.num === undefined ? undefined : numFor(def, casterOfSheet(from.store, start.propId), start.damage);
  return placeEffect(
    {
      name: def.name,
      pick: start.pick,
      level: start.level,
      num: text === undefined ? undefined : /d/.test(text) ? rollGift(text).total : Number(text),
      dc: start.dc,
      place: follow.how === "place" || undefined,
      source: me,
      targets: [me],
    },
    from,
  );
}

/**
 * An entry's damage or healing, to be rolled from a sheet. `attack`: with
 * the spell attack it needs; `crit`: that was rolled, and hit critically.
 */
export function diceFor(def: EffectDef, told: { pick?: string; level?: number }, caster: Caster, dc: number | undefined, opts: { crit?: boolean; attack?: boolean } = {}): { label: string; parts: ExtraPart[] } | undefined {
  const p = paramsOf(def, told);
  const hit = hitOf(def, p);
  if (!hit) return undefined;
  const at = { above: Math.max(0, p.level - (def.lv ?? p.level)), characterLevel: caster.level, num: caster.cast ?? 0 };
  const { times, dice } = diceAt(hit, at);
  const attack = opts.attack && hit.attack && dc !== undefined ? { bonus: dc - 8, by: ["spell", hit.attack] as AttackKind[] } : undefined;
  const parts: ExtraPart[] = [];
  for (let i = 0; i < Math.max(1, times); i++) {
    for (const h of hit.and ? [hit, hit.and] : [hit]) {
      const d = diceAt(h, at).dice;
      parts.push({
        dice: opts.crit && !h.heal ? doubled(d) : d,
        as: h.what ? "roll" : h.heal ? "healing" : "damage",
        type: h.type,
        crit: opts.crit || undefined,
        label: h.what ?? (times > 1 ? String(i + 1) : undefined),
        save: h.save && !parts.length ? { dc, ability: h.save, half: h.half } : undefined,
        attack: h === hit ? attack : undefined,
      });
    }
  }
  const what = `${dice.replace(/-/g, "−")} ${hit.what ?? (hit.heal ? "healing" : (hit.type ?? "damage"))}`;
  return { label: `${times > 1 ? `${times} × ` : ""}${attack ? `attack and ${what}` : what}`, parts };
}

export interface MissingDice {
  title: string;
  label: string;
  parts: ExtraPart[];
  /** The dice go by a choice (Chromatic Orb's damage): what there is, and the one these are for. */
  picks?: readonly string[];
  pick?: string;
}

/** The spell's own dice, when the sheet had none for it: a spell added by hand, or one its library only describes. `chosen`: what its effect was given. */
export function missingDice(after: Pick<RollAftermath, "did">, card: Pick<RollCard, "entries">, store: CharacterStore, chosen?: string): MissingDice | undefined {
  const { did: done } = after;
  const found = done && entryFor(done.name);
  if (!done || !found || found.def.kind !== "spell") return undefined;
  if (card.entries.some((e) => (e.kind === "damage" || e.kind === "healing" || e.kind === "roll") && typeof e.total === "number")) return undefined;
  const { def } = found;
  const told = (pick: string | undefined) => paramsOf(def, { pick, level: done.level });
  const pick = chosen ?? found.pick ?? def.picks?.[0];
  const what = (h: Hit | undefined) => h && [h.dice, h.type, h.and?.type].join();
  const picks = found.pick || !def.picks || new Set(def.picks.map((x) => what(hitOf(def, told(x))))).size < 2 ? undefined : def.picks.filter((x) => hitOf(def, told(x)));
  const d20 = card.entries.find((e) => e.kind === "attack");
  const caster = casterOfSheet(store, done.propId);
  const dice = diceFor(def, { pick, level: done.level }, caster, dcFor(def, caster), { crit: !!d20?.crit, attack: !d20 });
  return dice && { ...dice, title: titleOf(def.name, found.pick ?? chosen), picks, pick };
}

/** An offer as a roll of its own, added to the one it's for. */
export function offerPart(offer: Offer, card: Pick<RollCard, "entries" | "title">): ExtraPart | undefined {
  if (offer.damage !== undefined) return offer.dice ? { dice: offer.dice, as: "damage", type: offer.damage || undefined } : undefined;
  const d20 = card.entries.find((e) => (e.kind === "attack" || e.kind === "check" || e.kind === "save") && typeof e.total === "number");
  if (!d20) return undefined;
  const to = { total: Number(d20.total), natural: d20.natural, kind: d20.kind as "attack" | "check" | "save", dc: d20.dc };
  if (offer.adv) return to.natural === undefined ? undefined : { as: "roll", adv: offer.adv, to };
  return offer.dice ? { dice: offer.dice, as: "roll", to } : undefined;
}

/** "Guidance: +1d4", "Hex: +1d6 necrotic". */
export function offerLabel(offer: Offer): string {
  if (offer.adv) return `${offer.title}: roll another d20 and keep the ${offer.adv > 0 ? "better" : "worse"}`;
  const dice = offer.dice ?? "";
  return `${offer.title}: ${dice.startsWith("-") ? `−${dice.slice(1)}` : `+${dice}`}${offer.damage ? ` ${offer.damage}` : ""}`;
}
