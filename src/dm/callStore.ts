/**
 * The rolls that wait for somebody (calls.ts), kept in the DM's browser:
 * opening one, rolling the monsters' part, taking players' answers, and what
 * follows once it's clear who it got: the damage, the effect, and undoing it.
 *
 * What players still have to roll goes on the scene for their browsers, and
 * comes off it once they have.
 */
import OBR from "@owlbear-rodeo/sdk";
import type { RollEntry } from "../engine/rollCard";
import { type Dealt, type Shot, type Whose, ask } from "../obr/ask";
import { inOwlbear, getPlayer, whenReady } from "../obr/env";
import { CALLS_KEY, type OpenCall, readOpenCalls } from "../obr/openCalls";
import { publishCard } from "../obr/rollLog";
import { type PartyMember, getEveryone, hasCharacter } from "../obr/party";
import { readLink } from "../obr/ids";
import { leaveNote, newNoteId } from "../obr/inbox";
import { readBubbleStats, readHpNote, writeBubbleStats, writeHpNote } from "../obr/bubbles";
import { type Call, type CallDone, type Called, type HpDone, type Made, type Wanted, type WhoseAsk, answerText, askWords, avoided, halves, isDecided, judged, openCallOf, outcomeText, plainly, shareOf, toRoll } from "./calls";
import { type Share, dealTo, hitEntries, rollScaled, shotsFrom } from "./casting";
import { endConcentrationOn, loadCombat, rollSaves, rollSpellAttacks, sizeUp, struckAt, whoIs } from "./fightStore";
import { changeInstanceOn, updateInstance } from "./instanceStore";
import { neverTook, readInstance } from "./instances";
import { putEffect, takeBack } from "./placing";
import { cardOf, rollDice } from "./rolls";
import { dmGet, dmSet, newId, notifyDm } from "./store";
import { type DmSettings, cardSharing, loadDmSettings } from "./tokens";

const KEY = "calls";
/** Nobody comes back to one after this long. */
const STALE_MS = 6 * 3600_000;
/** How long what's done is still shown, with its Undo. */
const DONE_MS = 5 * 60_000;
const MOST = 30;
/** Something went wrong in the middle of it (the browser was closed): it can be done again. */
const BUSY_MS = 20_000;
/** It's being settled right now. */
export const isBusy = (c: Pick<Call, "busy">): boolean => !!c.busy && Date.now() - c.busy < BUSY_MS;

let chain: Promise<unknown> = Promise.resolve();
function alone<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager })?.locks;
  if (locks?.request) return locks.request("dicecloud-sheets-calls", fn) as Promise<T>;
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

const roomNow = (): string | undefined => {
  try {
    return inOwlbear ? OBR.room.id : undefined;
  } catch {
    return undefined;
  }
};
const fresh = (c: Call, now = Date.now()) => now - c.at < STALE_MS && !(c.done && now - c.done.at > DONE_MS);
const here = (c: Call) => c.room === undefined || c.room === roomNow();

export async function loadCalls(): Promise<Call[]> {
  return ((await dmGet<Call[]>(KEY)) ?? []).filter((c) => here(c) && fresh(c));
}

/** Change this room's calls, one change at a time across this browser. */
async function change<T>(fn: (calls: Call[]) => T | Promise<T>): Promise<T> {
  return alone(async () => {
    const all = ((await dmGet<Call[]>(KEY)) ?? []).filter((c) => fresh(c));
    const mine = all.filter(here);
    const others = all.filter((c) => !here(c));
    const before = JSON.stringify(mine);
    const r = await fn(mine);
    if (JSON.stringify(mine) !== before) {
      await dmSet(KEY, [...others, ...mine.slice(-MOST)]);
      notifyDm("calls");
      await publish(mine).catch((err) => console.warn("Couldn't tell the players what to roll", err));
    }
    return r;
  });
}

/** What players still have to roll, on the scene. */
async function publish(calls: readonly Call[]) {
  if (!inOwlbear) return;
  await whenReady();
  if (!(await OBR.scene.isReady().catch(() => false))) return;
  const { showDc } = await loadDmSettings();
  const open = calls.map((c) => openCallOf(c, showDc)).filter((c): c is OpenCall => !!c);
  const now = readOpenCalls(await OBR.scene.getMetadata());
  if (JSON.stringify(now) === JSON.stringify(open)) return;
  await OBR.scene.setMetadata({ [CALLS_KEY]: open.length ? open : undefined });
}

