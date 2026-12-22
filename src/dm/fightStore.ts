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
import { publishCard } from "../obr/rollLog";
import { RandomDice } from "../engine/dice";
import { d20Result } from "../engine/executor";
import { type D20Mods, combineAdvantage, d20Mods, describeMods, noMods, withoutThose } from "../engine/situation";
import { jsonBytes, newCardId, type Advantage, type RollCard, type RollEntry } from "../engine/rollCard";
import {
  Combatant,
  CombatState,
  ConditionChange,
  Effect,
  TurnEvents,
  addCombatants,
  addEffect,
  characterConcentration,
  combatantForToken,
  concentrationEffects,
  emptyCombat,
  endEffects,
  findCombatant,
  giveTurn,
  isCombat,
  moveCombatant,
  namesOn,
  nextTurn,
  placeCombatant,
  previousTurn,
  readCombat,
  removeCombatant,
  setInitiative,
  startCombat,
} from "./combat";
import { MonsterInstance, damage as damageMonster, heal as healMonster, initiativeOf, readInstance } from "./instances";
import { getMonster } from "./library";
import { newId, notifyDm } from "./store";
import { cardSharing, loadDmSettings, renameMonster } from "./tokens";
import { applyHpChange } from "../obr/tokens";
import { readBubbleStats, writeBubbleStats } from "../obr/bubbles";
import { conditionsByToken, markersByToken, setTokenCondition, setTokenConditions } from "./conditions";
import { appendFightLog } from "./fightLog";
import { applyDifference, changeInstanceOn, updateInstance } from "./instanceStore";
import { updateMarks } from "./tokenMarks";

export { readCombat };

/** Old versions kept the players' view here. */
const OLD_COMBAT_KEY = pluginId("combat");
/** On a character's token: the DM ended their concentration ({ name, t }). */
export const CONC_END_KEY = pluginId("conc-end");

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
  private condOps: { tokenId: string; add: string[]; remove: string[]; markerOnly?: boolean }[] = [];
  private concEnded: { tokenId: string; name: string }[] = [];
  notices: string[] = [];
  cards: RollCard[] = [];
  log: string[] = [];

  async load() {
    if (!(await sceneReady())) return;
    this.items = await OBR.scene.items.getItems();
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
  }
  conditions(c: Combatant): string[] {
    return c.tokenId ? (this.conds.get(c.tokenId) ?? []) : c.conditions;
  }
  has = (combatantId: string, cond: string, state?: CombatState): boolean => {
    const c = state ? findCombatant(state, combatantId) : undefined;
    return !!c && this.conditions(c).includes(cond);
  };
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
  setConcentration(c: Combatant, name: string | undefined) {
    if (c.kind === "monster") {
      const inst = this.instance(c);
      if (!inst) return;
      inst.concentration = name;
      this.touch(inst);
    } else {
      const token = this.token(c);
      const fromSheet = token ? readVitals(token.metadata)?.conc : undefined;
      // A character's concentration is on their sheet: tell it, too
      if (!name && fromSheet && c.tokenId) this.concEnded.push({ tokenId: c.tokenId, name: fromSheet });
      c.concentration = name;
      c.concAt = Date.now();
    }
  }
  /** Down monsters miss their turns. */
  out = (c: Combatant): boolean => {
    const inst = this.instance(c);
    return !!inst && inst.hp <= 0;
  };
  /** Write what changed on tokens: monsters, conditions, and who's in the fight now (none: it's over). */
  async apply(state: CombatState | undefined) {
    const fighters = this.items.filter((i) => i.layer === "CHARACTER" || i.layer === "MOUNT" || i.metadata[IN_FIGHT_KEY] !== undefined);
    await updateMarks(fighters, state, (id) => this.conds.get(id) ?? []).catch((err) => console.warn("Couldn't mark the tokens in the fight", err));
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
    if (this.concEnded.length) {
      const ended = this.concEnded;
      this.concEnded = [];
      await OBR.scene.items.updateItems(
        ended.map((e) => e.tokenId),
        (drafts) => {
          for (const d of drafts) {
            const e = ended.find((x) => x.tokenId === d.id);
            if (e) d.metadata[CONC_END_KEY] = { name: e.name, t: Date.now() };
          }
        },
      );
    }
    const ops = this.condOps;
    this.condOps = [];
    for (const op of ops) {
      for (const k of op.remove) await setTokenCondition(op.tokenId, k, false).catch((err) => console.warn("Couldn't remove a condition", err));
      for (const k of op.add) await setTokenCondition(op.tokenId, k, true, { markerOnly: op.markerOnly }).catch((err) => console.warn("Couldn't add a condition", err));
    }
  }
}

