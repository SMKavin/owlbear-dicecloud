/**
 * Live connection to DiceCloud over DDP (Meteor's websocket protocol):
 * subscribes to a character for real-time updates and sends changes back.
 */
import { DdpClient, DdpError, DdpStatus } from "./ddp";
import type { ApiCreatureResponse, DCProp } from "./types";
import { DEFAULT_DICECLOUD_URL } from "./api";

function wsUrl(httpUrl: string) {
  return httpUrl.replace(/\/+$/, "").replace(/^http/, "ws") + "/websocket";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DiceCloudLive {
  readonly ddp: DdpClient;
  private loggedInToken?: string;
  private queue: Promise<unknown> = Promise.resolve();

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
    return {
      meta: { schemaVersion: 3 },
      creatures: creatures as any,
      creatureProperties,
      creatureVariables,
    };
  }

  // -------------------------------------------------------------------------
  // Writes. Serialized, and retried when DiceCloud's rate limiter says so.
  // -------------------------------------------------------------------------

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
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

  /** Run a task through DiceCloud's action engine (damage an attribute, rest...). */
  runTask(creatureId: string, task: Record<string, unknown>, token: string): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureLogin(token);
      const actionId = await this.callWithRetry("actions.insertAction", {
        action: { creatureId, task, results: [], taskCount: 0, _decisions: [] },
      });
      if (!actionId) throw new Error("DiceCloud didn't create the action");
      await this.callWithRetry("actions.runAction", { actionId, decisions: [] });
    });
  }

  damageAttribute(
    creatureId: string,
    prop: DCProp,
    operation: "increment" | "set",
    value: number,
    token: string,
    title?: string,
  ) {
    return this.runTask(
      creatureId,
      {
        subtaskFn: "damageProp",
        targetIds: [creatureId],
        params: { title: title || prop.name || "Attribute", operation, value, targetProp: prop },
      },
      token,
    );
  }

  reset(creatureId: string, eventName: string, token: string) {
    return this.runTask(creatureId, { subtaskFn: "reset", eventName, targetIds: [creatureId] }, token);
  }

  applyProperty(creatureId: string, prop: DCProp, token: string) {
    return this.runTask(creatureId, { prop, targetIds: [creatureId] }, token);
  }

  updateProperty(propId: string, path: string[], value: unknown, token: string) {
    return this.enqueue(async () => {
      await this.ensureLogin(token);
      await this.callWithRetry("creatureProperties.update", { _id: propId, path, value });
    });
  }

  setQuantity(propId: string, quantity: number, token: string) {
    return this.enqueue(async () => {
      await this.ensureLogin(token);
      await this.callWithRetry("creatureProperties.adjustQuantity", {
        _id: propId,
        operation: "set",
        value: Math.max(0, Math.round(quantity)),
      });
    });
  }

  flipToggle(propId: string, token: string) {
    return this.enqueue(async () => {
      await this.ensureLogin(token);
      await this.callWithRetry("creatureProperties.flipToggle", { _id: propId });
    });
  }

  equip(propId: string, equipped: boolean, token: string) {
    return this.enqueue(async () => {
      await this.ensureLogin(token);
      await this.callWithRetry("creatureProperties.equip", { _id: propId, equipped });
    });
  }

  /** Soft-remove a property (DiceCloud keeps it restorable), e.g. to end a buff. */
  removeProperty(propId: string, token: string) {
    return this.enqueue(async () => {
      await this.ensureLogin(token);
      await this.callWithRetry("creatureProperties.softRemove", { _id: propId });
    });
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