/** The scene changed, or a setting: players see what they have to roll there. */
export async function publishCalls(): Promise<void> {
  await publish(await loadCalls());
}

// ---------------------------------------------------------------------------
// Opening one
// ---------------------------------------------------------------------------

/** Who rolls for a character: the player who has it here. A player before the GM, who may have a copy of the sheet. */
export function playerFor(character: string | undefined, owner: string | undefined, everyone: readonly Pick<PartyMember, "id" | "name" | "role" | "info">[]): { id: string; name: string } | undefined {
  if (!character) return undefined;
  const have = everyone.filter((m) => hasCharacter(m, character));
  // (Whoever linked its token and is here has it as well, though their browser hasn't said so yet)
  const best = have.find((m) => m.role === "PLAYER" && m.id === owner) ?? have.find((m) => m.role === "PLAYER") ?? have.find((m) => m.id === owner) ?? have[0] ?? everyone.find((m) => m.id === owner);
  return best && { id: best.id, name: best.name };
}

export interface NewCall extends Omit<Call, "id" | "at" | "room" | "who" | "busy" | "done"> {
  /** One for each creature; for several rays, one for each ray. */
  targets: readonly Whose[];
  /** Wait for a click, whatever the settings say: something may be changed first. */
  hold?: boolean;
}

/** Ask for the rolls something needs. What nobody has to decide is done right away. */
export async function openCall(n: NewCall): Promise<Call> {
  const settings = await loadDmSettings();
  const { targets, hold, ...rest } = n;
  const [sizes, everyone, items] = await Promise.all([sizeUp(targets), inOwlbear ? getEveryone() : [], sceneItems()]);
  const times = rest.harm?.dealt?.length ?? rest.harm?.dice?.times ?? 1;
  // What the DM asks of the players is theirs, whoever rolls saves here
  const byPlayers = rest.rest || rest.plain ? !rest.secret : settings.characterSaves === "player";
  const who = targets.map((whose, i): Called => {
    const s = sizes[i];
    const out: Called = { whose: { ...whose, token: whose.token ?? s?.token, character: whose.character ?? s?.character, combatant: whose.combatant ?? s?.combatant } };
    if (times > 1 && targets.length > 1) out.ray = (i % times) + 1;
    const evades = halves(rest.harm) && rest.asked ? s?.evasion : undefined;
    if (evades && (!evades.dex || rest.asked!.ability === "dexterity") && (!evades.magic || rest.asked!.magic)) out.evasion = evades.name;
    const character = out.whose.character;
    if (character && (rest.asked || rest.rest) && byPlayers) {
      const owner = items.map((x) => readLink(x.metadata)).find((l) => l?.characterId === character)?.ownerId;
      const player = playerFor(character, owner, everyone);
      if (player) out.player = player;
      else out.away = true;
    }
    return out;
  });
  if (rest.pool?.dice && rest.pool.total === undefined) rest.pool = { ...rest.pool, total: await rollPool(rest, settings) };
  const from = rest.source?.token && items.find((i) => i.id === rest.source!.token);
  if (from && !from.visible) rest.unseen = true;
  const call: Call = plainly({ ...rest, id: newId("c"), at: Date.now(), room: roomNow(), who: judged(rest, who, sizes), held: hold || undefined });
  // (Before what this attack leaves on them: a guiding bolt's glimmer is for the next one)
  if (call.attack && call.harm?.dealt?.some((s) => s.toHit !== undefined)) await struckAt(targets).catch((err) => console.warn("Couldn't end what one attack uses up", err));
  await change((list) => void list.push(call));
  if (call.asked) await rollCall(call.id, "auto");
  else await settleIfClear(call.id);
  return (await loadCalls()).find((c) => c.id === call.id) ?? call;
}