export function applyConditions(state: CombatState, changes: ConditionChange[], ctx: Ctx) {
  for (const ch of changes) {
    const c = findCombatant(state, ch.combatant);
    if (c) ctx.changeConditions(c, ch.add ?? [], ch.remove ?? []);
  }
}

/** Effects ended: their conditions go, and a spell that ran out ends its concentration. */
function finishEffects(state: CombatState, ended: Effect[], changes: ConditionChange[], ctx: Ctx, why: string, keepConcentration = false) {
  applyConditions(state, changes, ctx);
  for (const e of ended) {
    ctx.log.push(`${e.name} ended${why ? ` (${why})` : ""}.`);
    removeEffectMarkers(state, e, ctx);
    if (keepConcentration) continue;
    const source = findCombatant(state, e.source);
    if (e.concentration && source && ctx.concentration(source) === e.name && !concentrationEffects(state, source.id).length) {
      ctx.setConcentration(source, undefined);
    }
  }
}

/** Condition Markers pictures of an effect, on those it's on. Not for a secret one: players would see them. */
function addEffectMarkers(state: CombatState, e: Effect, ctx: Ctx) {
  if (!e.markers?.length || e.secret) return;
  for (const t of e.targets) {
    const c = findCombatant(state, t);
    if (c) ctx.changeConditions(c, e.markers.map((m) => m.toLowerCase()).filter((m) => !ctx.conditions(c).includes(m)), [], true);
  }
}

