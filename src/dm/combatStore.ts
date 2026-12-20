/**
 * The fight on the current scene. The whole state stays in the DM's browser
 * (IndexedDB); the scene only gets the players' view of it (publicView), so
 * hidden monsters, monster HP and secret effects never leave this browser.
 */
import OBR, { Item, isImage } from "@owlbear-rodeo/sdk";
import { getPlayer, inOwlbear, whenReady } from "../obr/env";
import { BUBBLES_KEY, INIT_ROLL_KEY, readLink, readVitals } from "../obr/ids";
import { publishCard } from "../obr/rollLog";
import { RandomDice } from "../engine/dice";
import { d20Result } from "../engine/executor";
import { newCardId, type RollCard, type RollEntry } from "../engine/rollCard";
import {
  COMBAT_KEY,
  Combatant,
  CombatState,
  ConditionChange,
  Effect,
  TurnEvents,
  addCombatants,
  addEffect,
  concentrationEffects,
  emptyCombat,
  endEffects,
  findCombatant,
  log,
  moveCombatant,
  nextTurn,
  previousTurn,
  publicView,
  readPublicCombat,
  removeCombatant,
  setInitiative,
  sortCombatants,
  startCombat,
} from "./combat";
import { MonsterInstance, damage as damageMonster, getInstance, getInstances, heal as healMonster, healthTier, initiativeOf, saveInstance } from "./instances";
import { getMonster } from "./library";
import { dmDel, dmGet, dmSet, newId, notifyDm } from "./store";
import { cardSharing, loadDmSettings, readMonsterLink } from "./tokens";
import { applyHpChange } from "../obr/tokens";

export const INIT_KEY = INIT_ROLL_KEY;
export { COMBAT_KEY, readPublicCombat };

/** A player's roll counts for a new fight if it's this recent. */
const FRESH_ROLL_MS = 30 * 60 * 1000;

export function readInitRoll(metadata: Record<string, unknown> | undefined): { v: number; t: number } | undefined {
  const r = metadata?.[INIT_KEY] as { v?: unknown; t?: unknown } | undefined;
  return r && typeof r.v === "number" && Number.isFinite(r.v) && typeof r.t === "number" ? { v: r.v, t: r.t } : undefined;
}

async function sceneReady(): Promise<boolean> {
  if (!inOwlbear) return false;
  await whenReady();
  try {
    return await OBR.scene.isReady();
  } catch {
    return false;
  }
}

const keyOf = (id: string) => `combat:${id}`;

export async function currentCombatId(): Promise<string | undefined> {
  if (!(await sceneReady())) return undefined;
  return readPublicCombat(await OBR.scene.getMetadata())?.id;
}

/** The fight on this scene, if there is one and this browser has it. */
export async function loadCombat(): Promise<CombatState | undefined> {
  const id = await currentCombatId();
  return id ? dmGet<CombatState>(keyOf(id)) : undefined;
}

// ---------------------------------------------------------------------------
// One change at a time, across this extension's frames
// ---------------------------------------------------------------------------

let chain: Promise<unknown> = Promise.resolve();

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager })?.locks;
  if (locks?.request) return locks.request("dicecloud-sheets-combat", fn) as Promise<T>;
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

/** Monster instances a change reads and writes, saved together at the end. */
export class Ctx {
  private cache = new Map<string, MonsterInstance | null>();
  private dirty = new Set<string>();
  notices: string[] = [];
  cards: RollCard[] = [];

