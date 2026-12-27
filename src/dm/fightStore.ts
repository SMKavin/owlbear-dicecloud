/**
 * The fight on the open scene. Its whole state (round, turn order,
 * effects) is a small record in the scene's metadata, so it survives
 * reloads and any GM browser can run it. Monsters' HP and everyone's
 * conditions live on their tokens. Room metadata is never used.
 *
 * Every change is also broadcast straight to the table: players see a new
 * turn as soon as Owlbear relays the message, without waiting for the
 * scene to sync. Slow work (stat blocks for recharge rolls, the DM's fight
 * log) happens after the new turn is out.
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { getPlayer, inOwlbear, whenReady } from "../obr/env";
import { FIGHT_CHANNEL, FIGHT_KEY, INIT_ROLL_KEY, IN_FIGHT_KEY, pluginId, readLink, readVitals } from "../obr/ids";
import { type SheetNote, leaveNote, newNoteId } from "../obr/inbox";
import { publishCard } from "../obr/rollLog";
import { RandomDice } from "../engine/dice";
import { d20Result } from "../engine/executor";
import { hintsFor } from "../engine/against";
import { type D20Mods, type Situation, acWith, attacksAgainst, cannot, combineAdvantage, d20Mods, damageTaken, describeMods, noMods, situationKey } from "../engine/situation";
import { jsonBytes, newCardId, type Advantage, type RollCard, type RollEntry } from "../engine/rollCard";
import { ABILITIES, type Ability, type Ending, type Fx, againFor, endsWith, findDef, fxOf, heldBy, leavesMore, paramsOf, sameEffect, titleOf } from "../rules";
import { list as each } from "../rules/build";
import { type OwnEffect, countDown, putOn, rollGift } from "../sheet/ownEffects";
import {
  Combatant,
  CombatState,
  ConditionChange,
  Effect,
  type NewEffect,
  Todo,
  TurnEvents,
  acPartsOf,
  addCombatants,
  addEffect,
  characterConcentration,
  combatantForToken,
  concentrationEffects,
  doneWith,
  dueFrom,
  effectFrom,
  emptyCombat,
  endEffects,
  endedBy,
  findCombatant,
  giveTurn,
  isCombat,
  moveCombatant,
  nextTurn,
  onToken,
  onlyCondition,
  ownOn,
  picturesOf,
  placeCombatant,
  previousTurn,
  readCombat,
  removeCombatant,
  retargetEffect,
  saveAgainst,
  setInitiative,
  startCombat,
  staysDown,
  withTheirs,
} from "./combat";
import { type Pool, give, onTurn as turnGift, takeBack } from "./fightHp";
import { SKILL_NAMES } from "../sheet/numbers";
import { MonsterInstance, damage as damageMonster, heal as healMonster, initiativeOf, readInstance } from "./instances";
import { ABILITY_NAMES, type Ability as ShortAbility, type Monster, abilityMod, saveBonus, skillBonus } from "./monster";
import { type Traits, traitsOf } from "./traits";
import { cardOf, d20Entries, rollDice, usedBy } from "./rolls";
import { getMonster } from "./library";
import { newId, notifyDm } from "./store";
import { cardSharing, loadDmSettings, renameMonster } from "./tokens";
import { applyHpChange } from "../obr/tokens";
import { struckAtZero } from "./atZero";
import { countSpoils, dropSpoils, rememberTaken } from "./spoils";
import { readBubbleStats, writeBubbleStats } from "../obr/bubbles";
import { conditionsByToken, markersByToken, setTokenCondition, setTokenConditions } from "./conditions";
import { appendFightLog } from "./fightLog";
import { applyDifference, changeInstanceOn, updateInstance } from "./instanceStore";
import { outdatedHp, poolOf, updateMarks } from "./tokenMarks";

export { readCombat };

/** Old versions kept the players' view here. */
const OLD_COMBAT_KEY = pluginId("combat");

/** A player's roll counts for a new fight if it's this recent. */
const FRESH_ROLL_MS = 30 * 60 * 1000;

export function readInitRoll(metadata: Record<string, unknown> | undefined): { v: number; t: number } | undefined {
  const r = metadata?.[INIT_ROLL_KEY] as { v?: unknown; t?: unknown } | undefined;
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

/** The fight on this scene, if there is one. */
export async function loadCombat(): Promise<CombatState | undefined> {
  if (!(await sceneReady())) return undefined;
  return readCombat(await OBR.scene.getMetadata());
}

// ---------------------------------------------------------------------------
// One change at a time, across this extension's frames in this browser
// ---------------------------------------------------------------------------

let chain: Promise<unknown> = Promise.resolve();

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager })?.locks;
  if (locks?.request) return locks.request("dicecloud-sheets-fight", fn) as Promise<T>;
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

// ---------------------------------------------------------------------------
// Telling everyone
// ---------------------------------------------------------------------------

export interface FightMessage {
  v: 2;
  /** The fight now, or null when it ended. */
  fight: CombatState | null;
  /** The fight's id (also when it ended). */
  id: string;
  rev: number;
  /** When the change was made, for measuring how long it took to arrive. */
  at: number;
}

/**
 * Send the fight to every browser right away, then save it on the scene.
 * A fight that ended is sent as `null` with the revision it ended at, so an
 * older copy arriving later doesn't bring it back.
 */
async function writeFight(state: CombatState | undefined, ended?: { id: string; rev: number }) {
  const message: FightMessage = { v: 2, fight: state ?? null, id: state?.id ?? ended?.id ?? "", rev: state?.rev ?? ended?.rev ?? 0, at: Date.now() };
  // "ALL" reaches this browser's other frames too (pop-out panels, background)
  if (jsonBytes(message) < 15_500) {
    void OBR.broadcast.sendMessage(FIGHT_CHANNEL, message, { destination: "ALL" }).catch((err) => console.warn("Couldn't broadcast the fight", err));
  }
  const meta = await OBR.scene.getMetadata();
  const update: Record<string, unknown> = { [FIGHT_KEY]: state ?? undefined };
  if (meta[OLD_COMBAT_KEY] !== undefined) update[OLD_COMBAT_KEY] = undefined;
  await OBR.scene.setMetadata(update);
}

export function readFightMessage(data: unknown): FightMessage | undefined {
  const m = data as FightMessage | undefined;
  if (!m || typeof m !== "object" || m.v !== 2 || typeof m.id !== "string") return undefined;
  if (m.fight !== null && !isCombat(m.fight)) return undefined;
  return m;
}

// ---------------------------------------------------------------------------
// What a change reads and writes besides the fight
// ---------------------------------------------------------------------------

/** The scene's tokens as one change sees them, and what it changes on them. */
export class Ctx {
  items: Item[] = [];
  tokens = new Map<string, Item>();
  private conds = new Map<string, string[]>();
  private instances = new Map<string, MonsterInstance>();
  /** The same, as they were read. */
  private read = new Map<string, MonsterInstance>();
  private dirty = new Set<string>();
  /** Hit points effects gave or took, for those without a sheet here. */
  private pools = new Map<string, Pool>();
  /** ...and how many they lost that way, which isn't being hurt. */
  private quietly = new Map<string, number>();
  private condOps: { tokenId: string; add: string[]; remove: string[]; markerOnly?: boolean }[] = [];
  /** For characters' sheets. */
  private notes: { tokenId: string; note: SheetNote }[] = [];
  /** Those whose sheets hear already that they stop concentrating. */
  private letGo = new Set<string>();
  /** Owlbear ids of everyone in the room now. */
  private here = new Set<string>();
  notices: string[] = [];
  cards: RollCard[] = [];
  log: string[] = [];

  async load() {
    if (!(await sceneReady())) return;
    const [items, me, others] = await Promise.all([OBR.scene.items.getItems(), getPlayer(), OBR.party.getPlayers().catch(() => [])]);
    this.take(items, [me.id, ...others.map((p) => p.id)]);
  }
  /** The scene as it is, and who's here. */
  take(items: Item[], here: readonly string[]) {
    this.items = items;
    this.here = new Set(here);
    this.tokens = new Map(this.items.map((i) => [i.id, i]));
    this.conds = conditionsByToken(this.items);
    for (const item of this.items) {
      const inst = readInstance(item);
      if (!inst) continue;
      this.instances.set(item.id, inst);
      this.read.set(item.id, JSON.parse(JSON.stringify(inst)) as MonsterInstance);
    }
  }
  token(c: Combatant | undefined): Item | undefined {
    return c?.tokenId ? this.tokens.get(c.tokenId) : undefined;
  }
  instance(c: Combatant | undefined): MonsterInstance | undefined {
    return c?.tokenId && c.kind === "monster" ? this.instances.get(c.tokenId) : undefined;
  }
  touch(inst: MonsterInstance) {
    this.dirty.add(inst.id);
    // (Hurt after an effect took some of its hit points along, in the same change)
    if (this.pools.has(inst.id)) this.pools.set(inst.id, { hp: inst.hp, maxHp: inst.maxHp, tempHp: inst.tempHp });
  }
  conditions(c: Combatant): string[] {
    return c.tokenId ? (this.conds.get(c.tokenId) ?? []) : c.conditions;
  }
  has = (combatantId: string, cond: string, state?: CombatState): boolean => {
    const c = state ? findCombatant(state, combatantId) : undefined;
    return !!c && this.conditions(c).includes(cond);
  };
  /** Effects a combatant keeps itself: on its sheet, or a monster's own. */
  own = (c: Combatant): readonly OwnEffect[] => {
    const inst = this.instance(c);
    return inst ? (inst.fx ?? []) : ownOn(this.token(c));
  };
  /** Everything that counts for a combatant's rolls and numbers (`secret`: also what only the DM knows of). */
  on(state: CombatState, c: Combatant, secret: boolean): Situation {
    const token = this.token(c);
    if (token) return onToken(state, token, this.conditions(c), secret);
    return [...state.effects.filter((e) => e.targets.includes(c.id) && (secret || !e.secret)).map((e) => ({ name: e.name, pick: e.pick, level: e.level, num: e.num, own: e.own, conds: [] })), ...c.conditions];
  }
  /** `markerOnly`: pictures from Condition Markers ("Blessed"), not kept when it isn't installed. */
  changeConditions(c: Combatant, add: string[], remove: string[], markerOnly = false) {
    if (!add.length && !remove.length) return;
    if (!c.tokenId) {
      if (markerOnly) return;
      c.conditions = [...c.conditions.filter((x) => !remove.includes(x)), ...add.filter((x) => !c.conditions.includes(x))];
      return;
    }
    const now = this.conds.get(c.tokenId) ?? [];
    this.conds.set(c.tokenId, [...now.filter((x) => !remove.includes(x)), ...add.filter((x) => !now.includes(x))]);
    this.condOps.push({ tokenId: c.tokenId, add, remove, markerOnly });
  }
  concentration(c: Combatant): string | undefined {
    if (c.kind === "monster") return this.instance(c)?.concentration;
    const token = this.token(c);
    return characterConcentration(c, token ? readVitals(token.metadata) : undefined);
  }
  /** `fromSheet`: when it's the sheet that says so (at its own time), it needn't be told. */
  setConcentration(c: Combatant, name: string | undefined, fromSheet?: number) {
    if (c.kind === "monster") {
      const inst = this.instance(c);
      if (!inst) return;
      inst.concentration = name;
      this.touch(inst);
      return;
    }
    const token = this.token(c);
    const vitals = token ? readVitals(token.metadata) : undefined;
    const onSheet = vitals?.conc;
    // A character's concentration is on their sheet: tell it, too
    if (fromSheet === undefined && token && readLink(token.metadata)) {
      if (name && !(onSheet && sameEffect(onSheet, name))) this.tell(c, { conc: { name } });
      // (What it cast a moment ago may not be on its token yet)
      const was = characterConcentration(c, vitals) ?? onSheet;
      if (!name && was && !this.letGo.has(c.id)) this.tell(c, { conc: { name: null, was }, say: `The GM ended ${c.name}'s concentration on ${was}.` });
      if (name) this.letGo.delete(c.id);
      else this.letGo.add(c.id);
    }
    c.concentration = name;
    // Right after the last the sheet said, by its own clock: whatever it says next is newer
    c.concAt = fromSheet ?? Math.max(vitals?.concAt ?? 0, Math.floor(c.concAt ?? 0)) + 0.5;
  }
  /** Leave a note for a character's sheet. */
  tell(c: Combatant, note: Omit<SheetNote, "id" | "t">) {
    if (c.tokenId && this.tokens.has(c.tokenId)) this.notes.push({ tokenId: c.tokenId, note: { ...note, id: newNoteId(), t: Date.now() } });
  }
  /** Down monsters miss their turns. */
  out = (c: Combatant): boolean => {
    const token = this.token(c);
    const inst = this.instance(c);
    return !!inst && inst.hp <= 0 && !!token && staysDown(this.state, token, this.conditions(c));
  };
  /** The fight this is a change of, for what's on everyone. */
  state?: CombatState;

