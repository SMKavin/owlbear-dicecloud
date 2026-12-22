/**
 * Holds one character: DiceCloud data (cached, fetched, optionally live),
 * the session state tracked in Owlbear, and the logic that applies changes
 * locally and, when logged in with edit rights, back to DiceCloud.
 */
import { DiceCloudError, fetchCreature } from "../dicecloud/api";
import { activeCopies } from "../dicecloud/effects";
import { type DocRef, getLive } from "../dicecloud/live";
import type { LibrarySearch } from "../dicecloud/library";
import { descendants, normalizeCharacter, propTitle } from "../dicecloud/normalize";
import type { ApiCreatureResponse, CharacterData, DCProp } from "../dicecloud/types";
import type { StateChange } from "../engine/executor";
import type { PropView } from "../engine/scope";
import { changesNumbers, situationKey } from "../engine/situation";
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
import { Sheet, buildSheet } from "./model";
import {
  LocalState,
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
  maxHp?: number;
  tempHp?: number;
  ac?: number;
  init?: number;
  initAdv?: number;
  dex?: number;
  has?: string[];
}

type Listener = () => void;

/** How long an applied effect counts as active while DiceCloud sends it back. */
const APPLY_WAIT_MS = 15_000;
/**
 * How long a change counts as saved after DiceCloud accepts it, while its
 * live update is on the way (live updates are batched for a quarter second).
 */
const SETTLE_MS = 1500;

