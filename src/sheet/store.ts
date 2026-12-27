/**
 * Holds one character: DiceCloud data (cached, fetched, optionally live),
 * the session state tracked in Owlbear, and the logic that applies changes
 * locally and, when logged in with edit rights, back to DiceCloud.
 */
import { DiceCloudError, fetchCreature } from "../dicecloud/api";
import { activeCopies, changesTheSheet, countsNow, onCharacter } from "../dicecloud/effects";
import { type DocRef, getLive } from "../dicecloud/live";
import type { LibrarySearch } from "../dicecloud/library";
import { ancestors, descendants, normalizeCharacter, propTitle } from "../dicecloud/normalize";
import type { ApiCreatureResponse, CharacterData, DCProp } from "../dicecloud/types";
import { without } from "../dicecloud/without";
import type { StateChange } from "../engine/executor";
import { inWords } from "../engine/format";
import type { PropView } from "../engine/scope";
import { type Defenses, type On, type Situation, cannot, maxHpWith, situationKey } from "../engine/situation";
import { type Ending, type Fx, type TurnMod, condsOf, endsWith, entryFor, findDef, fxOf, heldBy, leavesMore, onlyOffers, paramsOf, sameEffect, titleOf } from "../rules";
import type { SheetNote } from "../obr/inbox";
import type { TokenEdit } from "../obr/vitals";
import { alone } from "../obr/alone";
import { background } from "../obr/tab";
import {
  Account,
  Settings,
  loadAccount,
  loadSettings,
  loadSnapshot,
  onStorageKey,
  readJSON,
  saveSnapshot,
  writeJSON,
} from "../storage";
import { HOURS, MIN } from "../rules/build";
import { COMING_MS, type Copy, type Named, type NowOn, SHEET, UNANSWERED_MS, askAgain, compare, done, ended, failed, helpsCaster, isComing, isDue, isFor, isLeftOver, isLost, isMissing, isToEnd, isUnsaved, isWaiting, judge, lastsFor, nextLook, sameNote, stillNeeded, sureAt, todo, usedAgain } from "./copies";
import { Sheet, buildSheet } from "./model";
import { abilityModifiers, acParts, classLevels, defensesOf, passives, saveBonuses, skillBonuses, spellNumbers } from "./numbers";
import { type Changed, type OwnEffect, afterRest, countDown, countingOf, newEffectId, overAfter, ownFrom, putOn, rollGift, same, timePasses, turnsByItself } from "./ownEffects";
import {
  type DeathSaveCount,
  LocalState,
  type Over,
  concentrationDC,
  computeAttributeDamage,
  distributeHealth,
  emptyState,
  makeView,
  reconcileState,
  serverDamage,
  serverTotal,
  serverQuantity,
  serverUsesUsed,
} from "./state";

/** The effect a character has while it's at 0 hit points. */
export const AT_ZERO = "at0";
/** What keeps a barbarian on their feet then. */
const RAGES_ON = "Rage Beyond Death";
/** Whether this table does that by itself (a setting of the GM's, on the scene). */
let countsZero: () => boolean = () => true;
export function followTableRules(atZero: () => boolean) {
  countsZero = atZero;
}

/** How many changes made on tokens a sheet remembers (see editFromToken), and how many blows that ended something. */
const TOKEN_EDITS = 24;
const BLOWS = 5;

export type LiveStatus = "off" | "connecting" | "live" | "unavailable";

export interface StoreStatus {
  loading: boolean;
  /** Error loading the character at all. */
  error?: string;
  /** Error refreshing (we still have cached data). */
  refreshError?: string;
  live: LiveStatus;
  pendingWrites: number;
  syncError?: string;
  lastFetched?: number;
  /** GM view: the data is a copy the owner's browser sent, not from DiceCloud. */
  sharedFrom?: string;
}

export interface Vitals {
  hp?: number;
  /** With what's on the character counted in (Aid), and without. */
  maxHp?: number;
  ownMax?: number;
  tempHp?: number;
  /** When hit points last went down without it being hurt. */
  quiet?: number;
  /** What it concentrates on, and when that last changed. */
  conc?: string;
  concAt?: number;
  /** At 0 hit points: its death saves, made and failed. */
  ds?: [number, number];
  ac?: number;
  /** What the AC starts from, and whether that's armor (for Mage Armor). */
  acFrom?: number;
  armored?: boolean;
  init?: number;
  initAdv?: number;
  dex?: number;
  has?: string[];
  /** Effects the sheet keeps itself, for the turn order and the GM. */
  fx?: OwnEffect[];
  /** What the character resists by itself. */
  def?: Defenses;
  /** The six saving throws and ability modifiers, so the GM can roll for it. */
  saves?: number[];
  mods?: number[];
  /** Its skills (SKILL_NAMES), and passive Perception, Investigation and Insight. */
  skills?: number[];
  passive?: number[];
  /** Its spells' save DC and modifier, and its level, for spells the GM puts on others for it. */
  dc?: number;
  cast?: number;
  lvl?: number;
  /** Levels by class ("cleric"). */
  cls?: Record<string, number>;
}

/** An effect of the turn order on the character, as far as its hit points go. */
export interface FightGift {
  id: string;
  title: string;
  fx: Fx;
  /** Temporary hit points it gives, rolled. */
  temp?: number;
  /** The GM's browser gave them already: this player wasn't here. */
  done?: boolean;
}

/** What an effect gave as it started. */
export interface Gift {
  effect: string;
  /** Temporary hit points: rolled, and whether they were more than it had. */
  temp?: { total: number; text: string; kept: boolean };
  heals?: number;
}

type Listener = () => void;

const reasonOf = (err: unknown): string => (err as Error)?.message || String(err);

const ignoredKey = (characterId: string) => `ignored.${characterId}`;

/** Effects and conditions the player doesn't want counted for this character. */
export function ignoredFor(characterId: string): string[] {
  return readJSON<string[]>(ignoredKey(characterId), []);
}

export function setIgnored(characterId: string, on: On, ignored: boolean) {
  const key = situationKey(on);
  const list = ignoredFor(characterId).filter((k) => k !== key);
  if (ignored) list.push(key);
  writeJSON(ignoredKey(characterId), list.length ? list.slice(-20) : undefined);
}

/** The copy of a character another page saved may be this much older than it says: its data was on the way. */
const SNAPSHOT_MS = 30_000;
/** What's on the character is only worth remembering as "from before" while it's this fresh. */
const FRESH_MS = 60_000;
/** What one tab saves takes a moment to reach the others. */
const TABS_MS = 30;
/**
 * How long a change counts as saved after DiceCloud accepts it, while its
 * live update is on the way (live updates are batched for a quarter second).
 */
const SETTLE_MS = 1500;

/** What was used: a spell with its slot's level, an action. */
export interface Used {
  name: string;
  level?: number;
}

export class CharacterStore {
  /** The character as the sheet shows it: without DiceCloud's copies of effects that are over. */
  char?: CharacterData;
  /** ...and as DiceCloud has it. */
  private server?: CharacterData;
  /** It's at least as new as this. */
  private asOf = 0;
  /** What `char` was made of. */
  private shown?: { from: CharacterData; without: string };
  state: LocalState;
  status: StoreStatus = { loading: true, live: "off", pendingWrites: 0 };
  private settings: Settings;
  private account?: Account;
  private listeners = new Set<Listener>();
  /** Properties DiceCloud just saved, and when, until its live update brings them */
  private settling = new Map<string, number>();
  private version = 0;
  private cached?: { version: number; view: PropView; sheet?: Sheet; has?: string[] };
  private pending = new Map<string, number>();
  private stopLive?: () => void;
  private stopStorage?: () => void;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private copyTimer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  /** What the fight and the token have on the character, as whoever shows the sheet found it. */
  private outside: Situation = [];
  /** The fight on this scene. */
  private fight?: string;
  /** How to put back what ended with the last fight, if the GM takes its end back. */
  private overWith?: { fight: string; back: () => void };

  constructor(
    public readonly id: string,
    opts: { editable?: boolean; settings?: Settings; account?: Account } = {},
  ) {
    this.editable = opts.editable ?? true;
    this.settings = opts.settings ?? loadSettings();
    this.account = opts.account ?? loadAccount();
    this.state = { ...emptyState(), ...readJSON<Partial<LocalState>>(`state.${id}`, {}) };
    this.stopStorage = onStorageKey(`state.${id}`, () => {
      this.state = { ...emptyState(), ...readJSON<Partial<LocalState>>(`state.${id}`, {}) };
      this.show();
      this.bump();
      this.lookLater();
    });
  }

  /** Whether HP/resources can be tracked (false for sheets viewed from someone else's token). */
  readonly editable: boolean;

  // -------------------------------------------------------------------------
  // Subscription (React useSyncExternalStore)
  // -------------------------------------------------------------------------

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = () => this.version;

  private bump() {
    this.version += 1;
    this.listeners.forEach((l) => l());
  }

  private setStatus(patch: Partial<StoreStatus>) {
    this.status = { ...this.status, ...patch };
    this.bump();
  }

  get view(): PropView {
    if (!this.cached || this.cached.version !== this.version) {
      this.cached = { version: this.version, view: makeView(this.state) };
    }
    return this.cached.view;
  }

  get sheet(): Sheet | undefined {
    if (!this.char) return undefined;
    const view = this.view;
    if (!this.cached!.sheet) this.cached!.sheet = buildSheet(this.char, view);
    return this.cached!.sheet;
  }

  /** Effective version of a property (with tracked changes applied). */
  prop(id: string): DCProp | undefined {
    const p = this.char?.byId.get(id);
    return p ? this.view(p) : undefined;
  }

  /** Something else the sheet shows has changed: draw it again. */
  touch() {
    this.bump();
  }

  updateSettings(settings: Settings) {
    this.settings = settings;
    this.bump();
    this.tend();
  }

  updateAccount(account: Account | undefined) {
    this.account = account;
    this.bump();
    // What ended while nobody was logged in
    this.tend();
  }

  get canWrite(): boolean {
    if (!this.editable || !this.settings.writeBack || !this.account || !this.char) return false;
    const c = this.char.creature;
    return c.owner === this.account.userId || (c.writers ?? []).includes(this.account.userId);
  }

  get loggedIn(): boolean {
    return !!this.account;
  }

  /** Why changes made here can't go to DiceCloud, in words for the player; undefined if they can. */
  get writeBlockedReason(): string | undefined {
    if (this.canWrite) return undefined;
    if (!this.editable) return "This sheet can only be viewed here.";
    if (!this.account) return "Log in to DiceCloud in the settings (the gear at the top) to change this character from Owlbear.";
    if (!this.settings.writeBack) return "Turn on “Save changes back to DiceCloud” in the settings (the gear at the top) to change this character from Owlbear.";
    if (!this.char) return "The character is still loading.";
    return "Your DiceCloud account can't edit this character. Its owner can share it with you as an editor in DiceCloud.";
  }

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------

  async load(opts: { live?: boolean } = {}) {
    const snap = await loadSnapshot(this.id);
    if (snap && !this.char) {
      try {
        this.setData(snap.data, snap.fetchedAt, snap.fetchedAt - SNAPSHOT_MS);
      } catch (err) {
        console.warn("Cached character couldn't be read", err);
      }
    }
    await this.refresh();
    if (opts.live && !this.disposed) void this.startLive();
  }

  /** Use the copy another page of this browser saved, if it's newer than the one here. */
  async catchUp() {
    const mine = this.char ? (this.status.lastFetched ?? 0) : 0;
    if (this.char && readJSON<number>(`fetched.${this.id}`, 0) <= mine) return;
    const snap = await loadSnapshot(this.id);
    if (!snap || this.disposed || (this.char && snap.fetchedAt <= (this.status.lastFetched ?? 0))) return;
    try {
      this.setData(snap.data, snap.fetchedAt, snap.fetchedAt - SNAPSHOT_MS);
    } catch (err) {
      console.warn("Cached character couldn't be read", err);
    }
  }

