/**
 * A stand-in for Owlbear in tests: a scene with tokens, the players at the
 * table, and broadcasts. Use it with
 *   vi.mock("@owlbear-rodeo/sdk", () => import("./fakeOwlbear"));
 * What's read is a copy, as it is in Owlbear, where everything goes by
 * message.
 */
import type { Item } from "@owlbear-rodeo/sdk";

export interface FakePlayer {
  id: string;
  name: string;
  color: string;
  role: "GM" | "PLAYER";
  connectionId: string;
  metadata: Record<string, unknown>;
  selection?: string[];
}

type Listener<T> = (x: T) => void;

function freeze<T>(x: T): T {
  if (x && typeof x === "object" && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const v of Object.values(x)) freeze(v);
  }
  return x;
}
const copy = <T>(x: T): T => structuredClone(x);

class Table {
  items: Item[] = [];
  metadata: Record<string, unknown> = {};
  sceneReady = true;
  me: FakePlayer = { id: "gm", name: "Gina", color: "#f00", role: "GM", connectionId: "conn-gm", metadata: {}, selection: [] };
  others: FakePlayer[] = [];
  notices: string[] = [];
  local: Item[] = [];
  scale = { raw: "5ft", parsed: { multiplier: 5, unit: "ft", digits: 0 } };
  measurement = "CHEBYSHEV";
  /** Every broadcast sent from here. */
  sent: { channel: string; data: any; destination: string }[] = [];
  /** How often items were written. */
  writes = 0;
  private onItems = new Set<Listener<Item[]>>();
  private onMeta = new Set<Listener<Record<string, unknown>>>();
  private onReady = new Set<Listener<boolean>>();
  private onParty = new Set<Listener<FakePlayer[]>>();
  private onMe = new Set<Listener<FakePlayer>>();
  private onMessage = new Map<string, Set<Listener<{ data: unknown; connectionId: string }>>>();
  private busy = 0;

  reset() {
    this.items = [];
    this.metadata = {};
    this.sceneReady = true;
    this.me = { id: "gm", name: "Gina", color: "#f00", role: "GM", connectionId: "conn-gm", metadata: {}, selection: [] };
    this.others = [];
    this.notices = [];
    this.local = [];
    this.scale = { raw: "5ft", parsed: { multiplier: 5, unit: "ft", digits: 0 } };
    this.measurement = "CHEBYSHEV";
    this.sent = [];
    this.writes = 0;
  }

  private later(fn: () => void) {
    this.busy += 1;
    setTimeout(() => {
      this.busy -= 1;
      fn();
    }, 0);
  }

  /** Everything set off so far has been worked through. */
  async settle(ms = 0) {
    const until = Date.now() + ms;
    for (let quiet = 0; quiet < 6 || Date.now() < until; ) {
      await new Promise((r) => setTimeout(r, 1));
      quiet = this.busy ? 0 : quiet + 1;
    }
  }

  item(id: string): Item {
    const found = this.items.find((i) => i.id === id);
    if (!found) throw new Error(`No item ${id}`);
    return found;
  }

  setItems(items: Item[]) {
    this.items = freeze(copy(items));
    this.tellItems();
  }

  /** Somebody else changes a token. */
  edit(id: string, fn: (item: Item) => void) {
    const next = copy(this.items);
    for (const i of next) if (i.id === id) fn(i);
    this.setItems(next);
  }

  private tellItems() {
    this.later(() => {
      for (const l of this.onItems) l(copy(this.items));
    });
  }

  /** A message from somebody else's browser. */
  say(channel: string, data: unknown, from: FakePlayer) {
    this.later(() => {
      for (const l of this.onMessage.get(channel) ?? []) l({ data: copy(data), connectionId: from.connectionId });
    });
  }

  changeParty(players: FakePlayer[]) {
    this.others = players;
    this.later(() => {
      for (const l of this.onParty) l(copy(players));
    });
  }

  openScene(ready: boolean) {
    this.sceneReady = ready;
    this.later(() => {
      for (const l of this.onReady) l(ready);
    });
  }

  private pick(what: unknown): Item[] {
    if (what === undefined) return this.items;
    if (typeof what === "function") return this.items.filter(what as (i: Item) => boolean);
    const ids = new Set((what as (string | Item)[]).map((x) => (typeof x === "string" ? x : x.id)));
    return this.items.filter((i) => ids.has(i.id));
  }

  private listen<T>(set: Set<Listener<T>>, l: Listener<T>) {
    set.add(l);
    return () => void set.delete(l);
  }