export class CharacterStore {
  char?: CharacterData;
  state: LocalState;
  status: StoreStatus = { loading: true, live: "off", pendingWrites: 0 };
  private settings: Settings;
  private account?: Account;
  private listeners = new Set<Listener>();
  /** Effect templates sent to DiceCloud to apply, and when (until the copy arrives). */
  private applying = new Map<string, number>();
  /** Properties DiceCloud just saved, and when, until its live update brings them */
  private settling = new Map<string, number>();
  private version = 0;
  private cached?: { version: number; view: PropView; sheet?: Sheet };
  private pending = new Map<string, number>();
  private stopLive?: () => void;
  private stopStorage?: () => void;
  private refreshTimer?: ReturnType<typeof setTimeout>;
  private disposed = false;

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
      this.bump();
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
  }

  updateAccount(account: Account | undefined) {
    this.account = account;
    this.bump();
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
        this.setData(snap.data, snap.fetchedAt);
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
      this.setData(snap.data, snap.fetchedAt);
    } catch (err) {
      console.warn("Cached character couldn't be read", err);
    }
  }

  private setData(data: ApiCreatureResponse, fetchedAt: number) {
    const char = normalizeCharacter(data, { creatureId: this.id, fetchedAt });
    this.char = char;
    this.settleApplying();
    this.reconcile();
    // This update carries what was just saved: what's still different is unsaved
    this.settling.clear();
    this.status = { ...this.status, loading: false, error: undefined, lastFetched: fetchedAt };
    this.bump();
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
      const data = await fetchCreature(this.id, { token: this.account?.token, url: this.settings.dicecloudUrl });
      if (this.disposed) return;
      const now = Date.now();
      this.setData(data, now);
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
    this.listeners.clear();
  }

  // -------------------------------------------------------------------------
  // Local state
  // -------------------------------------------------------------------------

  private saveState() {
    this.cached = undefined;
    this.state = { ...this.state, updatedAt: Date.now() };
    if (this.editable) writeJSON(`state.${this.id}`, this.state);
    this.bump();
  }

  /** Drop local overrides DiceCloud has caught up with (unless a write is still in flight). */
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
   * we can't write to DiceCloud, so the sheet can say so.
   */
  apply(changes: StateChange[]): string[] {
    const needsDiceCloud: string[] = [];
    if (!this.char || !this.editable || !changes.length) return needsDiceCloud;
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
          if (prop.type === "buff") {
            // Last line against a second copy: two quick clicks both got here
            if (activeCopies(this.char, prop).length || this.isApplying(prop._id)) break;
            if (this.canWrite) this.markApplying(prop._id);
          }
          if (this.canWrite) {
            this.write([prop._id], change.title, () => this.writer().doAction(this.id, prop._id, this.token));
          } else {
            needsDiceCloud.push(change.title);
          }
          break;
        }
        case "event":
          this.rest(change.eventName, false);
          break;
        case "concentration":
          this.state = {
            ...this.state,
            concentration: { name: change.name, propId: change.propId, since: Date.now() },
            concentrationChecks: [],
          };
          break;
      }
    }
    this.saveState();
    return needsDiceCloud;
  }

  /** Damage (positive), restore (negative) or set an attribute. */
  changeAttribute(propId: string, operation: "increment" | "set", value: number, title?: string, save = true) {
    if (!this.char || !this.editable) return;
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
    const parts = distributeHealth(this.char, this.view, amount);
    for (const part of parts) {
      this.changeAttribute(part.propId, "increment", part.increment, amount > 0 ? "Damage" : "Healing", false);
      // later parts must see this part's result
      this.cached = undefined;
    }
    if (amount < 0 && this.state.deathSaves.successes + this.state.deathSaves.failures > 0) {
      this.state = { ...this.state, deathSaves: { successes: 0, failures: 0 } };
    }
    if (amount > 0) this.tookDamage(amount);
    if (save) this.saveState();
  }

  /** Damage while concentrating calls for a Constitution save; dropping to 0 HP ends it. */
  private tookDamage(damage: number) {
    if (!this.state.concentration || damage <= 0) return;
    this.cached = undefined;
    const hp = this.sheet?.hp;
    if (hp && (Number(hp.value) || 0) <= 0) {
      this.state = { ...this.state, concentration: undefined, concentrationChecks: [] };
      return;
    }
    const checks = [...(this.state.concentrationChecks ?? []), { dc: concentrationDC(damage), damage, at: Date.now() }];
    this.state = { ...this.state, concentrationChecks: checks.slice(-5) };
  }

  /** Stop concentrating (the spell ends, or the save failed). */
  endConcentration() {
    if (!this.editable || !this.state.concentration) return;
    this.state = { ...this.state, concentration: undefined, concentrationChecks: [] };
    this.saveState();
  }

  /** Record the result of the oldest pending concentration save. */
  resolveConcentrationCheck(kept: boolean) {
    if (!this.editable) return;
    const [, ...rest] = this.state.concentrationChecks ?? [];
    this.state = kept
      ? { ...this.state, concentrationChecks: rest }
      : { ...this.state, concentration: undefined, concentrationChecks: [] };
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
  private hitDiceRecovery(): { prop: DCProp; value: number }[] {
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

  /** End a buff (or remove any property) in DiceCloud. */
  removeBuff(prop: DCProp) {
    if (!this.canWrite) return;
    this.write([prop._id], propTitle(prop), () => this.writer().removeProperty(prop._id, this.token));
  }

  /** End an effect: remove each of the copies given (all of them, or the extra ones). */
  endEffect(copies: DCProp[]) {
    for (const copy of copies) this.removeBuff(copy);
  }

  /**
   * Whether an effect was just sent to DiceCloud to apply and its copy hasn't
   * arrived yet. Counts as active, so a quick second click can't add another.
   */
  isApplying = (templateId: string): boolean => {
    const since = this.applying.get(templateId);
    if (since === undefined) return false;
    const template = this.char?.byId.get(templateId);
    if (Date.now() - since > APPLY_WAIT_MS || !template || activeCopies(this.char!, template).length) {
      this.applying.delete(templateId);
      return false;
    }
    return true;
  };

  /**
   * Forget effects whose copy has arrived. Done on every update: while a copy
   * is on, nothing else asks, and a note left over would make the effect look
   * on its way again after it's ended.
   */
  private settleApplying() {
    for (const templateId of [...this.applying.keys()]) {
      const template = this.char?.byId.get(templateId);
      if (!template || activeCopies(this.char!, template).length) this.applying.delete(templateId);
    }
  }

  private markApplying(templateId: string) {
    this.applying.set(templateId, Date.now());
    // If DiceCloud never sends the copy, the button comes back after the wait
    setTimeout(() => {
      if (!this.disposed) this.bump();
    }, APPLY_WAIT_MS + 50);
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
    return n;
  }

  /** Send the changes tracked in Owlbear to DiceCloud (after logging in, or after a failed save). */
  saveLocalChanges() {
    if (!this.char || !this.canWrite) return;
    const char = this.char;
    this.setStatus({ syncError: undefined });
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
    this.state = { ...emptyState(), deathSaves: this.state.deathSaves };
    this.status = { ...this.status, syncError: undefined };
    this.saveState();
  }

  /** Effects on the character in DiceCloud itself: its buffs, and its switches that are on ("Raging"). */
  ownEffects(): string[] {
    const sheet = this.sheet;
    if (!sheet) return [];
    const on = sheet.toggles.filter((t) => t.enabled || (!t.disabled && t.condition?.value));
    return [...sheet.buffs, ...on].map((p) => propTitle(p));
  }

  vitals(): Vitals {
    const sheet = this.sheet;
    if (!sheet) return {};
    const dex = Number(sheet.abilities.find((a) => a.variableName === "dexterity")?.modifier);
    const has = [...new Set(this.ownEffects().filter(changesNumbers).map(situationKey))].sort();
    return {
      hp: sheet.hp ? Number(sheet.hp.value) || 0 : undefined,
      maxHp: sheet.hp ? Number(sheet.hp.total) || 0 : undefined,
      tempHp: sheet.tempHp ? Number(sheet.tempHp.value) || 0 : undefined,
      ac: sheet.ac,
      init: sheet.initiative?.bonus,
      initAdv: sheet.initiative?.advantage || undefined,
      dex: Number.isFinite(dex) ? dex : undefined,
      has: has.length ? has : undefined,
    };
  }

  /** Set HP and temp HP to absolute values (used when a token's HP is edited). */
  setVitals(v: { hp?: number; tempHp?: number }) {
    const sheet = this.sheet;
    if (!sheet || !this.editable) return;
    let damage = 0;
    if (v.hp !== undefined && sheet.hp && v.hp !== Number(sheet.hp.value)) {
      damage += Math.max(0, (Number(sheet.hp.value) || 0) - v.hp);
      this.changeAttribute(sheet.hp._id, "set", v.hp, "Hit points", false);
    }
    if (v.tempHp !== undefined && sheet.tempHp && v.tempHp !== Number(sheet.tempHp.value)) {
      damage += Math.max(0, (Number(sheet.tempHp.value) || 0) - v.tempHp);
      this.setTempHitPoints(v.tempHp, false);
    }
    if (damage > 0) this.tookDamage(damage);
    this.saveState();
  }
}