  /** `asOf`: DiceCloud had it like this then, or later. */
  private setData(data: ApiCreatureResponse, fetchedAt: number, asOf = fetchedAt) {
    const before = this.server;
    this.server = normalizeCharacter(data, { creatureId: this.id, fetchedAt });
    this.asOf = asOf;
    // (Another page may have changed something since)
    this.fresh();
    this.show();
    const copies = this.lookAtCopies(before);
    this.reconcile();
    // This update carries what was just saved: what's still different is unsaved
    this.settling.clear();
    this.status = { ...this.status, loading: false, error: undefined, lastFetched: fetchedAt };
    // Healed in DiceCloud itself, or an effect was taken off there
    if (this.editable && (copies || this.wakeUp())) this.saveState();
    else {
      this.bump();
      this.tend();
    }
    this.keepTime(Date.now() - UNANSWERED_MS);
  }

  /**
   * GM view of a character DiceCloud won't show the GM: use the copy the
   * owner's browser sent. Later DiceCloud refreshes still win if they work.
   */
  setSharedData(data: ApiCreatureResponse, fetchedAt: number, ownerName: string) {
    if (this.disposed) return;
    this.status = { ...this.status, error: undefined, refreshError: undefined, sharedFrom: ownerName };
    this.setData(data, fetchedAt);
    void saveSnapshot(this.id, data, fetchedAt);
  }

  /** Fetch fresh data over REST. */
  async refresh() {
    try {
      const asked = Date.now();
      const data = await fetchCreature(this.id, { token: this.account?.token, url: this.settings.dicecloudUrl });
      if (this.disposed) return;
      const now = Date.now();
      this.setData(data, now, asked);
      void saveSnapshot(this.id, data, now);
      this.setStatus({ refreshError: undefined, sharedFrom: undefined });
    } catch (err) {
      const message = err instanceof DiceCloudError ? err.message : (err as Error)?.message || String(err);
      if (this.char) this.setStatus({ loading: false, refreshError: message });
      else this.setStatus({ loading: false, error: message });
    }
  }

