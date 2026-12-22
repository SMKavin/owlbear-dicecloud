/**
 * The turn order and everything that lasts for a while in a fight: effects,
 * the conditions they bring, concentration and reminders. Pure functions on
 * a plain state object. fightStore.ts keeps the state on the scene (small:
 * no log, no stat blocks) and does the side effects; fightView() turns it
 * into what the DM and the players each see.
 */
import type { Image, Item } from "@owlbear-rodeo/sdk";
import { HealthTier, healthTier, readInstance } from "./instances";
import { readBubbleStats } from "../obr/bubbles";
import { FIGHT_KEY, readLink, readVitals } from "../obr/ids";
import { acWith, withoutThose } from "../engine/situation";

const isImage = (item: Item): item is Image => item.type === "IMAGE";

export type CombatantKind = "monster" | "character" | "other";

export interface Combatant {
  id: string;
  kind: CombatantKind;
  name: string;
  tokenId?: string;
  /** Monsters: the monster's library id, for group initiative. */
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
  /** Only for entries without a token (a lair, a trap): tokens keep their own. */
  conditions: string[];
  /** Entries without a token: kept from players until shown. */
  hidden?: boolean;
  /** Characters and others without a monster stat block. */
  concentration?: string;
  /** When the DM last set it: a character's sheet wins if it changed later. */
  concAt?: number;
  /** Came with Owlbear's own tracker ("Add to Initiative"), and leaves with it too. */
  tracker?: boolean;
}

/** A character's concentration: from their sheet, unless the DM changed it since. */
export function characterConcentration(c: Pick<Combatant, "concentration" | "concAt">, vitals: { conc?: string; concAt?: number } | undefined): string | undefined {
  if (vitals && (c.concAt ?? 0) <= (vitals.concAt ?? 0)) return vitals.conc;
  return c.concentration;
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
  /** Condition Markers pictures shown on the targets while it lasts ("Blessed"). */
  markers?: string[];
  /** Conditions this effect put on each target (those they didn't have already). */
  applied?: Record<string, string[]>;
  /** How many more of `on`'s turns it lasts; undefined: until removed. */
  turnsLeft?: number;
  /** Counted at the start or the end of `on`'s turns. */
  when: TurnPoint;
  on?: string;
  /** Remind the DM each time it's counted ("save at the end of each turn"). */
  remind?: boolean;
  /** Only the DM sees it. */
  secret?: boolean;
  round: number;
}