  readonly obr = {
    isAvailable: true,
    isReady: true,
    onReady: (fn: () => void) => fn(),
    room: { id: "room" },
    player: {
      getId: async () => this.me.id,
      getName: async () => this.me.name,
      getColor: async () => this.me.color,
      getRole: async () => this.me.role,
      getConnectionId: async () => this.me.connectionId,
      getSelection: async () => this.me.selection,
      getMetadata: async () => copy(this.me.metadata),
      setMetadata: async (m: Record<string, unknown>) => {
        this.me.metadata = { ...this.me.metadata, ...copy(m) };
      },
      onChange: (l: Listener<FakePlayer>) => this.listen(this.onMe, l),
    },
    party: {
      getPlayers: async () => copy(this.others),
      onChange: (l: Listener<FakePlayer[]>) => this.listen(this.onParty, l),
    },
    broadcast: {
      sendMessage: async (channel: string, data: unknown, options: { destination?: string } = {}) => {
        const destination = options.destination ?? "REMOTE";
        this.sent.push({ channel, data: copy(data), destination });
        if (destination === "REMOTE") return;
        this.say(channel, data, this.me);
      },
      onMessage: (channel: string, l: Listener<{ data: unknown; connectionId: string }>) => {
        if (!this.onMessage.has(channel)) this.onMessage.set(channel, new Set());
        return this.listen(this.onMessage.get(channel)!, l);
      },
    },
    notification: {
      show: async (text: string) => {
        this.notices.push(text);
        return "n";
      },
    },
    scene: {
      isReady: async () => this.sceneReady,
      onReadyChange: (l: Listener<boolean>) => this.listen(this.onReady, l),
      getMetadata: async () => copy(this.metadata),
      setMetadata: async (m: Record<string, unknown>) => {
        const next = { ...this.metadata, ...copy(m) };
        for (const [k, v] of Object.entries(next)) if (v === undefined) delete next[k];
        this.metadata = next;
        this.later(() => {
          for (const l of this.onMeta) l(copy(this.metadata));
        });
      },
      onMetadataChange: (l: Listener<Record<string, unknown>>) => this.listen(this.onMeta, l),
      items: {
        getItems: async (what?: unknown) => {
          if (!this.sceneReady) throw new Error("No scene");
          return copy(this.pick(what));
        },
        updateItems: async (what: unknown, fn: (drafts: Item[]) => void) => {
          if (!this.sceneReady) throw new Error("No scene");
          await Promise.resolve();
          const drafts = copy(this.pick(what));
          fn(drafts);
          this.writes += 1;
          const changed = new Map(drafts.map((d) => [d.id, d]));
          this.items = freeze(this.items.map((i) => changed.get(i.id) ?? i));
          this.tellItems();
        },
        addItems: async (items: Item[]) => {
          if (!this.sceneReady) throw new Error("No scene");
          this.writes += 1;
          this.items = freeze([...this.items, ...copy(items)]);
          this.tellItems();
        },
        deleteItems: async (ids: string[]) => {
          this.items = freeze(this.items.filter((i) => !ids.includes(i.id)));
          this.tellItems();
        },
        onChange: (l: Listener<Item[]>) => this.listen(this.onItems, l),
      },
      /** Squares of 100, 5 feet each. */
      grid: {
        getDpi: async () => 100,
        getScale: async () => this.scale,
        getMeasurement: async () => this.measurement,
      },
      /** What only this browser sees. */
      local: {
        getItems: async (what?: unknown) => copy(typeof what === "function" ? this.local.filter(what as (i: Item) => boolean) : this.local),
        addItems: async (items: Item[]) => void (this.local = [...this.local, ...copy(items)]),
        deleteItems: async (ids: string[]) => void (this.local = this.local.filter((i) => !ids.includes(i.id))),
      },
    },
  };
}

export const table = new Table();
export const isImage = (i: { type: string }) => i.type === "IMAGE";
export const buildImage = () => {
  throw new Error("Not in tests");
};
/** Drawings: whatever they're told, as it was told. */
const drawing = (type: string) => () => {
  const item: Record<string, unknown> = { type, id: `${type}-${Math.random()}`, metadata: {}, visible: true };
  const b: Record<string, unknown> = new Proxy(
    {},
    {
      get: (_, k) =>
        k === "build"
          ? () => ({ ...item })
          : (v: unknown) => {
              item[String(k)] = v;
              return b;
            },
    },
  );
  return b;
};
export const buildShape = drawing("SHAPE");
export const buildCurve = drawing("CURVE");
export const buildText = drawing("TEXT");
export default table.obr;