  /** A character whose player is here: that browser looks after its hit points. */
  sheetHere(c: Combatant): boolean {
    const link = readLink(this.token(c)?.metadata);
    return !!link && this.here.has(link.ownerId);
  }
  /** Hit points of a monster, or on a token; undefined: it has none, or its token is gone. */
  pool(c: Combatant): Pool | undefined {
    const token = this.token(c);
    const inst = this.instance(c);
    if (inst) return { hp: inst.hp, maxHp: inst.maxHp, tempHp: inst.tempHp };
    return (token && this.pools.get(token.id)) ?? (token && poolOf(token));
  }
  /** Hit points an effect gave or took: written with the rest. */
  setPool(c: Combatant, pool: Pool) {
    if (!c.tokenId) return;
    const was = this.pool(c);
    const less = was ? was.hp + was.tempHp - pool.hp - pool.tempHp : 0;
    if (less > 0) this.quietly.set(c.tokenId, (this.quietly.get(c.tokenId) ?? 0) + less);
    this.pools.set(c.tokenId, pool);
    const inst = this.instance(c);
    if (inst) Object.assign(inst, { hp: pool.hp, tempHp: pool.tempHp });
  }
  /** A token changed meanwhile, by our own hand. */
  replace(item: Item) {
    this.tokens.set(item.id, item);
    this.items = this.items.map((i) => (i.id === item.id ? item : i));
  }

  /** Write what changed on tokens: monsters, conditions, hit points, and who's in the fight now (none: it's over). */
  async apply(state: CombatState | undefined) {
    const fighters = this.items.filter((i) => i.layer === "CHARACTER" || i.layer === "MOUNT" || i.metadata[IN_FIGHT_KEY] !== undefined);
    const conditionsOf = (id: string) => this.conds.get(id) ?? [];
    const given = new Map(this.pools);
    for (const id of this.dirty) {
      const inst = this.instances.get(id);
      if (inst && !given.has(id)) given.set(id, { hp: inst.hp, maxHp: inst.maxHp, tempHp: inst.tempHp });
    }
    const hp = outdatedHp(fighters, state, conditionsOf, (owner) => this.here.has(owner), given, this.quietly);
    for (const [id, mark] of hp) {
      const inst = this.instances.get(id);
      if (inst) Object.assign(inst, { hp: mark.pool.hp, tempHp: mark.pool.tempHp, maxHp: mark.pool.maxHp ?? inst.maxHp });
    }
    this.pools.clear();
    this.quietly.clear();
    await updateMarks(fighters, state, conditionsOf, hp).catch((err) => console.warn("Couldn't mark the tokens in the fight", err));
    if (this.dirty.size) {
      const ids = [...this.dirty];
      await OBR.scene.items.updateItems(ids, (drafts) => {
        for (const d of drafts) {
          const before = this.read.get(d.id);
          const after = this.instances.get(d.id);
          if (before && after) changeInstanceOn(d, (now) => applyDifference(now, before, after));
        }
      });
      this.dirty.clear();
      for (const id of ids) this.read.set(id, JSON.parse(JSON.stringify(this.instances.get(id))) as MonsterInstance);
    }
    await this.deliver();
    const ops = this.condOps;
    this.condOps = [];
    for (const op of ops) {
      for (const k of op.remove) await setTokenCondition(op.tokenId, k, false).catch((err) => console.warn("Couldn't remove a condition", err));
      for (const k of op.add) await setTokenCondition(op.tokenId, k, true, { markerOnly: op.markerOnly }).catch((err) => console.warn("Couldn't add a condition", err));
    }
  }

  /** Put the notes for characters' sheets on their tokens. */
  async deliver() {
    const notes = this.notes;
    this.notes = [];
    if (!notes.length) return;
    await OBR.scene.items.updateItems([...new Set(notes.map((n) => n.tokenId))], (drafts) => {
      for (const d of drafts) for (const n of notes) if (n.tokenId === d.id) leaveNote(d.metadata, n.note);
    });
  }
}

export function applyConditions(state: CombatState, changes: ConditionChange[], ctx: Ctx) {
  for (const ch of changes) {
    const c = findCombatant(state, ch.combatant);
    if (!c) continue;
    ctx.changeConditions(c, ch.add ?? [], ch.remove ?? []);
    const pool = ch.back && !ctx.sheetHere(c) ? ctx.pool(c) : undefined;
    if (pool) ctx.setPool(c, takeBack(pool, ch.back!));
  }
}

/** Whether what someone concentrates on is what an effect needs. */
const holds = (concentration: string | undefined, e: Pick<Effect, "name">) => !!concentration && sameEffect(concentration, heldBy(e.name));

interface Finishing {
  /** The source's concentration stays, whatever became of the effect: the fight is over, or the area is still there. */
  keepConcentration?: boolean;
  /** Nothing follows on it (Haste's lethargy): it was a mistake, or the fight is over. */
  noAfter?: boolean;
}

/** Effects ended: their conditions go, a spell that ran out ends its concentration, and what follows on them comes. */
function finishEffects(state: CombatState, ended: Effect[], changes: ConditionChange[], ctx: Ctx, why: string, how: Finishing = {}) {
  applyConditions(state, changes, ctx);
  for (const e of ended) {
    ctx.log.push(`${titleOf(e.name, e.pick)} ended${why ? ` (${why})` : ""}.`);
    removeEffectMarkers(state, e, ctx);
    const source = findCombatant(state, e.source);
    if (!how.keepConcentration && e.concentration && source && holds(ctx.concentration(source), e) && !concentrationEffects(state, source.id).length) {
      ctx.setConcentration(source, undefined);
    }
  }
  if (!how.noAfter) for (const e of ended) followUp(state, e, ctx);
}

/** What comes after an effect, on those it was on: Haste's lethargy, a frenzy's exhaustion. */
function followUp(state: CombatState, e: Effect, ctx: Ctx) {
  const after = findDef(e.name)?.def.after;
  const next = after ? findDef(after)?.def : undefined;
  if (!next) return;
  for (const t of e.targets) {
    const c = findCombatant(state, t);
    if (!c || ctx.out(c)) continue;
    if (next.name === "Exhaustion") {
      tire(state, c, ctx, e.secret);
      continue;
    }
    for (const effect of effectFrom(next, {}, { targets: [t] })) {
      // "Until after its next turn": the one it's in now doesn't count
      if (effect.on === state.turn && effect.when === "end" && effect.turnsLeft) effect.turnsLeft += 1;
      begin(state, ctx, { ...effect, secret: e.secret });
    }
  }
}

/** One more level of exhaustion. */
function tire(state: CombatState, c: Combatant, ctx: Ctx, secret?: boolean) {
  const levels = ctx.on(state, c, true).flatMap((on) => {
    const name = typeof on === "string" ? on : on.name;
    const found = findDef(name);
    return found?.def.name === "Exhaustion" ? [Number((typeof on === "string" ? undefined : on.pick) ?? found.pick ?? 1) || 1] : [];
  });
  const level = Math.min(6, Math.max(0, ...levels) + 1);
  for (const effect of effectFrom(findDef("Exhaustion")!.def, { pick: String(level) }, { targets: [c.id] })) begin(state, ctx, { ...effect, secret });
}

/** What an effect does, as the library has it or as somebody made it up. */
function fxOfEffect(e: Pick<Effect, "name" | "pick" | "level" | "num" | "own">): Fx {
  const found = findDef(e.name);
  return e.own ?? (found ? fxOf(found.def, paramsOf(found.def, { ...e, pick: e.pick ?? found.pick })) : {});
}

/** Hit points an effect gives as it starts, to those whose sheet doesn't take them itself. */
function giveHp(state: CombatState, e: Effect, targets: readonly string[], ctx: Ctx) {
  const fx = fxOfEffect(e);
  if (e.place || (!fx.heals && !e.temp)) return;
  for (const t of targets) {
    const c = findCombatant(state, t);
    const pool = c && !ctx.sheetHere(c) && e.gave?.[t] === undefined ? ctx.pool(c) : undefined;
    if (!c || !pool) continue;
    const r = give(pool, fx, e.temp);
    ctx.setPool(c, r.pool);
    e.gave = { ...(e.gave ?? {}), [t]: r.gave };
  }
}

/** Start an effect: what it gives, and what it takes the place of. `beside`: see addEffect. Undefined: nobody it would be on is in the fight (any more). */
function begin(state: CombatState, ctx: Ctx, effect: NewEffect, fromSheet?: number, beside = false): Effect | undefined {
  const dice = effect.temp === undefined && !effect.place ? fxOfEffect(effect).temp : undefined;
  const temp = effect.temp ?? (dice === undefined ? undefined : rollGift(dice).total);
  const { effect: full, ended, conditions } = addEffect(state, { ...effect, temp, id: newId("e"), round: state.round }, (id, cond) => ctx.has(id, cond, state), beside);
  if (!full) return undefined;
  const source = findCombatant(state, full.source);
  // (Concentrating on the new one already, so the end of the old one doesn't end that)
  if (full.concentration && source && !holds(ctx.concentration(source), full)) ctx.setConcentration(source, heldBy(full.name), fromSheet);
  finishEffects(state, ended, conditions.filter((c) => !c.add), ctx, "concentration moved on");
  applyConditions(state, conditions.filter((c) => c.add), ctx);
  addEffectMarkers(state, full, ctx);
  giveHp(state, full, full.targets, ctx);
  const names = full.targets.map((t) => findCombatant(state, t)?.name).filter(Boolean);
  ctx.log.push(`${titleOf(full.name, full.pick)} on ${names.join(", ")}${source && !(full.targets.length === 1 && full.targets[0] === source.id) ? ` (from ${source.name})` : ""}${temp ? `: ${temp} temporary hit points` : ""}.`);
  return full;
}

/** One of those an effect is on is rid of it. When nobody is left it ends, and with it the concentration, unless its area is still there. */
function free(state: CombatState, ctx: Ctx, e: Effect, target: string, why: string): boolean {
  const c = findCombatant(state, target);
  if (!c || !e.targets.includes(target) || !state.effects.includes(e)) return false;
  if (e.targets.length === 1) {
    const def = findDef(e.name)?.def;
    const area = !!def && def.most === undefined && e.source !== target;
    finishEffects(state, [e], endEffects(state, [e]), ctx, why, { keepConcentration: area });
    return true;
  }
  const { conditions } = retargetEffect(state, e.id, e.targets.filter((t) => t !== target));
  applyConditions(state, conditions, ctx);
  removeEffectMarkers(state, { ...e, targets: [target] }, ctx);
  ctx.log.push(`${c.name} is rid of ${titleOf(e.name, e.pick)}${why ? ` (${why})` : ""}.`);
  followUp(state, { ...e, targets: [target] }, ctx);
  return true;
}

/** Condition Markers pictures of an effect, on those it's on. Not for a secret one: players would see them. */
function addEffectMarkers(state: CombatState, e: Effect, ctx: Ctx) {
  const pictures = picturesOf(e);
  if (!pictures.length || e.secret) return;
  for (const t of e.targets) {
    const c = findCombatant(state, t);
    if (c) ctx.changeConditions(c, pictures.filter((m) => !ctx.conditions(c).includes(m)), [], true);
  }
}

/** Condition Markers pictures an effect put on its targets. */
function removeEffectMarkers(state: CombatState, e: Effect, ctx: Ctx) {
  const pictures = picturesOf(e);
  if (!pictures.length || e.secret) return;
  for (const t of e.targets) {
    const c = findCombatant(state, t);
    if (!c) continue;
    // Another effect still shows the same marker
    const keep = pictures.filter((m) => state.effects.some((o) => o.id !== e.id && !o.secret && o.targets.includes(t) && picturesOf(o).includes(m)));
    ctx.changeConditions(c, [], pictures.filter((m) => !keep.includes(m)), true);
  }
}

export interface ChangeResult<T> {
  state: CombatState;
  result: T;
  notices: string[];
}

/**
 * Change the fight: read it, change it, send it to everyone and save it on
 * the scene, then write what changed on tokens. With `create`, a scene
 * without a fight gets a new one. `after` runs once the change is out (for
 * slow work like recharge rolls); if it changes the state, that's sent too.
 */
