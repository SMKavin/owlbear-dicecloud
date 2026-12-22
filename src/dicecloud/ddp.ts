/**
 * Minimal Meteor DDP client: enough to log in with a resume token, subscribe
 * to DiceCloud's `singleCharacter` publication for live updates and call
 * methods to write changes back.
 */

export class DdpError extends Error {
  constructor(message: string, public error?: string | number, public details?: any) {
    super(message);
  }
}

type Doc = Record<string, any> & { _id: string };

interface PendingCall {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Subscription {
  id: string;
  name: string;
  params: unknown[];
  ready: boolean;
  onReady: ((err?: Error) => void)[];
}

export type DdpStatus = "disconnected" | "connecting" | "connected" | "failed";

/** Convert EJSON values (dates, escapes) into plain JSON. */
export function fromEJSON(value: any): any {
  if (Array.isArray(value)) return value.map(fromEJSON);
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "$date") return value.$date;
    if (keys.length === 1 && keys[0] === "$escape") return fromEJSON(value.$escape);
    if (keys.length === 2 && "$type" in value && "$value" in value) return value.$value;
    const out: Record<string, any> = {};
    for (const k of keys) out[k] = fromEJSON(value[k]);
    return out;
  }
  return value;
}

/** The characters Meteor's Random.id() uses. */
const UNMISTAKABLE = "23456789ABCDEFGHJKLMNPQRSTWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * An id like Meteor's own client makes for a subscription (17 of those
 * characters). DiceCloud's library search needs it: its subscription data
 * refuses any other id with "Match failed".
 */
export function meteorId(): string {
  const bytes = new Uint8Array(17);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  let id = "";
  for (const b of bytes) id += UNMISTAKABLE[b % UNMISTAKABLE.length];
  return id;
}

export class DdpClient {
  private ws?: WebSocket;
  private nextId = 1;
  private calls = new Map<string, PendingCall>();
  private subs = new Map<string, Subscription>();
  private resumeToken?: string;
  private closedByUser = false;
  private everConnected = false;
  private reconnectDelay = 1000;
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private connectWaiters: { resolve: () => void; reject: (err: Error) => void }[] = [];
  status: DdpStatus = "disconnected";
  userId?: string;
  collections = new Map<string, Map<string, Doc>>();
  private changeListeners = new Set<(collection: string, id: string) => void>();
  private statusListeners = new Set<(status: DdpStatus) => void>();
  private reconnectListeners = new Set<() => void>();

  constructor(private url: string) {}

