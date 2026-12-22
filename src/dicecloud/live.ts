/**
 * Live connection to DiceCloud over DDP (Meteor's websocket protocol):
 * subscribes to a character for real-time updates and sends changes back.
 */
import { DdpClient, DdpError, DdpStatus } from "./ddp";
import { LibrarySearch } from "./library";
import type { ApiCreatureResponse } from "./types";
import { DEFAULT_DICECLOUD_URL } from "./api";

function wsUrl(httpUrl: string) {
  return httpUrl.replace(/\/+$/, "").replace(/^http/, "ws") + "/websocket";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Where a property sits: on the character itself, or inside another property. */
export interface DocRef {
  id: string;
  collection: "creatures" | "creatureProperties";
}

export class DiceCloudLive {
  readonly ddp: DdpClient;
  private loggedInToken?: string;
  private queue: Promise<unknown> = Promise.resolve();
  /** Calls waiting or under way. */
  private queued = 0;
  private idleMs = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;

  constructor(public url: string = DEFAULT_DICECLOUD_URL) {
    this.ddp = new DdpClient(wsUrl(url));
  }

  get status(): DdpStatus {
    return this.ddp.status;
  }

  onStatus(listener: (status: DdpStatus) => void) {
    return this.ddp.onStatus(listener);
  }

  async ensureLogin(token: string | undefined): Promise<string | undefined> {
    if (!token) return undefined;
    if (this.loggedInToken === token && this.ddp.userId) return this.ddp.userId;
    const userId = await this.ddp.loginWithToken(token);
    this.loggedInToken = token;
    return userId;
  }

  async logout() {
    this.loggedInToken = undefined;
    await this.ddp.logout();
  }

  /**
   * Watch a character. `onData` is called with the full character whenever
   * DiceCloud sends changes (debounced). Returns a function that stops watching.
   */
  async watch(
    creatureId: string,
    onData: (data: ApiCreatureResponse) => void,
    opts: { token?: string } = {},
  ): Promise<() => void> {
    await this.ddp.connect();
    if (opts.token) {
      try {
        await this.ensureLogin(opts.token);
      } catch (err) {
        console.warn("DiceCloud live login failed", err);
      }
    }
    const subId = await this.ddp.subscribe("singleCharacter", [creatureId]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const emit = () => {
      timer = undefined;
      if (!this.ddp.isReady(subId)) return;
      const data = this.snapshot(creatureId);
      if (data.creatures.length) onData(data);
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(emit, 250);
    };
    const stopListening = this.ddp.onChange((collection) => {
      if (collection === "creatures" || collection === "creatureProperties" || collection === "creatureVariables") {
        schedule();
      }
    });
    emit();
    return () => {
      stopListening();
      if (timer) clearTimeout(timer);
      this.ddp.unsubscribe(subId);
    };
  }

  snapshot(creatureId: string): ApiCreatureResponse {
    const creatures = [...this.ddp.collection("creatures").values()].filter((c) => c._id === creatureId);
    const creatureProperties = [...this.ddp.collection("creatureProperties").values()].filter(
      (p) => (p.root?.id ?? p.ancestors?.[0]?.id) === creatureId && !p.removed,
    );
    const creatureVariables = [...this.ddp.collection("creatureVariables").values()].filter(
      (v) => v._creatureId === creatureId,
    );
    const v3 = creatureProperties.some((p) => typeof p.parentId === "string" || p.root);
    return {
      meta: { schemaVersion: v3 ? 3 : 2 },
      creatures: creatures as any,
      creatureProperties,
      creatureVariables,
    };
  }

  // -------------------------------------------------------------------------
  // Writes. Serialized, and retried when DiceCloud's rate limiter says so.
  // -------------------------------------------------------------------------

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    this.queued += 1;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    const run = this.queue.then(fn, fn);
    this.queue = run
      .catch(() => undefined)
      .then(() => {
        this.queued -= 1;
        if (!this.queued) this.hangUpLater();
      });
    return run;
  }

  /**
   * Hang up after this long without calls. For the background page, which
   * saves something now and then: DiceCloud needn't keep a connection open
   * for it all evening. The next call connects again.
   */
  hangUpWhenIdle(ms: number): this {
    this.idleMs = ms;
    return this;
  }

  private hangUpLater() {
    if (!this.idleMs || this.idleTimer) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (!this.queued && !this.ddp.subscribed) this.ddp.close();
    }, this.idleMs);
  }

  private async callWithRetry(method: string, params: unknown, attempts = 4): Promise<any> {
    for (let i = 0; ; i++) {
      try {
        return await this.ddp.call(method, params);
      } catch (err) {
        const e = err as DdpError;
        const rateLimited = e.error === "too-many-requests" || /too many requests/i.test(e.message);
        if (rateLimited && i < attempts) {
          const wait = Number(e.details?.timeToReset) || 1500 * (i + 1);
          await sleep(Math.min(wait + 100, 10000));
          continue;
        }
        throw err;
      }
    }
  }

  /**
   * Call a DiceCloud method as the logged-in user. Calls are queued one at a
   * time: dicecloud.com allows only 5 calls per 5 seconds for most methods,
   * and changes should land in the order they were made.
   */
  call(method: string, params: Record<string, unknown>, token: string): Promise<any> {
    return this.enqueue(async () => {
      await this.ensureLogin(token);
      return this.callWithRetry(method, params);
    });
  }

  /**
   * Damage (positive), heal (negative) or set an attribute: HP, a resource, a
   * spell slot, hit dice... Same rules as DiceCloud's own damage buttons.
   */
  damageAttribute(propId: string, operation: "increment" | "set", value: number, token: string) {
    return this.call("creatureProperties.damage", { _id: propId, operation, value }, token);
  }

  /** DiceCloud's own short or long rest: resets, hit dice and rest triggers. */
  rest(creatureId: string, restType: "shortRest" | "longRest", token: string) {
    return this.call("creature.methods.rest", { creatureId, restType }, token);
  }

  /**
   * Run a property through DiceCloud's action engine. Used for buffs and buff
   * removers, so DiceCloud applies or removes the buff and recomputes the
   * sheet. The character is passed as the target so buffs aimed at "the
   * target" land on it too.
   */
  doAction(creatureId: string, propId: string, token: string) {
    return this.call("creatureProperties.doAction", { actionId: propId, targetIds: [creatureId] }, token);
  }

  /** Set an attribute's base value (how DiceCloud's own form stores e.g. temporary hit points). */
  setBaseValue(propId: string, value: number, token: string) {
    return this.call("creatureProperties.update", { _id: propId, path: ["baseValue", "calculation"], value: String(value) }, token);
  }

  updateProperty(propId: string, path: string[], value: unknown, token: string) {
    return this.call("creatureProperties.update", { _id: propId, path, value }, token);
  }

  /** Change an item's quantity by `delta` (DiceCloud clamps it at 0). */
  adjustQuantity(propId: string, delta: number, token: string) {
    // DiceCloud's "increment" takes the amount to remove
    return this.call("creatureProperties.adjustQuantity", { _id: propId, operation: "increment", value: -delta }, token);
  }

  setQuantity(propId: string, quantity: number, token: string) {
    return this.call(
      "creatureProperties.adjustQuantity",
      { _id: propId, operation: "set", value: Math.max(0, Math.round(quantity)) },
      token,
    );
  }

  /** Flip a manual toggle (DiceCloud refuses toggles that are worked out from a condition). */
  flipToggle(propId: string, token: string) {
    return this.call("creatureProperties.flipToggle", { _id: propId }, token);
  }

  equip(propId: string, equipped: boolean, token: string) {
    return this.call("creatureProperties.equip", { _id: propId, equipped }, token);
  }

  /** Soft-remove a property (DiceCloud keeps it restorable), e.g. to end a buff. */
  removeProperty(propId: string, token: string) {
    return this.call("creatureProperties.softRemove", { _id: propId }, token);
  }

  /** Bring back a property removed with removeProperty. */
  restoreProperty(propId: string, token: string) {
    return this.call("creatureProperties.restore", { _id: propId }, token);
  }

  /**
   * Add a new property (a note, a custom item) under `parentRef`: the
   * character itself or one of its properties. Returns the new property's id.
   * DiceCloud requires an `order`; it renumbers afterwards.
   */
  insertProperty(property: Record<string, unknown>, parentRef: DocRef, token: string): Promise<string> {
    return this.call("creatureProperties.insert", { creatureProperty: property, parentRef }, token);
  }

  /**
   * Copy a library node, with everything inside it, into the character under
   * `parentRef`, as DiceCloud's own add dialog does. Returns the new id.
   */
  insertFromLibrary(nodeId: string, parentRef: DocRef, order: number | undefined, token: string): Promise<string> {
    const params: Record<string, unknown> = { nodeIds: [nodeId], parentRef };
    if (order !== undefined && Number.isFinite(order)) params.order = order;
    return this.call("creatureProperties.insertPropertyFromLibraryNode", params, token);
  }

  /** Change one of the character's own fields DiceCloud lets players edit (alignment, gender...). */
  updateCreature(creatureId: string, path: string[], value: unknown, token: string) {
    return this.call("creatures.update", { _id: creatureId, path, value }, token);
  }

  /**
   * Start a library search for a character (see library.ts). Needs a login:
   * DiceCloud searches the libraries of the logged-in user.
   */
  async searchLibrary(creatureId: string, token: string): Promise<LibrarySearch> {
    await this.ensureLogin(token);
    const subId = await this.ddp.subscribeNow("searchLibraryNodes", [creatureId]);
    return new LibrarySearch(this.ddp, subId);
  }

  close() {
    this.ddp.close();
  }
}

let shared: DiceCloudLive | undefined;
export function getLive(url: string = DEFAULT_DICECLOUD_URL): DiceCloudLive {
  if (!shared || shared.url !== url) {
    shared?.close();
    shared = new DiceCloudLive(url);
  }
  return shared;
}
