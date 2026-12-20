/**
 * The turn order and everything that lasts for a while in a fight: effects,
 * conditions they bring, concentration and reminders. Pure functions on a
 * plain state object; combatStore.ts saves it and does the side effects.
 */
import type { HealthTier } from "./instances";
import { pluginId } from "../obr/ids";

/** Scene metadata: the players' view of the fight (publicView). */
export const COMBAT_KEY = pluginId("combat");

export type CombatantKind = "monster" | "character" | "other";

export interface Combatant {
  id: string;
  kind: CombatantKind;
  name: string;
  tokenId?: string;
  /** Monsters: their HP, conditions and concentration live on the instance. */
  instanceId?: string;
  monsterId?: string;
  characterId?: string;
  initiative?: number;
  /** Breaks ties: higher goes first (Dexterity or initiative bonus). */
  initBonus: number;
  /** The DM's order among ties: lower goes first. */
  order: number;
  /** When the initiative was set, so a player's newer roll can replace it. */
  initAt?: number;
  /** Pass over its turns. */
  skip?: boolean;
  /** Characters and others; monsters keep theirs on the instance. */
  conditions: string[];
  concentration?: string;
}

export type TurnPoint = "start" | "end";

export interface Effect {
  id: string;
  name: string;
  note?: string;
  targets: string[];
  source?: string;
  /** Ends when the source stops concentrating. */
  concentration: boolean;
  /** Conditions the targets have while it lasts. */
  conditions: string[];
  /** How many more of `on`'s turns it lasts; undefined: until removed. */
  turnsLeft?: number;
  /** Counted at the start or the end of `on`'s turns. */
  when: TurnPoint;
  on?: string;
  /** Remind the DM each time it's counted. */
  remind?: boolean;
  /** Only the DM sees it. */
  secret?: boolean;
  round: number;
}

export interface CombatLogEntry {
  t: number;
  round: number;
  text: string;
}