/** Whose characters' tokens only the DM can say (handOver.ts): these questions, and no others. `about`: only what's asked about this one changes. */
export async function askWhose(asks: readonly WhoseAsk[], about?: string): Promise<void> {
  const key = (a: WhoseAsk | undefined) => JSON.stringify(a);
  const wanted = asks.map(key);
  const old = (list: readonly Call[]) => list.filter((c) => c.whose && (about === undefined || c.whose.character === about) && !wanted.includes(key(c.whose)));
  const more = (list: readonly Call[]) => asks.filter((a) => !list.some((c) => key(c.whose) === key(a)));
  const now = await loadCalls();
  if (!old(now).length && !more(now).length) return;
  await change((list) => {
    for (const c of old(list)) list.splice(list.indexOf(c), 1);
    for (const whose of more(list)) list.push({ id: newId("c"), at: Date.now(), room: roomNow(), title: whose.name, maybe: `Whose is ${whose.name}?`, who: [], whose });
  });
}

/** How many hit points of creatures it reaches: the DM's own Sleep. */
async function rollPool(call: Omit<NewCall, "targets">, settings: DmSettings): Promise<number | undefined> {
  const r = rollDice(call.pool!.dice!);
  if (!r) return undefined;
  const player = await getPlayer();
  const share = call.secret ? { visibility: "self" as const } : cardSharing(settings.rollVisibility);
  const entry: RollEntry = { kind: "roll", label: "hit points of creatures", breakdown: r.breakdown, total: r.total };
  void publishCard(cardOf({ inst: { id: call.source?.token ?? "dm", name: call.source?.name ?? "DM" }, player, ...share }, call.title, [entry]), player);
  return r.total;
}

async function sceneItems() {
  if (!inOwlbear) return [];
  await whenReady();
  return (await OBR.scene.isReady().catch(() => false)) ? OBR.scene.items.getItems() : [];
}

export async function findCall(id: string): Promise<Call | undefined> {
  return (await loadCalls()).find((c) => c.id === id);
}

// ---------------------------------------------------------------------------
// Rolling
// ---------------------------------------------------------------------------

/**
 * Roll for some of them: "mine", everyone the DM rolls for; "all", for the
 * players' characters too; "auto", whoever the settings say is rolled for at
 * once; or these, by their place in the list.
 */
export async function rollCall(id: string, which: "mine" | "all" | "auto" | readonly number[] = "mine"): Promise<Called[]> {
  const settings = await loadDmSettings();
  const wanted = (call: Call, { w, i }: { w: Called; i: number }) =>
    typeof which !== "string" ? which.includes(i) : which === "all" || (which === "mine" ? !w.player : w.whose.character ? !call.plain && settings.characterSaves === "auto" : settings.monsterSaves === "auto");
  const rolled = await change(async (list) => {
    const call = list.find((c) => c.id === id);
    if (!call || call.done || call.maybe || !call.asked) return [];
    const rows = toRoll(call).filter((x) => wanted(call, x));
    if (!rows.length) return [];
    const out = await rollSaves(
      rows.map((r) => r.w.whose),
      call.asked,
      call.dc,
      call.plain ? "" : call.title,
      call.secret,
    );
    for (const r of out) {
      const w = call.who[rows[r.at].i];
      w.total = r.total;
      if (r.ok !== undefined) w.ok = r.ok;
      if (r.legendary && settings.legendary) w.legendary = r.legendary;
      delete w.player;
    }
    return out.map((r) => call.who[rows[r.at].i]);
  });
  await settleIfClear(id);
  return rolled;
}

/** The DM rolls the attack: one for each of them. */
export async function rollAttacksOf(id: string): Promise<void> {
  await change(async (list) => {
    const call = list.find((c) => c.id === id);
    if (!call || call.done || call.attack?.bonus === undefined) return;
    const rows = call.who.flatMap((w, i) => (w.toHit === undefined && w.missed === undefined ? [{ w, i }] : []));
    if (!rows.length) return;
    const out = await rollSpellAttacks(
      call.source,
      rows.map((r) => r.w.whose),
      call.attack.bonus,
      call.attack.how === "ranged" ? "ranged" : "melee",
      call.title,
      call.secret,
    );
    for (const r of out) {
      const w = call.who[rows[r.at].i];
      w.toHit = r.total;
      w.crit = r.crit || undefined;
      if (r.ok !== undefined) w.missed = !r.ok;
    }
  });
  await rollCall(id, "auto");
}