  async load(state: CombatState) {
    const ids = state.combatants.map((c) => c.instanceId).filter((x): x is string => !!x && !this.cache.has(x));
    if (!ids.length) return;
    const got = await getInstances(ids);
    for (const id of ids) this.cache.set(id, got.get(id) ?? null);
  }
  instance(c: Combatant | undefined): MonsterInstance | undefined {
    return c?.instanceId ? (this.cache.get(c.instanceId) ?? undefined) : undefined;
  }
  touch(inst: MonsterInstance) {
    this.dirty.add(inst.id);
  }
  conditions(c: Combatant): string[] {
    return (c.kind === "monster" ? this.instance(c)?.conditions : c.conditions) ?? [];
  }
  setConditions(c: Combatant, list: string[]) {
    if (c.kind === "monster") {
      const inst = this.instance(c);
      if (!inst) return;
      inst.conditions = list;
      this.touch(inst);
    } else c.conditions = list;
  }
  concentration(c: Combatant): string | undefined {
    return c.kind === "monster" ? this.instance(c)?.concentration : c.concentration;
  }
  setConcentration(c: Combatant, name: string | undefined) {
    if (c.kind === "monster") {
      const inst = this.instance(c);
      if (!inst) return;
      inst.concentration = name;
      this.touch(inst);
    } else c.concentration = name;
  }
  /** Down monsters miss their turns. */
  out = (c: Combatant): boolean => {
    const inst = this.instance(c);
    return !!inst && inst.hp <= 0;
  };
  async save() {
    for (const id of this.dirty) {
      const inst = this.cache.get(id);
      if (inst) await saveInstance(inst);
    }
    this.dirty.clear();
  }
}

export function applyConditions(state: CombatState, changes: ConditionChange[], ctx: Ctx) {
  for (const ch of changes) {
    const c = findCombatant(state, ch.combatant);
    if (!c) continue;
    let list = ctx.conditions(c);
    if (ch.remove?.length) list = list.filter((x) => !ch.remove!.includes(x));
    if (ch.add?.length) list = [...list, ...ch.add.filter((x) => !list.includes(x))];
    ctx.setConditions(c, list);
  }
}

/** Effects ended: their conditions go, and a spell that ran out ends its concentration. */
function finishEffects(state: CombatState, ended: Effect[], changes: ConditionChange[], ctx: Ctx, why: string) {
  applyConditions(state, changes, ctx);
  for (const e of ended) {
    log(state, `${e.name} ended${why ? ` (${why})` : ""}.`);
    const source = findCombatant(state, e.source);
    if (e.concentration && source && ctx.concentration(source) === e.name && !concentrationEffects(state, source.id).length) {
      ctx.setConcentration(source, undefined);
    }
  }
}

export interface ChangeResult<T> {
  state: CombatState;
  result: T;
  notices: string[];
}

/**
 * Change the fight: read it, change it, save it and show players their view.
 * With `create`, a scene without a fight gets a new one.
 */
export async function changeCombat<T>(fn: (state: CombatState, ctx: Ctx) => T | Promise<T>, opts: { create?: boolean } = {}): Promise<ChangeResult<T> | undefined> {
  return withLock(async () => {
    let state = await loadCombat();
    if (!state) {
      if (!opts.create) return undefined;
      if (!(await sceneReady())) throw new Error("Open a scene first.");
      state = emptyCombat(newId("f"));
    }
    const ctx = new Ctx();
    await ctx.load(state);
    const result = await fn(state, ctx);
    state.updatedAt = Date.now();
    await ctx.save();
    await dmSet(keyOf(state.id), state);
    await publish(state);
    notifyDm("combat");
    for (const card of ctx.cards) await postCard(card);
    return { state, result, notices: ctx.notices };
  });
}

async function postCard(card: RollCard) {
  try {
    const player = await getPlayer();
    await publishCard(card, player);
  } catch (err) {
    console.warn("Couldn't post the roll", err);
  }
}

// ---------------------------------------------------------------------------
// What players see
// ---------------------------------------------------------------------------

async function tokensById(ids: string[]): Promise<Map<string, Item>> {
  if (!ids.length) return new Map();
  const items = await OBR.scene.items.getItems(ids);
  return new Map(items.map((i) => [i.id, i]));
}

