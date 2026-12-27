/**
 * The turn order and everything that lasts for a while in a fight: effects,
 * the conditions they bring, concentration and reminders. Pure functions on
 * a plain state object. fightStore.ts keeps the state on the scene (small:
 * no log, no stat blocks) and does the side effects; fightView() turns it
 * into what the DM and the players each see.
 */
import type { Image, Item } from "@owlbear-rodeo/sdk";
import { HealthTier, exhaustionOf, healthTier, readInstance } from "./instances";
import { readBubbleStats } from "../obr/bubbles";
import { FIGHT_KEY, type TokenVitals, readLink, readVitals } from "../obr/ids";
import { readInbox } from "../obr/inbox";
import { type On, type Situation, acWith, attacksAgainst, cannot, situationKey, turnsFrom, withoutThose } from "../engine/situation";
import type { Advantage } from "../engine/rollCard";
import { type OwnEffect, afterNotes, byItself, onOf } from "../sheet/ownEffects";
import { type Active, type Again, type EffectDef, type Ending, type Fx, type TurnMod, againFor, concOf, condsOf, endsWith, findDef, fxOf, growsWithSlot, heldBy, marksOf, mineOf, paramsOf, roundsOf, sameEffect, titleOf } from "../rules";
import { list } from "../rules/build";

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
  /** Its reaction is used, until its next turn starts. */
  reacted?: boolean;
  /** Only for entries without a token (a lair, a trap): tokens keep their own. */
  conditions: string[];
  /** Entries without a token: kept from players until shown. */
  hidden?: boolean;
  /** Characters and others without a monster stat block. */
  concentration?: string;
  /** When that was, by the clock of the character's sheet: whatever it says later counts instead. */
  concAt?: number;
  /** Came with Owlbear's own tracker ("Add to Initiative"), and leaves with it too. */
  tracker?: boolean;
}

/**
 * A character's concentration: from their sheet, unless something newer is
 * known here (the DM changed it, or a spell was cast a moment ago). Once the
 * sheet says the same, it's the sheet's again (see fightStore's reconcile).
 */
export function characterConcentration(c: Pick<Combatant, "concentration" | "concAt">, vitals: { conc?: string; concAt?: number } | undefined): string | undefined {
  if (vitals && (c.concAt ?? 0) <= (vitals.concAt ?? 0)) return vitals.conc;
  return c.concentration;
}

export type TurnPoint = "start" | "end";

export interface Effect {
  id: string;
  name: string;
  /** Its choice, the level it's cast at, the number it needs: see the library (rules/). */
  pick?: string;
  level?: number;
  num?: number;
  /** The DC of a save against it. */
  dc?: number;
  /** What it does, for one somebody made up. */
  own?: Fx;
  /** The save that ends it, where the library has none. */
  again?: Again;
  /** What somebody wrote about it. (What the library says isn't kept: the fight has to stay small.) */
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
  /** Temporary hit points it gives each target as it starts, rolled. */
  temp?: number;
  /**
   * Targets whose hit points the GM's browser looks after and has raised for
   * it, with the temporary hit points that gave them (0: none), to take back.
   */
  gave?: Record<string, number>;
  /** Saves against it so far, where one isn't enough; `over`: no more are due. */
  saves?: Record<string, { ok: number; bad: number; over?: boolean }>;
  /** How many more of `on`'s turns it lasts; undefined: until removed. */
  turnsLeft?: number;
  /** Counted at the start or the end of `on`'s turns. */
  when: TurnPoint;
  on?: string;
  /** Remind the DM each time it's counted ("save at the end of each turn"). */
  remind?: boolean;
  /** Only the DM sees it. */
  secret?: boolean;
  /** It's on a place (a web, a wall of fire): it's kept with whoever cast it, and does nothing to them. */
  place?: boolean;
  round: number;
}