/** The DM's say on one of them. From here on nothing happens until they say so. */
export async function decide(id: string, i: number, what: Partial<Pick<Called, "missed" | "ok" | "spared">>): Promise<void> {
  await change((list) => {
    const call = list.find((c) => c.id === id);
    const w = call?.who[i];
    if (!call || !w || call.done) return;
    Object.assign(w, what);
    if (what.ok !== undefined) {
      delete w.player;
      delete w.resisted;
    }
    call.held = true;
  });
}

/** The DM changes something about it: its damage isn't taken off after all, or it waits. */
export async function changeCall(id: string, what: Partial<Pick<Call, "keepHp" | "held" | "dc" | "quiet" | "cast" | "joins">>): Promise<void> {
  await change((list) => {
    const call = list.find((c) => c.id === id);
    if (call && !call.done) Object.assign(call, what);
  });
}

/** It does apply: whoever has to is asked now. */
export async function confirmCall(id: string): Promise<void> {
  const call = await change((list) => {
    const c = list.find((x) => x.id === id);
    if (!c?.maybe || c.done) return undefined;
    delete c.maybe;
    return structuredClone(c);
  });
  if (!call) return;
  if (call.asked) await rollCall(id, "auto");
  else await settleIfClear(id);
}

/** Use a Legendary Resistance: the failure is a success. */
export async function resist(id: string, i: number): Promise<void> {
  const token = await change((list) => {
    const call = list.find((c) => c.id === id);
    const w = call?.who[i];
    if (!call || call.done || !w?.legendary || w.ok !== false) return undefined;
    w.ok = true;
    w.resisted = true;
    delete w.legendary;
    return w.whose.token;
  });
  if (token) await updateInstance(token, (m) => void (m.legendaryResistanceUsed = (m.legendaryResistanceUsed ?? 0) + 1)).catch(() => undefined);
  await settleIfClear(id);
}

/** Let the failures stand. */
export async function letFail(id: string): Promise<void> {
  await change((list) => {
    for (const w of list.find((c) => c.id === id)?.who ?? []) delete w.legendary;
  });
  await settleIfClear(id);
}

/** A player rolled for their character. Returns how that went, or undefined: it isn't asked any more. */
export async function answerCall(id: string, character: string, rolled: { total?: number; ok?: boolean; secret?: boolean }, by?: string): Promise<{ ok?: boolean; title: string } | undefined> {
  if (rolled.secret) {
    const call = await findCall(id);
    const i = call?.who.findIndex((w) => w.whose.character === character && !!w.player && w.total === undefined) ?? -1;
    if (!call || i < 0) return undefined;
    await rollCall(id, [i]);
    return { title: call.title };
  }
  const total = Number(rolled.total);
  const answer = await change((list) => {
    const call = list.find((c) => c.id === id);
    const w = call && toRoll(call).find((x) => x.w.whose.character === character && (!by || x.w.player?.id === by))?.w;
    if (!call || !w) return undefined;
    if (call.rest) {
      w.ok = rolled.ok !== false;
      return { ok: w.ok, title: call.title };
    }
    if (!Number.isFinite(total)) return undefined;
    w.total = total;
    // (Paralyzed: it fails, whatever it came to)
    const ok = rolled.ok === false ? false : call.dc === undefined ? undefined : total >= call.dc;
    if (ok !== undefined) w.ok = ok;
    return { ok, title: call.title };
  });
  await settleIfClear(id);
  return answer;
}

// ---------------------------------------------------------------------------
// What follows
// ---------------------------------------------------------------------------

/** Nothing is left to decide: do what follows, unless the DM wants to see it first. */
async function settleIfClear(id: string): Promise<void> {
  const [call, settings] = [await findCall(id), await loadDmSettings()];
  if (!call || call.done || call.maybe || !isDecided(call)) return;
  if (call.plain) return void (await settleCall(id));
  // (Nobody minds being healed)
  const cure = !call.attack && !call.asked && !!call.harm?.dealt?.every((s) => s.full.every((d) => d.heal));
  if (call.held || (!settings.settleRolls && !cure) || call.who.some((w) => w.ok === false && w.legendary)) return;
  await settleCall(id);
}