/** Write the players' view to the scene, if it changed. */
export async function publish(state: CombatState | undefined) {
  if (!(await sceneReady())) return;
  const meta = await OBR.scene.getMetadata();
  if (!state) {
    if (meta[COMBAT_KEY] !== undefined) await OBR.scene.setMetadata({ [COMBAT_KEY]: undefined });
    return;
  }
  const tokens = await tokensById(state.combatants.map((c) => c.tokenId).filter((x): x is string => !!x));
  const ctx = new Ctx();
  await ctx.load(state);
  const view = publicView(state, {
    visible: (c) => {
      if (!c.tokenId) return false;
      const t = tokens.get(c.tokenId);
      if (!t || !t.visible) return false;
      // A monster whose stat block is in another browser still shows, with no health
      return true;
    },
    health: (c) => {
      const inst = ctx.instance(c);
      return inst ? healthTier(inst) : undefined;
    },
    conditions: (c) => ctx.conditions(c),
    concentration: (c) => ctx.concentration(c),
    owner: (c) => {
      const t = c.tokenId ? tokens.get(c.tokenId) : undefined;
      return t ? readLink(t.metadata)?.ownerId : undefined;
    },
  });
  view.list = view.list.slice(0, 60);
  if (JSON.stringify(meta[COMBAT_KEY]) !== JSON.stringify(view)) await OBR.scene.setMetadata({ [COMBAT_KEY]: view });
}

/**
 * Rewrite the players' view after tokens or monsters changed. Only for a
 * fight this browser runs: one run from another browser is left alone.
 */
export async function republish() {
  await withLock(async () => {
    const state = await loadCombat();
    if (state) await publish(state);
  });
}

// ---------------------------------------------------------------------------
// Who's in the fight
// ---------------------------------------------------------------------------

/** A combatant for a token: a monster, a linked character, or anyone else. */
export async function combatantFor(item: Item, now = Date.now()): Promise<Combatant> {
  const base = { id: newId("c"), tokenId: item.id, initBonus: 0, order: 0, conditions: [] as string[] };
  const monster = readMonsterLink(item.metadata);
  if (monster) {
    const inst = await getInstance(monster.i);
    const m = inst ? await getMonster(inst.monsterId) : undefined;
    return { ...base, kind: "monster", name: inst?.name || item.name || "Monster", instanceId: monster.i, monsterId: inst?.monsterId, initBonus: initiativeOf(m).bonus };
  }
  const link = readLink(item.metadata);
  if (link) {
    const roll = readInitRoll(item.metadata);
    const fresh = roll && now - roll.t < FRESH_ROLL_MS ? roll : undefined;
    return { ...base, kind: "character", name: link.name || item.name || "Character", characterId: link.characterId, initiative: fresh?.v, initAt: fresh?.t };
  }
  return { ...base, kind: "other", name: item.name || "Token" };
}

/** Put tokens in the fight (starting one if needed). */
export async function addTokens(tokenIds: string[]): Promise<{ added: Combatant[]; already: number } | undefined> {
  if (!tokenIds.length) return { added: [], already: 0 };
  const items = await OBR.scene.items.getItems(tokenIds);
  const list = await Promise.all(items.map((i) => combatantFor(i)));
  const r = await changeCombat(
    (state) => {
      const added = addCombatants(state, list);
      if (added.length) log(state, `Added ${added.map((c) => c.name).join(", ")}.`);
      return { added, already: list.length - added.length };
    },
    { create: true },
  );
  return r?.result;
}

/** Tokens on the map that belong in a fight: characters and monsters (visible ones, unless asked). */
export async function fightersOnMap(opts: { characters?: boolean; monsters?: boolean; hidden?: boolean }): Promise<Item[]> {
  if (!(await sceneReady())) return [];
  const items = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER" || i.layer === "MOUNT");
  return items.filter((i) => {
    if (!opts.hidden && !i.visible) return false;
    if (opts.characters && readLink(i.metadata)) return true;
    if (opts.monsters && readMonsterLink(i.metadata)) return true;
    return false;
  });
}

export async function addNamed(name: string, initiative?: number) {
  return changeCombat(
    (state) => {
      const [c] = addCombatants(state, [{ id: newId("c"), kind: "other", name: name.trim() || "Lair", initiative, initAt: Date.now(), initBonus: 0, order: 0, conditions: [] }]);
      log(state, `Added ${c.name}.`);
      return c;
    },
    { create: true },
  );
}