  onChange(listener: (collection: string, id: string) => void) {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /** Called after a reconnect, once login and subscriptions have been sent again. */
  onReconnected(listener: () => void) {
    this.reconnectListeners.add(listener);
    return () => this.reconnectListeners.delete(listener);
  }

  onStatus(listener: (status: DdpStatus) => void) {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private setStatus(status: DdpStatus) {
    this.status = status;
    this.statusListeners.forEach((l) => l(status));
  }

  /** Connect (or wait for the current connection attempt). */
  connect(timeoutMs = 15000): Promise<void> {
    if (this.status === "connected") return Promise.resolve();
    this.closedByUser = false;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new DdpError("Timed out connecting to DiceCloud"));
      }, timeoutMs);
      this.connectWaiters.push({
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      if (this.status !== "connecting") this.open();
    });
  }

  private open() {
    this.setStatus("connecting");
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch (err) {
      this.failConnect(new DdpError(`Couldn't open a connection to DiceCloud: ${(err as Error).message}`));
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this.send({ msg: "connect", version: "1", support: ["1", "pre2", "pre1"] });
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      let msg: any;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      this.handle(msg);
    };
    let handled = false;
    const onGone = () => {
      if (handled) return;
      handled = true;
      // Hung up (see close): there may be a new connection already
      if (this.ws !== ws) return;
      this.ws = undefined;
      const wasConnected = this.status === "connected";
      this.rejectAllCalls(new DdpError("Connection to DiceCloud lost"));
      for (const sub of this.subs.values()) sub.ready = false;
      if (this.closedByUser) {
        this.setStatus("disconnected");
        return;
      }
      if (!wasConnected) {
        // Never got a session: report failure and don't keep retrying in the background
        this.failConnect(new DdpError("Couldn't connect to DiceCloud's live server"));
        if (!this.everConnected) return;
      }
      this.setStatus("disconnected");
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      // Browsers follow up with a close event; some runtimes don't while still connecting
      if (ws.readyState !== WebSocket.OPEN && !handled) {
        onGone();
        ws.onerror = null;
        ws.onclose = null;
        ws.onmessage = null;
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      }
    };
    ws.onclose = onGone;
  }

  private failConnect(err: Error) {
    this.setStatus("failed");
    const waiters = this.connectWaiters.splice(0);
    waiters.forEach((w) => w.reject(err));
  }

  private scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (!this.closedByUser) this.open();
    }, delay);
  }

  close() {
    this.closedByUser = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    const ws = this.ws;
    this.ws = undefined;
    ws?.close();
    this.rejectAllCalls(new DdpError("The connection to DiceCloud was closed"));
    for (const waiter of this.connectWaiters.splice(0)) waiter.reject(new DdpError("The connection to DiceCloud was closed"));
    for (const sub of this.subs.values()) sub.ready = false;
    this.setStatus("disconnected");
  }

  /** Whether anything is being watched. */
  get subscribed(): boolean {
    return this.subs.size > 0;
  }

  private send(msg: unknown) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new DdpError("Not connected to DiceCloud");
    this.ws.send(JSON.stringify(msg));
  }

  private async onConnected() {
    this.reconnectDelay = 1000;
    const reconnected = this.everConnected;
    if (this.everConnected) {
      // The server resends everything on resubscribe; drop what we had
      this.collections.clear();
    }
    this.everConnected = true;
    this.setStatus("connected");
    // Restore login and subscriptions after a reconnect
    if (this.resumeToken) {
      try {
        await this.callRaw("login", [{ resume: this.resumeToken }]);
      } catch (err) {
        console.warn("DiceCloud re-login failed", err);
      }
    }
    for (const sub of this.subs.values()) {
      this.send({ msg: "sub", id: sub.id, name: sub.name, params: sub.params });
    }
    const waiters = this.connectWaiters.splice(0);
    waiters.forEach((w) => w.resolve());
    if (reconnected) this.reconnectListeners.forEach((l) => l());
  }

  private handle(msg: any) {
    switch (msg.msg) {
      case "connected":
        void this.onConnected();
        break;
      case "failed":
        this.failConnect(new DdpError("DiceCloud refused the connection (protocol version)"));
        break;
      case "ping":
        this.send(msg.id ? { msg: "pong", id: msg.id } : { msg: "pong" });
        break;
      case "result": {
        const call = this.calls.get(msg.id);
        if (!call) break;
        this.calls.delete(msg.id);
        clearTimeout(call.timer);
        if (msg.error) {
          const e = msg.error;
          call.reject(new DdpError(e.reason || e.message || String(e.error), e.error, e.details));
        } else {
          call.resolve(fromEJSON(msg.result));
        }
        break;
      }
      case "added":
      case "changed": {
        const coll = this.collection(msg.collection);
        const existing = coll.get(msg.id);
        const fields = fromEJSON(msg.fields || {});
        const doc: Doc = msg.msg === "added" || !existing ? { _id: msg.id, ...fields } : { ...existing, ...fields };
        for (const key of msg.cleared || []) delete doc[key];
        coll.set(msg.id, doc);
        this.emitChange(msg.collection, msg.id);
        break;
      }
      case "removed": {
        this.collection(msg.collection).delete(msg.id);
        this.emitChange(msg.collection, msg.id);
        break;
      }
      case "ready": {
        for (const id of msg.subs || []) {
          const sub = this.subs.get(id);
          if (!sub) continue;
          sub.ready = true;
          sub.onReady.splice(0).forEach((cb) => cb());
        }
        break;
      }
      case "nosub": {
        const sub = this.subs.get(msg.id);
        if (sub) {
          this.subs.delete(msg.id);
          const err = new DdpError(msg.error?.reason || msg.error?.message || "Subscription stopped", msg.error?.error);
          sub.onReady.splice(0).forEach((cb) => cb(err));
        }
        break;
      }
      default:
        break;
    }
  }

  private emitChange(collection: string, id: string) {
    this.changeListeners.forEach((l) => l(collection, id));
  }

  collection(name: string): Map<string, Doc> {
    let coll = this.collections.get(name);
    if (!coll) {
      coll = new Map();
      this.collections.set(name, coll);
    }
    return coll;
  }

  private rejectAllCalls(err: Error) {
    for (const [id, call] of this.calls) {
      clearTimeout(call.timer);
      call.reject(err);
      this.calls.delete(id);
    }
  }

  private callRaw(method: string, params: unknown[], timeoutMs = 20000): Promise<any> {
    const id = String(this.nextId++);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.calls.delete(id);
        reject(new DdpError(`DiceCloud didn't answer (${method})`));
      }, timeoutMs);
      this.calls.set(id, { resolve, reject, timer });
      try {
        this.send({ msg: "method", method, params, id });
      } catch (err) {
        clearTimeout(timer);
        this.calls.delete(id);
        reject(err as Error);
      }
    });
  }

  async call(method: string, ...params: unknown[]): Promise<any> {
    await this.connect();
    return this.callRaw(method, params);
  }

  async loginWithToken(token: string): Promise<string> {
    await this.connect();
    const result = await this.callRaw("login", [{ resume: token }]);
    this.resumeToken = token;
    this.userId = result?.id;
    return result?.id;
  }

  async logout() {
    this.resumeToken = undefined;
    this.userId = undefined;
    if (this.status === "connected") {
      try {
        await this.callRaw("logout", []);
      } catch {
        /* ignore */
      }
    }
  }

  /** Subscribe and wait until the initial data has arrived. */
  async subscribe(name: string, params: unknown[], timeoutMs = 30000): Promise<string> {
    await this.connect();
    const id = meteorId();
    const sub: Subscription = { id, name, params, ready: false, onReady: [] };
    this.subs.set(id, sub);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new DdpError("DiceCloud took too long to send the character")), timeoutMs);
      sub.onReady.push((err) => {
        clearTimeout(timer);
        if (err) reject(err);
        else resolve();
      });
      this.send({ msg: "sub", id, name, params });
    });
    return id;
  }

  /**
   * Subscribe without waiting for it to be ready, for publications that only
   * send something once told what to send (DiceCloud's library search).
   */
  async subscribeNow(name: string, params: unknown[]): Promise<string> {
    await this.connect();
    const id = meteorId();
    this.subs.set(id, { id, name, params, ready: false, onReady: [] });
    this.send({ msg: "sub", id, name, params });
    return id;
  }

  isReady(subId: string): boolean {
    return !!this.subs.get(subId)?.ready;
  }

  unsubscribe(id: string) {
    if (!this.subs.has(id)) return;
    this.subs.delete(id);
    try {
      this.send({ msg: "unsub", id });
    } catch {
      /* ignore */
    }
  }
}