const names = (list: readonly string[]) => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
const nameOf = (w: Called) => w.whose.name ?? "Someone";
const each = (list: readonly string[]) => [...new Set(list)];

/** Do what follows on it. */
export async function settleCall(id: string): Promise<CallDone | undefined> {
  const call = await change((list) => {
    const c = list.find((x) => x.id === id);
    if (!c || c.done || isBusy(c)) return undefined;
    c.busy = Date.now();
    return structuredClone(c);
  });
  if (!call) return undefined;
  let done: CallDone | undefined;
  try {
    done = await carryOut(call, await loadDmSettings());
    return done;
  } finally {
    await change((list) => {
      const c = list.find((x) => x.id === id);
      if (!c) return;
      delete c.busy;
      if (done) c.done = plainly(done);
      // What wasn't rolled any more counts as it was taken
      if (done) for (const w of c.who) delete w.player;
    });
    if (done && call.player) void tellPlayer({ ...call, done }).catch(() => undefined);
    if (done && call.aura) await rememberSafe(call).catch(() => undefined);
  }
}

const SAFE_KEY = "aura-safe";
const SAFE_MS = 12 * 3600_000;
type Safe = Record<string, number>;
/** Who is meant, wherever its token goes. */
const safeKey = (aura: string, w: Whose) => `${aura}|${w.character ?? w.token ?? w.name}`;

/** Whoever saved against an aura is safe from it for a day. */
async function rememberSafe(call: Call) {
  const now = Date.now();
  const all = Object.fromEntries(Object.entries((await dmGet<Safe>(SAFE_KEY)) ?? {}).filter(([, at]) => now - at < SAFE_MS)) as Safe;
  for (const w of call.who) {
    if (w.ok) all[safeKey(call.aura!, w.whose)] = now;
    else delete all[safeKey(call.aura!, w.whose)];
  }
  await dmSet(SAFE_KEY, all);
}

export async function safeFrom(aura: string, who: Whose): Promise<boolean> {
  const at = ((await dmGet<Safe>(SAFE_KEY)) ?? {})[safeKey(aura, who)];
  return at !== undefined && Date.now() - at < SAFE_MS;
}

/**
 * A monster has hit points back: a save nobody rolled yet for what it lost
 * is off, if the blow was taken back (`undone`) or it's on its feet again.
 */
export async function hpBack(pools: ReadonlyMap<string, { hp: number; tempHp: number; undone: boolean }>): Promise<void> {
  const off = (c: Call) => {
    const now = pools.get(c.who[0]?.whose.token ?? "");
    if (!c.then || c.done || c.busy || !now || c.who.some((w) => w.total !== undefined || w.ok !== undefined)) return false;
    return c.then === "fortitude" ? now.hp > 0 : now.undone && c.was !== undefined && now.hp + now.tempHp >= c.was;
  };
  if (!(await loadCalls()).some(off)) return;
  await change((list) => {
    for (const c of list.filter(off)) list.splice(list.indexOf(c), 1);
  });
}

/** Those it got, each creature once. */
const gotBy = (call: Call): Whose[] => {
  const out: Whose[] = [];
  for (const w of call.who) {
    if (avoided(call, w)) continue;
    if (!out.some((x) => (x.token && x.token === w.whose.token) || (x.combatant && x.combatant === w.whose.combatant) || (x.character && x.character === w.whose.character))) out.push(w.whose);
  }
  return out;
};