export async function removeFromCombat(id: string) {
  return changeCombat((state, ctx) => {
    const c = findCombatant(state, id);
    if (!c) return;
    const { ended, conditions } = removeCombatant(state, id);
    finishEffects(state, ended, conditions, ctx, `${c.name} left the fight`);
    log(state, `${c.name} left the fight.`);
  });
}

export async function setCombatantInitiative(id: string, value: number | undefined) {
  return changeCombat((state) => {
    setInitiative(state, id, value);
    const c = findCombatant(state, id);
    if (c && value !== undefined) log(state, `${c.name}: initiative ${value}.`);
  });
}

/** A monster rolled initiative on its sheet: if it's in the fight, that's its initiative. */
export async function setInitiativeForInstance(instanceId: string, value: number) {
  const state = await loadCombat();
  if (!state?.combatants.some((c) => c.instanceId === instanceId)) return;
  return changeCombat((s) => {
    const c = s.combatants.find((x) => x.instanceId === instanceId);
    if (!c) return;
    setInitiative(s, c.id, value);
    log(s, `${c.name}: initiative ${value}.`);
  });
}

export async function moveInOrder(id: string, dir: -1 | 1) {
  return changeCombat((state) => moveCombatant(state, id, dir));
}

export async function toggleSkip(id: string) {
  return changeCombat((state) => {
    const c = findCombatant(state, id);
    if (c) c.skip = !c.skip;
  });
}

export async function renameCombatant(id: string, name: string) {
  return changeCombat((state) => {
    const c = findCombatant(state, id);
    if (c && name.trim()) c.name = name.trim();
  });
}

// ---------------------------------------------------------------------------
// Initiative rolls
// ---------------------------------------------------------------------------

export function rollD20(bonus: number, dice = new RandomDice()): { total: number; breakdown: string } {
  const r = d20Result(dice.roll(1, 20), 0, bonus);
  return { total: r.total, breakdown: r.breakdown };
}

/**
 * Roll initiative for monsters (and other tokens) that don't have it yet, or
 * for the given combatants. With group initiative, each kind of monster
 * rolls once. One card for all of them.
 */
export async function rollInitiative(opts: { ids?: string[]; reroll?: boolean } = {}) {
  const settings = await loadDmSettings();
  return changeCombat(async (state, ctx) => {
    const who = state.combatants.filter((c) => (opts.ids ? opts.ids.includes(c.id) : c.kind !== "character" && (opts.reroll || c.initiative === undefined)));
    const entries: RollEntry[] = [];
    const groups = new Map<string, { total: number; breakdown: string }>();
    for (const c of who) {
      const groupKey = settings.groupInitiative && c.kind === "monster" && c.monsterId ? c.monsterId : undefined;
      let r = groupKey ? groups.get(groupKey) : undefined;
      if (!r) {
        r = rollD20(c.initBonus);
        if (groupKey) groups.set(groupKey, r);
        entries.push({ kind: "check", label: groupKey ? `${ctx.instance(c)?.name.replace(/\s+\d+$/, "") ?? c.name} (all)` : c.name, breakdown: r.breakdown, total: r.total });
      }
      setInitiative(state, c.id, r.total);
    }
    if (!entries.length) return 0;
    log(state, `Rolled initiative for ${who.map((c) => `${c.name} ${c.initiative}`).join(", ")}.`);
    const player = await getPlayer();
    ctx.cards.push({
      v: 1,
      id: newCardId(),
      time: Date.now(),
      title: "Initiative",
      character: { id: "dm", name: "Monsters", color: "#c0504d" },
      player: { id: player.id, name: player.name, color: player.color },
      ...cardSharing(settings.rollVisibility),
      entries,
    });
    return who.length;
  });
}

// ---------------------------------------------------------------------------
// Turns
// ---------------------------------------------------------------------------