export interface CombatState {
  id: string;
  started: boolean;
  round: number;
  turn?: string;
  combatants: Combatant[];
  effects: Effect[];
  log: CombatLogEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface ConditionChange {
  combatant: string;
  add?: string[];
  remove?: string[];
}

/** What happened when the turn moved on, for the store to act on. */
export interface TurnEvents {
  ended: Effect[];
  reminders: { effect: Effect; when: TurnPoint; who: string }[];
  conditions: ConditionChange[];
  newRound?: number;
  /** Whose turn started, if any. */
  started?: string;
  /** Whose turn ended. */
  finished?: string;
}

const LOG_LIMIT = 300;

export function emptyCombat(id: string, now = Date.now()): CombatState {
  return { id, started: false, round: 0, combatants: [], effects: [], log: [], createdAt: now, updatedAt: now };
}

/** Highest initiative first; ties by bonus, then the DM's order, then name. Unrolled ones last. */
export function sortCombatants(list: readonly Combatant[]): Combatant[] {
  return [...list].sort((a, b) => {
    const ai = a.initiative ?? -Infinity;
    const bi = b.initiative ?? -Infinity;
    if (ai !== bi) return bi - ai;
    if (a.initBonus !== b.initBonus) return b.initBonus - a.initBonus;
    if (a.order !== b.order) return a.order - b.order;
    return a.name.localeCompare(b.name, undefined, { numeric: true });
  });
}

export function findCombatant(state: CombatState, id: string | undefined): Combatant | undefined {
  return id ? state.combatants.find((c) => c.id === id) : undefined;
}

export function log(state: CombatState, text: string, now = Date.now()) {
  state.log.push({ t: now, round: state.round, text });
  if (state.log.length > LOG_LIMIT) state.log.splice(0, state.log.length - LOG_LIMIT);
}

/** Add combatants; ones whose token or monster is already in the fight are left out. Returns those added. */
export function addCombatants(state: CombatState, list: Combatant[]): Combatant[] {
  const tokens = new Set(state.combatants.map((c) => c.tokenId).filter(Boolean));
  const instances = new Set(state.combatants.map((c) => c.instanceId).filter(Boolean));
  let order = state.combatants.reduce((m, c) => Math.max(m, c.order), 0);
  const added: Combatant[] = [];
  for (const c of list) {
    if (c.tokenId && tokens.has(c.tokenId)) continue;
    if (c.instanceId && instances.has(c.instanceId)) continue;
    if (c.tokenId) tokens.add(c.tokenId);
    if (c.instanceId) instances.add(c.instanceId);
    added.push({ ...c, order: ++order });
  }
  state.combatants.push(...added);
  return added;
}

/** The order the turns go in. */
export function turnOrder(state: CombatState): Combatant[] {
  return sortCombatants(state.combatants);
}

function isActive(c: Combatant, out?: (c: Combatant) => boolean): boolean {
  return !c.skip && !(out && out(c));
}

/**
 * Remove someone from the fight. Their turn passes to the next in line;
 * effects on them alone end, and so do those they concentrate on.
 */
export function removeCombatant(state: CombatState, id: string): { ended: Effect[]; conditions: ConditionChange[] } {
  const c = findCombatant(state, id);
  if (!c) return { ended: [], conditions: [] };
  if (state.turn === id) {
    const order = turnOrder(state);
    const i = order.findIndex((x) => x.id === id);
    const after = order.slice(i + 1).find((x) => !x.skip);
    const wrapped = after ? undefined : order.slice(0, i).find((x) => !x.skip);
    if (wrapped && state.started) state.round += 1;
    state.turn = (after ?? wrapped)?.id;
  }
  const ended: Effect[] = [];
  for (const e of [...state.effects]) {
    if (e.source === id && e.concentration) ended.push(e);
    else if (e.targets.length === 1 && e.targets[0] === id) ended.push(e);
  }
  const conditions = endEffects(state, ended);
  for (const e of state.effects) {
    e.targets = e.targets.filter((t) => t !== id);
    if (e.source === id) e.source = undefined;
    if (e.on === id) e.on = e.targets[0];
  }
  state.combatants = state.combatants.filter((x) => x.id !== id);
  if (!state.combatants.length) state.turn = undefined;
  return { ended, conditions };
}

export function setInitiative(state: CombatState, id: string, value: number | undefined, now = Date.now()) {
  const c = findCombatant(state, id);
  if (!c) return;
  c.initiative = value === undefined || !Number.isFinite(value) ? undefined : Math.round(value);
  c.initAt = now;
}

/**
 * Move someone one place up (-1) or down (+1) in the order. Passing someone
 * with a different initiative takes on their initiative, so the order holds.
 */
export function moveCombatant(state: CombatState, id: string, dir: -1 | 1) {
  const order = turnOrder(state);
  const i = order.findIndex((c) => c.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return;
  const me = order[i];
  const other = order[j];
  me.initiative = other.initiative;
  me.initBonus = other.initBonus;
  // Within the tie, put me on the far side of `other`
  const group = order.filter((c) => c.initiative === me.initiative && c.initBonus === me.initBonus && c.id !== me.id);
  const at = group.findIndex((c) => c.id === other.id);
  group.splice(dir < 0 ? at : at + 1, 0, me);
  group.forEach((c, k) => (c.order = k + 1));
  // Then number everyone in their new order
  sortCombatants(state.combatants).forEach((c, k) => (c.order = k + 1));
}

function countEffects(state: CombatState, who: string, when: TurnPoint, events: TurnEvents) {
  const ended: Effect[] = [];
  for (const e of state.effects) {
    const on = e.on ?? e.source ?? e.targets[0];
    if (on !== who || e.when !== when) continue;
    if (e.turnsLeft !== undefined) {
      e.turnsLeft -= 1;
      if (e.turnsLeft <= 0) {
        ended.push(e);
        continue;
      }
    }
    if (e.remind) events.reminders.push({ effect: e, when, who });
  }
  if (ended.length) {
    events.ended.push(...ended);
    events.conditions.push(...endEffects(state, ended));
  }
}

/** Start the fight at the top of the order, round 1. */
export function startCombat(state: CombatState, out?: (c: Combatant) => boolean): TurnEvents {
  const events: TurnEvents = { ended: [], reminders: [], conditions: [] };
  const order = turnOrder(state).filter((c) => isActive(c, out));
  state.started = true;
  state.round = 1;
  state.turn = order[0]?.id;
  events.newRound = 1;
  if (state.turn) {
    events.started = state.turn;
    countEffects(state, state.turn, "start", events);
  }
  return events;
}

/**
 * The next turn: the end of this one and the start of the next count down
 * effects; going past the bottom of the order starts a new round. Anyone
 * skipped, or out of the fight, is passed over.
 */
export function nextTurn(state: CombatState, out?: (c: Combatant) => boolean): TurnEvents {
  if (!state.started) return startCombat(state, out);
  const events: TurnEvents = { ended: [], reminders: [], conditions: [] };
  const order = turnOrder(state);
  if (!order.length) return events;
  const current = state.turn;
  if (current && findCombatant(state, current)) {
    events.finished = current;
    countEffects(state, current, "end", events);
  }
  const at = current ? order.findIndex((c) => c.id === current) : -1;
  let next: Combatant | undefined;
  for (let k = 1; k <= order.length; k++) {
    const idx = at + k;
    const c = order[idx % order.length];
    if (idx >= order.length && !events.newRound) {
      state.round += 1;
      events.newRound = state.round;
    }
    if (isActive(c, out)) {
      next = c;
      break;
    }
  }
  // Nobody can act: stay put, but the round still moves on
  state.turn = next?.id ?? current;
  if (next) {
    events.started = next.id;
    countEffects(state, next.id, "start", events);
  }
  return events;
}

/** Back one turn. Effects that already counted down or ended stay that way. */
export function previousTurn(state: CombatState, out?: (c: Combatant) => boolean) {
  if (!state.started) return;
  const order = turnOrder(state);
  const at = order.findIndex((c) => c.id === state.turn);
  if (at < 0) return;
  for (let k = 1; k <= order.length; k++) {
    let idx = at - k;
    if (idx < 0) {
      if (state.round <= 1) return;
      idx += order.length;
    }
    const c = order[idx];
    if (isActive(c, out)) {
      if (at - k < 0) state.round -= 1;
      state.turn = c.id;
      return;
    }
  }
}

/** Effects that end: remove them, and the conditions only they gave. */
export function endEffects(state: CombatState, ended: Effect[]): ConditionChange[] {
  if (!ended.length) return [];
  const ids = new Set(ended.map((e) => e.id));
  state.effects = state.effects.filter((e) => !ids.has(e.id));
  const changes = new Map<string, Set<string>>();
  for (const e of ended) {
    for (const t of e.targets) {
      for (const cond of e.conditions) {
        // Another effect still gives it
        if (state.effects.some((o) => o.targets.includes(t) && o.conditions.includes(cond))) continue;
        if (!changes.has(t)) changes.set(t, new Set());
        changes.get(t)!.add(cond);
      }
    }
  }
  return [...changes].map(([combatant, set]) => ({ combatant, remove: [...set] }));
}

/**
 * Start an effect. A concentration effect replaces whatever its source was
 * concentrating on (and the effects that came with it).
 */
export function addEffect(
  state: CombatState,
  effect: Effect,
  concentratingOn: (c: Combatant) => string | undefined,
): { ended: Effect[]; conditions: ConditionChange[] } {
  let ended: Effect[] = [];
  let conditions: ConditionChange[] = [];
  const source = findCombatant(state, effect.source);
  if (effect.concentration && source && concentratingOn(source)) {
    ended = state.effects.filter((e) => e.concentration && e.source === source.id);
    conditions = endEffects(state, ended);
  }
  state.effects.push(effect);
  for (const t of effect.targets) if (effect.conditions.length) conditions.push({ combatant: t, add: [...effect.conditions] });
  return { ended, conditions };
}

/** Everything that ends when this combatant stops concentrating. */
export function concentrationEffects(state: CombatState, sourceId: string): Effect[] {
  return state.effects.filter((e) => e.concentration && e.source === sourceId);
}

export function removeEffect(state: CombatState, id: string): ConditionChange[] {
  const e = state.effects.find((x) => x.id === id);
  return e ? endEffects(state, [e]) : [];
}

/** "3 turns left", "until removed" */
export function effectTimeLeft(e: Effect): string {
  if (e.turnsLeft === undefined) return "until removed";
  return e.turnsLeft === 1 ? "1 round left" : `${e.turnsLeft} rounds left`;
}

/** Durations offered when adding an effect, in rounds. */
export const DURATIONS: { label: string; rounds?: number }[] = [
  { label: "Until removed" },
  { label: "1 round", rounds: 1 },
  { label: "2 rounds", rounds: 2 },
  { label: "3 rounds", rounds: 3 },
  { label: "1 minute (10 rounds)", rounds: 10 },
  { label: "10 minutes (100 rounds)", rounds: 100 },
  { label: "1 hour (600 rounds)", rounds: 600 },
];

// ---------------------------------------------------------------------------
// What the players see
// ---------------------------------------------------------------------------

export interface PublicCombatant {
  id: string;
  name: string;
  kind: CombatantKind;
  tokenId?: string;
  init?: number;
  /** Monsters only: how hurt they look. */
  health?: HealthTier;
  conditions: string[];
  effects: { name: string; left?: number }[];
  /** Characters only. */
  concentration?: string;
  /** Characters: the Owlbear player whose character it is. */
  owner?: string;
}

export interface PublicCombat {
  v: 1;
  id: string;
  started: boolean;
  round: number;
  /** The last revealed combatant whose turn it is or was. */
  turn?: string;
  list: PublicCombatant[];
}

export interface Visibility {
  /** Is this combatant's token on the map and visible to players? */
  visible(c: Combatant): boolean;
  health(c: Combatant): HealthTier | undefined;
  conditions(c: Combatant): string[];
  concentration(c: Combatant): string | undefined;
  owner?(c: Combatant): string | undefined;
}

/**
 * The turn order as players may see it: no hidden combatants, no monster
 * HP (only how hurt they look), no monster concentration, no secret
 * effects. While a hidden combatant acts, the marker stays where it was.
 */
export function publicView(state: CombatState, vis: Visibility): PublicCombat {
  const order = turnOrder(state);
  const shown = order.filter((c) => vis.visible(c));
  const shownIds = new Set(shown.map((c) => c.id));
  let turn: string | undefined;
  let round = state.round;
  const at = state.started && state.turn ? order.findIndex((c) => c.id === state.turn) : -1;
  for (let k = 0; at >= 0 && k < order.length; k++) {
    let idx = at - k;
    let r = state.round;
    if (idx < 0) {
      // Back into the last round
      if (state.round <= 1) break;
      idx += order.length;
      r = state.round - 1;
    }
    if (shownIds.has(order[idx].id)) {
      turn = order[idx].id;
      round = r;
      break;
    }
  }
  return {
    v: 1,
    id: state.id,
    started: state.started,
    round: state.started ? round : 0,
    turn,
    list: shown.map((c) => {
      const effects = state.effects
        .filter((e) => !e.secret && e.targets.includes(c.id))
        .map((e) => ({ name: e.name, left: e.turnsLeft }));
      const out: PublicCombatant = { id: c.id, name: c.name, kind: c.kind, conditions: vis.conditions(c), effects };
      if (c.tokenId) out.tokenId = c.tokenId;
      if (c.initiative !== undefined) out.init = c.initiative;
      if (c.kind === "monster") {
        const h = vis.health(c);
        if (h) out.health = h;
      } else {
        const conc = vis.concentration(c);
        if (conc) out.concentration = conc;
        const owner = c.kind === "character" ? vis.owner?.(c) : undefined;
        if (owner) out.owner = owner;
      }
      return out;
    }),
  };
}

export function readPublicCombat(metadata: Record<string, unknown> | undefined): PublicCombat | undefined {
  const v = metadata?.[COMBAT_KEY] as PublicCombat | undefined;
  return v && typeof v === "object" && v.v === 1 && typeof v.id === "string" && Array.isArray(v.list) ? v : undefined;
}