async function carryOut(call: Call, settings: DmSettings): Promise<CallDone> {
  const done: CallDone = { at: Date.now(), lines: [] };
  if (call.rest) {
    done.lines = [`${call.title}: ${names(call.who.filter((w) => w.ok).map(nameOf)) || "nobody"} rested.`];
    return done;
  }
  if (call.plain) {
    done.lines = call.who.map((w) => `${nameOf(w)}: ${w.total ?? "—"}${w.ok === undefined ? "" : w.ok ? " (made it)" : " (didn't)"}`);
    return done;
  }
  if (call.then) return afterDamage(call, done);
  const { harm } = call;
  let total = 0;
  if (harm) {
    let shots: readonly Shot[] = harm.dealt ?? [];
    let entries: RollEntry[] | undefined;
    if (harm.dice) {
      const r = rollScaled(
        harm.dice,
        call.who.map((w) => w.crit),
      );
      if (r) {
        shots = shotsFrom(r);
        entries = hitEntries(r);
      }
    }
    total = shots.reduce((n, x) => n + x.full.reduce((m, d) => m + d.amount, 0), 0);
    const share = (w: Called, i: number): Share => {
      const shot = shots[(w.ray ?? (harm.dice?.times ? (i % shots.length) + 1 : 1)) - 1] ?? shots[0];
      return { whose: w.whose, crit: w.crit, ...shareOf(call, w, shot) };
    };
    // More darts than creatures: the first ones get another
    const who = harm.dice?.times && call.who.length && call.who.length < shots.length ? shots.map((_, i) => ({ ...call.who[i % call.who.length], ray: i + 1 })) : call.who;
    if (!call.keepHp && who.length) {
      const dealt = await dealTo(who.map(share), !harm.plain);
      done.lines.push(...dealt.lines);
      done.hp = dealt.hp;
    }
    if (entries) {
      const player = await getPlayer();
      const share = call.secret ? { visibility: "self" as const } : cardSharing(settings.rollVisibility);
      const roller = { inst: { id: call.source?.token ?? "dm", name: call.source?.name ?? "DM" }, player, ...share };
      const against = call.asked ? `${call.dc !== undefined ? `DC ${call.dc} ` : ""}${askWords(call.asked)}` : undefined;
      void publishCard(cardOf(roller, call.title, [...entries, ...done.lines.map((text): RollEntry => ({ kind: "info", text, why: true }))], against), player);
    }
  }
  if (call.cast) {
    const got = gotBy(call);
    if (got.length) {
      const put = await putEffect({ ...call.cast, ...(call.numFromHarm && total ? { num: total } : {}), targets: got }, call);
      // (It goes on waiting, and the DM is told why)
      if (call.request && !put.on.length && !harm) throw new Error(put.off.map((w) => `${w}.`).join(" "));
      if (put.on.length) done.lines.push(`${call.cast.title ?? call.title} on ${names(put.on)}.`);
      done.lines.push(...put.off.map((w) => `${w}.`));
      done.made = put.made;
      if (call.request) done.on = (await inSight(put.got)).map((w) => w.name ?? "someone");
    } else if (call.asked?.or) done.lines.push(`${names(call.who.map(nameOf))} held out against ${call.title}.`);
    else if (!harm) done.lines.push(call.who.every((w) => w.missed) ? `${call.title} missed.` : call.pool ? `${call.title} reached nobody.` : call.who.length > 1 ? `Everyone saved against ${call.title}.` : `${nameOf(call.who[0])} saved against ${call.title}.`);
  }
  if (!done.lines.length && call.asked?.or) done.lines.push((gotBy(call).length ? `${call.title} works on ${names(gotBy(call).map((w) => w.name ?? "someone"))}.` : `${names(call.who.map(nameOf))} held out against ${call.title}.`));
  if (!done.lines.length) done.lines.push(call.who.every((w) => w.missed) ? `${call.title} missed.` : `${call.title}: nothing happened.`);
  return done;
}

/** A monster that was hurt: whether it goes on concentrating, or stays up. */
async function afterDamage(call: Call, done: CallDone): Promise<CallDone> {
  const [w] = call.who;
  const token = w?.whose.token;
  if (!token) return done;
  if (call.then === "concentration") {
    if (w.ok) done.lines.push(`${nameOf(w)} keeps concentrating.`);
    else {
      const ended = await endConcentrationOn(token, `${nameOf(w)} failed its concentration save`);
      done.lines.push(`${nameOf(w)} stops concentrating${ended.length ? `: ${each(ended.map((e) => e.name)).join(", ")} ended` : ""}.`);
    }
    return done;
  }
  if (!w.ok) {
    done.lines.push(`${nameOf(w)} stays down.`);
    return done;
  }
  const hp: HpDone[] = [];
  await updateInstance(token, (m) => {
    if (m.hp > 0) return;
    m.hp = 1;
    hp.push({ token, name: nameOf(w), hp: [0, 1] });
  });
  done.hp = hp;
  done.lines.push(`${nameOf(w)} is still up, with 1 hit point.`);
  return done;
}