/** Do what the turn events call for: conditions, recharges, legendary actions, notices. */
async function onTurn(state: CombatState, events: TurnEvents, ctx: Ctx) {
  finishEffects(state, events.ended, events.conditions, ctx, "");
  if (events.newRound) log(state, `Round ${events.newRound}.`);
  for (const r of events.reminders) {
    const who = findCombatant(state, r.who);
    ctx.notices.push(`${r.when === "start" ? "Start" : "End"} of ${who?.name ?? "the"}'s turn: ${r.effect.name}${r.effect.note ? ` — ${r.effect.note}` : ""}`);
  }
  for (const e of events.ended) ctx.notices.push(`${e.name} ended.`);
  const c = findCombatant(state, events.started);
  if (!c) return;
  log(state, `${c.name}'s turn.`);
  const inst = ctx.instance(c);
  if (c.kind !== "monster" || !inst) return;
  const monster = await getMonster(inst.monsterId);
  if (inst.legendaryUsed) {
    inst.legendaryUsed = 0;
    ctx.touch(inst);
  }
  // Recharge X–6: roll for each spent ability at the start of its turn
  const settings = await loadDmSettings();
  const player = await getPlayer();
  for (const a of [...(monster?.actions ?? []), ...(monster?.bonusActions ?? []), ...(monster?.reactions ?? [])]) {
    if (!a.uses?.recharge || !inst.spent?.[a.name]) continue;
    const need = a.uses.recharge;
    const value = new RandomDice().roll(1, 6)[0];
    const ok = value >= need;
    if (ok) {
      delete inst.spent[a.name];
      ctx.touch(inst);
    }
    ctx.notices.push(`${inst.name}: ${a.name} ${ok ? "recharged" : "is still spent"} (rolled ${value}, needs ${need === 6 ? 6 : `${need}–6`}).`);
    ctx.cards.push({
      v: 1,
      id: newCardId(),
      time: Date.now(),
      title: `Recharge ${a.name}`,
      character: { id: `monster:${inst.id}`, name: inst.name, color: "#c0504d" },
      player: { id: player.id, name: player.name, color: player.color },
      ...cardSharing(settings.rollVisibility),
      entries: [
        { kind: "roll", label: `needs ${need === 6 ? "6" : `${need}–6`}`, breakdown: `1d6 [${value}]`, total: value, success: ok },
        { kind: "info", text: ok ? `${a.name} is ready again.` : `${a.name} is still spent.` },
      ],
    });
  }
  if (inst.concentration) ctx.notices.push(`${inst.name} is concentrating on ${inst.concentration}.`);
}

export async function beginCombat() {
  return changeCombat(async (state, ctx) => {
    const events = startCombat(state, ctx.out);
    await onTurn(state, events, ctx);
    return events;
  });
}

export async function advanceTurn() {
  return changeCombat(async (state, ctx) => {
    const events = nextTurn(state, ctx.out);
    await onTurn(state, events, ctx);
    return events;
  });
}

export async function backTurn() {
  return changeCombat((state, ctx) => {
    previousTurn(state, ctx.out);
    const c = findCombatant(state, state.turn);
    if (c) log(state, `Back to ${c.name}'s turn.`);
  });
}

/** End the fight: effects end with it. Returns the state, for undo. */
export async function endCombat(): Promise<CombatState | undefined> {
  return withLock(async () => {
    const state = await loadCombat();
    if (!state) {
      await publish(undefined);
      return undefined;
    }
    const before = structuredClone(state);
    const ctx = new Ctx();
    await ctx.load(state);
    const ended = [...state.effects];
    finishEffects(state, ended, endEffects(state, ended), ctx, "the fight ended");
    await ctx.save();
    await dmDel(keyOf(state.id));
    await publish(undefined);
    notifyDm("combat");
    return before;
  });
}

/** Undo ending a fight. Conditions that effects gave come back with them. */
export async function restoreCombat(state: CombatState) {
  return withLock(async () => {
    const ctx = new Ctx();
    await ctx.load(state);
    for (const e of state.effects) applyConditions(state, e.targets.map((t) => ({ combatant: t, add: e.conditions })), ctx);
    await ctx.save();
    await dmSet(keyOf(state.id), state);
    await publish(state);
    notifyDm("combat");
  });
}

