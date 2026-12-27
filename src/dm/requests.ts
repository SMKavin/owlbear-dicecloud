/**
 * What players want to put on somebody who isn't theirs. On their own
 * character it's on at once. For a monster or somebody else's character the
 * DM gets a card (ui/effects/RequestCard.tsx): they add it, change it first,
 * or say no, and the player hears which. That's only about what nothing else
 * decides: where there's a save or an attack, the rolls say who has it
 * (callStore.ts).
 *
 * The DM's browser keeps this rule, whatever a player's page offers.
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import { type Answer, type Cast, type Whose, ask } from "../obr/ask";
import { letGo } from "../obr/casters";
import { inOwlbear, notify, whenReady } from "../obr/env";
import { readLink } from "../obr/ids";
import { type PartyMember, hasCharacter } from "../obr/party";
import { findDef, heldBy, parentOf, sameEffect } from "../rules";
import { loadSettings } from "../storage";
import { type Call, type CallDone, type Made, type Parts, avoided, callTitle, plainly, whoOf } from "./calls";
import { alsoMade, changeCall, dropCall, inSight, isBusy, loadCalls, openCall, refuseCall, settleAs } from "./callStore";
import { ownOn } from "./combat";
import { loadCombat, whoIs } from "./fightStore";
import { needsConcentration, tellCaster } from "./placing";
import type { DmSettings } from "./tokens";

/** Whose a creature is, for the player who wants something on it: their own, another player's character, or the DM's. */
export type Side = "own" | "player" | "dm";

/** `owner`: whoever its token is linked to; `character`: whose sheet it has. */
export function sideFor(player: string, { owner, character }: { owner?: string; character?: string }, everyone: readonly PartyMember[]): Side {
  if (owner === player) return "own";
  if (!character) return "dm";
  // Linked by the DM, who has a copy of the sheet: it's the character of the player who has it here
  if (owner && !everyone.some((m) => m.role === "GM" && m.id === owner)) return "player";
  if (everyone.some((m) => m.id === player && hasCharacter(m, character))) return "own";
  // (Somebody the DM has a sheet for, and no player: that's one of the DM's)
  return everyone.some((m) => m.role !== "GM" && hasCharacter(m, character)) ? "player" : "dm";
}

/** Whether the DM is asked before a player's effect goes on it. */
export const isAsked = (rule: DmSettings["playerEffects"], side: Side): boolean => side !== "own" && (rule === "ask" || (rule === "monsters" && side === "dm"));

/** What stays of a cast on those it gets. */
export const effectOf = (cast: Cast) => ({ ...cast, title: undefined, targets: undefined, dealt: undefined, ask: undefined, fresh: undefined, follows: undefined }) as NonNullable<Call["cast"]>;

const keyOf = (w: Whose | undefined) => w?.token ?? w?.character ?? w?.combatant ?? w?.name;
/** The same effect from the same one on the same ones. */
function same(call: Call, cast: Cast, player: string): boolean {
  if (!call.request || call.done || call.player?.id !== player || !call.cast) return false;
  const about = (c: Partial<Cast> | undefined, who: readonly Whose[]) => JSON.stringify(plainly([c?.name, c?.pick, c?.level, c?.num, c?.own, c?.conds, c?.note, keyOf(c?.source), who.map(keyOf).sort()]));
  const { cast: was, who } = call.wanted ?? call;
  return about(was, who.map((w) => w.whose)) === about(cast, cast.targets);
}

/**
 * Ask the DM. `joined`: the same casting is on some of the player's own
 * already, so these are to join them.
 */
export async function askTheDm(cast: Cast, parts: Parts, player: { id: string; name: string }, joined: boolean): Promise<Answer> {
  const title = callTitle(cast);
  const names = whoOf({ who: cast.targets.map((whose) => ({ whose })) });
  const state = joined ? await loadCombat() : undefined;
  const source = state && cast.source && whoIs(state, cast.source)?.id;
  const joins = source ? state!.effects.filter((e) => e.source === source && e.concentration && !e.place && sameEffect(e.name, cast.name)).slice(-1)[0]?.id : undefined;
  // Pressed twice, or cast again while it waits: that's one card
  const open = (await loadCalls()).find((c) => same(c, cast, player.id));
  if (open) {
    await changeCall(open.id, { cast: effectOf(cast), joins });
    return { ok: true, waits: true, about: open.id, text: `Still waiting for the GM: ${title} for ${names}.` };
  }
  const maybe = `${player.name} asks: ${title} on ${names}.`;
  const call = await openCall({ ...parts, title, source: cast.source, player, dc: cast.dc, cast: effectOf(cast), targets: cast.targets, maybe, request: true, joins });
  void notify(loadSettings().rollPrompts ? maybe : `${maybe} It waits for you on the turn order page.`, "INFO");
  return { ok: true, waits: true, about: call.id, text: `Asked the GM: ${title} for ${names}.` };
}

/**
 * What comes with an attack (a smite's fire) is settled with that attack:
 * it's on whoever was hit, and nobody is asked again. Undefined: it isn't
 * one, or that attack is long gone.
 */
export async function withItsAttack(cast: Cast, player: string): Promise<{ on: Whose[] } | Answer | undefined> {
  const strike = cast.follows && parentOf(findDef(cast.name)?.def) ? (await loadCalls()).find((c) => c.id === cast.follows && c.player?.id === player && !!c.attack) : undefined;
  if (!strike || isBusy(strike)) return undefined;
  const found = cast.targets.map((t) => strike.who.find((w) => keyOf(w.whose) === keyOf(t)));
  if (found.some((w) => !w)) return undefined;
  const title = callTitle(cast);
  if (!strike.done) {
    if (strike.cast) return undefined;
    await changeCall(strike.id, { cast: { ...effectOf(cast), title } });
    return { ok: true, waits: true, about: strike.id, text: `${title}: if ${strike.title} hits.` };
  }
  const on = cast.targets.filter((_, i) => !avoided(strike, found[i]!));
  return on.length ? { on } : { ok: false, text: `${strike.title} missed ${whoOf(strike)}.` };
}