/** Those of them players see. */
export async function inSight(who: readonly Whose[]): Promise<Whose[]> {
  const [items, state] = await Promise.all([sceneItems(), loadCombat()]);
  return who.filter((w) => {
    const c = state && whoIs(state, w);
    const token = w.token ?? c?.tokenId;
    return token ? items.find((i) => i.id === token)?.visible !== false : !c?.hidden;
  });
}

/** Tell the player how their spell or attack went: who it got, without any numbers. What they asked for, they always hear of. */
async function tellPlayer(call: Call) {
  if (!call.player || call.plain || call.quiet) return;
  if (call.request) return void (await ask(call.player.id, { op: "told", text: answerText(call), good: !call.done?.refused && !!call.done?.on?.length }));
  if (!(await loadDmSettings()).tellPlayers) return;
  const text = outcomeText(call);
  if (text) await ask(call.player.id, { op: "told", text, good: call.who.some((w) => !avoided(call, w)) });
}

// ---------------------------------------------------------------------------
// What a player asked for (requests.ts)
// ---------------------------------------------------------------------------

/** The DM says no. `ends`: what that ends, for Undo. */
export async function refuseCall(id: string, ends: (call: Call) => Promise<Made[]>): Promise<void> {
  const call = await change((list) => {
    const c = list.find((x) => x.id === id);
    if (!c?.request || c.done || isBusy(c)) return undefined;
    c.done = { at: Date.now(), lines: [`You said no to ${c.title} on ${names(each(c.who.map(nameOf)))}.`], refused: true };
    return structuredClone(c);
  });
  if (!call) return;
  void tellPlayer(call).catch(() => undefined);
  await alsoMade(id, await ends(call));
}

/** Something else that came of it, for its Undo. */
export async function alsoMade(id: string, made: readonly Made[]): Promise<void> {
  if (!made.length) return;
  await change((list) => {
    const c = list.find((x) => x.id === id);
    if (c?.done) c.done.made = [...(c.done.made ?? []), ...plainly(made)];
  });
}

/** The DM made something else of it, and that's done. If it can't be, it's as the player asked for it. */
export async function settleAs(id: string, as: Wanted): Promise<CallDone | undefined> {
  const found = await change((list) => {
    const c = list.find((x) => x.id === id);
    if (!c?.request || c.done || isBusy(c)) return false;
    c.wanted ??= wantedOf(c);
    Object.assign(c, wantedOf(as));
    return true;
  });
  if (!found) throw new Error("That isn't asked any more.");
  let done: CallDone | undefined;
  try {
    done = await settleCall(id);
    return done;
  } finally {
    if (!done) await change((list) => asAsked(list.find((x) => x.id === id)));
  }
}

const wantedOf = ({ title, source, dc, who, cast, harm, secret, joins, apart }: Wanted): Wanted => structuredClone({ title, source, dc, who, cast, harm, secret, joins, apart });
function asAsked(c: Call | undefined) {
  if (!c?.wanted) return;
  Object.assign(c, c.wanted);
  delete c.wanted;
}

// ---------------------------------------------------------------------------
// Undoing it
// ---------------------------------------------------------------------------

/** Give back what they lost (or take back what they got), whatever has happened to them since. */
export async function giveBack(list: readonly HpDone[]): Promise<void> {
  if (!list.length || !(await OBR.scene.isReady().catch(() => false))) return;
  for (const h of list) {
    const [item] = await OBR.scene.items.getItems([h.token]);
    if (!item) continue;
    const [hp, temp] = [h.hp[0] - h.hp[1], h.temp ? h.temp[0] - h.temp[1] : 0];
    if (readInstance(item)) {
      await OBR.scene.items.updateItems([h.token], (drafts) => {
        for (const d of drafts) {
          changeInstanceOn(d, (m) => {
            m.hp = Math.max(0, Math.min(m.maxHp, m.hp + hp));
            m.tempHp = Math.max(0, m.tempHp + temp);
            if (h.kinds) neverTook(m, h.kinds);
          });
          // (Healing taken back isn't a blow)
          if (hp + temp < 0) writeHpNote(d.metadata, { ...readHpNote(d.metadata), quiet: Date.now(), by: -(hp + temp) });
        }
      });
      continue;
    }
    await OBR.scene.items.updateItems([h.token], (drafts) => {
      for (const d of drafts) {
        const b = readBubbleStats(d.metadata);
        const next = Math.max(0, (b.hp ?? 0) + hp);
        writeBubbleStats(d.metadata, { hp: b.maxHp ? Math.min(b.maxHp, next) : next, tempHp: b.tempHp !== undefined ? Math.max(0, b.tempHp + temp) : undefined });
        if (h.struck && readLink(d.metadata)) leaveNote(d.metadata, { id: newNoteId(), t: Date.now(), struck: { n: 0, back: h.struck } });
      }
    });
  }
}