// ---------------------------------------------------------------------------
// Effects and concentration
// ---------------------------------------------------------------------------

export async function startEffect(effect: Omit<Effect, "id" | "round">) {
  return changeCombat((state, ctx) => {
    const full: Effect = { ...effect, id: newId("e"), round: state.round };
    const { ended, conditions } = addEffect(state, full, (c) => ctx.concentration(c));
    finishEffects(state, ended, conditions.filter((c) => c.remove), ctx, "concentration moved on");
    applyConditions(state, conditions.filter((c) => c.add), ctx);
    const source = findCombatant(state, full.source);
    if (full.concentration && source) ctx.setConcentration(source, full.name);
    const names = full.targets.map((t) => findCombatant(state, t)?.name).filter(Boolean);
    log(state, `${full.name} on ${names.join(", ") || "nobody"}${source ? ` (from ${source.name})` : ""}.`);
    return full;
  });
}

export async function endEffect(id: string) {
  return changeCombat((state, ctx) => {
    const e = state.effects.find((x) => x.id === id);
    if (!e) return;
    finishEffects(state, [e], endEffects(state, [e]), ctx, "removed");
  });
}

/** Add (or take away) rounds; an effect with no end gets one. */
export async function extendEffect(id: string, rounds: number) {
  return changeCombat((state) => {
    const e = state.effects.find((x) => x.id === id);
    if (!e) return;
    e.turnsLeft = Math.max(1, (e.turnsLeft ?? 0) + rounds);
    log(state, `${e.name}: ${e.turnsLeft} round${e.turnsLeft === 1 ? "" : "s"} left.`);
  });
}

/**
 * Someone stops concentrating (a failed save, or the DM says so): the
 * effects that need it end. Works for a combatant id or a monster instance.
 */
export async function stopConcentrating(who: { combatant?: string; instance?: string }, why = "concentration ended") {
  return changeCombat((state, ctx) => {
    const c = who.combatant ? findCombatant(state, who.combatant) : state.combatants.find((x) => x.instanceId === who.instance);
    if (!c) return [];
    const ended = concentrationEffects(state, c.id);
    finishEffects(state, ended, endEffects(state, ended), ctx, why);
    ctx.setConcentration(c, undefined);
    if (ended.length) log(state, `${c.name} stopped concentrating.`);
    return ended;
  });
}

function dropConcentration(state: CombatState, c: Combatant, ctx: Ctx, why: string) {
  const was = ctx.concentration(c);
  const ended = concentrationEffects(state, c.id);
  finishEffects(state, ended, endEffects(state, ended), ctx, why);
  ctx.setConcentration(c, undefined);
  if (was) {
    log(state, `${c.name} stopped concentrating on ${was}.`);
    ctx.notices.push(`${why}: no longer concentrating on ${was}.`);
  }
}

/**
 * Monsters change outside the turn order too (their sheet, a roll's Apply
 * button): a monster that's down, or stopped concentrating, ends the effects
 * that needed it. Only writes when something changed.
 */
export async function reconcileMonsters() {
  const state = await loadCombat();
  if (!state) return;
  const ctx = new Ctx();
  await ctx.load(state);
  const due = state.combatants.some((c) => {
    const inst = ctx.instance(c);
    if (!inst) return false;
    if (inst.hp <= 0 && inst.concentration) return true;
    return state.effects.some((e) => e.concentration && e.source === c.id && inst.concentration !== e.name);
  });
  if (!due) return;
  await changeCombat((s, cx) => {
    for (const c of s.combatants) {
      const inst = cx.instance(c);
      if (!inst) continue;
      if (inst.hp <= 0 && inst.concentration) {
        dropConcentration(s, c, cx, `${c.name} is down`);
        continue;
      }
      const stale = s.effects.filter((e) => e.concentration && e.source === c.id && inst.concentration !== e.name);
      finishEffects(s, stale, endEffects(s, stale), cx, `${c.name} stopped concentrating`);
    }
  });
}