export async function changeCombat<T>(
  fn: (state: CombatState, ctx: Ctx) => T | Promise<T>,
  opts: { create?: boolean; after?: (state: CombatState, ctx: Ctx, result: T) => Promise<void> } = {},
): Promise<ChangeResult<T> | undefined> {
  return withLock(async () => {
    if (!(await sceneReady())) {
      if (opts.create) throw new Error("Open a scene first.");
      return undefined;
    }
    let state = readCombat(await OBR.scene.getMetadata());
    if (!state) {
      if (!opts.create) return undefined;
      state = emptyCombat(newId("f"));
    }
    const ctx = new Ctx();
    ctx.state = state;
    await ctx.load();
    rememberRolls(state, ctx.items);
    const result = await fn(state, ctx);
    state.rev += 1;
    state.updatedAt = Date.now();
    await writeFight(state);
    notifyDm("combat");
    if (opts.after) {
      const before = JSON.stringify(state);
      await opts.after(state, ctx, result);
      if (JSON.stringify(state) !== before) {
        state.rev += 1;
        state.updatedAt = Date.now();
        await writeFight(state);
      }
    }
    await ctx.apply(state);
    for (const card of ctx.cards) await postCard(card);
    if (ctx.log.length) await appendFightLog(state.id, state.round, ctx.log).catch(() => undefined);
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
// Who's in the fight
// ---------------------------------------------------------------------------

/**
 * Which of the initiative rolls on tokens this fight has looked at: all
 * there were when it began. (A fight from an older version goes by time.)
 */
export function rememberRolls(state: CombatState, items: Item[]) {
  if (state.rolls) return;
  const fresh = state.rev === 0 && !state.combatants.length;
  const rolls: Record<string, number> = {};
  for (const item of items) {
    const roll = readInitRoll(item.metadata);
    if (!roll) continue;
    const c = combatantForToken(state, item.id);
    if (fresh || roll.t <= (c ? (c.initAt ?? 0) : state.createdAt)) rolls[item.id] = roll.t;
  }
  state.rolls = rolls;
}

/** A roll on a token that this fight hasn't looked at yet. */
export function isNewRoll(state: CombatState, tokenId: string, roll: { t: number }): boolean {
  if (state.rolls) return state.rolls[tokenId] !== roll.t;
  const c = combatantForToken(state, tokenId);
  return roll.t > (c ? (c.initAt ?? 0) : state.createdAt);
}

/** A combatant for a token: a monster, a linked character, or anyone else. */
export async function combatantFor(item: Item, now = Date.now()): Promise<Combatant> {
  const base = { id: newId("c"), tokenId: item.id, initBonus: 0, order: 0, conditions: [] as string[] };
  const inst = readInstance(item);
  if (inst) {
    const m = await getMonster(inst.monsterId).catch(() => undefined);
    return { ...base, kind: "monster", name: inst.name || item.name || "Monster", monsterId: inst.monsterId, initBonus: initiativeOf(m).bonus };
  }
  const link = readLink(item.metadata);
  if (link) {
    const roll = readInitRoll(item.metadata);
    const fresh = roll && now - roll.t < FRESH_ROLL_MS ? roll : undefined;
    const initBonus = Number(readVitals(item.metadata)?.init) || 0;
    return { ...base, kind: "character", name: link.name || item.name || "Character", characterId: link.characterId, initBonus, initiative: fresh?.v, initAt: fresh?.t };
  }
  return { ...base, kind: "other", name: item.name || "Token" };
}

/** Put tokens in the fight (starting one if needed). `tracker`: by way of Owlbear's own tracker. */
export async function addTokens(tokenIds: string[], opts: { roll?: boolean; tracker?: boolean } = {}): Promise<{ added: Combatant[]; already: number } | undefined> {
  if (!tokenIds.length) return { added: [], already: 0 };
  if (!(await sceneReady())) throw new Error("Open a scene first.");
  const items = await OBR.scene.items.getItems(tokenIds);
  const list = await Promise.all(items.map((i) => combatantFor(i)));
  if (opts.tracker) for (const c of list) c.tracker = true;
  const settings = await loadDmSettings();
  const r = await changeCombat(
    async (state, ctx) => {
      const added = addCombatants(state, list);
      if (added.length) ctx.log.push(`Added ${added.map((c) => c.name).join(", ")}.`);
      if (opts.roll) {
        const roll = added.filter((c) => c.kind !== "character" && c.initiative === undefined);
        if (roll.length) await rollFor(state, ctx, roll, settings.groupInitiative, settings.rollVisibility);
      }
      giveTurn(state, ctx.out);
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
    if (opts.monsters && readInstance(i)) return true;
    return false;
  });
}

/** An entry with no token: a lair, a trap, a reminder. Kept from players unless shown. `last`: it loses ties. */
export async function addNamed(name: string, initiative?: number, hidden = false, last = false) {
  return changeCombat(
    (state, ctx) => {
      const [c] = addCombatants(state, [{ id: newId("c"), kind: "other", name: name.trim() || "Lair", initiative, initAt: Date.now(), initBonus: last ? -100 : 0, order: 0, conditions: [], hidden }]);
      ctx.log.push(`Added ${c.name}.`);
      giveTurn(state, ctx.out);
      return c;
    },
    { create: true },
  );
}

/** Take someone out of the fight. `before` is the fight as it was, to undo with. */
export async function removeFromCombat(id: string) {
  return removeAll((state) => (findCombatant(state, id) ? [id] : []));
}

/** Take out every monster that's down. */
export async function removeDown() {
  return removeAll((state, ctx) => state.combatants.filter((c) => ctx.out(c)).map((c) => c.id));
}

/** Take these tokens out of the fight. */
export async function removeTokens(tokenIds: string[]) {
  return removeAll((state) => state.combatants.filter((c) => c.tokenId && tokenIds.includes(c.tokenId)).map((c) => c.id));
}

async function removeAll(pick: (state: CombatState, ctx: Ctx) => string[]) {
  let fallen: ReturnType<typeof fallenOf> = [];
  const r = await changeCombat(
    (state, ctx) => {
      const before = structuredClone(state);
      const removed: string[] = [];
      let turn: TurnEvents | undefined;
      const ids = pick(state, ctx);
      fallen = fallenOf(state, ctx, ids);
      for (const id of ids) {
        const c = findCombatant(state, id);
        if (!c) continue;
        const had = state.effects.filter((e) => e.targets.includes(id));
        // A roll that nobody has looked at yet was made before this: it doesn't bring them back
        const roll = readInitRoll(ctx.token(c)?.metadata ?? {});
        if (c.tokenId && roll) state.rolls = { ...(state.rolls ?? {}), [c.tokenId]: roll.t };
        const { ended, conditions, events } = removeCombatant(state, id, ctx.out, ctx.own);
        // Still listed here, so what the fight put on them comes off
        const listed = { ...state, combatants: [...state.combatants, c] };
        finishEffects(listed, ended, conditions, ctx, `${c.name} left the fight`, { keepConcentration: true, noAfter: true });
        for (const e of had) if (!e.secret) ctx.changeConditions(c, [], picturesOf(e), true);
        ctx.log.push(`${c.name} left the fight.`);
        removed.push(c.name);
        if (events) turn = events;
      }
      return { before, removed, turn };
    },
    { after: async (state, ctx, r) => (r.turn ? onTurn(state, r.turn, ctx) : undefined) },
  );
  if (r && fallen.length) await rememberTaken(r.state.id, fallen).catch(() => undefined);
  return r;
}

/** Of these who left the fight, the monsters that were down: they count for what it was worth. */
const fallenOf = (state: CombatState, ctx: Ctx, ids: readonly string[]) =>
  state.combatants.flatMap((c) => {
    const inst = ids.includes(c.id) ? ctx.instance(c) : undefined;
    return inst && inst.hp <= 0 ? [{ id: c.id, name: inst.name, monsterId: inst.monsterId }] : [];
  });

export async function setCombatantInitiative(id: string, value: number | undefined) {
  return changeCombat((state, ctx) => {
    setInitiative(state, id, value);
    const c = findCombatant(state, id);
    if (c && value !== undefined) ctx.log.push(`${c.name}: initiative ${value}.`);
  });
}

/** A monster rolled initiative on its sheet: if it's in the fight, that's its initiative. */
export async function setInitiativeForToken(tokenId: string, value: number) {
  const state = await loadCombat();
  if (!state?.combatants.some((c) => c.tokenId === tokenId)) return;
  return changeCombat((s, ctx) => {
    const c = s.combatants.find((x) => x.tokenId === tokenId);
    if (!c) return;
    setInitiative(s, c.id, value);
    ctx.log.push(`${c.name}: initiative ${value}.`);
  });
}

export async function moveInOrder(id: string, dir: -1 | 1) {
  return changeCombat((state) => moveCombatant(state, id, dir));
}

export async function placeInOrder(id: string, index: number) {
  return changeCombat((state) => placeCombatant(state, id, index));
}

export async function toggleSkip(id: string) {
  return changeCombat((state) => {
    const c = findCombatant(state, id);
    if (c) c.skip = !c.skip;
  });
}

/** Somebody used their reaction, or has it back before their turn. */
export async function setReaction(who: Who, used: boolean) {
  const state = await loadCombat();
  const c = state && whoIs(state, who);
  if (!c || !!c.reacted === used) return undefined;
  return changeCombat((s) => {
    const x = findCombatant(s, c.id);
    if (!x) return;
    if (used) x.reacted = true;
    else delete x.reacted;
  });
}

export async function setEntryHidden(id: string, hidden: boolean) {
  return changeCombat((state) => {
    const c = findCombatant(state, id);
    if (c && !c.tokenId) c.hidden = hidden;
  });
}

/** Another name in the turn order. A monster's name is its token's, so that one changes. */
export async function renameCombatant(id: string, name: string) {
  const to = name.trim();
  if (!to) return undefined;
  return changeCombat(
    (state) => {
      const c = findCombatant(state, id);
      if (c) c.name = to;
      return c;
    },
    {
      after: async (_state, ctx, c) => {
        const inst = ctx.instance(c);
        if (inst && inst.name !== to) await renameMonster(inst, to);
      },
    },
  );
}

// ---------------------------------------------------------------------------
// Initiative rolls
// ---------------------------------------------------------------------------

/** A d20 with what the fight does to it, and a line that says what. */
function rollWith(mods: D20Mods, own: Advantage, bonus: number, dice = new RandomDice()) {
  const advantage = combineAdvantage(own, mods);
  const r = d20Result(
    dice.roll(advantage === 0 ? 1 : 2, 20),
    advantage,
    bonus,
    mods.dice.map((d) => ({ ...d, value: dice.roll(1, d.size)[0] })),
    mods.bonus.map((b) => b.value),
    mods.least?.value,
  );
  return { total: r.total, breakdown: r.breakdown, natural: r.natural, advantage, note: describeMods(mods, own, advantage, r.natural) };
}

async function rollFor(state: CombatState, ctx: Ctx, who: Combatant[], group: boolean, share: Parameters<typeof cardSharing>[0]): Promise<number> {
  const entries: RollEntry[] = [];
  const groups = new Map<string, { total: number; breakdown: string }>();
  for (const c of who) {
    const groupKey = group && c.kind === "monster" && c.monsterId ? c.monsterId : undefined;
    let r = groupKey ? groups.get(groupKey) : undefined;
    if (!r) {
      // Poisoned, say: disadvantage (a group's one roll is for them all)
      const mods = groupKey ? noMods() : d20Mods(ctx.on(state, c, share === "self"), { kind: "check", ability: "dexterity", skill: "initiative" });
      const { note, ...rolled } = rollWith(mods, 0, c.initBonus);
      r = rolled;
      if (groupKey) groups.set(groupKey, r);
      const name = ctx.instance(c)?.name ?? c.name;
      entries.push({ kind: "check", label: groupKey ? `${name.replace(/\s+\d+$/, "")} (all)` : name, breakdown: r.breakdown, total: r.total });
      if (note) entries.push({ kind: "info", text: `${name}: ${note}`, why: true });
    }
    setInitiative(state, c.id, r.total);
  }
  if (!entries.length) return 0;
  ctx.log.push(`Rolled initiative for ${who.map((c) => `${c.name} ${c.initiative}`).join(", ")}.`);
  const player = await getPlayer();
  ctx.cards.push({
    v: 1,
    id: newCardId(),
    time: Date.now(),
    title: "Initiative",
    character: { id: "dm", name: "Monsters", color: "#c0504d" },
    player: { id: player.id, name: player.name, color: player.color },
    ...cardSharing(share),
    entries,
  });
  return who.length;
}

/** Roll for a character, with the bonus its sheet put on its token. Everyone sees it, like the player's own roll. */
async function rollForCharacter(state: CombatState, ctx: Ctx, c: Combatant): Promise<void> {
  const token = ctx.token(c);
  const vitals = token ? readVitals(token.metadata) : undefined;
  const mods = d20Mods(ctx.on(state, c, false), { kind: "check", ability: "dexterity", skill: "initiative" });
  if (vitals?.init !== undefined) c.initBonus = Number(vitals.init) || 0;
  const { note, advantage, ...r } = rollWith(mods, vitals?.initAdv ? (vitals.initAdv > 0 ? 1 : -1) : 0, c.initBonus);
  setInitiative(state, c.id, r.total);
  ctx.log.push(`Rolled initiative for ${c.name}: ${r.total}.`);
  const player = await getPlayer();
  ctx.cards.push({
    v: 1,
    id: newCardId(),
    time: Date.now(),
    title: "Initiative",
    subtitle: "Rolled by the GM",
    character: { id: c.characterId, name: c.name },
    player: { id: player.id, name: player.name, color: player.color },
    visibility: "public",
    entries: [
      { kind: "check", label: advantage === 1 ? "Advantage" : advantage === -1 ? "Disadvantage" : undefined, breakdown: r.breakdown, total: r.total, natural: r.natural, advantage },
      ...(note ? [{ kind: "info" as const, text: note, why: true }] : []),
    ],
  });
}

/**
 * Roll initiative for monsters (and other tokens) that don't have it yet, or
 * for the given combatants, characters included. With group initiative, each
 * kind of monster rolls once. One card for all of them, and one for each
 * character.
 */
export async function rollInitiative(opts: { ids?: string[]; reroll?: boolean } = {}) {
  const settings = await loadDmSettings();
  return changeCombat(async (state, ctx) => {
    const who = state.combatants.filter((c) => (opts.ids ? opts.ids.includes(c.id) : c.kind !== "character" && (opts.reroll || c.initiative === undefined)));
    for (const c of who.filter((x) => x.kind === "character")) await rollForCharacter(state, ctx, c);
    const rest = who.filter((x) => x.kind !== "character");
    if (rest.length) await rollFor(state, ctx, rest, settings.groupInitiative, settings.rollVisibility);
    return who.length;
  });
}

// ---------------------------------------------------------------------------
// Turns
// ---------------------------------------------------------------------------

/** Hit points someone gets by itself on their turn (Heroism, regeneration), if it isn't their sheet that sees to it. */
function takeTurnGift(state: CombatState, g: TurnEvents["gifts"][number], ctx: Ctx) {
  const c = findCombatant(state, g.who);
  const pool = c && !ctx.sheetHere(c) ? ctx.pool(c) : undefined;
  if (!c || !pool) return;
  const barred = g.turn.heal === undefined ? [] : cannot(ctx.on(state, c, true), "heal");
  const r = turnGift(pool, g.turn, !barred.length);
  if (!r.text) return;
  ctx.setPool(c, r.pool);
  const e = state.effects.find((x) => x.id === g.effect);
  if (r.gave && e) e.gave = { ...(e.gave ?? {}), [c.id]: r.gave };
  ctx.log.push(`${c.name} ${r.text} (${g.title}).`);
  ctx.notices.push(`${c.name} ${r.text} (${g.title}).`);
}

/** Effects a monster keeps itself count down on its turns. (A character's do on its sheet.) */
function countOwn(state: CombatState, ctx: Ctx, id: string | undefined, when: "start" | "end", round: number) {
  const c = findCombatant(state, id);
  const inst = ctx.instance(c);
  if (!c || !inst?.fx?.length) return;
  const { list, ended } = countDown(inst.fx, when, `${state.id}:${round}:${c.id}`);
  if (JSON.stringify(list) === JSON.stringify(inst.fx)) return;
  inst.fx = list.length ? list : undefined;
  ctx.touch(inst);
  for (const e of ended) {
    ctx.log.push(`${titleOf(e.name, e.pick)} ended on ${c.name}.`);
    ctx.notices.push(`${titleOf(e.name, e.pick)} ended on ${c.name}.`);
  }
}

/** What the turn events call for after the turn is out: conditions, recharges, legendary actions, notices. */
async function onTurn(state: CombatState, events: TurnEvents, ctx: Ctx): Promise<void> {
  for (const g of events.gifts) takeTurnGift(state, g, ctx);
  finishEffects(state, events.ended, events.conditions, ctx, "");
  countOwn(state, ctx, events.finished, "end", events.finishedIn ?? state.round);
  countOwn(state, ctx, events.started, "start", state.round);
  if (events.newRound) ctx.log.push(`Round ${events.newRound}.`);
  for (const e of events.ended) ctx.notices.push(`${titleOf(e.name, e.pick)} ended${e.targets.length ? ` on ${e.targets.map((t) => findCombatant(state, t)?.name).filter(Boolean).join(", ")}` : ""}.`);
  const c = findCombatant(state, events.started);
  if (!c) return;
  ctx.log.push(`${c.name}'s turn.`);
  const inst = ctx.instance(c);
  if (c.kind !== "monster" || !inst) return;
  if (inst.legendaryUsed) {
    inst.legendaryUsed = 0;
    ctx.touch(inst);
  }
  const monster = await getMonster(inst.monsterId).catch(() => undefined);
  // Recharge X–6: roll for each spent ability at the start of its turn
  const settings = await loadDmSettings();
  const player = await getPlayer();
  if (settings.limited) for (const a of [...(monster?.actions ?? []), ...(monster?.bonusActions ?? []), ...(monster?.reactions ?? [])]) {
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
  return changeCombat((state, ctx) => startCombat(state, ctx.out, ctx.own), { after: (state, ctx, events) => onTurn(state, events, ctx) });
}

export async function advanceTurn() {
  return changeCombat((state, ctx) => nextTurn(state, ctx.out, ctx.own), { after: (state, ctx, events) => onTurn(state, events, ctx) });
}

export async function backTurn() {
  return changeCombat((state, ctx) => {
    previousTurn(state, ctx.out);
    const c = findCombatant(state, state.turn);
    if (c) ctx.log.push(`Back to ${c.name}'s turn.`);
  });
}

/** An effect that goes on after the fight, as those it's on keep it: undefined if it ends with it. */
export function keptAfter(state: CombatState, e: Effect, target: Combatant): OwnEffect | undefined {
  const def = findDef(e.name)?.def;
  // Cover, flanking, Dodge: only in a fight. And a minute is over by the time everyone has caught their breath
  if (e.secret || (def?.kind === "situation" && (def.from === "Position" || def.from === "Actions"))) return undefined;
  if (e.turnsLeft !== undefined && e.turnsLeft <= 10) return undefined;
  const source = findCombatant(state, e.source);
  const self = !source || source.id === target.id;
  // Somebody has to go on concentrating on it
  if (e.concentration && !self && !source?.characterId) return undefined;
  const own: OwnEffect = {
    id: e.id,
    name: e.name,
    pick: e.pick,
    level: e.level,
    num: e.num,
    own: e.own,
    again: e.again,
    left: e.turnsLeft,
    when: e.when === "end" ? "end" : undefined,
    conc: e.concentration || undefined,
    dc: e.dc,
    by: self ? undefined : { id: source!.characterId, name: source!.name },
    note: e.note,
    saves: e.saves?.[target.id],
    place: e.place,
    conds: findDef(e.name) ? undefined : e.conditions,
    at: Date.now(),
  };
  return JSON.parse(JSON.stringify(own)) as OwnEffect;
}

/** Leave effects that go on after the fight with those they're on. `back`: take them away again (the fight goes on after all). */
function handOver(state: CombatState, ctx: Ctx, back = false) {
  for (const c of state.combatants) {
    const kept = state.effects.flatMap((e) => (e.targets.includes(c.id) ? (keptAfter(state, e, c) ?? []) : []));
    if (!kept.length) continue;
    const inst = ctx.instance(c);
    if (inst) {
      if (inst.hp <= 0 && !back) continue;
      const rest = (inst.fx ?? []).filter((x) => !kept.some((k) => k.id === x.id));
      const next = back ? rest : kept.reduce<OwnEffect[]>((all, e) => putOn(all, e), rest);
      inst.fx = next.length ? next : undefined;
      ctx.touch(inst);
    } else if (readLink(ctx.token(c)?.metadata)) ctx.tell(c, back ? { end: kept.map((e) => e.id) } : { add: kept });
  }
}

/**
 * End the fight: its effects end with it, and the conditions and pictures
 * they gave; those that last longer stay with whoever they're on (Mage
 * Armor goes to the character's sheet). What anyone is concentrating on
 * stays (Hex lasts an hour, fight or no fight). Initiative rolls are used
 * up: the next fight needs new ones. Returns the state, for undo.
 */
export async function endCombat(): Promise<CombatState | undefined> {
  let last: readonly Item[] = [];
  const over = await withLock(async () => {
    if (!(await sceneReady())) return undefined;
    const state = readCombat(await OBR.scene.getMetadata());
    const ctx = new Ctx();
    await ctx.load();
    last = ctx.items;
    if (!state) {
      await writeFight(undefined);
      await ctx.apply(undefined);
      return undefined;
    }
    const before = structuredClone(state);
    handOver(state, ctx);
    // The sheets have them before the fight's own are gone
    await ctx.deliver().catch((err) => console.warn("Couldn't leave effects with the characters", err));
    const ended = [...state.effects];
    // (Temporary hit points stay: whoever has some keeps them for now)
    finishEffects(state, ended, endEffects(state, ended).map((x) => ({ ...x, back: undefined })), ctx, "the fight ended", { keepConcentration: true, noAfter: true });
    await writeFight(undefined, { id: state.id, rev: state.rev + 1 });
    notifyDm("combat");
    await ctx.apply(undefined);
    await forgetRolls(ctx.items, state).catch((err) => console.warn("Couldn't clear the initiative rolls", err));
    await appendFightLog(state.id, state.round, [...ctx.log, "The fight ended."]).catch(() => undefined);
    return before;
  });
  if (over) await countSpoils(over, last).catch((err) => console.warn("Couldn't count what the fight was worth", err));
  return over;
}

/** Take the rolls this fight used off the tokens. */
async function forgetRolls(items: Item[], state: CombatState) {
  const used = items.filter((i) => i.metadata[INIT_ROLL_KEY] !== undefined && (combatantForToken(state, i.id) || state.rolls?.[i.id] !== undefined));
  if (!used.length) return;
  await OBR.scene.items.updateItems(
    used.map((i) => i.id),
    (drafts) => {
      for (const d of drafts) delete d.metadata[INIT_ROLL_KEY];
    },
  );
}

/** Put the fight back as it was (undoing its end, or someone's removal), with what its effects gave. */
export async function restoreCombat(state: CombatState) {
  // It isn't over after all
  void dropSpoils().catch(() => undefined);
  return withLock(async () => {
    if (!(await sceneReady())) return;
    const now = readCombat(await OBR.scene.getMetadata());
    const ctx = new Ctx();
    await ctx.load();
    state = structuredClone(state);
    // Back from its end, not from someone's removal: what was left with everyone is the fight's again
    if (!now || now.id !== state.id) handOver(state, ctx, true);
    for (const e of state.effects) {
      applyConditions(state, Object.entries(e.applied ?? {}).map(([t, add]) => ({ combatant: t, add: add.filter((x) => !ctx.has(t, x, state)) })), ctx);
      addEffectMarkers(state, e, ctx);
    }
    // Rolls made since then still count as looked at
    state.rolls = { ...(state.rolls ?? {}), ...(now?.rolls ?? {}) };
    // Past the revision it ended at, or was changed to since, so it counts as newer
    state.rev = Math.max(state.rev, now?.id === state.id ? now.rev : 0) + 2;
    state.updatedAt = Date.now();
    await writeFight(state);
    notifyDm("combat");
    await ctx.apply(state);
  });
}

// ---------------------------------------------------------------------------
// Effects and concentration
// ---------------------------------------------------------------------------

export type { NewEffect };

/**
 * Put effects on combatants. `fromSheet`: a player cast it, and their sheet
 * says since when it's concentrated on (by its own clock). `beside`: see
 * addEffect. In the answer, what that ended.
 */
export async function startEffects(effects: readonly NewEffect[], fromSheet?: number, beside = false): Promise<(ChangeResult<Effect[]> & { ended?: Ended }) | undefined> {
  let ended: Ended | undefined;
  const r = await changeCombat((state, ctx) => {
    const started: Effect[] = [];
    ended = whatEnds(state, () => void started.push(...effects.flatMap((e) => begin(state, ctx, e, fromSheet, beside) ?? [])));
    // Taken out of the fight while the DM was filling it in
    if (!started.length && effects.length) throw new Error(`Nobody ${titleOf(effects[0].name, effects[0].pick)} would be on is in the turn order any more.`);
    ended.followed = ended.followed.filter((id) => !started.some((e) => e.id === id));
    return started;
  });
  return r && { ...r, ended: ended?.was.length ? ended : undefined };
}

/** Effects that ended in the turn order (or somebody was taken off them), as they were, and what followed on that: to have them back. */
export interface Ended {
  fight: string;
  was: Effect[];
  followed: string[];
}

function whatEnds(state: CombatState, change: () => void): Ended {
  const before = structuredClone(state.effects);
  change();
  const now = new Map(state.effects.map((e) => [e.id, e]));
  const had = new Set(before.map((e) => e.id));
  return { fight: state.id, was: before.filter((e) => e.targets.join() !== now.get(e.id)?.targets.join()), followed: state.effects.filter((e) => !had.has(e.id)).map((e) => e.id) };
}

/** What somebody ended by hand here, by the effect, the last at the end: to put it back if that was a slip of the finger. */
const justEnded = new Map<string, Ended[]>();

/** Do something that ends an effect (or takes somebody off it), and remember what it was like. */
function remembering(state: CombatState, id: string, end: () => void) {
  const all = [...(justEnded.get(id) ?? []), whatEnds(state, end)].slice(-20);
  justEnded.delete(id);
  justEnded.set(id, all);
  for (const old of [...justEnded.keys()].slice(0, -20)) justEnded.delete(old);
}

/** `undone`: it was a mistake, so nothing follows on it. */
export async function endEffect(id: string, undone = false) {
  return changeCombat((state, ctx) => {
    const e = state.effects.find((x) => x.id === id);
    if (!e) return;
    remembering(state, id, () => {
      const ended = withTheirs(state, [e]);
      finishEffects(state, ended, endEffects(state, ended), ctx, "removed", { noAfter: undone });
    });
  });
}

/** Take one of its targets off an effect (it ends with the last). */
export async function freeFrom(id: string, combatant: string, why = "") {
  return changeCombat((state, ctx) => {
    const e = state.effects.find((x) => x.id === id);
    if (e) remembering(state, id, () => void free(state, ctx, e, combatant, why));
  });
}

/** Put an effect back that was ended by hand in this browser a moment ago, with the time it had left. Taken off several one after the other: back on the last of them. */
export async function putBack(id: string) {
  return changeCombat((state, ctx) => {
    const x = justEnded.get(id)?.pop();
    if (!x || x.fight !== state.id) throw new Error("That's too long ago to put back.");
    restore(state, ctx, x);
  });
}

/** Something else had taken their place, and that was a mistake. */
export async function bringBack(ended: Ended) {
  return changeCombat((state, ctx) => {
    if (ended.fight === state.id) restore(state, ctx, ended);
  });
}

function restore(state: CombatState, ctx: Ctx, { was, followed }: Ended) {
  const after = state.effects.filter((e) => followed.includes(e.id));
  finishEffects(state, after, endEffects(state, after), ctx, "taken back", { noAfter: true });
  for (const old of was) {
    const targets = old.targets.filter((t) => findCombatant(state, t));
    if (!targets.length) continue;
    const now = state.effects.find((e) => e.id === old.id);
    if (now) {
      // Somebody was let off it: they have it again
      retarget(state, ctx, now.id, [...new Set([...now.targets, ...targets])]);
      continue;
    }
    const rest: NewEffect = { ...old, targets };
    for (const k of ["id", "round", "applied", "gave", "saves"] as const) delete (rest as Partial<Effect>)[k];
    begin(state, ctx, rest);
  }
}

/**
 * These conditions were taken off their tokens, in Condition Markers say:
 * the effects that were nothing else are over there, too.
 */
export async function conditionsOff(off: readonly { token: string; condition: string }[]) {
  const over = (state: CombatState) =>
    off.flatMap(({ token, condition }) => {
      const c = state.combatants.find((x) => x.tokenId === token);
      return c ? state.effects.filter((e) => e.targets.includes(c.id) && !e.secret && onlyCondition(e) === condition).map((e) => ({ e, c })) : [];
    });
  const state = await loadCombat();
  if (!state || !over(state).length) return;
  await changeCombat((s, ctx) => {
    for (const { e, c } of over(s)) free(s, ctx, e, c.id, "removed");
  });
}

/** Add (or take away) rounds; an effect with no end gets one. */
export async function extendEffect(id: string, rounds: number) {
  return changeCombat((state, ctx) => {
    const e = state.effects.find((x) => x.id === id);
    if (!e) return;
    e.turnsLeft = Math.max(1, (e.turnsLeft ?? 0) + rounds);
    ctx.log.push(`${titleOf(e.name, e.pick)}: ${e.turnsLeft} round${e.turnsLeft === 1 ? "" : "s"} left.`);
  });
}

/** Change what an effect was told: its choice, its DC, how long it still lasts (null: until removed). */
export async function changeEffect(id: string, change: { pick?: string; dc?: number | null; turnsLeft?: number | null; note?: string }) {
  return changeCombat((state) => {
    const e = state.effects.find((x) => x.id === id);
    if (!e) return;
    if (change.pick !== undefined) e.pick = change.pick || undefined;
    if (change.dc !== undefined) e.dc = change.dc ?? undefined;
    if (change.turnsLeft !== undefined) e.turnsLeft = change.turnsLeft === null ? undefined : Math.max(1, Math.round(change.turnsLeft));
    if (change.note !== undefined) e.note = change.note || undefined;
  });
}

function retarget(state: CombatState, ctx: Ctx, id: string, targets: string[]) {
  const { effect: e, gone, added, conditions } = retargetEffect(state, id, targets, (who, cond) => ctx.has(who, cond, state));
  if (!e) return;
  applyConditions(state, conditions, ctx);
  if (gone.length) removeEffectMarkers(state, { ...e, targets: gone }, ctx);
  addEffectMarkers(state, e, ctx);
  giveHp(state, e, added, ctx);
}

/** Change who an effect is on. */
export async function setEffectTargets(id: string, targets: string[]) {
  return changeCombat((state, ctx) => retarget(state, ctx, id, targets));
}

/**
 * Someone stops concentrating (a failed save, or the DM says so): the
 * effects that need it end. Works for a combatant id or a token.
 */
export async function stopConcentrating(who: { combatant?: string; token?: string }, why = "concentration ended") {
  return changeCombat((state, ctx) => {
    const c = who.combatant ? findCombatant(state, who.combatant) : state.combatants.find((x) => x.tokenId === who.token);
    if (!c) return [];
    const ended = concentrationEffects(state, c.id);
    finishEffects(state, ended, endEffects(state, ended), ctx, why);
    ctx.setConcentration(c, undefined);
    if (ended.length) ctx.log.push(`${c.name} stopped concentrating.`);
    return ended;
  });
}

function dropConcentration(state: CombatState, c: Combatant, ctx: Ctx, why: string) {
  const was = ctx.concentration(c);
  const ended = concentrationEffects(state, c.id);
  finishEffects(state, ended, endEffects(state, ended), ctx, why);
  ctx.setConcentration(c, undefined);
  if (was) {
    ctx.log.push(`${c.name} stopped concentrating on ${was}.`);
    ctx.notices.push(`${why}: no longer concentrating on ${was}.`);
  }
}

/** Why someone can't go on concentrating: down, or incapacitated ("Stunned"). */
function lostFocus(state: CombatState, c: Combatant, token: Item | undefined, conditions: readonly string[]): string | undefined {
  const inst = token && c.kind === "monster" ? readInstance(token) : undefined;
  if (inst && inst.hp <= 0) return `${c.name} is down`;
  const cant = token ? cannot(onToken(state, token, conditions, true), "concentrate") : [];
  return cant.length ? `${c.name} is incapacitated: ${cant.join(", ")}` : undefined;
}

/** What the turn order noted about a character's concentration, once its sheet says the same: from then on it's the sheet's to say. */
function sheetFollowed(c: Combatant, token: Item | undefined): boolean {
  if (c.concAt === undefined || !token || !readLink(token.metadata)) return false;
  const conc = readVitals(token.metadata)?.conc;
  return c.concentration ? !!conc && sameEffect(conc, c.concentration) : !conc;
}

/** What's out of step: effects whose source moved on to something else, and those who can't concentrate but still do. */
export function staleConcentration(state: CombatState, items: Item[]): boolean {
  const tokens = new Map(items.map((i) => [i.id, i]));
  const conditions = conditionsByToken(items);
  return state.combatants.some((c) => {
    const token = c.tokenId ? tokens.get(c.tokenId) : undefined;
    const inst = token && c.kind === "monster" ? readInstance(token) : undefined;
    const conc = inst ? inst.concentration : characterConcentration(c, token ? readVitals(token.metadata) : undefined);
    if (sheetFollowed(c, token)) return true;
    if (conc && lostFocus(state, c, token, conditions.get(token?.id ?? "") ?? [])) return true;
    return state.effects.some((e) => e.concentration && e.source === c.id && !holds(conc, e));
  });
}

const STALE_WAIT = 150;

/**
 * Tokens change outside the turn order too (a monster's sheet, Stat
 * Bubbles, a player's own sheet): a monster that's down, or anyone who
 * stopped concentrating, or can't any more, ends the effects that needed it.
 */
export async function reconcileConcentration() {
  const stale = async () => {
    const state = await loadCombat();
    if (!state || (!state.effects.some((e) => e.concentration) && !state.combatants.some((c) => c.kind === "monster" || c.concAt !== undefined))) return false;
    return staleConcentration(state, await OBR.scene.items.getItems());
  };
  if (!(await stale())) return;
  // The turn order and the tokens change one after the other: only what's still so a moment later has to be put right
  await new Promise((r) => setTimeout(r, STALE_WAIT));
  if (!(await stale())) return;
  await changeCombat((s, cx) => {
    for (const c of s.combatants) {
      const token = cx.token(c);
      if (sheetFollowed(c, token)) {
        delete c.concentration;
        delete c.concAt;
      }
      const conc = cx.concentration(c);
      const why = conc ? lostFocus(s, c, token, cx.conditions(c)) : undefined;
      if (why) {
        dropConcentration(s, c, cx, why);
        continue;
      }
      const stale = s.effects.filter((e) => e.concentration && e.source === c.id && !holds(conc, e));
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

/** Set a combatant's conditions (on its token, with markers where they can be). */
export async function setConditionsOf(id: string, list: string[]) {
  const state = await loadCombat();
  const c = state && findCombatant(state, id);
  if (!c) return;
  if (c.tokenId) {
    await setTokenConditions(c.tokenId, list);
    return;
  }
  await changeCombat((s) => {
    const x = findCombatant(s, id);
    if (x) x.conditions = [...list];
  });
}

export async function toggleCondition(id: string, cond: string, on: boolean) {
  const state = await loadCombat();
  const c = state && findCombatant(state, id);
  if (!c) return;
  if (c.tokenId) {
    await setTokenCondition(c.tokenId, cond, on);
    return;
  }
  await changeCombat((s) => {
    const x = findCombatant(s, id);
    if (!x) return;
    x.conditions = on ? [...new Set([...x.conditions, cond])] : x.conditions.filter((k) => k !== cond);
  });
}

// ---------------------------------------------------------------------------
// HP from the turn order
// ---------------------------------------------------------------------------

export interface HpChange {
  name: string;
  before: number;
  after: number;
  /** Temporary hit points before and after. */
  temp?: [before: number, after: number];
  token?: string;
  /** "resistant: Rage", or why it can't be healed. */
  note?: string;
  /** A concentration save is due. */
  dc?: number;
  /** A character's: what it had, and how much damage that was. */
  hurt?: { was: { hp?: number; maxHp?: number; tempHp?: number }; by: number };
  /** Death saves it failed because of that. */
  struck?: number;
}

/** A character was hurt with no hit points left: its sheet counts the failed death saves. (Once for a blow, whatever kinds of damage it was.) */
async function countAtZero(ctx: Ctx, c: Combatant, r: HpChange, crit?: boolean): Promise<HpChange> {
  const struck = r.hurt && (await loadDmSettings()).dropAt0 ? struckAtZero(r.hurt.was, r.hurt.by, crit) : undefined;
  if (!struck) return r;
  ctx.tell(c, { struck: struck.note });
  ctx.log.push(`${c.name}: ${struck.text}.`);
  return { ...r, struck: struck.failed, note: [r.note, struck.text].filter(Boolean).join("; ") };
}

export interface Harm {
  type?: string;
  /** From a magical attack: gets past "nonmagical" resistance. */
  magical?: boolean;
  /** From a critical hit: no Undead Fortitude, and two failed death saves. */
  crit?: boolean;
}

/** Damage or healing for a combatant, with what it resists by itself and because of what's on it. */
async function applyHp(state: CombatState, ctx: Ctx, c: Combatant, amount: number, kind: "damage" | "healing", harm: Harm, monster: Monster | undefined): Promise<HpChange> {
  const on = ctx.on(state, c, true);
  const barred = kind === "healing" ? cannot(on, "heal") : [];
  const inst = ctx.instance(c);
  if (barred.length) {
    const note = `can't regain hit points: ${barred.join(", ")}`;
    ctx.notices.push(`${c.name} ${note}.`);
    const hp = ctx.pool(c)?.hp ?? 0;
    return { name: c.name, before: hp, after: hp, note };
  }
  if (c.kind === "monster") {
    if (!inst) throw new Error(`${c.name}'s token isn't a monster on this map any more.`);
    const before = inst.hp;
    const temp = inst.tempHp;
    let note: string | undefined;
    let dc: number | undefined;
    if (kind === "damage") {
      const rose = inst.rises;
      const d = damageMonster(inst, monster, amount, harm.type, harm.magical, on, harm.crit);
      note = d.because ?? d.reason;
      if (rose && !inst.rises) note = [note, "it won't get up again"].filter(Boolean).join("; ");
      dc = d.concentrationDc;
    } else healMonster(inst, amount);
    ctx.touch(inst);
    ctx.log.push(`${c.name} ${kind === "damage" ? `took ${before - inst.hp} damage` : `healed ${inst.hp - before}`}: ${inst.hp}/${inst.maxHp} HP${note ? ` (${note})` : ""}.`);
    if (inst.hp <= 0 && before > 0) {
      ctx.log.push(`${c.name} is down.`);
      dropConcentration(state, c, ctx, `${c.name} is down`);
      dc = undefined;
    }
    // (A save of its own is asked for, on the turn order page: automation.ts)
    if (dc && (await loadDmSettings()).monsterConcentration) dc = undefined;
    if (dc) ctx.notices.push(`${c.name} is concentrating on ${inst.concentration}: Constitution save, DC ${dc}.`);
    return { name: c.name, before, after: inst.hp, temp: [temp, inst.tempHp], token: c.tokenId, note, dc };
  }
  const token = ctx.token(c);
  if (!c.tokenId || !token) throw new Error(`${c.name} has no token on this map to track HP on.`);
  const b = tokenHp(token);
  if (b.hp === undefined) throw new Error(`${c.name} has no HP on its token.`);
  const taken = kind === "damage" ? damageTaken(amount, harm.type, on, readVitals(token.metadata)?.def, harm.magical) : { amount };
  const next = applyHpChange(b, taken.amount, kind);
  const write = (metadata: Record<string, unknown>) => writeBubbleStats(metadata, { hp: next.hp, tempHp: b.tempHp !== undefined ? next.tempHp : undefined });
  await OBR.scene.items.updateItems([token.id], (drafts) => {
    for (const item of drafts) write(item.metadata);
  });
  const now = { ...token, metadata: { ...token.metadata } };
  write(now.metadata);
  ctx.replace(now);
  const lost = kind === "damage" ? b.hp + (b.tempHp ?? 0) - next.hp - next.tempHp : 0;

  let dc = kind === "damage" && lost > 0 && ctx.concentration(c) ? Math.min(30, Math.max(10, Math.floor(taken.amount / 2))) : undefined;
  const note = "because" in taken ? taken.because : undefined;
  ctx.log.push(`${c.name} ${kind === "damage" ? `took ${lost} damage` : `healed ${next.hp - b.hp}`}: ${next.hp}${b.maxHp ? `/${b.maxHp}` : ""} HP${note ? ` (${note})` : ""}.`);
  if (next.hp <= 0 && b.hp > 0 && c.kind !== "character") {
    dropConcentration(state, c, ctx, `${c.name} is down`);
    dc = undefined;
  }
  if (dc) ctx.notices.push(`${c.name} is concentrating on ${ctx.concentration(c)}: Constitution save, DC ${dc}.`);
  return { name: c.name, before: b.hp, after: next.hp, temp: b.tempHp !== undefined ? [b.tempHp, next.tempHp] : undefined, token: c.tokenId, note, dc, hurt: kind === "damage" && readLink(token.metadata) ? { was: b, by: taken.amount } : undefined };
}

/** Temporary hit points somebody takes by a click: the more of what they have and these, as they don't add up. */
async function giveTemp(ctx: Ctx, c: Combatant, gift: { total: number; text: string }, title: string) {
  const pool = ctx.pool(c);
  if (!pool) throw new Error(`${c.name} has no token on this map to track HP on.`);
  const more = gift.total > pool.tempHp;
  const said = `${c.name} ${more ? `has ${gift.total} temporary hit points` : `keeps ${pool.tempHp} temporary hit points: ${gift.total} aren't more`} (${title}: ${gift.text}).`;
  ctx.log.push(said);
  ctx.notices.push(said);
  if (!more) return;
  const inst = ctx.instance(c);
  if (inst) {
    inst.tempHp = gift.total;
    ctx.touch(inst);
    return;
  }
  // On the token, where a character's sheet takes it over like any other change
  const token = ctx.token(c)!;
  const write = (metadata: Record<string, unknown>) => writeBubbleStats(metadata, { tempHp: gift.total });
  await OBR.scene.items.updateItems([token.id], (drafts) => {
    for (const item of drafts) write(item.metadata);
  });
  const now = { ...token, metadata: { ...token.metadata } };
  write(now.metadata);
  ctx.replace(now);
}

/** The stat block of a monster in the fight, read before the change (it can take a moment). */
async function monsterOf(state: CombatState | undefined, id: string): Promise<Monster | undefined> {
  const c = state && findCombatant(state, id);
  if (c?.kind !== "monster" || !c.monsterId) return undefined;
  return getMonster(c.monsterId).catch(() => undefined);
}

/**
 * Damage or heal a combatant, with its resistances: monsters on their
 * record, characters and others through their token's Stat Bubbles HP (a
 * linked character's sheet picks it up).
 */
export async function changeHp(id: string, amount: number, kind: "damage" | "healing", harm: Harm = {}): Promise<ChangeResult<HpChange | undefined> | undefined> {
  const monster = await monsterOf(await loadCombat(), id);
  return changeCombat(async (state, ctx) => {
    const c = findCombatant(state, id);
    return c && countAtZero(ctx, c, await applyHp(state, ctx, c, amount, kind, harm, monster), harm.crit);
  });
}

/** Hit points for several at once: a fireball. In the order given; those that aren't in the fight are left out. */
export async function changeHpOf(list: readonly { id: string; amount: number; kind: "damage" | "healing"; harm?: Harm }[]): Promise<Map<string, HpChange | Error>> {
  const state = await loadCombat();
  const monsters = new Map<string, Monster | undefined>();
  for (const { id } of list) if (!monsters.has(id)) monsters.set(id, await monsterOf(state, id));
  const out = new Map<string, HpChange | Error>();
  await changeCombat(async (s, ctx) => {
    for (const { id, amount, kind, harm } of list) {
      const c = findCombatant(s, id);
      if (!c) continue;
      const r = await applyHp(s, ctx, c, amount, kind, harm ?? {}, monsters.get(id)).catch((err: Error) => err);
      const before = out.get(id);
      // Fire and radiant at once: one line for both
      if (!(r instanceof Error) && before && !(before instanceof Error)) out.set(id, { ...r, before: before.before, temp: r.temp && before.temp ? [before.temp[0], r.temp[1]] : (r.temp ?? before.temp), note: [...new Set([...(before.note?.split("; ") ?? []), ...(r.note ? [r.note] : [])])].join("; ") || undefined, dc: Math.max(before.dc ?? 0, r.dc ?? 0) || undefined, hurt: before.hurt && r.hurt ? { was: before.hurt.was, by: before.hurt.by + r.hurt.by } : (before.hurt ?? r.hurt) });
      else out.set(id, r);
    }
    for (const [id, r] of out) {
      const c = findCombatant(s, id);
      if (c && !(r instanceof Error)) out.set(id, await countAtZero(ctx, c, r, list.some((x) => x.id === id && x.harm?.crit)));
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Saves against effects, and what's due on a turn
// ---------------------------------------------------------------------------

export interface SaveOutcome {
  /** Which of those it was rolled for, by its place in the list. */
  at: number;
  /** Its id in the turn order. */
  id: string;
  name: string;
  total: number;
  /** Undefined: nobody knows the DC, so the DM says. */
  ok?: boolean;
  /** It failed, and has this many Legendary Resistances left. */
  legendary?: number;
}

export interface SaveAsked {
  /** Or a check against the same DC. */
  kind: "save" | "check";
  ability: Ability;
  /** A check with a skill: "perception", "sleight of hand". */
  skill?: string;
  /** ...or this one, for those who are better at it (a contest). */
  or?: { ability: Ability; skill: string };
  adv?: Advantage;
  /** It's against a spell: Magic Resistance counts. */
  magic?: boolean;
}

const SHORT = Object.fromEntries(Object.entries(ABILITY_NAMES).map(([k, name]) => [name.toLowerCase(), k])) as Record<Ability, ShortAbility>;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Someone to roll for: a combatant, or a creature on the map that isn't in
 * the turn order (made up as one, only for this).
 */
export async function creatureFor(state: CombatState | undefined, ctx: Ctx, who: Who): Promise<Combatant | undefined> {
  const c = state && whoIs(state, who);
  if (c) return c;
  const token = who.token ? ctx.tokens.get(who.token) : who.character ? ctx.items.find((i) => readLink(i.metadata)?.characterId === who.character) : undefined;
  return token && combatantFor(token);
}

/**
 * Roll saves for these creatures against something, on one card: monsters
 * with their stat block's bonus, characters with the one their sheet put on
 * their token. What's on each counts.
 */
export async function rollSaves(who: readonly Who[], asked: SaveAsked, dc: number | undefined, against: string, secret = false): Promise<SaveOutcome[]> {
  const state = (await loadCombat()) ?? emptyCombat("");
  const ctx = new Ctx();
  await ctx.load();
  const settings = await loadDmSettings();
  const player = await getPlayer();
  const share = secret ? { visibility: "self" as const } : cardSharing(settings.rollVisibility);
  const out: SaveOutcome[] = [];
  const entries: RollEntry[] = [];
  const spent: [Who, string[]][] = [];
  /** The token of the last one, if it's a monster. */
  let last: string | undefined;
  for (const [i, w] of who.entries()) {
    const c = await creatureFor(state, ctx, w);
    if (!c) continue;
    const id = c.id;
    const inst = ctx.instance(c);
    last = inst?.id;
    const monster = inst ? await getMonster(inst.monsterId).catch(() => undefined) : undefined;
    const vitals = readVitals(ctx.token(c)?.metadata);
    const bonusOf = (ability: Ability, name: string | undefined) => {
      const key = SHORT[ability];
      return monster
        ? asked.kind === "save"
          ? saveBonus(monster, key)
          : name
            ? skillBonus(monster, name.replace(/ /g, "_"))
            : abilityMod(monster.abilities[key] ?? 10)
        : ((name ? vitals?.skills?.[SKILL_NAMES.indexOf(name)] : undefined) ?? (asked.kind === "save" ? vitals?.saves : vitals?.mods)?.[ABILITIES.indexOf(ability)]);
    };
    const first = bonusOf(asked.ability, asked.skill?.toLowerCase());
    const second = asked.or && bonusOf(asked.or.ability, asked.or.skill);
    const better = second !== undefined && second > (first ?? 0);
    const short = SHORT[better ? asked.or!.ability : asked.ability];
    const skill = better ? asked.or!.skill : asked.skill?.toLowerCase();
    const own = better ? second : first;
    const all = ctx.on(state, c, true);
    const open = new Set(ctx.on(state, c, false).map(situationKey));
    const magic = asked.magic && asked.kind === "save" ? traitsOf(monster).magicResistance : undefined;
    const resists = magic && (!magic.only || magic.only.includes(asked.ability)) ? magic.name : undefined;
    const kinds = { kind: asked.kind, ability: short, skill };
    const [roll, ...info] = d20Entries(
      { inst: { id, name: c.name }, player, ...share, situation: all, secret: all.map(situationKey).filter((k) => !open.has(k)) },
      { ...kinds, against: resists ? [{ adv: 1, title: resists }] : undefined },
      asked.adv ?? 0,
      own ?? 0,
    );
    const total = Number(roll.total) || 0;
    const ok = roll.success === false ? false : dc === undefined ? undefined : total >= dc;
    entries.push({ ...roll, label: `${inst?.name ?? c.name}${roll.advantage === 1 ? " (advantage)" : roll.advantage === -1 ? " (disadvantage)" : ""}`, dc, success: ok }, ...info);
    const legendary = ok === false && asked.kind === "save" ? Math.max(0, (monster?.legendaryResistance ?? 0) - (inst?.legendaryResistanceUsed ?? 0)) : 0;
    out.push({ at: i, id, name: inst?.name ?? c.name, total, ok, legendary: legendary || undefined });
    const uses = usedBy(all, kinds);
    if (uses.length) spent.push([w, uses]);
  }
  if (!out.length) return out;
  await postCard({
    v: 1,
    id: newCardId(),
    time: Date.now(),
    title: `${asked.skill ? `${asked.or ? "Contest" : `${capital(asked.skill)} check`}` : `${capital(asked.ability)} ${asked.kind}`}${out.length > 1 ? "s" : ""}`,
    subtitle: against ? `against ${against}` : undefined,
    character: { id: out.length === 1 && last ? `monster:${last}` : "dm", name: out.length === 1 ? out[0].name : "Monsters", color: "#c0504d" },
    player: { id: player.id, name: player.name, color: player.color },
    ...share,
    entries,
  });
  for (const [w, uses] of spent) await did(w, [], uses);
  return out;
}

export interface AttackOutcome {
  /** Which of those it was rolled against, by its place in the list. */
  at: number;
  name: string;
  total: number;
  crit: boolean;
  /** Undefined: nobody knows the AC, so the DM says. */
  ok?: boolean;
}

/** Someone's Armor Class, with what's on them. */
function acOf(state: CombatState, ctx: Ctx, c: Combatant): number | undefined {
  const token = ctx.token(c);
  const inst = ctx.instance(c);
  const vitals = token ? readVitals(token.metadata) : undefined;
  const own = inst?.ac ?? vitals?.ac ?? (token ? tokenHp(token).ac : undefined);
  return own === undefined ? undefined : acWith(ctx.on(state, c, true), own, inst ? { dex: c.initBonus } : acPartsOf(vitals)).value;
}

export interface Size {
  ac?: number;
  hp?: number;
  token?: string;
  character?: string;
  combatant?: string;
  monster?: string;
  evasion?: Traits["evasion"];
}

/** Levels at which a class gets Evasion. */
const EVASION: Readonly<Record<string, number>> = { rogue: 7, monk: 7 };

/** What there is to compare with: each one's Armor Class with what's on it, its hit points, its token, and whether it has Evasion. */
export async function sizeUp(who: readonly Who[]): Promise<Size[]> {
  const state = (await loadCombat()) ?? emptyCombat("");
  const ctx = new Ctx();
  await ctx.load();
  const { monsterTraits } = await loadDmSettings();
  const out: Size[] = [];
  for (const w of who) {
    const c = await creatureFor(state, ctx, w);
    if (!c) {
      out.push({ character: w.character });
      continue;
    }
    const monster = ctx.instance(c)?.monsterId;
    const cls = monster ? undefined : readVitals(ctx.token(c)?.metadata)?.cls;
    const evasion = monster
      ? monsterTraits
        ? traitsOf(await getMonster(monster).catch(() => undefined)).evasion
        : undefined
      : Object.entries(EVASION).some(([name, level]) => (cls?.[name] ?? 0) >= level)
        ? { name: "Evasion", dex: true }
        : undefined;
    out.push({ ac: acOf(state, ctx, c), hp: ctx.pool(c)?.hp, token: c.tokenId, character: c.characterId ?? w.character, combatant: findCombatant(state, c.id)?.id, monster, evasion });
  }
  return out;
}

/** Attacks were made at these: what's good for only one of those (a guiding bolt's glimmer) is used up. */
export async function struckAt(targets: readonly Who[]): Promise<void> {
  const state = (await loadCombat()) ?? emptyCombat("");
  const ctx = new Ctx();
  await ctx.load();
  const seen = new Set<string>();
  for (const w of targets) {
    const c = await creatureFor(state, ctx, w);
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    const used = attacksAgainst(ctx.on(state, c, true)).flatMap((h) => (h.once && h.id && !h.when ? [h.id] : []));
    if (used.length) await did(w, [], used);
  }
}

/** Spell attacks by one creature, a roll for each of the targets given, on one card. */
export async function rollSpellAttacks(by: Who | undefined, targets: readonly Who[], bonus: number, how: "melee" | "ranged", title: string, secret = false): Promise<AttackOutcome[]> {
  const state = (await loadCombat()) ?? emptyCombat("");
  const ctx = new Ctx();
  await ctx.load();
  const settings = await loadDmSettings();
  const player = await getPlayer();
  const share = secret ? { visibility: "self" as const } : cardSharing(settings.rollVisibility);
  const source = by && (await creatureFor(state, ctx, by));
  const all = source ? ctx.on(state, source, true) : [];
  const open = new Set(source ? ctx.on(state, source, false).map(situationKey) : []);
  const roller = { inst: { id: source?.id ?? "dm", name: (source && ctx.instance(source)?.name) ?? source?.name ?? "DM" }, player, ...share, situation: all, secret: all.map(situationKey).filter((k) => !open.has(k)) };
  const out: AttackOutcome[] = [];
  const entries: RollEntry[] = [];
  const kinds = { kind: "attack" as const, attack: [how, "spell"] as const };
  /** Good for one attack: the first ray has it, the others don't. */
  const own = new Set<string>();
  const theirs = new Map<Who, Set<string>>();
  const unspent = (x: Situation[number]) => typeof x === "string" || !x.id || !own.has(x.id);
  for (const [at, w] of targets.entries()) {
    const c = await creatureFor(state, ctx, w);
    if (!c) continue;
    const name = ctx.instance(c)?.name ?? c.name;
    const done = [...theirs].find(([x]) => x === w || (!!x.token && x.token === w.token) || (!!x.combatant && x.combatant === w.combatant))?.[1] ?? new Set<string>();
    theirs.set(w, done);
    const hits = attacksAgainst(ctx.on(state, c, true)).filter((h) => !h.id || !done.has(h.id));
    const situation = all.filter(unspent);
    const { counts, maybe } = hintsFor(hits, kinds.attack);
    const [roll, ...info] = d20Entries({ ...roller, situation }, { ...kinds, against: counts }, 0, bonus);
    for (const id of usedBy(situation, kinds)) own.add(id);
    for (const h of hits) if (h.once && h.id && !h.when) done.add(h.id);
    const total = Number(roll.total) || 0;
    const ac = acOf(state, ctx, c);
    const ok = roll.fumble ? false : roll.crit ? true : ac === undefined ? undefined : total >= ac;
    entries.push({ ...roll, label: `To hit ${name}${roll.advantage === 1 ? " (advantage)" : roll.advantage === -1 ? " (disadvantage)" : ""}`, success: ok }, ...info);
    if (maybe.length) entries.push({ kind: "info", text: `Against ${name}: ${maybe.join(", ")}.`, why: true });
    out.push({ at, name, total, crit: !!roll.crit, ok });
  }
  if (out.length) await postCard(cardOf(roller, title, entries, `${how} spell attack${out.length > 1 ? "s" : ""}`));
  if (by && out.length) await did(by, ["attack", "cast", "harm"], [...own]);
  for (const [w, ids] of theirs) if (ids.size) await did(w, [], [...ids]);
  return out;
}

/** What a thing to do is about: the library's words on it, as it was told. */
export function aboutTodo(t: Pick<Todo, "what" | "kind" | "n" | "dc" | "when">, own?: Fx) {
  const found = findDef(t.what.name);
  const p = found && paramsOf(found.def, { ...t.what, pick: t.what.pick ?? found.pick });
  const turn = t.kind === "turn" ? each((own ?? (found && p ? fxOf(found.def, p) : {})).turn)[t.n ?? 0] : undefined;
  const again = t.kind === "again" ? againFor(t.what) : undefined;
  const dc = t.dc ?? found?.def.dc;
  const asked: SaveAsked | undefined = again?.save
    ? { kind: "save", ability: again.save, adv: t.when === "hurt" && again.hurt ? 1 : undefined }
    : again?.check
      ? { kind: "check", ability: again.check }
      : turn?.save
        ? { kind: "save", ability: turn.save }
        : undefined;
  return { title: titleOf(t.what.name, t.what.pick), turn, again, dc, asked };
}

/** Someone's effect that isn't the fight's: change it, or end it (undefined). */
function changeOwn(ctx: Ctx, c: Combatant, id: string, change: Partial<Pick<OwnEffect, "saves" | "conds">> | undefined) {
  const inst = ctx.instance(c);
  if (!inst) return ctx.tell(c, change ? { set: { id, ...change } } : { end: [id] });
  const next = (inst.fx ?? []).flatMap((e) => (e.id !== id ? e : change ? { ...e, ...change } : []));
  inst.fx = next.length ? next : undefined;
  ctx.touch(inst);
}

/** The save against an effect was made, or not. */
function afterSave(state: CombatState, ctx: Ctx, t: Todo, c: Combatant, ok: boolean) {
  const e = state.effects.find((x) => x.id === t.effect);
  const kept = e ? undefined : ctx.own(c).find((x) => x.id === t.effect);
  const it = e ?? (kept && { ...kept, saves: kept.saves && { [c.id]: kept.saves } });
  if (!it) return;
  const title = titleOf(it.name, it.pick);
  const { result, saves, condition } = saveAgainst(it, c.id, ok);
  const why = ok ? "it saved" : "";
  if (result === "over") {
    if (e) free(state, ctx, e, c.id, why);
    else changeOwn(ctx, c, t.effect, undefined);
    ctx.notices.push(`${c.name} is rid of ${title}.`);
    return;
  }
  if (e) {
    if (saves) e.saves = saves;
  } else if (saves) changeOwn(ctx, c, t.effect, { saves: saves[c.id], ...(result === "worse" && condition ? { conds: [condition] } : {}) });
  if (result === "worse") {
    ctx.notices.push(`${c.name}: ${title} has taken hold for good${condition ? ` (${condition})` : ""}.`);
    if (e && condition && !e.secret) {
      const gave = e.applied?.[c.id] ?? [];
      const add = ctx.conditions(c).includes(condition) ? [] : [condition];
      ctx.changeConditions(c, add, gave);
      e.applied = { ...(e.applied ?? {}), [c.id]: add };
    }
  }
}

/**
 * Something due is dealt with: the save was made or not (`ok`), its damage
 * is rolled and dealt, or it's only been seen to (`skip`: nothing happens).
 */
export async function settleTodo(id: string, outcome: { ok?: boolean; skip?: boolean } = {}): Promise<ChangeResult<void> | undefined> {
  const pre = await loadCombat();
  const who = pre?.todo?.find((t) => t.id === id)?.who;
  if (!who) return undefined;
  const monster = await monsterOf(pre, who);
  const settings = await loadDmSettings();
  const player = await getPlayer();
  return changeCombat(async (state, ctx) => {
    const t = state.todo?.find((x) => x.id === id);
    const c = t && findCombatant(state, t.who);
    if (!t || !c) return;
    const e = state.effects.find((x) => x.id === t.effect);
    const { title, turn } = aboutTodo(t, e?.own ?? ctx.own(c).find((x) => x.id === t.effect)?.own);
    doneWith(state, id);
    if (outcome.skip) return;
    if (t.kind === "again" && outcome.ok !== undefined) return afterSave(state, ctx, t, c, outcome.ok);
    if (t.kind !== "turn" || !turn) return;
    const entries: RollEntry[] = [];
    const rolled = turn.damage ? rollDice(turn.damage) : undefined;
    if (rolled) {
      const dealt = !turn.save || !outcome.ok ? rolled.total : turn.half ? Math.floor(rolled.total / 2) : 0;
      entries.push({ kind: "damage", label: c.name, breakdown: rolled.breakdown, total: rolled.total, damageType: turn.type });
      const r = dealt || !outcome.ok ? await applyHp(state, ctx, c, dealt, "damage", { type: turn.type, magical: true }, monster).catch((err: Error) => err) : undefined;
      if (turn.save && outcome.ok) entries.push({ kind: "info", text: turn.half ? `Saved: ${dealt} damage.` : "Saved: no damage." });
      if (r instanceof Error) entries.push({ kind: "info", text: r.message });
      else if (r?.note) entries.push({ kind: "info", text: `${c.name}: ${r.note}.`, why: true });
    }
    if (turn.heal !== undefined) await applyHp(state, ctx, c, rollGift(turn.heal).total, "healing", {}, monster).catch(() => undefined);
    if (turn.temp !== undefined) await giveTemp(ctx, c, rollGift(turn.temp), title);
    if (outcome.ok && turn.ends) {
      if (e) free(state, ctx, e, c.id, "it saved");
      else changeOwn(ctx, c, t.effect, undefined);
      entries.push({ kind: "info", text: `${title} ends.` });
    }
    if (!entries.length) return;
    ctx.cards.push({
      v: 1,
      id: newCardId(),
      time: Date.now(),
      title,
      subtitle: `at the ${t.when} of ${c.name}'s turn`,
      character: { id: "dm", name: c.name, color: "#c0504d" },
      player: { id: player.id, name: player.name, color: player.color },
      ...(t.secret ? { visibility: "self" as const } : c.kind === "character" ? { visibility: "public" as const } : cardSharing(settings.rollVisibility)),
      entries,
    });
  });
}

/**
 * Someone tries to end an effect on them: an action to break free of a web,
 * or a save the DM grants. `ok`: how it went, if it's rolled elsewhere;
 * otherwise it's rolled here against the DC (`dc`, if the effect has none).
 */
export async function tryToEnd(effect: string, combatant: string, how: { ok?: boolean; dc?: number } = {}): Promise<{ outcome?: SaveOutcome; notices: string[] } | undefined> {
  const state = await loadCombat();
  const c = state && findCombatant(state, combatant);
  if (!state || !c) return undefined;
  const token = c.tokenId ? (await OBR.scene.items.getItems([c.tokenId]))[0] : undefined;
  const e = state.effects.find((x) => x.id === effect) ?? ownOn(token).find((x) => x.id === effect);
  if (!e) return undefined;
  const t: Todo = { id: `try:${effect}`, who: combatant, effect, what: { name: e.name, pick: e.pick, level: e.level, num: e.num, again: e.again }, dc: how.dc ?? e.dc, when: "start", kind: "again" };
  const { title, asked, dc } = aboutTodo(t);
  let ok = how.ok;
  let outcome: SaveOutcome | undefined;
  if (ok === undefined && asked) {
    [outcome] = await rollSaves([{ combatant }], asked, dc, title, "secret" in e && e.secret);
    ok = outcome?.ok;
  }
  if (ok === undefined) return { outcome, notices: [] };
  const r = await changeCombat((s, ctx) => {
    const now = findCombatant(s, combatant);
    if (now) afterSave(s, ctx, t, now, ok!);
  });
  return { outcome, notices: r?.notices ?? [] };
}

/** A player rolled the save, against a DC nobody told: the DM says how it went. */
export async function noteRoll(id: string, total: number) {
  return changeCombat((state) => {
    const t = state.todo?.find((x) => x.id === id);
    if (t) t.rolled = total;
  });
}

/** Roll what something due asks for, and settle it. `ok` stays undefined when nobody knows the DC: the DM says. */
export async function rollTodo(id: string): Promise<{ outcome?: SaveOutcome; notices: string[] } | undefined> {
  const state = await loadCombat();
  const t = state?.todo?.find((x) => x.id === id);
  if (!state || !t) return undefined;
  const { title, asked, dc } = aboutTodo(t, state.effects.find((x) => x.id === t.effect)?.own);
  const [outcome] = asked ? await rollSaves([{ combatant: t.who }], asked, dc, title, t.secret) : [];
  if (asked && outcome?.ok === undefined) return { outcome, notices: [] };
  const r = await settleTodo(id, { ok: outcome?.ok });
  return { outcome, notices: r?.notices ?? [] };
}

/** Roll what's due for those whose saves the settings say are rolled at once. */
export async function rollByItself(): Promise<void> {
  const settings = await loadDmSettings();
  if (settings.monsterSaves !== "auto" && settings.characterSaves !== "auto") return;
  const state = await loadCombat();
  for (const t of state?.todo ?? []) {
    const c = findCombatant(state!, t.who);
    if (!c || t.rolled !== undefined || (c.kind === "character" ? settings.characterSaves : settings.monsterSaves) !== "auto") continue;
    if (!aboutTodo(t, state!.effects.find((x) => x.id === t.effect)?.own).asked) continue;
    const r = await rollTodo(t.id);
    // Nobody told its DC: the DM says if that's enough
    if (r?.outcome && r.outcome.ok === undefined) await noteRoll(t.id, r.outcome.total);
  }
}

// ---------------------------------------------------------------------------
// What ends an effect before its time
// ---------------------------------------------------------------------------

/** Who in the fight: by its place in the order, its token, or its character. */
export interface Who {
  combatant?: string;
  token?: string;
  character?: string;
}

export function whoIs(state: CombatState, who: Who): Combatant | undefined {
  return state.combatants.find((c) => (who.combatant ? c.id === who.combatant : who.token ? c.tokenId === who.token : !!who.character && c.characterId === who.character));
}

/**
 * Someone attacked, or cast a spell, or a roll used up what it had: the
 * effects on them that end with that. Returns what ended.
 */
export async function did(who: Who, what: readonly Ending[], used: readonly string[] = []): Promise<string[]> {
  const state = await loadCombat();
  const c = state && whoIs(state, who);
  const over = (s: CombatState, id: string) => [...new Set([...what.flatMap((w) => endedBy(s, id, w)), ...s.effects.filter((e) => used.includes(e.id) && e.targets.includes(id))])];
  const own = (e: OwnEffect) => !e.mine && (used.includes(e.id) || what.some((w) => endsWith(e, w)));
  if (!state || !c) {
    // A monster that isn't in the fight has its own
    return who.token ? endOwnOf(who.token, own) : [];
  }
  const ended: string[] = [];
  const token = c.tokenId ? (await OBR.scene.items.getItems([c.tokenId]))[0] : undefined;
  // A roll the DM made for a character used up something its sheet keeps
  const kept = token && !readInstance(token) ? ownOn(token).filter((e) => used.includes(e.id)) : [];
  if (!over(state, c.id).length && !kept.length && !(token && readInstance(token)?.fx?.some(own))) return [];
  await changeCombat((s, ctx) => {
    const now = findCombatant(s, c.id);
    if (now && kept.length) {
      ctx.tell(now, { end: kept.map((e) => e.id) });
      ended.push(...kept.map((e) => titleOf(e.name, e.pick)));
    }
    for (const e of over(s, c.id)) {
      const spent = used.includes(e.id);
      if (spent && leavesMore(e.name)) finishEffects(s, [e], endEffects(s, [e]), ctx, "used", { keepConcentration: true });
      else free(s, ctx, e, c.id, spent ? "used" : "it acted");
      ended.push(titleOf(e.name, e.pick));
    }
    const inst = ctx.instance(findCombatant(s, c.id));
    const gone = inst?.fx?.filter(own) ?? [];
    if (inst && gone.length) {
      const rest = inst.fx!.filter((e) => !gone.includes(e));
      inst.fx = rest.length ? rest : undefined;
      ctx.touch(inst);
      ended.push(...gone.map((e) => titleOf(e.name, e.pick)));
    }
  });
  return ended;
}

export interface Hurt {
  token: string;
  /** It had temporary hit points, and now has none. */
  bare: boolean;
  /** How many hit points it lost, temporary ones too, and how many it had. */
  lost?: number;
  had?: number;
  /** It has none left now, and had some. */
  dropped?: boolean;
}

/** What damage means for the effects on someone: Sleep ends, a poisoned sleeper wakes, Tasha's laughter gets another save. */
function hurtMatters(e: Pick<Effect, "name" | "pick" | "level" | "num" | "again" | "conditions">, bare: boolean): boolean {
  const again = againFor(e);
  return endsWith(e, "hurt") || (bare && endsWith(e, "temp")) || (!!findDef(e.name)?.def.wakes && e.conditions.includes("unconscious")) || !!again?.hurt || again?.at === "hurt";
}

/** These were hurt (or their hit points fell for good): what ends with it, who wakes, and the saves that are due. */
export async function wereHurt(hurt: readonly Hurt[]) {
  const state = await loadCombat();
  const about = (s: CombatState, h: Hurt) => {
    const c = combatantForToken(s, h.token);
    return c ? s.effects.filter((e) => e.targets.includes(c.id) && hurtMatters(e, h.bare)) : [];
  };
  for (const h of hurt) await endOwnOf(h.token, (e) => !e.mine && (endsWith(e, "hurt") || (h.bare && endsWith(e, "temp"))));
  if (!state || !hurt.some((h) => about(state, h).length)) return;
  await changeCombat((s, ctx) => {
    for (const h of hurt) {
      const c = combatantForToken(s, h.token);
      if (!c) continue;
      for (const e of about(s, h)) {
        if (endsWith(e, "hurt") || (h.bare && endsWith(e, "temp"))) {
          free(s, ctx, e, c.id, h.bare && !endsWith(e, "hurt") ? "its temporary hit points are gone" : "it was hurt");
          continue;
        }
        if (findDef(e.name)?.def.wakes && e.conditions.includes("unconscious")) wake(s, ctx, e, c);
        const { due } = dueFrom(e, c.id, "hurt");
        const ids = new Set(due.map((t) => t.id));
        if (due.length) s.todo = [...(s.todo ?? []).filter((t) => !ids.has(t.id)), ...due];
      }
    }
  });
}

/** Awake, though the rest of the effect stays (a sleeping poison). */
function wake(state: CombatState, ctx: Ctx, e: Effect, c: Combatant) {
  let mine = e;
  if (e.targets.length > 1) {
    // The others sleep on
    const { conditions } = retargetEffect(state, e.id, e.targets.filter((t) => t !== c.id));
    applyConditions(state, conditions, ctx);
    mine = { ...structuredClone(e), id: newId("e"), targets: [c.id], applied: {}, conditions: e.conditions.filter((k) => k !== "unconscious") };
    state.effects.push(mine);
    const add = mine.secret ? [] : mine.conditions.filter((k) => !ctx.conditions(c).includes(k));
    mine.applied = { [c.id]: add };
    ctx.changeConditions(c, add, []);
  } else {
    if (e.applied?.[c.id]?.includes("unconscious")) ctx.changeConditions(c, [], ["unconscious"]);
    if (e.applied?.[c.id]) e.applied[c.id] = e.applied[c.id].filter((k) => k !== "unconscious");
    e.conditions = e.conditions.filter((k) => k !== "unconscious");
  }
  ctx.log.push(`${c.name} wakes.`);
  ctx.notices.push(`${c.name} wakes.`);
}

// ---------------------------------------------------------------------------
// Effects a monster keeps itself, in the fight or not
// ---------------------------------------------------------------------------

/** End some of the effects a monster keeps itself. */
async function endOwnOf(tokenId: string, which: (e: OwnEffect) => boolean): Promise<string[]> {
  const [item] = (await sceneReady()) ? await OBR.scene.items.getItems([tokenId]) : [];
  const gone = (item && readInstance(item)?.fx?.filter(which)) ?? [];
  if (!gone.length) return [];
  await updateInstance(tokenId, (inst) => endFor(inst, gone.map((e) => e.id)));
  return gone.map((e) => titleOf(e.name, e.pick));
}

/** A monster is rid of these of its own effects, and of the temporary hit points they gave. */
function endFor(inst: MonsterInstance, ids: readonly string[]) {
  const gone = (inst.fx ?? []).filter((e) => ids.includes(e.id));
  const rest = (inst.fx ?? []).filter((e) => !gone.includes(e));
  inst.fx = rest.length ? rest : undefined;
  const temp = Math.max(0, ...gone.map((e) => e.temp ?? 0));
  if (temp) inst.tempHp = takeBack({ hp: inst.hp, maxHp: inst.maxHp, tempHp: inst.tempHp }, temp).tempHp;
}

export async function endMonsterEffects(tokenId: string, ids: readonly string[]) {
  return endOwnOf(tokenId, (e) => ids.includes(e.id));
}

/** Change one of the effects a monster keeps itself. */
export async function setMonsterEffect(tokenId: string, id: string, change: Partial<Pick<OwnEffect, "left" | "pick" | "dc">>): Promise<void> {
  await updateInstance(tokenId, (inst) => {
    inst.fx = inst.fx?.map((e) => (e.id === id ? { ...e, ...change } : e));
  });
}

/** Put effects on a monster itself, outside the turn order. */
export async function giveMonster(tokenId: string, effects: readonly OwnEffect[]): Promise<void> {
  await updateInstance(tokenId, (inst) => giveTo(inst, effects));
}

function giveTo(inst: MonsterInstance, effects: readonly OwnEffect[]) {
  for (const e of effects) {
    const fx = e.mine || e.place ? {} : fxOfEffect(e);
    const temp = fx.temp === undefined ? 0 : rollGift(fx.temp).total;
    const r = give({ hp: inst.hp, maxHp: inst.maxHp, tempHp: inst.tempHp }, fx, temp);
    inst.hp = r.pool.hp;
    inst.tempHp = r.pool.tempHp;
    inst.fx = putOn(inst.fx ?? [], { ...e, temp: r.gave || undefined });
  }
}

/** Effects a creature keeps itself that are put on it or ended, by id. */
export interface Kept {
  add?: OwnEffect[];
  end?: string[];
}

/**
 * Change what creatures keep themselves, by token: on the monster, or by way
 * of a note for the character's sheet. All in one go, so it's on all of them
 * or on none if the page is closed meanwhile.
 */
export async function changeKept(what: ReadonlyMap<string, Kept>): Promise<void> {
  if (!what.size || !(await sceneReady())) return;
  await OBR.scene.items.updateItems([...what.keys()], (drafts) => {
    for (const d of drafts) {
      const change = what.get(d.id)!;
      const monster = changeInstanceOn(d, (inst) => {
        if (change.end) endFor(inst, change.end);
        if (change.add) giveTo(inst, change.add);
      });
      if (!monster) leaveNote(d.metadata, { ...change, id: newNoteId(), t: Date.now() });
    }
  });
}

/** Leave a note for a character's sheet on its token. */
export async function tellSheet(tokenId: string, note: Omit<SheetNote, "id" | "t">) {
  if (!(await sceneReady())) return;
  await OBR.scene.items.updateItems([tokenId], (drafts) => {
    for (const d of drafts) leaveNote(d.metadata, { ...note, id: newNoteId(), t: Date.now() });
  });
}

/** HP and AC of a character (or other) token, from Stat Bubbles or its sheet's sync. */
export function tokenHp(item: Item): { hp?: number; maxHp?: number; tempHp?: number; ac?: number } {
  const v = readVitals(item.metadata);
  const b = readBubbleStats(item.metadata);
  return { hp: b.hp ?? v?.hp, maxHp: b.maxHp ?? v?.maxHp, tempHp: b.tempHp ?? v?.tempHp, ac: b.ac ?? v?.ac };
}

// ---------------------------------------------------------------------------
// Players' initiative rolls, from their tokens
// ---------------------------------------------------------------------------

/**
 * A player rolled initiative on their sheet: their token says so. Their
 * character takes the roll, and joins a fight that hasn't got them yet.
 * Each roll counts once, so someone the DM takes out stays out until they
 * roll again. A character with several tokens here joins with one.
 */
export async function takeInitiativeRolls(items: Item[]) {
  const rolls = items
    .map((i) => ({ item: i, roll: readInitRoll(i.metadata), link: readLink(i.metadata) }))
    .filter((x): x is { item: Item; roll: { v: number; t: number }; link: NonNullable<ReturnType<typeof readLink>> } => !!x.roll && !!x.link);
  if (!rolls.length) return;
  const state = await loadCombat();
  if (!state || !rolls.some(({ item, roll }) => isNewRoll(state, item.id, roll))) return;
  await changeCombat(async (s, ctx) => {
    for (const { item, roll, link } of rolls) {
      if (!isNewRoll(s, item.id, roll)) continue;
      s.rolls = { ...(s.rolls ?? {}), [item.id]: roll.t };
      let c = combatantForToken(s, item.id);
      if (!c) {
        if (s.combatants.some((x) => x.characterId === link.characterId)) continue;
        [c] = addCombatants(s, [await combatantFor(item)]);
        ctx.log.push(`${c.name} joined the fight.`);
      }
      setInitiative(s, c.id, roll.v);
      ctx.log.push(`${c.name} rolled ${roll.v} for initiative.`);
    }
    giveTurn(s, ctx.out);
  });
}

/**
 * What a combatant is comes from its token, which can change in a fight: a
 * plain token is linked to a character, or made a monster (or stops being
 * one), and a monster can get another name. Returns what it should be now,
 * if that's something else.
 */
export function newKind(c: Combatant, item: Item | undefined): Pick<Combatant, "kind" | "monsterId" | "characterId" | "name"> | undefined {
  if (!c.tokenId || !item) return undefined;
  const inst = readInstance(item);
  if (inst) {
    const name = inst.name || c.name;
    return c.kind === "monster" && c.monsterId === inst.monsterId && c.name === name ? undefined : { kind: "monster", monsterId: inst.monsterId, characterId: undefined, name };
  }
  const link = readLink(item.metadata);
  if (link) return c.kind === "character" && c.characterId === link.characterId ? undefined : { kind: "character", monsterId: undefined, characterId: link.characterId, name: link.name || c.name };
  // Unlinked, it's called what the token is again
  return c.kind === "other" ? undefined : { kind: "other", monsterId: undefined, characterId: undefined, name: item.name || c.name };
}

export async function followTokens(items: Item[]) {
  const state = await loadCombat();
  if (!state) return;
  const byId = new Map(items.map((i) => [i.id, i]));
  if (!state.combatants.some((c) => c.tokenId && newKind(c, byId.get(c.tokenId)))) return;
  await changeCombat(async (s, ctx) => {
    for (const c of s.combatants) {
      const item = ctx.token(c);
      const kind = newKind(c, item);
      if (!kind || !item) continue;
      const { initBonus } = await combatantFor(item);
      Object.assign(c, kind, { initBonus });
    }
  });
}

/** Markers by token, for callers that already have the scene's items. */
export { markersByToken };

// ---------------------------------------------------------------------------
// Concentration from a monster's sheet, in a fight or not
// ---------------------------------------------------------------------------

/**
 * A monster (or anyone) on this token stops concentrating. In the fight,
 * the effects that needed it end too; otherwise just the token changes.
 */
export async function endConcentrationOn(tokenId: string, why = "concentration ended"): Promise<Effect[]> {
  const state = await loadCombat();
  if (state?.combatants.some((c) => c.tokenId === tokenId)) {
    const r = await stopConcentrating({ token: tokenId }, why);
    return r?.result ?? [];
  }
  await updateInstance(tokenId, (inst) => {
    inst.concentration = undefined;
  });
  return [];
}

/** Set what the monster on a token concentrates on (effects of what it dropped end). */
export async function setConcentrationOn(tokenId: string, name: string | undefined) {
  const state = await loadCombat();
  const c = state?.combatants.find((x) => x.tokenId === tokenId);
  if (c) {
    await setConcentrationOf(c.id, name);
    return;
  }
  await updateInstance(tokenId, (inst) => {
    inst.concentration = name?.trim() || undefined;
  });
}