/** The player doesn't want it any more. */
export async function takeBackRequest(id: string, by: string): Promise<boolean> {
  const call = (await loadCalls()).find((c) => c.id === id);
  if (!call?.request || call.done || isBusy(call) || call.player?.id !== by) return false;
  await dropCall(id);
  return true;
}

/** The DM says no. Whoever cast it has nothing to concentrate on then. */
export const refuse = (id: string): Promise<void> => refuseCall(id, letConcentrationGo);

/** Everything about it but whom it's on and from. */
const settingsOf = (c: Omit<Cast, "targets">) => JSON.stringify(plainly([c.pick, c.level, c.num, c.dc, c.own, c.again, c.conds, c.note, c.rounds, c.conc, c.secret, c.remind, c.countOn, c.when]));

/**
 * The DM changed it first: that's what goes on them now. Undone, it waits
 * again as the player asked for it.
 */
export async function settleChanged(call: Call, cast: Cast): Promise<CallDone> {
  const same = !!call.cast && sameEffect(call.cast.name, cast.name) && keyOf(call.source) === keyOf(cast.source);
  const done = await settleAs(call.id, {
    title: callTitle(cast),
    source: cast.source,
    dc: cast.dc,
    who: cast.targets.map((whose) => ({ whose })),
    cast: { ...effectOf(cast), since: same ? call.cast!.since : undefined },
    harm: same ? call.harm : undefined,
    secret: cast.secret,
    joins: same ? call.joins : undefined,
    apart: (same && !!call.joins && settingsOf(call.cast!) !== settingsOf(cast)) || undefined,
  });
  if (!done) throw new Error("That isn't asked any more.");
  if (!same) await alsoMade(call.id, await letConcentrationGo(call));
  return done;
}

/**
 * The DM made something of it that isn't simply on them now: a spell with
 * rolls to wait for (`rolls`), a wall somewhere. That goes its own way, and
 * the player hears of it, unless it's on somebody they don't see.
 */
export async function madeInstead(call: Call, title: string, { on, secret, rolls }: { on: readonly Whose[]; secret?: boolean; rolls?: boolean }): Promise<void> {
  if (!(await loadCalls()).some((c) => c.id === call.id && !c.done)) return;
  await dropCall(call.id);
  await letConcentrationGo(call);
  const asked = `${call.title} on ${whoOf(call)}`;
  const quiet = secret || (await inSight(on)).length < on.length;
  if (call.player) void ask(call.player.id, { op: "told", text: quiet ? `The GM takes it from here: ${asked}.` : `The GM makes it ${title} instead of ${asked}${rolls ? ", and the rolls decide" : ""}.` }).catch(() => undefined);
}

/** A caster who concentrates on what the DM said no to stops, unless the same casting is on somebody else. */
async function letConcentrationGo({ id, cast, player }: Call): Promise<Made[]> {
  const source = cast?.source;
  if (!cast || !source?.character || !player || !needsConcentration(cast)) return [];
  const held = heldBy(cast.name);
  const is = (e: { name: string }) => sameEffect(heldBy(e.name), held);
  const others = (await loadCalls()).some((c) => c.id !== id && !c.done && !!c.cast && c.source?.character === source.character && needsConcentration(c.cast) && is(c.cast));
  const state = await loadCombat();
  const caster = state && whoIs(state, source)?.id;
  if (others || (caster && state.effects.some((e) => e.concentration && e.source === caster && is(e)))) return [];
  for (const item of await sceneItems()) {
    const own = readLink(item.metadata)?.characterId === source.character;
    if (ownOn(item).some((e) => e.conc && is(e) && (e.by ? e.by.id === source.character : own))) return [];
  }
  await tellCaster(source, player.id, { conc: { name: null, was: held } });
  return [{ on: "focus", source, player: player.id, name: held }];
}

async function sceneItems(): Promise<readonly Item[]> {
  if (!inOwlbear) return [];
  await whenReady();
  return (await OBR.scene.isReady().catch(() => false)) ? OBR.scene.items.getItems() : [];
}

/**
 * A spell somebody waits for the DM's yes with is over once they concentrate
 * on something else: then there's nothing left to ask. `watched`: there are
 * some to look after; `again`: look again in a while.
 */
export async function followRequests(items: readonly Item[], everyone: readonly PartyMember[]): Promise<{ watched: boolean; again: boolean }> {
  // (Only those whose sheet said that it concentrates on it when it was cast)
  const open = (await loadCalls()).filter((c) => c.request && !c.done && !isBusy(c) && c.cast?.since !== undefined && !!c.source?.character && needsConcentration(c.cast));
  const { over, again } = letGo(
    open.map((c) => ({ id: c.id, name: c.cast!.name, at: c.at, since: c.cast!.since, conc: true, by: { id: c.source!.character, name: "" } })),
    items,
    everyone,
  );
  for (const o of over) {
    const c = open.find((x) => x.id === o.id)!;
    await dropCall(c.id);
    if (c.player) void ask(c.player.id, { op: "told", text: `${c.source!.name ?? "Your character"} doesn't concentrate on ${heldBy(c.cast!.name)} any more, so the GM isn't asked about ${whoOf(c)}.` }).catch(() => undefined);
  }
  return { watched: open.length > over.length, again };
}