export async function setConcentrationOf(id: string, name: string | undefined) {
  return changeCombat((state, ctx) => {
    const c = findCombatant(state, id);
    if (!c) return;
    const old = ctx.concentration(c);
    if (old && old !== name) {
      const ended = concentrationEffects(state, c.id);
      finishEffects(state, ended, endEffects(state, ended), ctx, "concentration moved on");
    }
    ctx.setConcentration(c, name?.trim() || undefined);
  });
}

export async function setConditionsOf(id: string, list: string[]) {
  return changeCombat((state, ctx) => {
    const c = findCombatant(state, id);
    if (c) ctx.setConditions(c, list);
  });
}

// ---------------------------------------------------------------------------
// HP from the turn order
// ---------------------------------------------------------------------------

export interface HpChange {
  name: string;
  before: number;
  after: number;
  note?: string;
  /** A concentration save is due. */
  dc?: number;
}

/**
 * Damage or heal a combatant: monsters through their instance (with
 * resistances), characters and others through their token's HP.
 */
export async function changeHp(id: string, amount: number, kind: "damage" | "healing", damageType?: string): Promise<ChangeResult<HpChange | undefined> | undefined> {
  return changeCombat(async (state, ctx) => {
    const c = findCombatant(state, id);
    if (!c) return undefined;
    const inst = ctx.instance(c);
    if (c.kind === "monster") {
      if (!inst) throw new Error(`${c.name}'s stat block is in another browser.`);
      const monster = await getMonster(inst.monsterId);
      const before = inst.hp;
      let note: string | undefined;
      let dc: number | undefined;
      if (kind === "damage") {
        const d = damageMonster(inst, monster, amount, damageType);
        note = d.reason;
        dc = d.concentrationDc;
      } else healMonster(inst, amount);
      ctx.touch(inst);
      log(state, `${c.name} ${kind === "damage" ? `took ${before - inst.hp} damage` : `healed ${inst.hp - before}`}: ${inst.hp}/${inst.maxHp} HP${note ? ` (${note})` : ""}.`);
      if (inst.hp <= 0 && before > 0) {
        log(state, `${c.name} is down.`);
        dropConcentration(state, c, ctx, `${c.name} is down`);
        dc = undefined;
      }
      if (dc) ctx.notices.push(`${c.name} is concentrating on ${inst.concentration}: Constitution save, DC ${dc}.`);
      return { name: c.name, before, after: inst.hp, note, dc };
    }
    if (!c.tokenId) throw new Error(`${c.name} has no token to track HP on.`);
    const [token] = await OBR.scene.items.getItems([c.tokenId]);
    if (!token) throw new Error(`${c.name}'s token isn't on this map.`);
    const b = tokenHp(token);
    if (b.hp === undefined) throw new Error(`${c.name} has no HP on its token.`);
    const next = applyHpChange(b, amount, kind);
    await OBR.scene.items.updateItems([token.id], (drafts) => {
      for (const item of drafts) {
        const existing = item.metadata[BUBBLES_KEY];
        const bubbles: Record<string, unknown> = existing && typeof existing === "object" ? { ...(existing as Record<string, unknown>) } : {};
        bubbles["health"] = next.hp;
        if (b.tempHp !== undefined) bubbles["temporary health"] = next.tempHp;
        item.metadata[BUBBLES_KEY] = bubbles;
      }
    });
    const lost = kind === "damage" ? b.hp + (b.tempHp ?? 0) - next.hp - next.tempHp : 0;
    let dc = kind === "damage" && lost > 0 && ctx.concentration(c) ? Math.min(30, Math.max(10, Math.floor(lost / 2))) : undefined;
    log(state, `${c.name} ${kind === "damage" ? `took ${lost} damage` : `healed ${next.hp - b.hp}`}: ${next.hp}${b.maxHp ? `/${b.maxHp}` : ""} HP.`);
    if (next.hp <= 0 && b.hp > 0) {
      dropConcentration(state, c, ctx, `${c.name} is down`);
      dc = undefined;
    }
    if (dc) ctx.notices.push(`${c.name} is concentrating on ${ctx.concentration(c)}: Constitution save, DC ${dc}.`);
    return { name: c.name, before: b.hp, after: next.hp, dc };
  });
}