export interface CombatState {
  v: 2;
  id: string;
  /** Counts every change, so a late or repeated copy is ignored. */
  rev: number;
  started: boolean;
  round: number;
  turn?: string;
  combatants: Combatant[];
  effects: Effect[];
  /**
   * The initiative roll last looked at on each token (its time, as the
   * roller's browser gave it). Another one is new: it changes the token's
   * initiative, or brings it into the fight. The same one never does twice,
   * so someone the DM removes stays out.
   */
  rolls?: Record<string, number>;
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

export function emptyCombat(id: string, now = Date.now()): CombatState {
  return { v: 2, id, rev: 0, started: false, round: 0, combatants: [], effects: [], createdAt: now, updatedAt: now };
}

export function readCombat(metadata: Record<string, unknown> | undefined): CombatState | undefined {
  const s = metadata?.[FIGHT_KEY] as CombatState | undefined;
  return isCombat(s) ? tidied(s) : undefined;
}

/**
 * Puts right what older versions could leave behind: a fight under way with
 * nobody in it, a turn or an effect of someone who has left.
 */
function tidied(s: CombatState): CombatState {
  const here = new Set(s.combatants.map((c) => c.id));
  if (!here.size) return s.started || s.round || s.turn || s.effects.length ? { ...s, started: false, round: 0, turn: undefined, effects: [] } : s;
  const strayTurn = !!s.turn && !here.has(s.turn);
  const strayEffects = s.effects.some((e) => e.targets.some((t) => !here.has(t)));
  if (!strayTurn && !strayEffects) return s;
  const effects = strayEffects
    ? s.effects.map((e) => ({ ...e, targets: e.targets.filter((t) => here.has(t)) })).filter((e, i) => e.targets.length || !s.effects[i].targets.length)
    : s.effects;
  return { ...s, turn: strayTurn ? undefined : s.turn, effects };
}

export function isCombat(s: unknown): s is CombatState {
  const c = s as CombatState | undefined;
  return !!c && typeof c === "object" && c.v === 2 && typeof c.id === "string" && Array.isArray(c.combatants) && Array.isArray(c.effects);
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

export function combatantForToken(state: CombatState | undefined, tokenId: string): Combatant | undefined {
  return state?.combatants.find((c) => c.tokenId === tokenId);
}

/** Add combatants; ones whose token is already in the fight are left out. Returns those added. */
export function addCombatants(state: CombatState, list: Combatant[]): Combatant[] {
  const tokens = new Set(state.combatants.map((c) => c.tokenId).filter(Boolean));
  const ids = new Set(state.combatants.map((c) => c.id));
  let order = state.combatants.reduce((m, c) => Math.max(m, c.order), 0);
  const added: Combatant[] = [];
  for (const c of list) {
    if (c.tokenId && tokens.has(c.tokenId)) continue;
    if (ids.has(c.id)) continue;
    if (c.tokenId) tokens.add(c.tokenId);
    ids.add(c.id);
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
 * effects on them alone end, and so do those they concentrate on. When the
 * last one leaves, the fight is back to not having started.
 */
export function removeCombatant(state: CombatState, id: string, out?: (c: Combatant) => boolean): { ended: Effect[]; conditions: ConditionChange[]; events?: TurnEvents } {
  const c = findCombatant(state, id);
  if (!c) return { ended: [], conditions: [] };
  const order = turnOrder(state);
  const hadTurn = state.started && state.turn === id;
  const ended: Effect[] = [];
  for (const e of [...state.effects]) {
    if (e.source === id && e.concentration) ended.push(e);
    else if (e.targets.length === 1 && e.targets[0] === id) ended.push(e);
  }
  const conditions = endEffects(state, ended);
  // Effects on others go on: the one who left just stops being part of them
  for (const e of state.effects) {
    if (e.targets.includes(id)) {
      const gave = e.applied?.[id];
      if (gave?.length) conditions.push({ combatant: id, remove: [...gave] });
      if (e.applied) delete e.applied[id];
    }
    e.targets = e.targets.filter((t) => t !== id);
    if (e.source === id) e.source = undefined;
    if (e.on === id) e.on = e.targets[0];
  }
  state.combatants = state.combatants.filter((x) => x.id !== id);
  if (!state.combatants.length) {
    state.started = false;
    state.round = 0;
    state.turn = undefined;
    return { ended, conditions };
  }
  return { ended, conditions, events: hadTurn ? takeTurnAfter(state, order, order.findIndex((x) => x.id === id), out) : undefined };
}

/** The turn goes to whoever can act next after this place in the order. */
function takeTurnAfter(state: CombatState, order: Combatant[], at: number, out?: (c: Combatant) => boolean): TurnEvents {
  const events: TurnEvents = { ended: [], reminders: [], conditions: [] };
  state.turn = undefined;
  for (let k = 1; k < order.length; k++) {
    const idx = at + k;
    const c = order[idx % order.length];
    if (idx >= order.length && !events.newRound) {
      state.round += 1;
      events.newRound = state.round;
    }
    if (!isActive(c, out)) {
      passOver(state, c.id, events);
      continue;
    }
    state.turn = c.id;
    events.started = c.id;
    countEffects(state, c.id, "start", events);
    break;
  }
  return events;
}

/** Down, or skipped: what counts on their turns still runs out. */
function passOver(state: CombatState, id: string, events: TurnEvents) {
  countEffects(state, id, "start", events, true);
  countEffects(state, id, "end", events, true);
}

/** A fight that has started always has someone's turn, if anyone can act (the first to join an empty order gets it). */
export function giveTurn(state: CombatState, out?: (c: Combatant) => boolean): string | undefined {
  if (!state.started || findCombatant(state, state.turn)) return undefined;
  state.turn = turnOrder(state).find((c) => isActive(c, out))?.id;
  return state.turn;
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

/** Put someone at a place in the order (0 = first), one step at a time. */
export function placeCombatant(state: CombatState, id: string, index: number) {
  for (let guard = 0; guard <= state.combatants.length + 1; guard++) {
    const order = turnOrder(state);
    const at = order.findIndex((c) => c.id === id);
    const to = Math.max(0, Math.min(order.length - 1, index));
    if (at < 0 || at === to) return;
    moveCombatant(state, id, to < at ? -1 : 1);
  }
}

/** `quiet`: their turn is passed over, so there's nothing to remind the DM of. */
function countEffects(state: CombatState, who: string, when: TurnPoint, events: TurnEvents, quiet = false) {
  const ended: Effect[] = [];
  for (const e of state.effects) {
    if (e.when !== when) continue;
    const on = e.on ?? e.source ?? e.targets[0];
    if (on === who && e.turnsLeft !== undefined) {
      e.turnsLeft -= 1;
      if (e.turnsLeft <= 0) {
        ended.push(e);
        continue;
      }
    }
    // Counted on its targets' turns: each of them saves on their own turn
    const due = on === who || (!!on && e.targets.includes(on) && e.targets.includes(who));
    if (e.remind && due && !quiet) events.reminders.push({ effect: e, when, who });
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
    passOver(state, c.id, events);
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

/**
 * Whether another effect gives this combatant the same condition: then it
 * stays, and that effect takes it away when it ends. (Not a secret one: it
 * never had it on the token, and mustn't leave it there now.)
 */
function takenOver(state: CombatState, target: string, cond: string, notBy?: string): boolean {
  const other = state.effects.find((o) => o.id !== notBy && !o.secret && o.targets.includes(target) && o.conditions.includes(cond));
  if (!other) return false;
  other.applied = { ...(other.applied ?? {}), [target]: [...new Set([...(other.applied?.[target] ?? []), cond])] };
  return true;
}

/**
 * Effects that end: remove them, and the conditions they put on their
 * targets, unless another effect still gives the same condition.
 */
export function endEffects(state: CombatState, ended: Effect[]): ConditionChange[] {
  if (!ended.length) return [];
  const ids = new Set(ended.map((e) => e.id));
  state.effects = state.effects.filter((e) => !ids.has(e.id));
  const changes = new Map<string, Set<string>>();
  for (const e of ended) {
    for (const t of e.targets) {
      for (const cond of e.applied?.[t] ?? []) {
        if (takenOver(state, t, cond)) continue;
        if (!changes.has(t)) changes.set(t, new Set());
        changes.get(t)!.add(cond);
      }
    }
  }
  return [...changes].map(([combatant, set]) => ({ combatant, remove: [...set] }));
}

/**
 * Start an effect. A concentration effect replaces whatever its source was
 * concentrating on (and the effects that came with it). `has` says whether
 * a combatant already has a condition, so the effect only takes away what
 * it gave. Whoever isn't in the fight (any more) is left out; an effect that
 * would be on nobody isn't started, and there's no `effect` in the answer.
 */
export function addEffect(
  state: CombatState,
  effect: Effect,
  concentratingOn: (c: Combatant) => string | undefined,
  has: (combatantId: string, condition: string) => boolean = () => false,
): { effect?: Effect; ended: Effect[]; conditions: ConditionChange[] } {
  let ended: Effect[] = [];
  let conditions: ConditionChange[] = [];
  const source = findCombatant(state, effect.source);
  const targets = inFight(state, effect.targets);
  if (!targets.length) return { ended, conditions };
  effect = {
    ...effect,
    targets,
    source: source?.id,
    concentration: effect.concentration && !!source,
    on: findCombatant(state, effect.on) ? effect.on : (source?.id ?? targets[0]),
  };
  if (effect.concentration && source && concentratingOn(source)) {
    ended = state.effects.filter((e) => e.concentration && e.source === source.id);
    conditions = endEffects(state, ended);
  }
  const applied: Record<string, string[]> = {};
  // What only the DM should know about doesn't go on tokens, where players would see it
  for (const t of effect.secret ? [] : effect.targets) {
    const removedNow = new Set(conditions.filter((c) => c.combatant === t).flatMap((c) => c.remove ?? []));
    const add = effect.conditions.filter((cond) => removedNow.has(cond) || !has(t, cond));
    if (add.length) {
      applied[t] = add;
      conditions.push({ combatant: t, add });
    }
  }
  const started: Effect = { ...effect, applied };
  state.effects.push(started);
  return { effect: started, ended, conditions };
}

/** Those of them who are in the fight, each once. */
function inFight(state: CombatState, ids: readonly string[]): string[] {
  return [...new Set(ids)].filter((id) => findCombatant(state, id));
}

/**
 * Change who an effect is on. Nothing changes when none of them is in the
 * fight. `gone` and `added` are who it left and who it's new on.
 */
export function retargetEffect(
  state: CombatState,
  id: string,
  targets: readonly string[],
  has: (combatantId: string, condition: string) => boolean = () => false,
): { effect?: Effect; gone: string[]; added: string[]; conditions: ConditionChange[] } {
  const e = state.effects.find((x) => x.id === id);
  const now = inFight(state, targets);
  if (!e || !now.length) return { gone: [], added: [], conditions: [] };
  const gone = e.targets.filter((t) => !now.includes(t));
  const added = now.filter((t) => !e.targets.includes(t));
  const conditions: ConditionChange[] = [];
  e.targets = now;
  for (const t of gone) {
    const gave = e.applied?.[t] ?? [];
    if (e.applied) delete e.applied[t];
    const remove = gave.filter((cond) => !takenOver(state, t, cond, e.id));
    if (remove.length) conditions.push({ combatant: t, remove });
  }
  for (const t of e.secret ? [] : added) {
    const add = e.conditions.filter((cond) => !has(t, cond));
    if (!add.length) continue;
    e.applied = { ...(e.applied ?? {}), [t]: add };
    conditions.push({ combatant: t, add });
  }
  if (e.on && !now.includes(e.on) && e.on !== e.source) e.on = now[0];
  return { effect: e, gone, added, conditions };
}

/** Everything that ends when this combatant stops concentrating. */
export function concentrationEffects(state: CombatState, sourceId: string): Effect[] {
  return state.effects.filter((e) => e.concentration && e.source === sourceId);
}

export function removeEffect(state: CombatState, id: string): ConditionChange[] {
  const e = state.effects.find((x) => x.id === id);
  return e ? endEffects(state, [e]) : [];
}

/** "3 rounds left", "until removed" */
export function effectTimeLeft(e: Pick<Effect, "turnsLeft">): string {
  if (e.turnsLeft === undefined) return "until removed";
  return e.turnsLeft === 1 ? "1 round left" : `${e.turnsLeft} rounds left`;
}

/** Durations offered when adding an effect, in rounds. */
export const DURATIONS: { label: string; short: string; rounds?: number }[] = [
  { label: "Until removed", short: "∞" },
  { label: "1 round", short: "1 rd", rounds: 1 },
  { label: "2 rounds", short: "2 rd", rounds: 2 },
  { label: "3 rounds", short: "3 rd", rounds: 3 },
  { label: "1 minute (10 rounds)", short: "1 min", rounds: 10 },
  { label: "10 minutes (100 rounds)", short: "10 min", rounds: 100 },
  { label: "1 hour (600 rounds)", short: "1 hr", rounds: 600 },
];

// ---------------------------------------------------------------------------
// What the DM and the players see
// ---------------------------------------------------------------------------

export interface FightEffectChip {
  id: string;
  name: string;
  left?: number;
  concentration: boolean;
  /** The source's name. */
  from?: string;
  secret?: boolean;
  /** This combatant is the one concentrating on it (not a target). */
  source?: boolean;
  /** What it does. */
  note?: string;
}

export interface FightRow {
  id: string;
  kind: CombatantKind;
  name: string;
  tokenId?: string;
  image?: string;
  init?: number;
  initBonus: number;
  /** It's this row's turn (as this viewer sees it). */
  turn: boolean;
  /** Hidden from players (only the GM sees such rows). */
  hidden: boolean;
  /** Its token isn't on the map any more. */
  missing: boolean;
  skip: boolean;
  /** A monster at 0 HP: its turns are passed over. */
  out: boolean;
  /** Monsters: how hurt they look. */
  health?: HealthTier;
  /** The GM sees everyone's; players see characters' only. */
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  /** With what the fight adds (Haste's +2), and why it isn't the token's own. */
  ac?: number;
  acOwn?: number;
  acWhy?: string[];
  conditions: string[];
  /** Players see characters' only. */
  concentration?: string;
  effects: FightEffectChip[];
  /** Characters: the Owlbear player whose character it is. */
  owner?: string;
  /** GM: the monster's library id. */
  monsterId?: string;
}

export interface FightView {
  id: string;
  started: boolean;
  round: number;
  /** Whose turn it is, if this viewer can see them. */
  turn?: string;
  /** Who acts next, among those this viewer sees. */
  next?: string;
  rows: FightRow[];
  /** GM: combatants players can't see yet. */
  hiddenCount: number;
}

export interface ViewInput {
  role: "GM" | "PLAYER";
  /** Tokens on the map by id (those not on the map are missing). */
  tokens: Map<string, Item>;
  /** Conditions on tokens (kept and from markers). */
  conditions: Map<string, string[]>;
}

/**
 * The effects on a combatant, and the ones it concentrates on for others.
 * `pictures`: conditions that are only those effects' Condition Markers
 * pictures ("blessed" for Bless), which needn't be listed twice.
 */
export function effectChips(state: CombatState, id: string, gm: boolean): { effects: FightEffectChip[]; pictures: Set<string> } {
  const effects: FightEffectChip[] = [];
  const pictures = new Set<string>();
  for (const e of state.effects) {
    if (e.secret && !gm) continue;
    const target = e.targets.includes(id);
    const source = e.concentration && e.source === id;
    if (!target && !source) continue;
    const from = e.source ? state.combatants.find((c) => c.id === e.source)?.name : undefined;
    effects.push({ id: e.id, name: e.name, left: e.turnsLeft, concentration: e.concentration, from, secret: e.secret, source: source && !target, note: e.note });
    if (target) for (const m of e.markers ?? []) if (!e.conditions.includes(m.toLowerCase())) pictures.add(m.toLowerCase());
  }
  return { effects, pictures };
}

/**
 * Names of everything on a combatant that can count for its rolls and AC:
 * effects, the conditions on it, and (for the DM) secret effects with the
 * conditions they give, which aren't on its token.
 */
export function namesOn(state: CombatState | undefined, id: string | undefined, conditions: readonly string[], secret: boolean): string[] {
  const effects = state && id ? state.effects.filter((e) => e.targets.includes(id) && (secret || !e.secret)) : [];
  return [...effects.flatMap((e) => (e.secret ? [e.name, ...e.conditions] : [e.name])), ...conditions];
}

function imageOf(item: Item | undefined): string | undefined {
  return item && isImage(item) ? item.image.url : undefined;
}

/**
 * The fight as someone sees it. Players get no hidden combatants (tokens
 * hidden on the map, entries the DM hasn't shown), no monster numbers or
 * monster concentration, and no secret effects. While a hidden combatant
 * acts, players see nobody's turn marked.
 */
export function fightView(state: CombatState, input: ViewInput): FightView {
  const gm = input.role === "GM";
  const order = turnOrder(state);
  const visibleToPlayers = (c: Combatant) => {
    if (!c.tokenId) return !c.hidden;
    const t = input.tokens.get(c.tokenId);
    return !!t && t.visible;
  };
  const shown = gm ? order : order.filter(visibleToPlayers);
  const shownIds = new Set(shown.map((c) => c.id));
  // While someone players can't see acts, players see nobody's turn (not
  // the last one they saw: that would tell its player "your turn")
  const at = state.started && state.turn ? order.findIndex((c) => c.id === state.turn) : -1;
  const turn = at >= 0 && shownIds.has(order[at].id) ? order[at].id : undefined;
  const rows = shown.map((c): FightRow => {
    const token = c.tokenId ? input.tokens.get(c.tokenId) : undefined;
    const inst = token && c.kind === "monster" ? readInstance(token) : undefined;
    const bubbles = token ? readBubbleStats(token.metadata) : {};
    const link = token ? readLink(token.metadata) : undefined;
    const vitals = token ? readVitals(token.metadata) : undefined;
    const { effects, pictures } = effectChips(state, c.id, gm);
    const conditions = (c.tokenId ? (input.conditions.get(c.tokenId) ?? []) : c.conditions).filter((x) => !pictures.has(x));
    const concentration = inst ? inst.concentration : characterConcentration(c, vitals);
    const row: FightRow = {
      id: c.id,
      kind: c.kind,
      name: inst?.name || c.name,
      tokenId: c.tokenId,
      image: imageOf(token),
      init: c.initiative,
      initBonus: c.initBonus,
      turn: turn === c.id,
      hidden: c.tokenId ? !token || !token.visible : !!c.hidden,
      missing: !!c.tokenId && !token,
      skip: !!c.skip,
      out: !!inst && inst.hp <= 0,
      conditions,
      effects,
    };
    if (inst) row.health = healthTier(inst);
    if (gm || c.kind === "character") {
      const hp = inst?.hp ?? bubbles.hp ?? vitals?.hp;
      const maxHp = inst?.maxHp ?? bubbles.maxHp ?? vitals?.maxHp;
      if (hp !== undefined && (gm || !bubbles.hide)) {
        row.hp = hp;
        row.maxHp = maxHp;
        row.tempHp = inst?.tempHp ?? bubbles.tempHp ?? vitals?.tempHp;
      }
      // A character's own AC is its sheet's; Stat Bubbles' for the rest
      const ac = inst?.ac ?? (link ? vitals?.ac : undefined) ?? bubbles.ac;
      if (ac !== undefined && (gm || !bubbles.hide)) {
        const on = namesOn(state, c.id, [...conditions, ...pictures], gm);
        const now = acWith(withoutThose(on, vitals?.has ?? []), ac, vitals?.dex);
        row.ac = now.value;
        if (now.because.length) {
          row.acOwn = ac;
          row.acWhy = now.because;
        }
      }
    }
    if (concentration && (gm || c.kind !== "monster")) row.concentration = concentration;
    if (link) row.owner = link.ownerId;
    if (gm && c.monsterId) row.monsterId = c.monsterId;
    return row;
  });
  // Who acts next, among those this viewer sees
  let next: string | undefined;
  if (at >= 0) {
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (let k = 1; k <= order.length; k++) {
      const r = byId.get(order[(at + k) % order.length].id);
      if (r && !r.skip && !r.out) {
        next = r.id;
        break;
      }
    }
  }
  return {
    id: state.id,
    started: state.started,
    round: state.started ? state.round : 0,
    turn,
    next,
    rows,
    hiddenCount: gm ? order.filter((c) => !visibleToPlayers(c)).length : 0,
  };
}