/** Take it all back. The rolls stay, so it can be done again another way (Shield made it a miss). */
export async function undoCall(id: string): Promise<void> {
  const call = await findCall(id);
  if (!call?.done) return;
  await giveBack([...(call.done.hp ?? [])].reverse());
  await takeBack(call.done.made ?? []);
  await change((list) => {
    const c = list.find((x) => x.id === id);
    if (!c) return;
    // Something that only told what happened by itself is over with
    if (!c.who.length || c.then === "fortitude") list.splice(list.indexOf(c), 1);
    else {
      const again = c.done?.made?.some((m) => m.on === "focus");
      delete c.done;
      c.held = true;
      asAsked(c);
      // (Whoever cast it concentrates on it from now on again)
      if (again && c.cast) delete c.cast.since;
    }
  });
}

/**
 * Something was added to an attack: a die on its roll, or more damage. It
 * counts whether that attack is settled by now or not. Returns how it is now.
 */
export async function addToCall(id: string, more: { toHit?: number; dealt?: readonly Dealt[]; title: string }, by?: string): Promise<Call | undefined> {
  const call = await findCall(id);
  if (!call || (by && call.player?.id !== by)) return undefined;
  if (more.toHit !== undefined && call.attack) {
    const sizes = await sizeUp(call.who.map((w) => w.whose));
    await change((list) => {
      const c = list.find((x) => x.id === id);
      // It hit already: a better roll changes nothing
      if (!c || (c.done && c.who.some((w) => !w.missed))) return;
      for (const [i, w] of c.who.entries()) {
        if (w.crit || w.toHit === undefined) continue;
        w.toHit = more.toHit;
        const { ac } = sizes[i] ?? {};
        if (ac !== undefined) w.missed = more.toHit! < ac;
      }
      delete c.done;
    });
    await settleIfClear(id);
    return findCall(id);
  }
  if (!more.dealt?.length) return call;
  const joined = await change((list) => {
    const c = list.find((x) => x.id === id);
    if (!c || c.done || c.busy) return false;
    const shots = c.harm?.dealt ?? [{ full: [] }];
    c.harm = { ...(c.harm ?? { by: c.attack ? ("attack" as const) : undefined, plain: true }), dealt: [{ ...shots[0], full: [...shots[0].full, ...more.dealt!] }, ...shots.slice(1)] };
    return true;
  });
  if (joined) return findCall(id);
  // Settled: whoever it hit takes this as well
  const hit = call.who.filter((w) => !avoided(call, w)).slice(0, 1);
  if (!hit.length) return call;
  return openCall({ title: more.title, source: call.source, player: call.player, harm: { dealt: [{ full: [...more.dealt] }] }, targets: hit.map((w) => w.whose), quiet: true });
}

/** Drop it: nothing (more) happens. */
export async function dropCall(id: string): Promise<void> {
  await change((list) => {
    const at = list.findIndex((c) => c.id === id);
    if (at >= 0) list.splice(at, 1);
  });
}

/** Something that happened by itself (a troll regenerates), so the DM sees it and can undo it. */
export async function noteDone(n: { title: string; lines: string[]; hp?: HpDone[]; source?: Whose; words?: string }): Promise<void> {
  await change((list) => void list.push(plainly({ id: newId("c"), at: Date.now(), room: roomNow(), title: n.title, source: n.source, words: n.words, who: [], done: { at: Date.now(), lines: n.lines, hp: n.hp } })));
}