/** HP and AC of a character (or other) token, from its sheet's sync or Stat Bubbles. */
export function tokenHp(item: Item): { hp?: number; maxHp?: number; tempHp?: number; ac?: number } {
  const v = readVitals(item.metadata);
  const b = item.metadata[BUBBLES_KEY] as Record<string, unknown> | undefined;
  const num = (x: unknown) => (x === undefined || x === null || x === "" || !Number.isFinite(Number(x)) ? undefined : Number(x));
  return {
    hp: num(b?.["health"]) ?? v?.hp,
    maxHp: num(b?.["max health"]) ?? v?.maxHp,
    tempHp: num(b?.["temporary health"]) ?? v?.tempHp,
    ac: num(b?.["armor class"]) ?? v?.ac,
  };
}

// ---------------------------------------------------------------------------
// Players' initiative rolls, from their tokens
// ---------------------------------------------------------------------------

/**
 * A player rolled initiative on their sheet: their token says so. Their
 * character takes the roll, and joins a fight in progress.
 */
export async function takeInitiativeRolls(items: Item[]) {
  const rolls = items
    .map((i) => ({ item: i, roll: readInitRoll(i.metadata), link: readLink(i.metadata) }))
    .filter((x): x is { item: Item; roll: { v: number; t: number }; link: NonNullable<ReturnType<typeof readLink>> } => !!x.roll && !!x.link);
  if (!rolls.length) return;
  const state = await loadCombat();
  if (!state) return;
  const changed = rolls.some(({ item, roll }) => {
    const c = state.combatants.find((x) => x.tokenId === item.id);
    return c ? roll.t > (c.initAt ?? 0) : roll.t > state.createdAt;
  });
  if (!changed) return;
  await changeCombat(async (s) => {
    for (const { item, roll } of rolls) {
      let c = s.combatants.find((x) => x.tokenId === item.id);
      if (!c) {
        if (roll.t <= s.createdAt) continue;
        [c] = addCombatants(s, [await combatantFor(item)]);
        log(s, `${c.name} joined the fight.`);
      }
      if (roll.t > (c.initAt ?? 0)) {
        setInitiative(s, c.id, roll.v, roll.t);
        log(s, `${c.name} rolled ${roll.v} for initiative.`);
      }
    }
  });
}

/** For the DM's list: each combatant with what's known about them now. */
export interface CombatRow {
  c: Combatant;
  token?: Item;
  inst?: MonsterInstance;
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  ac?: number;
  conditions: string[];
  concentration?: string;
  missing: boolean;
  hidden: boolean;
  out: boolean;
}

export async function combatRows(state: CombatState): Promise<CombatRow[]> {
  const ready = await sceneReady();
  const tokens = ready ? await tokensById(state.combatants.map((c) => c.tokenId).filter((x): x is string => !!x)) : new Map<string, Item>();
  const ctx = new Ctx();
  await ctx.load(state);
  return sortCombatants(state.combatants).map((c) => {
    const token = c.tokenId ? tokens.get(c.tokenId) : undefined;
    const inst = ctx.instance(c);
    const vit = token && !inst ? tokenHp(token) : {};
    return {
      c,
      token,
      inst,
      hp: inst?.hp ?? vit.hp,
      maxHp: inst?.maxHp ?? vit.maxHp,
      tempHp: inst?.tempHp ?? vit.tempHp,
      ac: inst?.ac ?? vit.ac,
      conditions: ctx.conditions(c),
      concentration: ctx.concentration(c),
      missing: !!c.tokenId && ready && !token,
      hidden: !c.tokenId || (!!token && !token.visible),
      out: ctx.out(c),
    };
  });
}

export function tokenImage(item: Item | undefined): string | undefined {
  return item && isImage(item) ? item.image.url : undefined;
}