  private scheduleRefresh(delay = 1500) {
    if (this.status.live === "live") return;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh();
    }, delay);
  }

  async startLive() {
    if (this.stopLive || this.disposed) return;
    this.setStatus({ live: "connecting" });
    try {
      const live = getLive(this.settings.dicecloudUrl);
      this.stopLive = await live.watch(
        this.id,
        (data) => {
          if (this.disposed) return;
          const now = Date.now();
          this.setData(data, now);
          void saveSnapshot(this.id, data, now);
          if (this.status.live !== "live") this.setStatus({ live: "live" });
        },
        { token: this.account?.token },
      );
      if (this.status.live === "connecting") this.setStatus({ live: "live" });
    } catch (err) {
      console.warn("DiceCloud live updates unavailable", err);
      this.stopLive = undefined;
      this.setStatus({ live: "unavailable" });
    }
  }

  stopLiveUpdates() {
    this.stopLive?.();
    this.stopLive = undefined;
    this.setStatus({ live: "off" });
  }

  dispose() {
    this.disposed = true;
    this.stopLive?.();
    this.stopStorage?.();
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    if (this.copyTimer) clearTimeout(this.copyTimer);
    this.listeners.clear();
  }

  // -------------------------------------------------------------------------
  // Local state
  // -------------------------------------------------------------------------

  /**
   * The sheet and the background page each have a store for the character. A
   * change starts from what's saved: the other's may be a moment old, and
   * its message about it still on the way.
   */
  private fresh() {
    if (!this.editable) return;
    const stored = readJSON<Partial<LocalState>>(`state.${this.id}`, {});
    if (stored.updatedAt === undefined || stored.updatedAt === this.state.updatedAt) return;
    this.state = { ...emptyState(), ...stored };
    this.cached = undefined;
    this.show();
  }

  private saveState() {
    this.wakeUp();
    // Whatever has just changed: DiceCloud's copies end with their effects, and come back with them
    this.matchCopies();
    this.cached = undefined;
    this.state = { ...this.state, updatedAt: Math.max(Date.now(), (this.state.updatedAt || 0) + 1) };
    if (this.editable) writeJSON(`state.${this.id}`, this.state);
    this.bump();
    this.tend();
  }

  /** Drop overrides DiceCloud has caught up with. Returns whether any went. */
  private reconcile(): boolean {
    if (!this.char) return false;
    const reconciled = reconcileState(this.state, this.char);
    // Keep overrides that still have writes in flight
    for (const [id, count] of this.pending) {
      if (count <= 0) continue;
      if (this.state.attrDamage[id]) reconciled.attrDamage[id] = this.state.attrDamage[id];
      if (this.state.attrTotal?.[id]) reconciled.attrTotal = { ...(reconciled.attrTotal ?? {}), [id]: this.state.attrTotal[id] };
      if (this.state.usesUsed[id]) reconciled.usesUsed[id] = this.state.usesUsed[id];
      if (this.state.itemQty[id]) reconciled.itemQty[id] = this.state.itemQty[id];
    }
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
    const changed =
      !same(reconciled.attrDamage, this.state.attrDamage) ||
      !same(reconciled.attrTotal, this.state.attrTotal) ||
      !same(reconciled.usesUsed, this.state.usesUsed) ||
      !same(reconciled.itemQty, this.state.itemQty);
    if (changed) {
      this.state = reconciled;
      this.cached = undefined;
      // A GM's read-only copy holds the owner's state: it isn't this browser's to keep
      if (this.editable) writeJSON(`state.${this.id}`, this.state);
    }
    return changed;
  }

  private setAttrDamage(prop: DCProp, damage: number) {
    const existing = this.state.attrDamage[prop._id];
    const base = existing?.base ?? serverDamage(this.char!.byId.get(prop._id) ?? prop);
    this.state = { ...this.state, attrDamage: { ...this.state.attrDamage, [prop._id]: { value: damage, base } } };
    this.cached = undefined;
  }

  private setAttrTotal(prop: DCProp, total: number) {
    const existing = this.state.attrTotal?.[prop._id];
    const base = existing?.base ?? serverTotal(this.char!.byId.get(prop._id) ?? prop);
    this.state = { ...this.state, attrTotal: { ...(this.state.attrTotal ?? {}), [prop._id]: { value: total, base } } };
    this.cached = undefined;
  }

  /** The base value that makes an attribute's total come to `total`, given its effects. */
  private baseValueFor(prop: DCProp, total: number): number {
    const server = this.char?.byId.get(prop._id) ?? prop;
    const fromEffects = (Number(server.total) || 0) - (Number(server.baseValue?.value) || 0);
    return Math.max(0, total - fromEffects);
  }

  /**
   * Set temporary hit points. Sheets often keep temp HP as an attribute with
   * nothing in it (total 0), which DiceCloud can't raise with a plain "set";
   * like DiceCloud's own form, raise its base value to the new amount.
   */
  setTempHitPoints(value: number, save = true) {
    if (save) this.fresh();
    const temp = this.sheet?.tempHp;
    if (!temp || !this.char || !this.editable) return;
    const prop = this.prop(temp._id);
    if (!prop) return;
    value = Math.max(0, Math.round(value));
    const total = Number(prop.total) || 0;
    if (value <= total || prop.ignoreUpperLimit) {
      this.changeAttribute(prop._id, "set", value, "Temporary hit points", save);
      return;
    }
    this.setAttrTotal(prop, value);
    this.setAttrDamage(prop, 0);
    const base = this.baseValueFor(prop, value);
    this.write([prop._id], "Temporary hit points", () => this.writeTotal(prop._id, base, value));
    if (save) this.saveState();
  }

  private setUsesUsed(prop: DCProp, usesUsed: number) {
    const existing = this.state.usesUsed[prop._id];
    const base = existing?.base ?? serverUsesUsed(this.char!.byId.get(prop._id) ?? prop);
    this.state = { ...this.state, usesUsed: { ...this.state.usesUsed, [prop._id]: { value: usesUsed, base } } };
    this.cached = undefined;
  }

  private setItemQty(prop: DCProp, quantity: number) {
    const existing = this.state.itemQty[prop._id];
    const base = existing?.base ?? serverQuantity(this.char!.byId.get(prop._id) ?? prop);
    this.state = { ...this.state, itemQty: { ...this.state.itemQty, [prop._id]: { value: quantity, base } } };
    this.cached = undefined;
  }

  // -------------------------------------------------------------------------
  // Writing back to DiceCloud
  // -------------------------------------------------------------------------

  private write(propIds: string[], label: string, fn: () => Promise<void>) {
    if (!this.canWrite) return;
    this.beginWrite(propIds);
    fn()
      .then(() => {
        if (this.status.syncError) this.setStatus({ syncError: undefined });
      })
      .catch((err) => {
        console.warn(`DiceCloud write failed (${label})`, err);
        this.setStatus({
          syncError: `Couldn't save ${label} to DiceCloud (${(err as Error)?.message || err}). The change is kept in Owlbear.`,
        });
      })
      .finally(() => this.endWrite(propIds));
  }

  /**
   * A change the caller waits for, such as adding something: the result (the
   * new property's id) goes back to where it was asked for, and so does a
   * failure. Nothing is kept in Owlbear if it fails, so there's no banner.
   */
  private async writeAwait<T>(propIds: string[], label: string, fn: () => Promise<T>): Promise<T> {
    if (!this.canWrite) throw new Error(this.writeBlockedReason);
    this.beginWrite(propIds);
    try {
      return await fn();
    } catch (err) {
      console.warn(`DiceCloud write failed (${label})`, err);
      throw new Error(`Couldn't save ${label} to DiceCloud: ${(err as Error)?.message || err}`);
    } finally {
      this.endWrite(propIds);
    }
  }

  private beginWrite(propIds: string[]) {
    for (const id of propIds) this.pending.set(id, (this.pending.get(id) ?? 0) + 1);
    this.setStatus({ pendingWrites: this.status.pendingWrites + 1 });
  }

  private endWrite(propIds: string[]) {
    for (const id of propIds) {
      const n = (this.pending.get(id) ?? 1) - 1;
      if (n <= 0) this.pending.delete(id);
      else this.pending.set(id, n);
    }
    // Live updates may already have brought DiceCloud's new values while
    // the write was in flight: drop the overrides they make redundant
    if (!this.disposed) this.reconcile();
    // Or the update is still on its way: don't call the change unsaved meanwhile
    if (this.status.live === "live" && !this.disposed) {
      const now = Date.now();
      for (const id of propIds) this.settling.set(id, now);
      setTimeout(() => {
        if (!this.disposed) this.bump();
      }, SETTLE_MS + 50);
    }
    this.setStatus({ pendingWrites: Math.max(0, this.status.pendingWrites - 1) });
    this.scheduleRefresh();
  }

  // -------------------------------------------------------------------------
  // Adding, editing and removing properties, as DiceCloud's own sheet does
  // -------------------------------------------------------------------------

  /** Where a new property goes: inside a property (a spell list, a container), or on the character. */
  private parentRef(parentId?: string): DocRef {
    return parentId ? { id: parentId, collection: "creatureProperties" } : { id: this.id, collection: "creatures" };
  }

  /**
   * An order that puts a new property last inside its parent, as DiceCloud's
   * add button does (it renumbers everything afterwards).
   */
  private orderAtEnd(parentId?: string): number | undefined {
    const char = this.char;
    if (!char) return undefined;
    const inside = parentId ? descendants(char, parentId) : char.props;
    const orders = inside.map((p) => Number(p.order)).filter((n) => Number.isFinite(n));
    if (orders.length) return Math.max(...orders) + 0.5;
    const parent = parentId ? char.byId.get(parentId) : undefined;
    return (Number(parent?.order) || 0) + 0.5;
  }

  /**
   * Search the libraries the logged-in player can use, as DiceCloud's add
   * dialog does. The caller stops the search when it's done with it.
   */
  searchLibrary(): Promise<LibrarySearch> {
    if (!this.account) return Promise.reject(new Error("Log in to DiceCloud in the settings to search its libraries."));
    return this.live().searchLibrary(this.id, this.token);
  }

  /** Copy something from a library into the character (inside `parentId`, or on the character). Returns its id. */
  addFromLibrary(nodeId: string, name: string, parentId?: string): Promise<string> {
    return this.writeAwait([], name, () =>
      this.writer().insertFromLibrary(nodeId, this.parentRef(parentId), this.orderAtEnd(parentId), this.token),
    );
  }

  /** Add a property made here (a note, a custom item). Returns its id. */
  addProperty(property: Record<string, unknown>, parentId?: string): Promise<string> {
    const doc = { tags: [], ...property, order: this.orderAtEnd(parentId) ?? 0 };
    const label = typeof property.name === "string" && property.name ? property.name : String(property.type ?? "it");
    return this.writeAwait([], label, () => this.writer().insertProperty(doc, this.parentRef(parentId), this.token));
  }

  /**
   * Change some of a property's fields, by path ("name", "summary.text").
   * Empty text clears the field, as DiceCloud does.
   */
  async updateFields(prop: DCProp, fields: Record<string, string | number | boolean | null>) {
    for (const [path, value] of Object.entries(fields)) {
      await this.writeAwait([prop._id], propTitle(prop), () =>
        this.writer().updateProperty(prop._id, path.split("."), value === "" ? null : value, this.token),
      );
    }
  }

  /** Change one of the character's own details (alignment, gender). */
  setCreatureField(field: "alignment" | "gender", value: string): Promise<void> {
    const trimmed = value.trim();
    return this.writeAwait([], field, () => this.writer().updateCreature(this.id, [field], trimmed || null, this.token));
  }

  /** Remove a property (DiceCloud keeps it, so it can be restored). */
  removeProp(prop: DCProp): Promise<void> {
    return this.writeAwait([prop._id], propTitle(prop), () => this.writer().removeProperty(prop._id, this.token));
  }

  /** Bring back a property removed with removeProp. */
  restoreProp(propId: string, title: string): Promise<void> {
    return this.writeAwait([propId], title, () => this.writer().restoreProperty(propId, this.token));
  }

  /** Raise an attribute's base value, then set what's left of it (both are sent at once, in order). */
  private async writeTotal(propId: string, base: number, value: number) {
    const writer = this.writer();
    await Promise.all([writer.setBaseValue(propId, base, this.token), writer.damageAttribute(propId, "set", value, this.token)]);
  }

  private get token() {
    return this.account?.token ?? "";
  }

  private live() {
    return getLive(this.settings.dicecloudUrl);
  }

  /**
   * The connection changes are saved over: the background page's, which is
   * there as long as the room is. Saving takes a moment (DiceCloud allows a
   * few changes a second), and the sheet may be closed before it's done.
   */
  private writer() {
    const url = this.settings.dicecloudUrl;
    return background()?.writer(url) ?? getLive(url);
  }

  // -------------------------------------------------------------------------
  // Changes
  // -------------------------------------------------------------------------

  /**
   * Apply the state changes produced by rolling an action or check. Returns
   * the names of things only DiceCloud can apply (buffs, buff removers) when
   * we can't write to DiceCloud, so the sheet can say so. `used`: what the
   * player used, where it was that.
   */
  apply(changes: StateChange[], used?: Used): string[] {
    const needsDiceCloud: string[] = [];
    if (!this.char || !this.editable || !changes.length) return needsDiceCloud;
    this.fresh();
    for (const change of changes) {
      switch (change.kind) {
        case "attribute":
          this.changeAttribute(change.propId, change.operation, change.value, change.title, false);
          break;
        case "uses": {
          const prop = this.prop(change.propId);
          if (prop) this.setUses(prop, (Number(prop.usesUsed) || 0) + change.delta, false);
          break;
        }
        case "itemQuantity": {
          const prop = this.prop(change.propId);
          if (prop) this.adjustQuantity(prop, change.delta, false);
          break;
        }
        case "health":
          this.changeHealth(change.amount, false);
          break;
        case "applyProp": {
          const prop = this.char.byId.get(change.propId);
          if (!prop) break;
          let note: Copy | undefined;
          if (prop.type === "buff") {
            // Last line against a second copy: two quick clicks both got here
            if (activeCopies(this.char, prop).length || this.isApplying(prop._id)) break;
            note = this.noteCopy(prop, used);
          } else if (prop.type === "buffRemover" && prop.targetParentBuff) {
            // A button that takes off the buff it came with: a copy goes with its effect, like every other
            const buff = ancestors(this.char, prop).find((p) => p.type === "buff");
            const copy = this.copies.find((c) => c.id === buff?._id && !c.off);
            if (copy) {
              this.copyIsOff(copy, true);
              break;
            }
          }
          if (!this.canWrite) {
            needsDiceCloud.push(change.title);
            break;
          }
          this.write([prop._id], change.title, () =>
            this.writer()
              .doAction(this.id, prop._id, this.token)
              .catch((err: unknown) => {
                if (note) this.changeCopy(note, (c) => failed(c, reasonOf(err)));
                throw err;
              }),
          );
          break;
        }
        case "alreadyOn": {
          const prop = this.char.byId.get(change.propId);
          if (prop) this.claimCopy(prop, used);
          break;
        }
        case "event":
          this.rest(change.eventName, false);
          break;
        case "concentration": {
          this.concentrateOn(change.name, change.propId);
          // The same spell cast again starts over
          const again = this.effects.filter((e) => e.conc && !e.by && sameEffect(heldBy(e.name), change.name));
          if (again.length) this.settle({ list: this.effects.filter((e) => !again.includes(e)), ended: again }, false);
          this.setConcentration(change.name, change.propId);
          break;
        }
      }
    }
    this.saveState();
    return needsDiceCloud;
  }

  /** Damage (positive), restore (negative) or set an attribute. */
  changeAttribute(propId: string, operation: "increment" | "set", value: number, title?: string, save = true) {
    if (!this.char || !this.editable) return;
    if (save) this.fresh();
    const prop = this.prop(propId);
    if (!prop) return;
    const result = computeAttributeDamage(prop, operation, value);
    if (!result) return;
    if (operation === "increment" && result.applied === 0) return;
    this.setAttrDamage(prop, result.damage);
    if (operation === "increment") {
      this.write([propId], title || propTitle(prop), () =>
        this.writer().damageAttribute(propId, "increment", result.applied, this.token),
      );
    } else {
      this.write([propId], title || propTitle(prop), () => this.writer().damageAttribute(propId, "set", result.value, this.token));
    }
    if (save) this.saveState();
  }

  /** Damage (positive) or heal (negative) through the health bars, temp HP first. */
  changeHealth(amount: number, save = true) {
    if (!this.char || !this.editable || !amount) return;
    if (save) this.fresh();
    this.capHp();
    const had = this.poolNow();
    const total = amount;
    amount = this.throughExtra(amount);
    const parts = amount ? distributeHealth(this.char, this.view, amount) : [];
    for (const part of parts) {
      this.changeAttribute(part.propId, "increment", part.increment, amount > 0 ? "Damage" : "Healing", false);
      // later parts must see this part's result
      this.cached = undefined;
    }
    if (total < 0) this.standAgain();
    if (total > 0) this.tookDamage(total, had);
    if (save) this.saveState();
  }

  // -------------------------------------------------------------------------
  // Hit points with what's on the character
  // -------------------------------------------------------------------------

  /**
   * Hit points with Aid's 5 more or Harm's fewer counted in. The sheet's own
   * maximum stays as it is in DiceCloud: what's above it is kept here, and is
   * the first to go.
   */
  hitPoints(): { value: number; max: number; ownMax: number; extra: number; because: string[] } | undefined {
    const hp = this.sheet?.hp;
    if (!hp) return undefined;
    const ownMax = Number(hp.total) || 0;
    const { value: max, because } = maxHpWith(this.counted(), ownMax);
    const extra = Math.max(0, Math.min(this.state.extraHp ?? 0, max - ownMax));
    return { value: Math.min(Number(hp.value) || 0, max) + extra, max, ownMax, extra, because };
  }

  /** What's above a lowered maximum is lost (Harm, exhaustion), and what was above it once Aid ends. That isn't being hurt. */
  private capHp(): boolean {
    const now = this.hitPoints();
    const hp = this.sheet?.hp;
    if (!now || !hp) return false;
    const room = Math.max(0, now.max - now.ownMax);
    const spare = (this.state.extraHp ?? 0) > room;
    const over = (Number(hp.value) || 0) > now.max;
    if (spare) this.setExtraHp(room);
    if (over) this.changeAttribute(hp._id, "set", now.max, "Hit points", false);
    if (spare || over) this.lostQuietly();
    return spare || over;
  }

  /** Hit points went down, and nobody was hurt. */
  private lostQuietly() {
    this.state = { ...this.state, quiet: Math.max(Date.now(), (this.state.quiet ?? 0) + 1) };
  }

  private setExtraHp(extra: number) {
    this.state = { ...this.state, extraHp: extra > 0 ? extra : undefined };
    this.cached = undefined;
  }

  /**
   * Of damage (positive) or healing (negative), the part for the sheet's own
   * health bars; the rest comes from, or goes to, what's above its maximum.
   */
  private throughExtra(amount: number): number {
    const now = this.hitPoints();
    if (!now) return amount;
    if (amount > 0) {
      if (!now.extra) return amount;
      const temp = Number(this.sheet?.tempHp?.value) || 0;
      const fromExtra = Math.min(now.extra, Math.max(0, amount - temp));
      this.setExtraHp(now.extra - fromExtra);
      return amount - fromExtra;
    }
    const heal = Math.min(-amount, Math.max(0, now.max - now.value));
    const own = Math.max(0, Math.min(now.ownMax, now.max) - (now.value - now.extra));
    const toOwn = Math.min(heal, own);
    if (heal > toOwn) this.setExtraHp(now.extra + heal - toOwn);
    return toOwn ? -toOwn : 0;
  }

  // -------------------------------------------------------------------------
  // DiceCloud's copies of what was used here (the rules are in copies.ts)
  // -------------------------------------------------------------------------

  get copies(): readonly Copy[] {
    return this.state.copies ?? [];
  }

  /** The character without the copies whose effect is over, even while DiceCloud still has them. */
  private show() {
    const { server } = this;
    if (!server) return;
    const over = this.copies.flatMap((c) => ((c.off || c.gone) && c.id && server.byId.has(c.id) ? [c.id] : []));
    if (this.char && this.shown?.from === server && this.shown.without === over.join()) return;
    this.char = without(server, over);
    this.shown = { from: server, without: over.join() };
    this.cached = undefined;
  }

  /** Doesn't save them. */
  private setCopies(copies: readonly Copy[]) {
    const next = stillNeeded(copies, Date.now(), this.asOf);
    if (JSON.stringify(next) === JSON.stringify(this.copies)) return;
    this.state = { ...this.state, copies: next.length ? next : undefined };
    this.show();
  }

  private noteChange(copy: Copy, change: (c: Copy) => Copy) {
    this.setCopies(this.copies.map((c) => (sameNote(c, copy) ? change(c) : c)));
  }

  /** ...and saves them, as after an answer from DiceCloud. */
  private changeCopy(copy: Copy, change: (c: Copy) => Copy) {
    this.fresh();
    const before = this.state;
    this.noteChange(copy, change);
    if (this.state !== before) this.saveState();
    else this.tend();
  }

  /** Copies whose effect isn't on any more are over, and those whose effect is on again aren't. `look`: what the fight has, for whoever has looked at it. */
  private matchCopies(look: Omit<NowOn, "own" | "conc"> = {}) {
    const { server } = this;
    if (!this.editable || !server || !this.copies.length) return;
    this.setCopies(judge(this.copies, { own: this.effects, conc: this.state.concentration?.name, ...look }, (c) => helpsCaster(server, c)));
  }

  /** What DiceCloud's data says about its copies: one has come, or somebody took it off there. Returns whether that changes anything. */
  private lookAtCopies(before: CharacterData | undefined): boolean {
    const { server } = this;
    if (!this.editable || !server) return false;
    if (!this.state.old && Date.now() - this.asOf < FRESH_MS) {
      this.state = { ...this.state, old: server.props.filter((p) => p.type === "buff" && onCharacter(server, p)).map((p) => p._id) };
      // (That's no news about the character: it doesn't count as changed)
      writeJSON(`state.${this.id}`, this.state);
    }
    const was = this.state;
    const known = this.copies.filter((c) => c.gone);
    this.setCopies(compare(this.copies, server, this.asOf, before));
    for (const c of this.copies) if (c.gone && !known.some((x) => sameNote(x, c))) this.copyIsOff(c);
    this.matchCopies();
    return this.state !== was;
  }

  /** Remember a buff DiceCloud is asked for, or one that's `there` already. Undefined: it can't be asked now. */
  private noteCopy(buff: DCProp, used?: Used, there?: DCProp): Copy | undefined {
    // What a buff's own buttons put on belongs to it
    const outer = ancestors(this.char!, buff).flatMap((a) => this.copies.find((c) => c.id === a._id) ?? [])[0];
    const from = outer ? (outer.from ?? outer.name) : used && (entryFor(used.name)?.def.name ?? used.name);
    const now = Date.now();
    const at = Math.max(now, ...this.copies.map((c) => c.at + 1));
    const copy: Copy = { of: buff._id, name: propTitle(buff), from, level: outer?.level ?? used?.level, at, ...(there ? { id: there._id, since: this.asOf, was: true } : { asked: now }) };
    const copies = usedAgain(this.copies, copy);
    this.setCopies(this.canWrite ? copies : copies.filter((c) => c !== copy));
    if (!this.canWrite || there) return undefined;
    // If DiceCloud never sends it, the button comes back after the wait
    setTimeout(() => {
      if (!this.disposed) this.bump();
    }, COMING_MS + 50);
    return copy;
  }

  /**
   * Something was used whose buff is on in DiceCloud already, and nobody here
   * knows from what: a Shield that was left over. If this one is on the
   * character as well, they're one from now on, and end together.
   */
  private claimCopy(buff: DCProp, used?: Used) {
    const there = activeCopies(this.char!, buff);
    if (there.length && !there.some((p) => this.copies.some((c) => c.id === p._id))) this.noteCopy(buff, used, there[0]);
  }

  /**
   * Whether an effect was just sent to DiceCloud to apply and its copy hasn't
   * arrived yet. Counts as active, so a quick second click can't add another.
   */
  isApplying = (templateId: string): boolean => {
    const now = Date.now();
    return this.copies.some((c) => c.of === templateId && isComing(c, now));
  };

  /**
   * A copy was taken off by itself: in DiceCloud, or by a button that came
   * with it (`used`: it did what it was for). Its effect here ends too. In a
   * fight only the GM's browser can do that: see obr/myCharacters.ts.
   */
  private copyIsOff(copy: Copy, used = false) {
    const over = this.effects.filter((e) => !e.by && isFor(copy, e));
    const { concentration, concentrationChecks } = this.state;
    const holding = used && over.some((e) => leavesMore(e.name));
    if (over.length) this.settle({ list: this.effects.filter((e) => !over.includes(e)), ended: over });
    if (holding) this.state = { ...this.state, concentration, concentrationChecks };
    else if (this.state.concentration && isFor(copy, this.state.concentration)) this.dropConcentration();
    const fighting = !!copy.seen && copy.seen !== SHEET;
    this.noteChange(copy, (c) => (fighting ? { ...c, gone: true } : { ...ended(c, Date.now()), past: true }));
  }

  /** Copies that were taken off by themselves while this fight still has their effect. Whoever gets them has the GM's browser end it. */
  copiesToEnd(fight: string | undefined): Copy[] {
    this.fresh();
    const now = Date.now();
    const list = this.copies.filter((c) => isToEnd(c, fight, now));
    if (!list.length) return [];
    this.setCopies(this.copies.map((c) => (list.includes(c) ? { ...c, asked: now } : c)));
    this.saveState();
    return list;
  }

  /**
   * Nobody says who something that was used is on, and nobody will be asked
   * any more. DiceCloud has it on the character, so its time is kept here.
   * `until`: only what was used by then.
   */
  keepTime(until = Infinity) {
    if (!this.editable || !this.server) return;
    const waiting = (c: Copy) => isWaiting(c) && c.at <= until;
    if (!this.copies.some(waiting)) return;
    this.fresh();
    // (So a buff that was on before is this one's as well)
    if (this.copies.some((c) => c.was && waiting(c))) {
      this.setCopies(this.copies.map((c) => (c.was && waiting(c) ? { ...c, was: undefined } : c)));
      this.saveState();
    }
    for (const c of this.copies.filter(waiting)) {
      const lasts = lastsFor(this.server, c);
      if (!lasts) continue;
      const { added } = this.addEffects([ownFrom({ ...lasts, conc: false })]);
      this.changeCopy(c, (x) => ({ ...x, kept: added[0]?.id }));
    }
  }

  /** Something of its own was put on somebody (`self`: on the character too). On others only, DiceCloud's copy has no business here. */
  putOnSomebody(effect: Named, self: boolean) {
    if (!this.editable) return;
    this.fresh();
    const copy = [...this.copies].reverse().find((c) => {
      const here = this.effects.some((e) => !e.by && !e.mine && e.id !== c.kept && isFor(c, e));
      return !c.off && !c.hand && (!c.seen || c.seen === SHEET) && !here && isFor(c, effect);
    });
    if (!copy) return;
    // Its time isn't only kept for want of a better answer now
    if (copy.kept) this.state = { ...this.state, effects: this.effects.filter((e) => e.id !== copy.kept) };
    this.changeCopy(copy, (c) => ({ ...c, kept: undefined, seen: c.kept ? undefined : c.seen, others: self ? undefined : true }));
  }

  /** So long has gone by that they're over: copies nobody said who they're on, and those last seen in a fight on another scene. */
  private ageCopies(rounds: number) {
    const { server } = this;
    if (!server) return;
    const now = Date.now();
    this.setCopies(
      this.copies.map((c) => {
        const elsewhere = !!c.seen && c.seen !== SHEET && c.seen !== this.fight;
        if (c.off || c.hand || (c.seen && !elsewhere)) return c;
        const lasts = lastsFor(server, c);
        return lasts && lasts.rounds <= rounds ? ended(c, now) : c;
      }),
    );
  }

  /**
   * Have DiceCloud take off what's over, and bring back what's on again. The
   * sheet may be open in several tabs, and the background page has it too:
   * whoever comes first says so in the saved state, and does it.
   */
  private tend() {
    if (this.disposed || !this.canWrite) return;
    if (!this.copies.some((c) => isDue(c, Date.now()))) return this.lookLater();
    const take = (): Copy[] => {
      if (this.disposed) return [];
      this.fresh();
      const now = Date.now();
      const due = this.copies.filter((c) => isDue(c, now));
      if (!due.length) {
        // Another tab is at it: should that one be closed over it, it's done here
        this.lookLater();
        return [];
      }
      this.state = { ...this.state, copies: this.copies.map((c) => (due.includes(c) ? { ...c, asked: now } : c)) };
      this.saveState();
      return due;
    };
    const locks = (globalThis.navigator as Navigator & { locks?: LockManager } | undefined)?.locks;
    if (!locks?.request) return void take().forEach((c) => void this.carryOut(c));
    void alone(`${this.id}/copies`, async () => {
      const due = take();
      if (due.length) await new Promise((r) => setTimeout(r, TABS_MS));
      return due;
    }).then((due) => due.forEach((c) => void this.carryOut(c)));
  }

  private async carryOut(copy: Copy) {
    const what = todo(copy);
    if (!what) return;
    this.beginWrite([]);
    try {
      if (what === "off") await this.writer().removeProperty(copy.id!, this.token);
      else if (what === "back") await this.writer().restoreProperty(copy.id!, this.token);
      else {
        // It may have come after all, and only the answer didn't
        await this.refresh();
        const now = this.copies.find((c) => sameNote(c, copy));
        if (now && !now.id && !now.off) await this.writer().doAction(this.id, copy.of, this.token);
      }
      this.changeCopy(copy, (c) => done(c, what, Date.now()));
    } catch (err) {
      console.warn(`DiceCloud write failed (${copy.name}: ${what})`, err);
      const why = reasonOf(err);
      // DiceCloud has thrown it away for good: then it's put on afresh
      if (what === "back" && /could not restore/i.test(why)) this.changeCopy(copy, (c) => ({ ...c, id: undefined, since: undefined, out: undefined, asked: 0 }));
      else this.changeCopy(copy, (c) => failed(c, why));
    } finally {
      this.endWrite([]);
    }
  }

  /** Look again in a while: the page that took something on may have been closed since, or a copy hasn't come. */
  private lookLater() {
    if (this.copyTimer) clearTimeout(this.copyTimer);
    this.copyTimer = undefined;
    const { server } = this;
    if (this.disposed || !this.canWrite || !server) return;
    const wait = nextLook(this.copies, Date.now(), this.status.live === "live", server);
    if (wait === undefined) return;
    this.copyTimer = setTimeout(() => {
      this.copyTimer = undefined;
      const now = Date.now();
      const missing = this.status.live !== "live" && this.copies.some((c) => isMissing(c, now));
      if (missing || this.copies.some((c) => isLost(c, this.server!) && sureAt(c) < now)) void this.refresh();
      this.keepTime(now - UNANSWERED_MS);
      this.tend();
    }, wait);
  }

  /** The copies of a buff that are one too many: not the one its effect here belongs to. */
  extraCopies(buff: DCProp): DCProp[] {
    if (!this.char) return [];
    const all = activeCopies(this.char, buff);
    const one = all.find((p) => this.copies.some((c) => c.id === p._id)) ?? all[0];
    return all.filter((p) => p !== one);
  }

  /**
   * End buffs that are on the character in DiceCloud, and what the sheet has
   * of them. Returns how to bring them back.
   */
  endEffect(buffs: readonly DCProp[]): (() => void) | undefined {
    if (!this.canWrite || !buffs.length) return undefined;
    const undo: ((() => void) | undefined)[] = [];
    const ids = buffs.map((b) => b._id);
    this.fresh();
    for (const c of this.copies) {
      if (!c.id || !ids.includes(c.id) || c.off) continue;
      const effects = this.effects.filter((e) => !e.by && isFor(c, e)).map((e) => e.id);
      if (effects.length) undo.push(this.removeEffects(effects));
      if (this.state.concentration && isFor(c, this.state.concentration)) undo.push(this.stopConcentrating());
    }
    // Those that aren't from here, or that nothing here belongs to
    const now = Date.now();
    const byHand = ids.filter((id) => !this.copies.some((c) => c.id === id && c.off));
    if (byHand.length) {
      const others = this.copies.filter((c) => !c.id || !byHand.includes(c.id));
      const were = this.copies.filter((c) => !others.includes(c));
      this.state = {
        ...this.state,
        copies: [...others, ...byHand.map((id): Copy => ({ ...(were.find((c) => c.id === id) ?? { of: id, name: propTitle(buffs.find((b) => b._id === id)!), at: now, id, since: this.asOf }), off: now, hand: true }))],
      };
      this.show();
      this.saveState();
      undo.push(() => {
        this.fresh();
        // (One that was from here is again what it was)
        this.setCopies(this.copies.map((c) => (c.hand && c.id && byHand.includes(c.id) ? { ...c, off: undefined, asked: undefined, why: undefined, hand: were.some((x) => x.id === c.id) ? undefined : true } : c)));
        this.saveState();
      });
    }
    return () => undo.reverse().forEach((back) => back?.());
  }

  /** Buffs that must be left over from before copies ended with their effects, for asking whether to take them off. */
  leftovers(): DCProp[] {
    const { char } = this;
    const { old, concentration } = this.state;
    if (!char || !old?.length || !this.canWrite) return [];
    const on: Named[] = [...this.effects, ...(concentration ? [concentration] : [])];
    return char.props.filter(
      (p) => p.type === "buff" && old.includes(p._id) && !p.inactive && onCharacter(char, p) && !this.copies.some((c) => c.id === p._id) && isLeftOver(char, p) && !on.some((e) => isFor({ name: propTitle(p) }, e)),
    );
  }

  /** The player keeps them: they aren't asked about again. */
  keepLeftovers() {
    this.fresh();
    this.state = { ...this.state, old: [] };
    this.saveState();
  }

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  get effects(): readonly OwnEffect[] {
    return this.state.effects ?? [];
  }

  /**
   * What the fight and the token have on it now (only for hit points: the
   * sheet's numbers and rolls are told by whoever makes them). `fight`: the
   * one on this scene.
   */
  setOutside(on: Situation, fight?: string) {
    this.fight = fight;
    if (JSON.stringify(on) === JSON.stringify(this.outside)) return;
    this.outside = on;
    this.bump();
  }

  /** Everything that counts for the character: its own effects that aren't in DiceCloud's numbers or switched off, and what's outside. */
  counted(): On[] {
    return [...countingOf(this.effects, [...this.ownEffects(), ...ignoredFor(this.id)]), ...this.outside];
  }

  /** Whether a DiceCloud buff changes numbers when it's applied, rather than only saying something. */
  countsAsEffect(propId: string): boolean {
    const prop = this.char?.byId.get(propId);
    return !!prop && changesTheSheet(this.char!, prop);
  }

  /**
   * Put effects on the character. One that needs its concentration takes the
   * place of what it was concentrating on. Temporary hit points and what
   * raises the maximum come with them.
   */
  addEffects(effects: Omit<OwnEffect, "id" | "at">[] | OwnEffect[]): { added: OwnEffect[]; gifts: Gift[] } {
    if (!this.editable || !effects.length) return { added: [], gifts: [] };
    this.fresh();
    const added: OwnEffect[] = [];
    const gifts: Gift[] = [];
    const now = Date.now();
    for (const e of effects) {
      let effect: OwnEffect = { ...e, id: ("id" in e && e.id) || newEffectId(), at: ("at" in e && e.at) || now };
      if (effect.conc && !effect.by) this.concentrateOn(heldBy(effect.name));
      this.state = { ...this.state, effects: putOn(this.effects, effect) };
      this.cached = undefined;
      const { gift, temp } = this.takeGift(effect);
      if (gift) gifts.push(gift);
      if (temp) {
        effect = { ...effect, temp };
        this.state = { ...this.state, effects: this.effects.map((x) => (x.id === effect.id ? effect : x)) };
      }
      added.push(effect);
    }
    this.capHp();
    this.loseFocus();
    this.saveState();
    return { added, gifts };
  }

  /** What an effect gives as it starts: temporary hit points, and hit points for a raised maximum. */
  private takeGift(effect: OwnEffect): { gift?: Gift; temp?: number } {
    if (effect.mine || effect.place) return {};
    const def = findDef(effect.name)?.def;
    const fx = effect.own ?? (def ? fxOf(def, paramsOf(def, effect)) : undefined);
    if (!fx) return {};
    // Handed over by the turn order, which gave it already
    const taken = this.state.taken?.effects[effect.id];
    if (taken !== undefined) return { temp: taken || undefined };
    const gift: Gift = { effect: titleOf(effect.name, effect.pick) };
    if (fx.temp !== undefined) {
      const { total, text } = rollGift(fx.temp);
      const had = Number(this.sheet?.tempHp?.value) || 0;
      const kept = total > had;
      if (kept) this.setTempHitPoints(total, false);
      gift.temp = { total, text, kept };
    }
    if (fx.heals && !this.raisesMaximum(effect)) {
      this.healBy(fx.heals);
      gift.heals = fx.heals;
    }
    this.cached = undefined;
    return { gift: gift.temp || gift.heals ? gift : undefined, temp: gift.temp?.kept ? gift.temp.total : undefined };
  }

  /** DiceCloud's copy of it raises the maximum itself, and with it what's left of the hit points: they aren't given twice. */
  private raisesMaximum(effect: Named): boolean {
    const { server } = this;
    const hp = this.sheet?.hp?.variableName;
    if (!server || !hp) return false;
    return this.copies.some((c) => !c.off && !c.why && isFor(c, effect) && descendants(server, c.of).some((p) => p.type === "effect" && p.operation === "add" && Array.isArray(p.stats) && p.stats.includes(hp)));
  }

  /** Healing that isn't rolled on the sheet, with no more said about it. */
  private healBy(amount: number) {
    const own = this.throughExtra(-amount);
    if (own) for (const part of distributeHealth(this.char!, this.view, own)) this.changeAttribute(part.propId, "increment", part.increment, "Healing", false);
    this.cached = undefined;
  }

  /**
   * Take effects off, and what came with them. What follows on one (Haste's
   * lethargy) comes, unless it was a mistake (`undone`). `used`: a smite
   * that hit; the burning it leaves still needs the concentration.
   */
  endEffects(ids: readonly string[], why?: "undone" | "used"): OwnEffect[] {
    if (!this.editable) return [];
    this.fresh();
    const over = this.effects.filter((e) => ids.includes(e.id));
    if (!over.length) return [];
    const holding = why === "used" && over.some((e) => leavesMore(e.name));
    const { concentration, concentrationChecks } = this.state;
    // As if it had never been used: a buff that was on before stays
    if (why === "undone") this.setCopies(this.copies.filter((c) => !c.was || !over.some((e) => !e.by && isFor(c, e))));
    this.settle({ list: this.effects.filter((e) => !ids.includes(e.id)), ended: over }, why !== "undone");
    if (holding) {
      this.state = { ...this.state, concentration, concentrationChecks };
      this.setCopies(this.copies.map((c) => (!c.off && !c.hand && over.some((e) => !e.by && isFor(c, e)) ? { ...ended(c, Date.now()), past: true } : c)));
    }
    this.saveState();
    return over;
  }

  /**
   * Take effects off by hand. Returns how to put them back as they were, for
   * a slip of the finger; undefined: there was nothing to take off.
   */
  removeEffects(ids: readonly string[]): (() => void) | undefined {
    return this.takingBack(() => this.endEffects(ids));
  }

  /** Do something that ends effects. Returns how to put them back as they were; undefined: nothing ended. */
  private takingBack(end: () => unknown): (() => void) | undefined {
    this.fresh();
    const before = this.state;
    const had = this.poolNow();
    end();
    const over = this.overSince(before);
    if (!over) return undefined;
    const lost = had.hp - this.poolNow().hp;
    return () => {
      if (!this.editable) return;
      this.fresh();
      this.bringBack(over);
      if (over.effects.some((e) => e.temp) && this.poolNow().temp < had.temp) this.setTempHitPoints(had.temp, false);
      if (lost > 0) this.healBy(lost);
      this.saveState();
    };
  }

  /** What has ended since then. Undefined: nothing. */
  private overSince(before: LocalState): Over | undefined {
    const had = before.effects ?? [];
    const effects = had.filter((e) => !this.effects.some((x) => x.id === e.id));
    const concentration = this.state.concentration ? undefined : before.concentration;
    if (!effects.length && !concentration) return undefined;
    return { effects, concentration, came: this.effects.filter((e) => !had.some((x) => x.id === e.id)).map((e) => e.id) };
  }

  /** Put it back as it was: not what's on again anyway, nor what needs the concentration that's on something else by now. Returns those effects. */
  private bringBack({ effects, came, concentration }: Over): OwnEffect[] {
    if (concentration && !this.state.concentration) this.setConcentration(concentration.name, concentration.propId);
    const conc = this.state.concentration?.name;
    const now = this.effects.filter((e) => !came.includes(e.id));
    const back = effects.filter((e) => !now.some((x) => x.id === e.id || same(x, e)) && !(e.conc && !e.by && conc && !sameEffect(heldBy(e.name), conc)));
    const all = [...now, ...back];
    this.state = { ...this.state, effects: all.length ? all : undefined };
    this.cached = undefined;
    return back;
  }

  /** What it concentrates on is on somebody else, and can't have lasted that long. */
  private outlasted(rounds: number) {
    const conc = this.state.concentration;
    if (conc && !this.effects.some((e) => e.conc && !e.by) && overAfter(conc.name, rounds)) this.dropConcentration();
  }

  /** So many rounds went by outside a fight. Returns what ran out. */
  passTime(rounds: number): OwnEffect[] {
    if (!this.editable) return [];
    this.fresh();
    const before = this.state;
    this.forgetBlows();
    this.outlasted(rounds);
    this.ageCopies(rounds);
    const changed = timePasses(this.effects, rounds);
    if (!changed.ended.length && !changed.list.some((e) => e.left !== undefined)) {
      if (this.state !== before) this.saveState();
      return [];
    }
    this.runOut(changed, rounds);
    this.saveState();
    return changed.ended.filter((e) => !e.timer);
  }

  /** These ran out as so many rounds went by, and so did what followed on them and is shorter (Haste's lethargy). */
  private runOut(changed: Changed, rounds: number) {
    const had = new Set(this.effects.map((e) => e.id));
    this.settle(changed);
    const over = this.effects.filter((e) => !had.has(e.id) && e.left !== undefined && e.left <= rounds);
    if (over.length) this.settle({ list: this.effects.filter((e) => !over.includes(e)), ended: over });
  }

  /**
   * The fight it was in is over. A minute is over by the time everyone has
   * caught their breath, so what doesn't last longer ends with the fight, as
   * it does in the turn order (dm/fightStore.ts). Returns what that was.
   */
  fightOver(fight: string): string[] {
    if (!this.editable || !this.sheet) return [];
    const conc = this.state.concentration?.name;
    let ended: OwnEffect[] = [];
    const back = this.takingBack(() => {
      ended = this.effects.filter((e) => e.left !== undefined && e.left <= MIN);
      if (ended.length) this.runOut({ list: this.effects.filter((e) => !ended.includes(e)), ended }, MIN);
      this.outlasted(MIN);
    });
    if (!back) return [];
    this.overWith = { fight, back };
    this.saveState();
    const names = ended.flatMap((e) => (e.timer ? [] : titleOf(e.name, e.pick)));
    return conc && !this.state.concentration && !ended.some((e) => sameEffect(heldBy(e.name), conc)) ? [...names, conc] : names;
  }

  /** That fight goes on after all: what ended with it is back. */
  fightGoesOn(fight: string) {
    if (this.overWith?.fight !== fight) return;
    const { back } = this.overWith;
    this.overWith = undefined;
    back();
  }

  /** Effects of its own that end because of what the character did: it attacked, it cast a spell. */
  endedBy(what: readonly Ending[]): OwnEffect[] {
    return this.effects.filter((e) => !e.mine && what.some((w) => endsWith(e, w)));
  }

  /** Change one: its rounds, its choice. */
  changeEffect(id: string, change: Partial<OwnEffect>) {
    this.fresh();
    if (!this.editable || !this.effects.some((e) => e.id === id)) return;
    this.state = { ...this.state, effects: this.effects.map((e) => (e.id === id ? { ...e, ...change, id } : e)) };
    this.cached = undefined;
    this.capHp();
    this.saveState();
  }

  /**
   * The character's turn started or ended: what it gets by itself then
   * (Heroism's temporary hit points, regeneration), and its own effects that
   * count on it have a round less. `turn` is the same for the same turn, so
   * nothing happens twice; `fight`: what the turn order's effects give.
   */
  takeTurn(when: "start" | "end", turn: string, fight: readonly { id: string; title: string; turn: TurnMod }[] = []): { ended: OwnEffect[]; gifts: Gift[] } {
    this.fresh();
    const key = `${turn}:${when}`;
    if (!this.editable || !this.sheet || this.state.turnsTaken?.includes(key)) return { ended: [], gifts: [] };
    const gifts: Gift[] = [];
    for (const g of fight) {
      const gift = this.turnGift(g.title, g.turn);
      if (!gift) continue;
      gifts.push(gift);
      if (gift.temp?.kept && this.state.taken) this.state = { ...this.state, taken: { ...this.state.taken, effects: { ...this.state.taken.effects, [g.id]: gift.temp.total } } };
    }
    for (const e of this.effects) {
      if (e.mine || e.place) continue;
      for (const t of turnsByItself(e, when)) {
        const gift = this.turnGift(titleOf(e.name, e.pick), t);
        if (!gift) continue;
        gifts.push(gift);
        if (gift.temp?.kept) this.state = { ...this.state, effects: this.effects.map((x) => (x.id === e.id ? { ...x, temp: gift.temp!.total } : x)) };
      }
    }
    const changed = countDown(this.effects, when, turn);
    const counted = JSON.stringify(changed.list) !== JSON.stringify(this.effects);
    if (!gifts.length && !counted) return { ended: [], gifts };
    if (counted) this.settle(changed);
    this.state = { ...this.state, turnsTaken: [...(this.state.turnsTaken ?? []), key].slice(-8) };
    this.saveState();
    return { ended: changed.ended.filter((e) => !e.timer), gifts };
  }

  private turnGift(effect: string, turn: TurnMod): Gift | undefined {
    const gift: Gift = { effect };
    this.cached = undefined;
    if (turn.heal !== undefined && !cannot(this.counted(), "heal").length) {
      const hp = this.hitPoints();
      const heals = hp ? Math.min(rollGift(turn.heal).total, hp.max - hp.value) : 0;
      if (heals > 0) {
        this.healBy(heals);
        gift.heals = heals;
      }
    }
    if (turn.temp !== undefined) {
      const { total, text } = rollGift(turn.temp);
      const kept = total > (Number(this.sheet?.tempHp?.value) || 0);
      if (kept) {
        this.setTempHitPoints(total, false);
        gift.temp = { total, text, kept };
      }
    }
    return gift.temp || gift.heals ? gift : undefined;
  }

  /**
   * What the turn order and the token have on the character now, as the
   * background page of its player's browser sees it. Hit points that come
   * with an effect are taken once, and go when it ends. `fight`: its id;
   * undefined when there's none here (the character may be in one on another
   * scene). `over`: that fight has ended. `look`: everything the fight has on
   * the character, and from it on others.
   */
  follow(on: Situation, given: readonly FightGift[], fight?: string, over = false, look: Omit<NowOn, "own" | "conc"> = {}): Gift[] {
    if (!this.editable || !this.sheet) return [];
    this.fresh();
    this.outside = on;
    this.fight = look.fight?.id ?? (over ? undefined : fight);
    this.cached = undefined;
    const before = this.state;
    const gifts = fight ? this.takeGifts(given, fight, over) : [];
    this.matchCopies(look);
    if (this.state !== before) this.saveState();
    else this.bump();
    return gifts;
  }

  /** The hit points of the fight's effects: given once, and gone with them. */
  private takeGifts(given: readonly FightGift[], fight: string, over: boolean): Gift[] {
    const before = this.state;
    const gifts: Gift[] = [];
    const known = before.taken?.fight === fight ? before.taken.effects : {};
    const now = new Set(given.map((g) => g.id));
    const taken: Record<string, number> = {};
    for (const [id, temp] of Object.entries(known)) {
      if (now.has(id)) taken[id] = temp;
      // Handed over to the sheet as the fight ended: it goes on here
      else if (this.effects.some((e) => e.id === id)) {
        if (temp) this.state = { ...this.state, effects: this.effects.map((e) => (e.id === id ? { ...e, temp } : e)) };
      } else if (temp) this.loseTemp(temp);
    }
    for (const g of given) {
      if (taken[g.id] !== undefined) continue;
      taken[g.id] = 0;
      if (g.done) continue;
      const gift: Gift = { effect: g.title };
      if (g.fx.heals && !this.raisesMaximum({ name: g.title })) {
        this.healBy(g.fx.heals);
        gift.heals = g.fx.heals;
      }
      if (g.temp && g.temp > (Number(this.sheet?.tempHp?.value) || 0)) {
        this.setTempHitPoints(g.temp, false);
        taken[g.id] = g.temp;
        gift.temp = { total: g.temp, text: String(g.temp), kept: true };
        this.cached = undefined;
      }
      if (gift.heals || gift.temp) gifts.push(gift);
    }
    const next = !over && Object.keys(taken).length ? { fight, effects: taken } : undefined;
    if (JSON.stringify(next) !== JSON.stringify(before.taken)) this.state = { ...this.state, taken: next };
    this.capHp();
    this.loseFocus();
    return gifts;
  }

  /** Do what the GM's browser asked of the sheet (obr/inbox.ts), each thing once. Returns what to tell the player. */
  takeNotes(notes: readonly SheetNote[]): string[] {
    if (!this.editable || !this.sheet) return [];
    this.fresh();
    const said: string[] = [];
    for (const n of notes) {
      if (this.state.notes?.includes(n.id)) continue;
      if (n.add?.length) {
        const { added, gifts } = this.addEffects(n.add);
        // What the turn order hands over was known already
        for (const e of added) if (this.state.taken?.effects[e.id] === undefined && !n.say) said.push(`${this.sheet.name}: ${titleOf(e.name, e.pick)}${e.by ? ` from ${e.by.name}` : ""}.`);
        for (const g of gifts) if (g.temp?.kept) said.push(`${g.temp.total} temporary hit points (${g.effect}).`);
      }
      if (n.end?.length) this.endEffects(n.end);
      if (n.set) {
        const { id, ...change } = n.set;
        this.changeEffect(id, Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v ?? undefined])));
      }
      if (n.pass && Number.isFinite(n.pass.rounds) && n.pass.rounds > 0) {
        const ended = this.passTime(n.pass.rounds);
        said.push(`${n.pass.say ?? "Time went by"}.${ended.length ? ` Over for ${this.sheet.name}: ${ended.map((e) => titleOf(e.name, e.pick)).join(", ")}.` : ""}`);
      }
      const back = n.blow ? this.unhit(n.blow) : [];
      if (back.length) said.push(`${this.sheet.name}: the GM took a blow back. ${inWords(back)} ${back.length > 1 ? "go" : "goes"} on.`);
      if (n.struck?.back) {
        const { successes, failures } = this.deathCount();
        if (failures) {
          this.setDeathCount(successes, Math.max(0, failures - n.struck.back));
          said.push(`${this.sheet.name}: ${n.struck.back > 1 ? `${n.struck.back} failed death saves are` : "a failed death save is"} taken back.`);
        }
      } else if (n.struck) {
        const text = this.struckAtZero(Number(n.struck.n) || 0, n.struck.crit);
        if (text) said.push(text);
      }
      let say = n.say;
      if (n.conc) {
        const { name, was } = n.conc;
        const conc = this.state.concentration;
        if (name) this.concentrateOn(name);
        else if (conc && (!was || sameEffect(conc.name, was))) this.dropConcentration();
        // It had moved on to something else by then
        else say = undefined;
      }
      if (say) said.push(say);
      this.state = { ...this.state, notes: [...(this.state.notes ?? []), n.id].slice(-40) };
      this.saveState();
    }
    return said;
  }

  /** Effects ended: their temporary hit points go, a spell that ran out isn't concentrated on, and what follows comes. */
  private settle({ list, ended }: Changed, followUps = true) {
    this.state = { ...this.state, effects: list.length ? list : undefined };
    this.cached = undefined;
    for (const e of ended) {
      if (e.temp) this.loseTemp(e.temp);
      const conc = this.state.concentration;
      if (e.conc && !e.by && conc && sameEffect(conc.name, heldBy(e.name)) && !this.effects.some((x) => x.conc && !x.by && sameEffect(heldBy(x.name), conc.name))) {
        this.setConcentration(undefined);
      }
      const def = findDef(e.name)?.def;
      const next = followUps && def?.after && !e.mine ? findDef(def.after)?.def : undefined;
      if (next) {
        const p = paramsOf(next);
        const rounds = typeof next.rounds === "function" ? next.rounds(p) : next.rounds;
        const more = next.name === "Exhaustion" ? this.effects.find((x) => sameEffect(x.name, "Exhaustion")) : undefined;
        const pick = next.name === "Exhaustion" ? String(Math.min(6, (Number(more?.pick) || 0) + 1)) : undefined;
        this.state = { ...this.state, effects: putOn(this.effects, { id: newEffectId(), name: next.name, pick, left: rounds, when: next.when, at: Date.now() }) };
      }
    }
    this.cached = undefined;
    // A maximum that's lower again
    this.capHp();
  }

  /** What gave temporary hit points ended: they go, if no more than it gave are left. */
  private loseTemp(gave: number) {
    this.cached = undefined;
    const temp = Number(this.sheet?.tempHp?.value) || 0;
    if (!temp || temp > gave) return;
    this.setTempHitPoints(0, false);
    this.lostQuietly();
  }

  private setConcentration(name: string | undefined, propId?: string) {
    const now = Math.max(Date.now(), (this.state.concAt ?? 0) + 1);
    this.state = { ...this.state, concentration: name ? { name, propId, since: now } : undefined, concentrationChecks: [], concAt: now };
  }

  /** Concentrate on this from now on: effects that needed the concentration it had end. */
  private concentrateOn(name: string, propId?: string) {
    const was = this.state.concentration;
    const stale = this.effects.filter((e) => e.conc && !e.by && !sameEffect(heldBy(e.name), name));
    if (!was || !sameEffect(was.name, name)) this.setConcentration(name, propId);
    if (stale.length) this.settle({ list: this.effects.filter((e) => !stale.includes(e)), ended: stale });
  }

  /** Nobody concentrates while they're incapacitated. */
  private loseFocus() {
    if (this.state.concentration && cannot(this.counted(), "concentrate").length) this.dropConcentration();
  }

  /** Damage ends some effects (Sleep), and the ones whose temporary hit points are gone (Armor of Agathys). */
  private woundEffects() {
    this.cached = undefined;
    const bare = !(Number(this.sheet?.tempHp?.value) || 0);
    const ended = this.effects.filter((e) => !e.mine && (endsWith(e, "hurt") || (bare && !!e.temp && endsWith(e, "temp"))));
    if (ended.length) this.settle({ list: this.effects.filter((e) => !ended.includes(e)), ended });
    // A sleeping poison: awake, and still poisoned
    const awake = this.effects.map((e) => {
      const def = findDef(e.name)?.def;
      const conds = e.conds ?? (def ? condsOf(def, paramsOf(def, e)) : []);
      return def?.wakes && conds.includes("unconscious") ? { ...e, conds: conds.filter((c) => c !== "unconscious") } : e;
    });
    if (awake.some((e, i) => e !== this.effects[i])) this.state = { ...this.state, effects: awake };
  }

  /** Healed: its death saves start over the next time. */
  private standAgain() {
    this.cached = undefined;
    if ((this.hitPoints()?.value ?? 0) <= 0) return;
    const { successes, failures } = this.deathCount();
    if (successes || failures) this.setDeathCount(0, 0);
  }

  /** Its hit points as they are now, and the temporary ones. */
  poolNow(): { hp: number; temp: number } {
    return { hp: this.hitPoints()?.value ?? 0, temp: Number(this.sheet?.tempHp?.value) || 0 };
  }

  /** At 0 hit points: unconscious, and prone. */
  private fall() {
    if (!countsZero() || this.effects.some((e) => e.id === AT_ZERO)) return;
    this.knockedOut();
    const at = Date.now();
    const list: OwnEffect[] = [...this.effects, { ...ownFrom({ name: "Unconscious", rounds: null, note: "At 0 hit points." }), id: AT_ZERO, at }];
    if (!this.counted().some((x) => (typeof x === "string" ? x : x.name).toLowerCase() === "prone")) list.push({ ...ownFrom({ name: "Prone", rounds: null, note: "Fell at 0 hit points. Standing up takes half its speed." }), id: newEffectId(), at });
    this.state = { ...this.state, effects: list };
    this.cached = undefined;
  }

  /** Knocked out: a rage is over, unless its barbarian rages on at 0 hit points. */
  private knockedOut() {
    const ragesOn = this.effects.some((e) => sameEffect(e.name, RAGES_ON)) || !!this.char?.props.some((p) => p.type === "feature" && !p.inactive && sameEffect(propTitle(p), RAGES_ON));
    const over = this.effects.filter((e) => !e.mine && endsWith(e, "down") && !(ragesOn && sameEffect(e.name, "Rage")));
    if (over.length) this.settle({ list: this.effects.filter((e) => !over.includes(e)), ended: over });
  }

  /** With hit points again: awake (and still prone). */
  private wakeUp(): boolean {
    if (!this.effects.some((e) => e.id === AT_ZERO)) return false;
    this.cached = undefined;
    if ((this.hitPoints()?.value ?? 0) <= 0) return false;
    this.state = { ...this.state, effects: this.effects.filter((e) => e.id !== AT_ZERO) };
    this.cached = undefined;
    return true;
  }

  /**
   * Hurt with no hit points left: a failed death save, two of them for a
   * critical hit, and as much damage as its maximum kills it outright.
   * Returns what to say about it.
   */
  struckAtZero(damage: number, crit = false): string | undefined {
    if (!this.editable || !countsZero() || damage <= 0) return undefined;
    const now = this.deathCount();
    if (now.failures >= now.maxFailures) return undefined;
    const name = this.sheet?.name ?? "The character";
    const outright = damage >= (this.hitPoints()?.max || Infinity);
    const failures = outright ? now.maxFailures : Math.min(now.maxFailures, now.failures + (crit ? 2 : 1));
    // (Stable no more: it starts over)
    this.setDeathCount(now.successes >= now.maxSuccesses ? 0 : now.successes, failures);
    if (outright) return `${name} took ${damage} damage at 0 hit points, as much as its maximum: that's death.`;
    return `${name} was hurt at 0 hit points: ${crit ? "two failed death saves, for a critical hit" : "a failed death save"}${failures >= now.maxFailures ? `. That's ${now.maxFailures}: ${name} is dead` : ` (${failures} of ${now.maxFailures})`}.`;
  }

  /** Damage while concentrating calls for a Constitution save; dropping to 0 HP ends it. `had`: what it had before. */
  private tookDamage(damage: number, had: { hp: number; temp: number }) {
    if (damage <= 0) return;
    this.woundEffects();
    this.cached = undefined;
    const hp = this.hitPoints();
    if (hp && hp.value <= 0) {
      if (had.hp > 0) {
        // What's left over once it's down, as much as its maximum: that kills it outright
        if (countsZero() && hp.max > 0 && damage - had.hp - had.temp >= hp.max) this.setDeathCount(0, this.deathCount().maxFailures);
        this.fall();
      } else if (damage > had.temp) this.struckAtZero(damage - had.temp);
    }
    if (!this.state.concentration) return;
    this.cached = undefined;
    if (hp && hp.value <= 0) {
      this.dropConcentration();
      return;
    }
    const checks = [...(this.state.concentrationChecks ?? []), { dc: concentrationDC(damage), damage, at: Date.now() }];
    this.state = { ...this.state, concentrationChecks: checks.slice(-5) };
  }

  /** Stop concentrating (the spell ends, or the save failed), and what needed it. Returns the effects that ended. */
  endConcentration(): OwnEffect[] {
    this.fresh();
    if (!this.editable || !this.state.concentration) return [];
    const ended = this.dropConcentration();
    this.saveState();
    return ended;
  }

  /** Stop by hand. Returns how to go on with it, for a slip of the finger. */
  stopConcentrating(): (() => void) | undefined {
    return this.takingBack(() => this.endConcentration());
  }

  private dropConcentration(): OwnEffect[] {
    this.setConcentration(undefined);
    const ended = this.effects.filter((e) => e.conc && !e.by);
    if (ended.length) this.settle({ list: this.effects.filter((e) => !ended.includes(e)), ended });
    return ended;
  }

  /** Record the result of the oldest pending concentration save. */
  resolveConcentrationCheck(kept: boolean) {
    if (!this.editable) return;
    this.fresh();
    const [, ...rest] = this.state.concentrationChecks ?? [];
    if (kept) this.state = { ...this.state, concentrationChecks: rest };
    else this.dropConcentration();
    this.saveState();
  }

  /**
   * Viewer mode (the GM looking at a player's character): show the state the
   * player's browser published instead of anything stored here.
   */
  setExternalState(state: Partial<LocalState> | undefined) {
    if (this.editable) return;
    this.stopStorage?.();
    this.stopStorage = undefined;
    this.state = { ...emptyState(), ...(state ?? {}) };
    this.cached = undefined;
    this.show();
    if (this.char) this.state = reconcileState(this.state, this.char);
    this.bump();
  }

  /** Set an attribute's current value directly. */
  setAttributeValue(propId: string, value: number) {
    this.changeAttribute(propId, "set", value);
  }

  setUses(prop: DCProp, usesUsed: number, save = true) {
    if (!this.char || !this.editable) return;
    const uses = Number(prop.uses?.value);
    const clamped = Math.max(0, Number.isFinite(uses) ? Math.min(usesUsed, uses) : usesUsed);
    this.setUsesUsed(prop, clamped);
    this.write([prop._id], `${propTitle(prop)} uses`, () =>
      this.writer().updateProperty(prop._id, ["usesUsed"], clamped, this.token),
    );
    if (save) this.saveState();
  }

  /** Set an item's quantity (the gear counters). */
  setQuantity(prop: DCProp, quantity: number, save = true) {
    if (!this.char || !this.editable) return;
    const q = Math.max(0, Math.round(quantity));
    const delta = q - (Number(prop.quantity) || 0);
    if (!delta) return;
    this.adjustQuantity(prop, delta, save);
  }

  /**
   * Change an item's quantity by `delta` (ammunition, thrown weapons...).
   * DiceCloud gets the change rather than the total, so it adds up correctly
   * even if the item changed in DiceCloud meanwhile.
   */
  adjustQuantity(prop: DCProp, delta: number, save = true) {
    if (!this.char || !this.editable || !delta) return;
    const current = Number(prop.quantity) || 0;
    const q = Math.max(0, Math.round(current + delta));
    const applied = q - current;
    if (!applied) return;
    this.setItemQty(prop, q);
    this.write([prop._id], `${propTitle(prop)} quantity`, () => this.writer().adjustQuantity(prop._id, applied, this.token));
    if (save) this.saveState();
  }

  /** Short rest, long rest, or a custom event: reset everything tied to it. */
  rest(eventName: string, save = true) {
    if (!this.char || !this.editable) return;
    if (save) this.fresh();
    const char = this.char;
    const matches = (reset: string | undefined) =>
      eventName === "longRest" ? reset === "longRest" || reset === "shortRest" : reset === eventName;

    // Hit dice to recover on a long rest, computed before anything changes
    let hitDiceTargets: { prop: DCProp; value: number }[] = [];
    if (eventName === "longRest") hitDiceTargets = this.hitDiceRecovery();

    const resetTargets: { kind: "attribute" | "uses"; id: string; amount: number; title: string }[] = [];
    for (const raw of char.props) {
      if (raw.inactive) continue;
      const prop = this.view(raw);
      if (prop.type === "attribute" && matches(prop.reset) && (Number(prop.damage) || 0) !== 0) {
        resetTargets.push({ kind: "attribute", id: prop._id, amount: Number(prop.damage) || 0, title: propTitle(prop) });
        this.setAttrDamage(prop, 0);
      } else if ((prop.type === "action" || prop.type === "spell") && matches(prop.reset) && (Number(prop.usesUsed) || 0) !== 0) {
        resetTargets.push({ kind: "uses", id: prop._id, amount: Number(prop.usesUsed) || 0, title: `${propTitle(prop)} uses` });
        this.setUsesUsed(prop, 0);
      }
    }
    for (const { prop, value } of hitDiceTargets) {
      const total = Number(prop.total) || 0;
      this.setAttrDamage(prop, total - value);
    }
    if (eventName === "longRest") this.state = { ...this.state, deathSaves: { successes: 0, failures: 0 } };
    if (eventName === "shortRest" || eventName === "longRest") {
      this.forgetBlows();
      const changed = afterRest(this.effects, eventName);
      if (this.effects.length) this.settle(changed, false);
      this.outlasted(HOURS(1));
      this.ageCopies(HOURS(eventName === "longRest" ? 8 : 1));
      if (eventName === "longRest") {
        if (this.state.concentration) this.setConcentration(undefined);
        const hp = this.hitPoints();
        if (hp) this.setExtraHp(Math.max(0, hp.max - hp.ownMax));
        this.capHp();
      }
    }

    if (this.canWrite) {
      if (eventName === "shortRest" || eventName === "longRest") {
        // DiceCloud's own rest also recovers hit dice and runs rest triggers
        const affected = char.props.filter((p) => matches(p.reset)).map((p) => p._id);
        this.write(
          [...affected, ...hitDiceTargets.map((h) => h.prop._id)],
          eventName === "longRest" ? "the long rest" : "the short rest",
          () => this.writer().rest(this.id, eventName as "shortRest" | "longRest", this.token),
        );
      } else {
        // A custom event (an "event" action): reset what's tied to it, as DiceCloud does
        for (const target of resetTargets) {
          if (target.kind === "attribute") {
            this.write([target.id], target.title, () => this.writer().damageAttribute(target.id, "increment", -target.amount, this.token));
          } else {
            this.write([target.id], target.title, () => this.writer().updateProperty(target.id, ["usesUsed"], 0, this.token));
          }
        }
      }
    }
    if (save) this.saveState();
  }

  /** On a long rest regain half your total hit dice (at least one), biggest dice first. */
  hitDiceRecovery(): { prop: DCProp; value: number }[] {
    const sheet = this.sheet;
    if (!sheet) return [];
    const dice = sheet.hitDice.filter((d) => d.reset !== "longRest" && d.reset !== "shortRest").sort((a, b) => {
      const size = (p: DCProp) => Number(String(p.hitDiceSize || "d0").replace(/^d/, "")) || 0;
      return size(b) - size(a);
    });
    const totalHd = sheet.hitDice.reduce((sum, d) => sum + (Number(d.total) || 0), 0);
    const multiplier = Number(this.char?.creature.settings?.hitDiceResetMultiplier) || 0.5;
    let recoverable = Math.max(Math.floor(totalHd * multiplier), 1);
    const out: { prop: DCProp; value: number }[] = [];
    for (const d of dice) {
      if (recoverable <= 0) break;
      const damage = Number(d.damage) || 0;
      const amount = Math.min(recoverable, damage);
      if (amount <= 0) continue;
      recoverable -= amount;
      out.push({ prop: d, value: (Number(d.value) || 0) + amount });
    }
    return out;
  }

  flipToggle(prop: DCProp) {
    if (!this.canWrite) return;
    this.write([prop._id], propTitle(prop), () => this.writer().flipToggle(prop._id, this.token));
  }

  setAttuned(prop: DCProp, attuned: boolean) {
    if (!this.canWrite) return;
    this.write([prop._id], propTitle(prop), () => this.writer().updateProperty(prop._id, ["attuned"], attuned, this.token));
  }

  equip(prop: DCProp, equipped: boolean) {
    if (!this.canWrite) return;
    this.write([prop._id], propTitle(prop), () => this.writer().equip(prop._id, equipped, this.token));
  }

  // -------------------------------------------------------------------------
  // Death saves (tracked in Owlbear only)
  // -------------------------------------------------------------------------

  setDeathSaves(successes: number, failures: number) {
    if (!this.editable) return;
    this.state = {
      ...this.state,
      deathSaves: { successes: Math.max(0, Math.min(3, successes)), failures: Math.max(0, Math.min(3, failures)) },
    };
    this.saveState();
  }

  /** Death saves so far: DiceCloud's own count if the character tracks them there, else the one kept here. */
  deathCount(): DeathSaveCount {
    const own = this.sheet?.deathSaves;
    if (!own) return { ...this.state.deathSaves, maxSuccesses: 3, maxFailures: 3 };
    return {
      successes: Number(own.successes.value) || 0,
      failures: Number(own.failures.value) || 0,
      maxSuccesses: Number(own.successes.total) || 3,
      maxFailures: Number(own.failures.total) || 3,
    };
  }

  setDeathCount(successes: number, failures: number) {
    const own = this.sheet?.deathSaves;
    if (own) {
      const now = this.deathCount();
      if (successes !== now.successes) this.setAttributeValue(own.successes._id, successes);
      if (failures !== now.failures) this.setAttributeValue(own.failures._id, failures);
    }
    // (Kept here too: what still has to be rolled goes by it)
    this.setDeathSaves(successes, failures);
  }

  /** Changes tracked in Owlbear that DiceCloud doesn't have (e.g. made before logging in). */
  get unsavedChanges(): number {
    const { attrDamage, attrTotal, usesUsed, itemQty } = this.state;
    const ids = new Set([...Object.keys(attrDamage), ...Object.keys(attrTotal ?? {})]);
    let n = 0;
    const now = Date.now();
    for (const id of [...ids, ...Object.keys(usesUsed), ...Object.keys(itemQty)]) {
      const settling = this.settling.get(id);
      if (!this.pending.has(id) && !(settling !== undefined && now - settling < SETTLE_MS)) n++;
    }
    return n + this.copies.filter(isUnsaved).length;
  }

  /** What couldn't be saved to DiceCloud, in words for the player: by this page, or by another that did it for this one. */
  get notSaved(): string | undefined {
    const open = this.copies.filter(isUnsaved);
    if (this.status.syncError || !open.length) return this.status.syncError;
    const names = (list: readonly Copy[]) => inWords(list.map((c) => c.name));
    const [on, over] = [open.filter((c) => !c.off), open.filter((c) => c.off)];
    const what = [...(on.length ? [names(on)] : []), ...(over.length ? [`the end of ${names(over)}`] : [])].join(", and ");
    return `Couldn't save ${what} to DiceCloud (${open[0].why}). The change is kept in Owlbear.`;
  }

  /** Send the changes tracked in Owlbear to DiceCloud (after logging in, or after a failed save). */
  saveLocalChanges() {
    if (!this.char || !this.canWrite) return;
    this.fresh();
    const char = this.char;
    this.setStatus({ syncError: undefined });
    if (this.copies.some(isUnsaved)) {
      this.setCopies(this.copies.map(askAgain));
      this.saveState();
    }
    const totals = this.state.attrTotal ?? {};
    for (const [id, o] of Object.entries(totals)) {
      const prop = char.byId.get(id);
      if (!prop || this.pending.has(id)) continue;
      const damage = this.state.attrDamage[id]?.value ?? (Number(prop.damage) || 0);
      const base = this.baseValueFor(prop, o.value);
      this.write([id], propTitle(prop), () => this.writeTotal(id, base, o.value - damage));
    }
    for (const [id, o] of Object.entries(this.state.attrDamage)) {
      const prop = char.byId.get(id);
      if (!prop || this.pending.has(id) || totals[id]) continue;
      const total = Number(prop.total) || 0;
      this.write([id], propTitle(prop), () => this.writer().damageAttribute(id, "set", total - o.value, this.token));
    }
    for (const [id, o] of Object.entries(this.state.usesUsed)) {
      const prop = char.byId.get(id);
      if (!prop || this.pending.has(id)) continue;
      this.write([id], `${propTitle(prop)} uses`, () => this.writer().updateProperty(id, ["usesUsed"], o.value, this.token));
    }
    for (const [id, o] of Object.entries(this.state.itemQty)) {
      const prop = char.byId.get(id);
      if (!prop || this.pending.has(id)) continue;
      const delta = o.value - (Number(prop.quantity) || 0);
      if (delta) this.write([id], `${propTitle(prop)} quantity`, () => this.writer().adjustQuantity(id, delta, this.token));
    }
  }

  /** Throw away everything tracked in Owlbear and show DiceCloud's values. */
  clearLocalChanges() {
    this.fresh();
    // What DiceCloud doesn't have isn't one of its values
    this.state = { ...this.state, attrDamage: {}, attrTotal: {}, usesUsed: {}, itemQty: {} };
    // (A copy it couldn't be told about is the player's own from here on)
    this.setCopies(this.copies.filter((c) => !isUnsaved(c)));
    this.status = { ...this.status, syncError: undefined };
    this.saveState();
  }

  /**
   * Effects DiceCloud itself has on the character and in its numbers: its
   * buffs, its switches that are on ("Raging"), and what's always there (a
   * Cloak of Protection that's worn, a paladin's own aura). Those that only
   * describe something don't count as there.
   */
  ownEffects(): string[] {
    const sheet = this.sheet;
    if (!sheet || !this.char) return [];
    if (this.cached?.version === this.version && this.cached.has) return this.cached.has;
    const on = sheet.toggles.filter((t) => t.enabled || (!t.disabled && t.condition?.value));
    const always = this.char.props.filter((p) => {
      if (p.type !== "feature" && !(p.type === "item" && p.equipped)) return false;
      // (A shield in hand isn't the spell, and the Rage feature isn't a rage)
      const def = findDef(propTitle(p))?.def;
      return !!def && def.kind === p.type && (p.type === "item" || def.rounds === undefined) && !onlyOffers(def) && countsNow(this.char!, p);
    });
    const counting = [...sheet.buffs, ...on].filter((p) => changesTheSheet(this.char!, p));
    const has = [...counting, ...always].map((p) => propTitle(p));
    // (By what was used, too: a library may call a spell's buff something else)
    for (const c of this.copies) if (c.from && c.id && !has.includes(c.from) && counting.some((p) => p._id === c.id)) has.push(c.from);
    if (this.cached?.version === this.version) this.cached.has = has;
    return has;
  }

  vitals(): Vitals {
    const sheet = this.sheet;
    if (!sheet) return {};
    const { dex, base, armored } = acParts(this.char, sheet);
    const has = [...new Set(this.ownEffects().map(situationKey))].sort();
    const hp = this.hitPoints();
    const def = defensesOf(this.char);
    // Switched off by the player: the GM's browser doesn't count them either
    const off = new Set(ignoredFor(this.id));
    const fx = this.effects.filter((e) => !e.timer && !off.has(situationKey(e)));
    const spells = spellNumbers(sheet);
    const deaths = this.deathCount();
    return {
      hp: hp?.value,
      maxHp: hp?.max,
      ownMax: hp && hp.ownMax !== hp.max ? hp.ownMax : undefined,
      tempHp: sheet.tempHp ? Number(sheet.tempHp.value) || 0 : undefined,
      ds: hp && hp.value <= 0 ? [deaths.successes, deaths.failures] : undefined,
      quiet: this.state.quiet,
      conc: this.state.concentration?.name,
      concAt: this.state.concAt ?? this.state.concentration?.since,
      ac: sheet.ac,
      acFrom: base !== sheet.ac ? base : undefined,
      armored: armored || undefined,
      init: sheet.initiative?.bonus,
      initAdv: sheet.initiative?.advantage || undefined,
      dex,
      has: has.length ? has : undefined,
      fx: fx.length ? fx.map(({ turn: _turn, temp: _temp, ...e }) => e) : undefined,
      def: def.resist?.length || def.immune?.length || def.weak?.length ? def : undefined,
      saves: saveBonuses(sheet),
      mods: abilityModifiers(sheet),
      skills: skillBonuses(sheet),
      passive: passives(sheet),
      dc: spells.dc,
      cast: spells.cast,
      lvl: Number(sheet.level) || undefined,
      cls: classLevels(sheet),
    };
  }

  /**
   * Somebody changed hit points on the character's token (obr/vitals.ts). By
   * how much is what counts, as the sheet may have changed too since. Each
   * tab of this browser sees the same changes in the same order; `after`: how
   * many of them since the sheet's note this one has dealt with. Returns how
   * many that makes, and whether this one was new to the sheet.
   */
  editFromToken(edit: TokenEdit, after = 0): { n: number; did: boolean } {
    this.fresh();
    const sheet = this.sheet;
    if (!sheet || !this.editable) return { n: after, did: false };
    const { token, at, now } = edit;
    const all = this.state.tokenEdits ?? [];
    const since = all.filter((e) => e.token === token && e.at === at);
    const known = since.find((e) => e.n > after && e.hp === now.hp && e.temp === now.tempHp);
    if (known) return { n: known.n, did: false };
    const last = since[since.length - 1];
    const was = last ? { hp: last.hp, tempHp: last.temp } : edit.was;
    const by = (is: number | undefined, then: number | undefined) => (is === undefined || then === undefined ? 0 : is - then);
    const hp = by(now.hp, was.hp);
    const temp = by(now.tempHp, was.tempHp);
    const n = last?.n ?? 0;
    if (!hp && !temp) return { n: Math.max(n, after), did: false };
    this.state = { ...this.state, tokenEdits: [...all.slice(-(TOKEN_EDITS - 1)), { token, at, n: n + 1, hp: now.hp, temp: now.tempHp }] };
    this.saveState();
    // The GM's browser took it down with its maximum, while this one was away: that isn't being hurt
    const lowered = !last && now.maxHp !== undefined && edit.was.maxHp !== undefined && now.maxHp < edit.was.maxHp && now.hp === now.maxHp;
    const before = this.state;
    this.setVitals({ hp: hp ? Math.max(0, (this.hitPoints()?.value ?? 0) + hp) : undefined, tempHp: temp ? Math.max(0, (Number(sheet.tempHp?.value) || 0) + temp) : undefined, maxHp: now.maxHp }, lowered);
    const over = hp + temp < 0 && !lowered ? this.overSince(before) : undefined;
    if (over) {
      this.state = { ...this.state, blows: [...(this.state.blows ?? []), { hp: now.hp, temp: now.tempHp, fight: this.fight, ...over }].slice(-BLOWS) };
      this.saveState();
    }
    return { n: n + 1, did: true };
  }

  /** The GM took a blow back, the one that left the character with so many hit points: what ended with it goes on. Returns what that is, by name. */
  private unhit({ hp, temp }: { hp?: number; temp?: number }): string[] {
    const blows = this.state.blows ?? [];
    const blow = [...blows].reverse().find((b) => (b.hp ?? 0) === (hp ?? 0) && (b.temp ?? 0) === (temp ?? 0));
    if (!blow) return [];
    this.state = { ...this.state, blows: blows.filter((b) => b !== blow) };
    // (After the fight it would be over by now)
    if (blow.fight !== this.fight) return [];
    const focus = this.state.concentration?.name;
    const back = this.bringBack(blow).map((e) => titleOf(e.name, e.pick));
    const conc = this.state.concentration?.name;
    return conc && conc !== focus && !back.some((n) => sameEffect(heldBy(n), conc)) ? [...back, conc] : back;
  }

  /** Time goes by: what a blow ended would be over by now without it. */
  private forgetBlows() {
    if (this.state.blows) this.state = { ...this.state, blows: undefined };
  }

  /**
   * Set HP and temp HP to absolute values (used when a token's HP is edited).
   * `maxHp`: the maximum the token shows, which may be ahead of the effects
   * known here. `lowered`: it went down with the maximum, which isn't damage.
   */
  setVitals(v: { hp?: number; tempHp?: number; maxHp?: number }, lowered = false) {
    this.fresh();
    const sheet = this.sheet;
    if (!sheet || !this.editable) return;
    let damage = 0;
    const had = this.poolNow();
    const now = this.hitPoints();
    if (v.hp !== undefined && sheet.hp && now && v.hp !== now.value) {
      const own = Math.min(v.hp, now.ownMax);
      if (!lowered) damage += Math.max(0, now.value - v.hp);
      if (own !== Number(sheet.hp.value)) this.changeAttribute(sheet.hp._id, "set", own, "Hit points", false);
      const room = Math.max(now.max, v.maxHp ?? 0) - now.ownMax;
      this.setExtraHp(Math.max(0, Math.min(v.hp - own, room)));
    }
    if (v.tempHp !== undefined && sheet.tempHp && v.tempHp !== Number(sheet.tempHp.value)) {
      damage += Math.max(0, (Number(sheet.tempHp.value) || 0) - v.tempHp);
      this.setTempHitPoints(v.tempHp, false);
    }
    if (damage > 0) this.tookDamage(damage, had);
    // (Healed on its token, by the GM)
    if ((this.hitPoints()?.value ?? 0) > had.hp) this.standAgain();
    this.saveState();
  }
}