/** Something due on somebody's turn: a save to roll, damage to take. */
export interface Todo {
  id: string;
  /** Whose turn it's for. */
  who: string;
  /** The effect it's from, and what it was told (it may be over by now). */
  effect: string;
  what: { name: string; pick?: string; level?: number; num?: number; again?: Again };
  dc?: number;
  when: TurnPoint | "hurt";
  /** "again": the save that ends it. "turn": what happens on each of its turns. "remind": the DM wanted to be told. */
  kind: "again" | "turn" | "remind";
  /** Which of its turn doings, as some have two. */
  n?: number;
  /** The character's sheet keeps the effect, not the fight. */
  sheet?: boolean;
  secret?: boolean;
  /** Rolled already, against a DC nobody told: the DM says how it went. */
  rolled?: number;
  /** Left over from the turn before: it goes with the next one. */
  old?: boolean;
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
  /** What's due now. */
  todo?: Todo[];
  createdAt: number;
  updatedAt: number;
}

export interface ConditionChange {
  combatant: string;
  add?: string[];
  remove?: string[];
  /** Temporary hit points to take back, if that many are left. */
  back?: number;
}

/** What happened when the turn moved on, for the store to act on. */
export interface TurnEvents {
  ended: Effect[];
  /** New things to roll or decide (they're in the state too). */
  due: Todo[];
  /** What happens by itself: Heroism's temporary hit points. */
  gifts: { who: string; effect: string; title: string; turn: TurnMod; sheet?: boolean }[];
  conditions: ConditionChange[];
  newRound?: number;
  /** Whose turn started, if any. */
  started?: string;
  /** Whose turn ended, and in which round that was. */
  finished?: string;
  finishedIn?: number;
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
export function removeCombatant(state: CombatState, id: string, out?: (c: Combatant) => boolean, own?: OwnOf): { ended: Effect[]; conditions: ConditionChange[]; events?: TurnEvents } {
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
      if (gave?.length || e.gave?.[id]) conditions.push({ combatant: id, remove: [...(gave ?? [])], back: e.gave?.[id] });
      if (e.applied) delete e.applied[id];
      if (e.gave) delete e.gave[id];
    }
    e.targets = e.targets.filter((t) => t !== id);
    if (e.source === id) e.source = undefined;
    if (e.on === id) e.on = e.targets[0];
  }
  state.combatants = state.combatants.filter((x) => x.id !== id);
  setTodo(state, (state.todo ?? []).filter((t) => t.who !== id));
  if (!state.combatants.length) {
    state.started = false;
    state.round = 0;
    state.turn = undefined;
    setTodo(state, []);
    return { ended, conditions };
  }
  return { ended, conditions, events: hadTurn ? takeTurnAfter(state, order, order.findIndex((x) => x.id === id), out, own) : undefined };
}

/** Effects a character's sheet keeps, for those in the fight. */
export type OwnOf = (c: Combatant) => readonly OwnEffect[];

function setTodo(state: CombatState, todo: Todo[]) {
  if (todo.length) state.todo = todo;
  else delete state.todo;
}