/** Condition Markers pictures an effect put on its targets. */
function removeEffectMarkers(state: CombatState, e: Effect, ctx: Ctx) {
  if (!e.markers?.length) return;
  for (const t of e.targets) {
    const c = findCombatant(state, t);
    if (!c) continue;
    // Another effect still shows the same marker
    const keep = e.markers.filter((m) => state.effects.some((o) => o.id !== e.id && o.targets.includes(t) && o.markers?.includes(m)));
    ctx.changeConditions(c, [], e.markers.filter((m) => !keep.includes(m)).map((m) => m.toLowerCase()), true);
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

/** Put tokens in the fight (starting one if needed). */
export async function addTokens(tokenIds: string[], opts: { roll?: boolean } = {}): Promise<{ added: Combatant[]; already: number } | undefined> {
  if (!tokenIds.length) return { added: [], already: 0 };
  if (!(await sceneReady())) throw new Error("Open a scene first.");
  const items = await OBR.scene.items.getItems(tokenIds);
  const list = await Promise.all(items.map((i) => combatantFor(i)));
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

/** An entry with no token: a lair, a trap, a reminder. Kept from players unless shown. */
export async function addNamed(name: string, initiative?: number, hidden = false) {
  return changeCombat(
    (state, ctx) => {
      const [c] = addCombatants(state, [{ id: newId("c"), kind: "other", name: name.trim() || "Lair", initiative, initAt: Date.now(), initBonus: 0, order: 0, conditions: [], hidden }]);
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
  return changeCombat(
    (state, ctx) => {
      const before = structuredClone(state);
      const removed: string[] = [];
      let turn: TurnEvents | undefined;
      for (const id of pick(state, ctx)) {
        const c = findCombatant(state, id);
        if (!c) continue;
        const had = state.effects.filter((e) => e.targets.includes(id));
        const { ended, conditions, events } = removeCombatant(state, id, ctx.out);
        // Still listed here, so what the fight put on them comes off
        const listed = { ...state, combatants: [...state.combatants, c] };
        finishEffects(listed, ended, conditions, ctx, `${c.name} left the fight`, true);
        for (const e of had) ctx.changeConditions(c, [], (e.markers ?? []).map((m) => m.toLowerCase()), true);
        ctx.log.push(`${c.name} left the fight.`);
        removed.push(c.name);
        if (events) turn = events;
      }
      return { before, removed, turn };
    },
    { after: async (state, ctx, r) => (r.turn ? onTurn(state, r.turn, ctx) : undefined) },
  );
}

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
  );
  return { total: r.total, breakdown: r.breakdown, natural: r.natural, advantage, note: describeMods(mods, own, advantage) };
}

async function rollFor(state: CombatState, ctx: Ctx, who: Combatant[], group: boolean, share: Parameters<typeof cardSharing>[0]): Promise<number> {
  const entries: RollEntry[] = [];
  const groups = new Map<string, { total: number; breakdown: string }>();
  for (const c of who) {
    const groupKey = group && c.kind === "monster" && c.monsterId ? c.monsterId : undefined;
    let r = groupKey ? groups.get(groupKey) : undefined;
    if (!r) {
      // Poisoned, say: disadvantage (a group's one roll is for them all)
      const mods = groupKey ? noMods() : d20Mods(namesOn(state, c.id, ctx.conditions(c), share === "self"), { kind: "check", ability: "dexterity" });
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
  const on = namesOn(state, c.id, ctx.conditions(c), false);
  const mods = d20Mods(withoutThose(on, vitals?.has ?? []), { kind: "check", ability: "dexterity" });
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

/** What the turn events call for after the turn is out: conditions, recharges, legendary actions, notices. */
async function onTurn(state: CombatState, events: TurnEvents, ctx: Ctx): Promise<void> {
  finishEffects(state, events.ended, events.conditions, ctx, "");
  if (events.newRound) ctx.log.push(`Round ${events.newRound}.`);
  for (const r of events.reminders) {
    const who = findCombatant(state, r.who);
    ctx.notices.push(`${r.when === "start" ? "Start" : "End"} of ${who?.name ?? "the"}'s turn: ${r.effect.name}${r.effect.note ? ` — ${r.effect.note}` : ""}`);
  }
  for (const e of events.ended) ctx.notices.push(`${e.name} ended.`);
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
  return changeCombat((state, ctx) => startCombat(state, ctx.out), { after: (state, ctx, events) => onTurn(state, events, ctx) });
}

export async function advanceTurn() {
  return changeCombat((state, ctx) => nextTurn(state, ctx.out), { after: (state, ctx, events) => onTurn(state, events, ctx) });
}

export async function backTurn() {
  return changeCombat((state, ctx) => {
    previousTurn(state, ctx.out);
    const c = findCombatant(state, state.turn);
    if (c) ctx.log.push(`Back to ${c.name}'s turn.`);
  });
}

/**
 * End the fight: its effects end with it, and the conditions and pictures
 * they gave. What anyone is concentrating on stays (Hex lasts an hour,
 * fight or no fight). Initiative rolls are used up: the next fight needs
 * new ones. Returns the state, for undo.
 */
export async function endCombat(): Promise<CombatState | undefined> {
  return withLock(async () => {
    if (!(await sceneReady())) return undefined;
    const state = readCombat(await OBR.scene.getMetadata());
    const ctx = new Ctx();
    await ctx.load();
    if (!state) {
      await writeFight(undefined);
      await ctx.apply(undefined);
      return undefined;
    }
    const before = structuredClone(state);
    const ended = [...state.effects];
    finishEffects(state, ended, endEffects(state, ended), ctx, "the fight ended", true);
    await writeFight(undefined, { id: state.id, rev: state.rev + 1 });
    notifyDm("combat");
    await ctx.apply(undefined);
    await forgetRolls(ctx.items, state).catch((err) => console.warn("Couldn't clear the initiative rolls", err));
    await appendFightLog(state.id, state.round, [...ctx.log, "The fight ended."]).catch(() => undefined);
    return before;
  });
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
  return withLock(async () => {
    if (!(await sceneReady())) return;
    const now = readCombat(await OBR.scene.getMetadata());
    const ctx = new Ctx();
    await ctx.load();
    state = structuredClone(state);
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

export type NewEffect = Omit<Effect, "id" | "round" | "applied">;

export async function startEffect(effect: NewEffect) {
  return changeCombat((state, ctx) => {
    const full: Effect = { ...effect, id: newId("e"), round: state.round };
    const { ended, conditions } = addEffect(state, full, (c) => ctx.concentration(c), (id, cond) => ctx.has(id, cond, state));
    finishEffects(state, ended, conditions.filter((c) => c.remove), ctx, "concentration moved on");
    applyConditions(state, conditions.filter((c) => c.add), ctx);
    addEffectMarkers(state, full, ctx);
    const source = findCombatant(state, full.source);
    if (full.concentration && source && ctx.concentration(source) !== full.name) ctx.setConcentration(source, full.name);
    const names = full.targets.map((t) => findCombatant(state, t)?.name).filter(Boolean);
    ctx.log.push(`${full.name} on ${names.join(", ") || "nobody"}${source ? ` (from ${source.name})` : ""}.`);
    return state.effects.find((e) => e.id === full.id) ?? full;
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
  return changeCombat((state, ctx) => {
    const e = state.effects.find((x) => x.id === id);
    if (!e) return;
    e.turnsLeft = Math.max(1, (e.turnsLeft ?? 0) + rounds);
    ctx.log.push(`${e.name}: ${e.turnsLeft} round${e.turnsLeft === 1 ? "" : "s"} left.`);
  });
}

/** Change who an effect is on. */
export async function setEffectTargets(id: string, targets: string[]) {
  return changeCombat((state, ctx) => {
    const e = state.effects.find((x) => x.id === id);
    if (!e) return;
    const gone = e.targets.filter((t) => !targets.includes(t));
    const added = targets.filter((t) => !e.targets.includes(t));
    for (const t of gone) {
      const c = findCombatant(state, t);
      const gave = e.applied?.[t] ?? [];
      if (c) {
        ctx.changeConditions(c, [], gave);
        ctx.changeConditions(c, [], (e.markers ?? []).map((m) => m.toLowerCase()), true);
      }
      if (e.applied) delete e.applied[t];
    }
    for (const t of e.secret ? [] : added) {
      const c = findCombatant(state, t);
      if (!c) continue;
      const add = e.conditions.filter((cond) => !ctx.conditions(c).includes(cond));
      if (add.length) e.applied = { ...(e.applied ?? {}), [t]: add };
      ctx.changeConditions(c, add, []);
    }
    e.targets = targets;
    addEffectMarkers(state, e, ctx);
    if (e.on && !targets.includes(e.on) && e.on !== e.source) e.on = targets[0];
  });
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

/** What's out of step: concentration effects whose source moved on, and down monsters still concentrating. */
export function staleConcentration(state: CombatState, items: Item[]): boolean {
  const tokens = new Map(items.map((i) => [i.id, i]));
  return state.combatants.some((c) => {
    const token = c.tokenId ? tokens.get(c.tokenId) : undefined;
    const inst = token && c.kind === "monster" ? readInstance(token) : undefined;
    const conc = inst ? inst.concentration : characterConcentration(c, token ? readVitals(token.metadata) : undefined);
    if (inst && inst.hp <= 0 && inst.concentration) return true;
    return state.effects.some((e) => e.concentration && e.source === c.id && conc !== e.name);
  });
}

/**
 * Tokens change outside the turn order too (a monster's sheet, Stat
 * Bubbles, a player's own sheet): a monster that's down, or anyone who
 * stopped concentrating, ends the effects that needed it.
 */
export async function reconcileConcentration() {
  const state = await loadCombat();
  if (!state || (!state.effects.some((e) => e.concentration) && !state.combatants.some((c) => c.kind === "monster"))) return;
  const items = await OBR.scene.items.getItems();
  if (!staleConcentration(state, items)) return;
  await changeCombat((s, cx) => {
    for (const c of s.combatants) {
      const inst = cx.instance(c);
      if (inst && inst.hp <= 0 && inst.concentration) {
        dropConcentration(s, c, cx, `${c.name} is down`);
        continue;
      }
      const conc = cx.concentration(c);
      const stale = s.effects.filter((e) => e.concentration && e.source === c.id && conc !== e.name);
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
  note?: string;
  /** A concentration save is due. */
  dc?: number;
}

/**
 * Damage or heal a combatant: monsters with their resistances, characters
 * and others through their token's Stat Bubbles HP (a linked character's
 * sheet picks it up).
 */
export async function changeHp(id: string, amount: number, kind: "damage" | "healing", damageType?: string): Promise<ChangeResult<HpChange | undefined> | undefined> {
  const pre = await loadCombat();
  const pc = pre && findCombatant(pre, id);
  const preToken = pc?.tokenId ? (await OBR.scene.items.getItems([pc.tokenId]))[0] : undefined;
  const preInst = preToken ? readInstance(preToken) : undefined;
  const monster = preInst ? await getMonster(preInst.monsterId).catch(() => undefined) : undefined;
  return changeCombat(async (state, ctx) => {
    const c = findCombatant(state, id);
    if (!c) return undefined;
    const inst = ctx.instance(c);
    if (c.kind === "monster") {
      if (!inst) throw new Error(`${c.name}'s token isn't a monster on this map any more.`);
      const before = inst.hp;
      let note: string | undefined;
      let dc: number | undefined;
      if (kind === "damage") {
        const d = damageMonster(inst, monster, amount, damageType);
        note = d.reason;
        dc = d.concentrationDc;
      } else healMonster(inst, amount);
      ctx.touch(inst);
      ctx.log.push(`${c.name} ${kind === "damage" ? `took ${before - inst.hp} damage` : `healed ${inst.hp - before}`}: ${inst.hp}/${inst.maxHp} HP${note ? ` (${note})` : ""}.`);
      if (inst.hp <= 0 && before > 0) {
        ctx.log.push(`${c.name} is down.`);
        dropConcentration(state, c, ctx, `${c.name} is down`);
        dc = undefined;
      }
      if (dc) ctx.notices.push(`${c.name} is concentrating on ${inst.concentration}: Constitution save, DC ${dc}.`);
      return { name: c.name, before, after: inst.hp, note, dc };
    }
    const token = ctx.token(c);
    if (!c.tokenId || !token) throw new Error(`${c.name} has no token on this map to track HP on.`);
    const b = tokenHp(token);
    if (b.hp === undefined) throw new Error(`${c.name} has no HP on its token.`);
    const next = applyHpChange(b, amount, kind);
    await OBR.scene.items.updateItems([token.id], (drafts) => {
      for (const item of drafts) writeBubbleStats(item.metadata, { hp: next.hp, tempHp: b.tempHp !== undefined ? next.tempHp : undefined });
    });
    const lost = kind === "damage" ? b.hp + (b.tempHp ?? 0) - next.hp - next.tempHp : 0;
    let dc = kind === "damage" && lost > 0 && ctx.concentration(c) ? Math.min(30, Math.max(10, Math.floor(lost / 2))) : undefined;
    ctx.log.push(`${c.name} ${kind === "damage" ? `took ${lost} damage` : `healed ${next.hp - b.hp}`}: ${next.hp}${b.maxHp ? `/${b.maxHp}` : ""} HP.`);
    if (next.hp <= 0 && b.hp > 0 && c.kind !== "character") {
      dropConcentration(state, c, ctx, `${c.name} is down`);
      dc = undefined;
    }
    if (dc) ctx.notices.push(`${c.name} is concentrating on ${ctx.concentration(c)}: Constitution save, DC ${dc}.`);
    return { name: c.name, before: b.hp, after: next.hp, dc };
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