/** The turn goes to whoever can act next after this place in the order. */
function takeTurnAfter(state: CombatState, order: Combatant[], at: number, out?: (c: Combatant) => boolean, own?: OwnOf): TurnEvents {
  const events: TurnEvents = { ended: [], due: [], gifts: [], conditions: [] };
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
    countEffects(state, c.id, "start", events, false, own);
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

type Told = Pick<Effect, "id" | "name" | "pick" | "level" | "num" | "dc" | "own" | "again" | "place"> & { secret?: boolean; saves?: Effect["saves"]; remind?: boolean };

/**
 * What an effect makes due for someone it's on at a point of their turn (or
 * when they're hurt). `ending`: it runs out right then, so there's no save
 * against it any more.
 */
export function dueFrom(e: Told, who: string, when: Todo["when"], opts: { ending?: boolean; sheet?: boolean } = {}): { due: Todo[]; gifts: TurnEvents["gifts"] } {
  const due: Todo[] = [];
  const gifts: TurnEvents["gifts"] = [];
  const def = findDef(e.name)?.def;
  const p = def && paramsOf(def, { ...e, pick: e.pick ?? findDef(e.name)?.pick });
  const what: Todo["what"] = { name: e.name, pick: e.pick, level: e.level, num: e.num, again: e.again };
  const add = (kind: Todo["kind"], n?: number) => due.push({ id: `${e.id}:${who}:${when}:${kind}${n ?? ""}`, who, effect: e.id, what, dc: e.dc, when, kind, n, sheet: opts.sheet || undefined, secret: e.secret || undefined });
  if (e.place) {
    if (e.remind && when !== "hurt") add("remind");
    return { due, gifts };
  }
  if (when !== "hurt") {
    const turns = list((e.own ?? (def && p ? fxOf(def, p) : {})).turn);
    turns.forEach((turn, n) => {
      if (turn.at !== when) return;
      if (byItself(turn)) gifts.push({ who, effect: e.id, title: titleOf(e.name, e.pick), turn, sheet: opts.sheet || undefined });
      else add("turn", n);
    });
  }
  const again = againFor(e);
  const saves = again && (again.save || again.check) && (again.at === when || (when === "hurt" && again.hurt)) && !opts.ending && !e.saves?.[who]?.over;
  if (saves) add("again");
  else if (e.remind && when !== "hurt" && !again && !due.length) add("remind");
  return { due, gifts };
}

/** `quiet`: their turn is passed over, so nothing is due and nothing happens. */
function countEffects(state: CombatState, who: string, when: TurnPoint, events: TurnEvents, quiet = false, own?: OwnOf) {
  const ended: Effect[] = [];
  const due: Todo[] = [];
  const take = (r: ReturnType<typeof dueFrom>) => {
    due.push(...r.due);
    events.gifts.push(...r.gifts);
  };
  for (const e of state.effects) {
    const on = e.on ?? e.source ?? e.targets[0];
    const counts = e.when === when && on === who && e.turnsLeft !== undefined;
    const ending = counts && e.turnsLeft! <= 1;
    // What it does on that turn comes before it runs out: acid at the end of its next turn
    if (!quiet && e.targets.includes(who)) take(dueFrom({ ...e, remind: e.remind && e.when === when }, who, when, { ending }));
    else if (!quiet && e.remind && e.when === when && on === who) take(dueFrom(e, who, when, { ending }));
    if (!counts) continue;
    e.turnsLeft! -= 1;
    if (e.turnsLeft! <= 0) ended.push(e);
  }
  const c = findCombatant(state, who);
  if (!quiet && c) for (const e of own?.(c) ?? []) if (!e.mine) take(dueFrom({ ...e, saves: e.saves && { [who]: e.saves } }, who, when, { sheet: true, ending: (e.when ?? "start") === when && e.left !== undefined && e.left <= 1 }));
  if (due.length) {
    events.due.push(...due);
    const ids = new Set(due.map((t) => t.id));
    setTodo(state, [...(state.todo ?? []).filter((t) => !ids.has(t.id)), ...due]);
  }
  if (ended.length) {
    const all = withTheirs(state, ended);
    events.ended.push(...all);
    events.conditions.push(...endEffects(state, all, false));
  }
}

/** A cloud that's gone is gone for everyone in it: what else its caster's spell has on others ends with it. */
export function withTheirs(state: CombatState, ended: readonly Effect[]): Effect[] {
  const places = ended.filter((e) => e.place && e.source);
  const more = state.effects.filter((o) => !ended.includes(o) && places.some((p) => p.source === o.source && sameEffect(heldBy(p.name), heldBy(o.name))));
  return [...ended, ...more];
}

/** The turn moves on: what was due before the last turn is let go. */
function ageTodo(state: CombatState) {
  if (state.todo) setTodo(state, state.todo.filter((t) => !t.old).map((t) => ({ ...t, old: true })));
}

/** Something due is dealt with. */
export function doneWith(state: CombatState, todoId: string) {
  if (state.todo) setTodo(state, state.todo.filter((t) => t.id !== todoId));
}

/**
 * Someone rolled the save (or the check) against an effect: whether that
 * ends it for them, it stays, or it's settled for good ("worse": three
 * failures against Flesh to Stone).
 */
export function saveAgainst(e: Pick<Effect, "name" | "pick" | "level" | "num" | "again" | "saves">, who: string, ok: boolean): { result: "over" | "stays" | "worse"; saves?: Effect["saves"]; condition?: string } {
  const again = againFor(e);
  const need = again?.times ?? 1;
  const most = again?.fails;
  if (need === 1 && !most) return { result: ok ? "over" : "stays" };
  const was = e.saves?.[who] ?? { ok: 0, bad: 0 };
  const now = { ok: was.ok + (ok ? 1 : 0), bad: was.bad + (ok ? 0 : 1) };
  const saves = { ...(e.saves ?? {}), [who]: now };
  if (now.ok >= need) return { result: "over", saves };
  if (most && now.bad >= most) return { result: "worse", saves: { ...saves, [who]: { ...now, over: true } }, condition: again?.worse };
  return { result: "stays", saves };
}

/** Effects on someone that this ends: they attacked, cast a spell, were hurt. */
export function endedBy(state: CombatState, who: string, what: Ending): Effect[] {
  return state.effects.filter((e) => e.targets.includes(who) && endsWith(e, what));
}

/** Start the fight at the top of the order, round 1. */
export function startCombat(state: CombatState, out?: (c: Combatant) => boolean, own?: OwnOf): TurnEvents {
  const events: TurnEvents = { ended: [], due: [], gifts: [], conditions: [] };
  const order = turnOrder(state).filter((c) => isActive(c, out));
  state.started = true;
  state.round = 1;
  state.turn = order[0]?.id;
  events.newRound = 1;
  for (const c of state.combatants) delete c.reacted;
  if (state.turn) {
    events.started = state.turn;
    countEffects(state, state.turn, "start", events, false, own);
  }
  return events;
}

/**
 * The next turn: the end of this one and the start of the next count down
 * effects; going past the bottom of the order starts a new round. Anyone
 * skipped, or out of the fight, is passed over.
 */
export function nextTurn(state: CombatState, out?: (c: Combatant) => boolean, own?: OwnOf): TurnEvents {
  if (!state.started) return startCombat(state, out, own);
  const events: TurnEvents = { ended: [], due: [], gifts: [], conditions: [] };
  const order = turnOrder(state);
  if (!order.length) return events;
  ageTodo(state);
  const current = state.turn;
  if (current && findCombatant(state, current)) {
    events.finished = current;
    events.finishedIn = state.round;
    countEffects(state, current, "end", events, false, own);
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
    delete next.reacted;
    countEffects(state, next.id, "start", events, false, own);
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
      setTodo(state, []);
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
export function endEffects(state: CombatState, ended: Effect[], undue = true): ConditionChange[] {
  if (!ended.length) return [];
  const ids = new Set(ended.map((e) => e.id));
  state.effects = state.effects.filter((e) => !ids.has(e.id));
  // (An effect that ran out may still have had its last bite)
  if (undue && state.todo) setTodo(state, state.todo.filter((t) => t.sheet || !ids.has(t.effect)));
  const back: ConditionChange[] = ended.flatMap((e) => Object.entries(e.gave ?? {}).flatMap(([combatant, temp]) => (temp ? [{ combatant, back: temp }] : [])));
  const changes = new Map<string, Set<string>>();
  for (const e of ended) {
    for (const t of e.targets) {
      // Turned to stone for good: that outlasts the spell that ran its course
      if (!undue && e.saves?.[t]?.over) continue;
      for (const cond of e.applied?.[t] ?? []) {
        if (takenOver(state, t, cond)) continue;
        if (!changes.has(t)) changes.set(t, new Set());
        changes.get(t)!.add(cond);
      }
    }
  }
  return [...[...changes].map(([combatant, set]) => ({ combatant, remove: [...set] })), ...back];
}

/** What it takes to start an effect. */
export type NewEffect = Omit<Effect, "id" | "round" | "applied" | "gave" | "saves">;

/**
 * An entry of the library put on these combatants. "Until the end of its next
 * turn" is counted on each one's own turns: then it's an effect for each.
 */
export function effectFrom(def: EffectDef, told: Pick<Active, "pick" | "level" | "num">, who: { targets: readonly string[]; source?: string }, more: Partial<NewEffect> = {}): NewEffect[] {
  const p = paramsOf(def, told);
  const targets = [...who.targets];
  const each = def.countOn === "target";
  const effect: NewEffect = {
    name: def.name,
    pick: told.pick || undefined,
    level: told.level !== undefined && told.level !== def.lv && growsWithSlot(def, p) ? told.level : undefined,
    num: def.num !== undefined ? p.num : undefined,
    targets,
    source: who.source,
    concentration: concOf(def, p) && !!who.source,
    conditions: more.place ? [] : [...condsOf(def, p)],
    turnsLeft: roundsOf(def, p) || undefined,
    when: def.when ?? "start",
    on: each ? targets[0] : who.source,
    ...more,
  };
  return each && targets.length > 1 ? targets.map((t) => ({ ...effect, targets: [t], on: t })) : [effect];
}

/** The same thing from the same one (Dodge taken again), or another level of exhaustion, whoever it's from: the newer takes the older's place. */
function again(a: Effect, b: Effect): boolean {
  return (a.source === b.source || sameEffect(a.name, "Exhaustion")) && !!a.secret === !!b.secret && !!a.place === !!b.place && situationKey(a) === situationKey(b);
}

/** Take someone off an effect: the conditions that go with it, unless another effect still gives them. */
function takeOff(state: CombatState, e: Effect, target: string): ConditionChange | undefined {
  const gave = e.applied?.[target] ?? [];
  const back = e.gave?.[target];
  e.targets = e.targets.filter((t) => t !== target);
  if (e.applied) delete e.applied[target];
  if (e.gave) delete e.gave[target];
  if (e.saves) delete e.saves[target];
  if (state.todo) setTodo(state, state.todo.filter((x) => x.sheet || x.effect !== e.id || x.who !== target));
  const remove = gave.filter((cond) => !takenOver(state, target, cond, e.id));
  return remove.length || back ? { combatant: target, remove, back: back || undefined } : undefined;
}

/**
 * Start an effect. A new concentration spell takes the place of whatever its
 * source was concentrating on, and of what hung on that; what only follows
 * from the same spell (the burning, from Searing Smite; whoever walks into
 * the web) joins it. `has` says
 * whether a combatant already has a condition, so the effect only takes away
 * what it gave. Whoever isn't in the fight (any more) is left out; an effect
 * that would be on nobody isn't started, and there's no `effect` in the answer.
 * `beside`: it belongs to the casting that's there, for somebody the DM gave
 * it another length or a note for.
 */
export function addEffect(
  state: CombatState,
  effect: Effect,
  has: (combatantId: string, condition: string) => boolean = () => false,
  beside = false,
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
  if (effect.concentration && source) {
    const held = heldBy(effect.name);
    const same = (e: Effect) => sameEffect(heldBy(e.name), held);
    const now = concentrationEffects(state, source.id);
    // Caught in the web that's there already, or what follows from the same spell
    const joins = beside || !sameEffect(held, effect.name) || (!effect.place && now.some((e) => e.place && same(e)));
    ended = now.filter((e) => !joins || !same(e));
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
  const started: Effect = JSON.parse(JSON.stringify({ ...effect, applied }));
  state.effects.push(started);
  conditions.push(...takePlace(state, started, started.targets));
  return { effect: started, ended, conditions };
}

/** Older ones of the same give these targets up to this one. What they gave stays, and is this one's to take away. */
function takePlace(state: CombatState, e: Effect, targets: readonly string[]): ConditionChange[] {
  const conditions: ConditionChange[] = [];
  for (const old of state.effects.filter((o) => o !== e && again(o, e))) {
    for (const t of old.targets.filter((x) => targets.includes(x))) {
      if (old.gave?.[t] !== undefined) e.gave = { ...(e.gave ?? {}), [t]: old.gave[t] };
      if (old.gave) delete old.gave[t];
      const change = takeOff(state, old, t);
      if (change) conditions.push(change);
    }
    if (!old.targets.length) state.effects = state.effects.filter((o) => o !== old);
    else if (old.on && !old.targets.includes(old.on) && old.on !== old.source) old.on = old.targets[0];
  }
  return conditions;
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
  for (const t of gone) {
    const change = takeOff(state, e, t);
    if (change) conditions.push(change);
  }
  e.targets = now;
  for (const t of e.secret ? [] : added) {
    const add = e.conditions.filter((cond) => !has(t, cond));
    if (!add.length) continue;
    e.applied = { ...(e.applied ?? {}), [t]: add };
    conditions.push({ combatant: t, add });
  }
  if (e.on && !now.includes(e.on) && e.on !== e.source) e.on = now[0];
  conditions.push(...takePlace(state, e, added));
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
  /** With its choice: "Hex (Wisdom)". */
  name: string;
  /** What it is, for the library and the rolls. */
  on: Active;
  left?: number;
  concentration: boolean;
  /** The source's name. */
  from?: string;
  secret?: boolean;
  /** This combatant is the one it's from (not a target): it concentrates on it, or has something from it (Hex's damage). */
  source?: boolean;
  /** It's from this one, whether it's on it or on others. */
  mine?: boolean;
  /** Who it's on, for the one it's from. */
  onto?: string;
  /** What somebody wrote about it. */
  note?: string;
  dc?: number;
  /** The character's own sheet keeps it, not the fight. */
  sheet?: boolean;
  /** It's on a place: only how long it lasts is kept here. */
  place?: boolean;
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
  /** What attackers should know: they have advantage or disadvantage ("ADV"; "ADV/DIS?" if it depends, as with Prone), and why. */
  against?: { adv: Advantage; label: string; why: string };
  /** It can't act, and why: "Stunned". */
  cantAct?: string;
  /** Its reaction is used. */
  reacted?: boolean;
  /** A character at 0 hit points: its death saves, made and failed. */
  dying?: [number, number];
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

/** Somebody's name in the fight; not for one of the `hidden`. */
const nameIn = (state: CombatState, id: string | undefined, hidden?: ReadonlySet<string>) => (id && !hidden?.has(id) ? state.combatants.find((c) => c.id === id)?.name : undefined);

/** Those players don't see: their token is hidden on the map (or gone), or the DM hasn't shown them. */
export function hiddenOnes(state: CombatState, tokens: ReadonlyMap<string, Pick<Item, "visible">>): ReadonlySet<string> {
  return new Set(state.combatants.filter((c) => (c.tokenId ? !tokens.get(c.tokenId)?.visible : c.hidden)).map((c) => c.id));
}

/** An effect of the fight as the engine takes it, on one of its targets. Its conditions are on the token; a secret one's aren't anywhere else. */
export function onOfEffect(e: Effect): Active {
  return { name: e.name, pick: e.pick, level: e.level, num: e.num, own: e.own, again: e.again, id: e.id, mine: e.place || undefined, conds: e.secret ? e.conditions : [] };
}

/** Whether an effect does something for the one it's from, too: Hex's damage. */
function givesSource(e: Effect): boolean {
  const def = e.place ? undefined : findDef(e.name)?.def;
  return !!def?.mine && !!mineOf(def, paramsOf(def, e));
}

/** The conditions an effect a creature keeps itself gives it. */
export function ownConditions(e: OwnEffect): readonly string[] {
  const def = findDef(e.name)?.def;
  return e.mine || e.place ? [] : (e.conds ?? (def ? condsOf(def, paramsOf(def, e)) : []));
}

/** Condition Markers' pictures of an effect, by the names conditions go by. */
export function picturesOf(e: Pick<Effect, "name" | "pick" | "markers" | "place">): string[] {
  if (e.place) return [];
  const found = findDef(e.name);
  const marks = e.markers ?? (found ? marksOf(found.def, paramsOf(found.def, { pick: e.pick ?? found.pick })) : []);
  return marks.map((m) => m.toLowerCase());
}

/** The condition that's all an effect is: Blinded, from nothing in particular. */
export function onlyCondition(e: Pick<Effect, "name" | "conditions">): string | undefined {
  const def = findDef(e.name)?.def;
  const key = def?.kind === "condition" ? def.name.toLowerCase() : undefined;
  return key && e.conditions.includes(key) ? key : undefined;
}

/**
 * The effects on a combatant, and the ones it's the source of and
 * concentrates on (or gets something from). `own`: those its sheet keeps.
 * `pictures`: conditions that are only those effects' Condition Markers
 * pictures ("blessed" for Bless), or the effect itself ("blinded" for
 * Blinded), which needn't be listed twice. `hidden`: whose names a player
 * isn't told.
 */
export function effectChips(state: CombatState, id: string, gm: boolean, own: readonly OwnEffect[] = [], hidden?: ReadonlySet<string>): { effects: FightEffectChip[]; pictures: Set<string> } {
  const effects: FightEffectChip[] = [];
  const pictures = new Set<string>();
  for (const e of state.effects) {
    if (e.secret && !gm) continue;
    const target = e.targets.includes(id);
    const source = e.source === id && (e.concentration || givesSource(e));
    if (!target && !source) continue;
    const onlySource = source && !target;
    const onto = e.targets.filter((t) => t !== id).map((t) => nameIn(state, t, hidden)).filter(Boolean).join(", ");
    effects.push({
      id: e.id,
      name: titleOf(e.name, e.pick),
      on: { ...onOfEffect(e), mine: onlySource || undefined, onto: onlySource ? onto || undefined : undefined },
      left: e.turnsLeft,
      concentration: e.concentration,
      from: nameIn(state, e.source, hidden),
      secret: e.secret,
      source: onlySource,
      mine: e.source === id || undefined,
      onto: source ? onto || undefined : undefined,
      note: e.note,
      dc: e.dc,
      place: e.place,
    });
    if (!target) continue;
    const itself = onlyCondition(e);
    if (itself && !e.secret) pictures.add(itself);
    for (const m of picturesOf(e)) if (!e.conditions.includes(m)) pictures.add(m);
  }
  for (const e of own) {
    effects.push({ id: e.id, name: titleOf(e.name, e.pick), on: onOf(e), left: e.left, concentration: !!e.conc, from: e.by?.name, source: e.mine, mine: !e.by || undefined, onto: e.onto, note: e.note, dc: e.dc, sheet: true, place: e.place });
    // Its conditions come with it, whether Condition Markers shows them or not
    if (!e.mine) for (const m of [...picturesOf(e), ...ownConditions(e)]) pictures.add(m);
  }
  return { effects: withThoseInIt(effects), pictures };
}

/** Somebody's spell on a place and what it does to those in it (Moonbeam) are one thing to them: one chip, with who's in it. */
export function withThoseInIt(effects: readonly FightEffectChip[]): FightEffectChip[] {
  const theirs = (p: FightEffectChip, e: FightEffectChip) => !!p.place && !!p.mine && !e.place && !!e.source && sameEffect(e.on.name, p.on.name);
  return effects.filter((e) => !effects.some((p) => theirs(p, e))).map((p) => {
    const onto = effects.filter((e) => theirs(p, e)).map((e) => e.onto).filter(Boolean).join(", ");
    return onto ? { ...p, onto } : p;
  });
}

/**
 * Everything on a combatant that can count for its rolls, AC and hit points:
 * effects, what it has from effects on others, those its sheet keeps, the
 * conditions on it, and (for the DM) secret effects with the conditions they
 * give, which aren't on its token.
 */
export function situationIn(state: CombatState | undefined, id: string | undefined, conditions: readonly string[], secret: boolean, own: readonly OwnEffect[] = [], hidden?: ReadonlySet<string>): On[] {
  const out: On[] = [];
  for (const e of state && id ? state.effects : []) {
    if ((e.secret && !secret) || e.place) continue;
    if (e.targets.includes(id!)) out.push(onOfEffect(e));
    if (e.source === id && givesSource(e)) {
      const onto = e.targets.filter((t) => t !== id).map((t) => nameIn(state!, t, hidden)).filter(Boolean).join(", ");
      out.push({ ...onOfEffect(e), mine: true, onto: onto || undefined, conds: [] });
    }
  }
  return [...out, ...own.map(onOf), ...conditions];
}

/** Effects a creature keeps itself: on a character's sheet (its player may not be here to read what's new for it), or on a monster's token. */
export function ownOn(item: Item | undefined): readonly OwnEffect[] {
  if (!item) return [];
  const monster = readInstance(item);
  return monster ? (monster.fx ?? []) : afterNotes(readVitals(item.metadata)?.fx ?? [], readInbox(item.metadata));
}

/**
 * Everything on a token that counts for it: the fight's effects, its own,
 * its conditions and how exhausted it is, without what a character's sheet
 * has in its numbers already.
 */
export function onToken(state: CombatState | undefined, item: Item, conditions: readonly string[], secret: boolean): On[] {
  const c = combatantForToken(state, item.id);
  const on = situationIn(state, c?.id, [...conditions, ...exhaustionOf(readInstance(item))], secret, ownOn(item));
  return withoutThose(on, readVitals(item.metadata)?.has ?? []);
}

/** A monster at 0 hit points misses its turns, unless something heals it as they start: a troll gets up again. */
export function staysDown(state: CombatState | undefined, item: Item, conditions: readonly string[]): boolean {
  if (readInstance(item)?.rises) return false;
  return !turnsFrom(onToken(state, item, conditions, true), "start").some((x) => x.turn.heal !== undefined);
}

/** What a token's own AC is made of, for what's on it. */
export function acPartsOf(vitals: Pick<TokenVitals, "dex" | "acFrom" | "armored"> | undefined) {
  return { dex: vitals?.dex, base: vitals?.acFrom, armored: vitals?.armored };
}

/** What a row should say about someone: how attacks against them go, and that they can't act. */
export function rowHints(on: Situation): Pick<FightRow, "against" | "cantAct"> {
  const hits = attacksAgainst(on);
  const out: Pick<FightRow, "against" | "cantAct"> = {};
  if (hits.length) {
    const has = (some: boolean, adv: number) => hits.some((h) => !!h.when === some && h.adv === adv);
    const [up, down, upIf, downIf] = [has(false, 1), has(false, -1), has(true, 1), has(true, -1)];
    const label = up !== down ? (up ? "ADV" : "DIS") : upIf || downIf ? `${upIf && downIf ? "ADV/DIS" : upIf ? "ADV" : "DIS"}?` : "";
    const why = hits.map((h) => `${h.adv > 0 ? "advantage" : "disadvantage"}${h.when ? ` ${h.when}` : ""} (${h.title}${h.once ? ", the next one" : ""})`).join(", ");
    // (One of each cancel out, and there's nothing to know)
    if (label) out.against = { adv: up === down ? 0 : up ? 1 : -1, label, why: `Attacks against it: ${why}` };
  }
  const cant = cannot(on, "act");
  if (cant.length) out.cantAct = cant.join(", ");
  return out;
}

/** A token's picture. */
export function imageOf(item: Item | undefined): string | undefined {
  return item && isImage(item) ? (item.image as { url?: string } | undefined)?.url : undefined;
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
  const hidden = hiddenOnes(state, input.tokens);
  const visibleToPlayers = (c: Combatant) => !hidden.has(c.id);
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
    const own = ownOn(token);
    const { effects, pictures } = effectChips(state, c.id, gm, own, gm ? undefined : hidden);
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
      out: !!inst && inst.hp <= 0 && staysDown(state, token!, input.conditions.get(token!.id) ?? []),
      conditions,
      effects,
    };
    const on = token ? onToken(state, token, input.conditions.get(token.id) ?? [], gm) : situationIn(state, c.id, c.conditions, gm);
    Object.assign(row, rowHints(on));
    if (inst) row.health = healthTier(inst);
    if (c.reacted) row.reacted = true;
    if (vitals?.ds && (bubbles.hp ?? vitals.hp ?? 0) <= 0) row.dying = vitals.ds;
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
        const now = acWith(on, ac, inst ? { dex: c.initBonus } : acPartsOf(vitals));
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
