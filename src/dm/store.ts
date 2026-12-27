/**
 * Where the DM's own data lives: IndexedDB in the DM's browser, never in
 * Owlbear (whatever goes into the room, a scene or a token reaches every
 * player's browser). Frames of this extension tell each other when
 * something changed.
 */
import { createStore, del, entries, get, set, setMany, delMany } from "idb-keyval";

let db: ReturnType<typeof createStore> | undefined;
function store() {
  if (!db) db = createStore("dicecloud-sheets-dm", "dm");
  return db;
}

export async function dmGet<T>(key: string): Promise<T | undefined> {
  return (await get(key, store())) as T | undefined;
}

export async function dmSet(key: string, value: unknown): Promise<void> {
  await set(key, value, store());
}

export async function dmSetMany(pairs: [string, unknown][]): Promise<void> {
  if (pairs.length) await setMany(pairs, store());
}

export async function dmDel(key: string): Promise<void> {
  await del(key, store());
}

export async function dmDelMany(keys: string[]): Promise<void> {
  if (keys.length) await delMany(keys, store());
}

/** Every entry whose key starts with the prefix. */
export async function dmEntries<T>(prefix: string): Promise<[string, T][]> {
  const all = await entries(store());
  return all.filter(([k]) => typeof k === "string" && k.startsWith(prefix)) as [string, T][];
}

// ---------------------------------------------------------------------------
// Change notifications between this extension's frames
// ---------------------------------------------------------------------------

export type DmTopic = "custom" | "instances" | "combat" | "encounters" | "settings" | "rolls" | "calls" | "spoils" | "places" | "vault";

const CHANNEL = "dicecloud-sheets-dm";
let channel: BroadcastChannel | undefined;
const local = new EventTarget();

function getChannel(): BroadcastChannel | undefined {
  if (typeof BroadcastChannel === "undefined") return undefined;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL);
    channel.addEventListener("message", (e) => {
      const d = e.data as { topic?: DmTopic; id?: string };
      if (d?.topic) local.dispatchEvent(new CustomEvent(d.topic, { detail: d.id }));
    });
  }
  return channel;
}

/** Tell this frame and the others that something changed. */
export function notifyDm(topic: DmTopic, id?: string) {
  local.dispatchEvent(new CustomEvent(topic, { detail: id }));
  try {
    getChannel()?.postMessage({ topic, id });
  } catch {
    /* another frame will pick it up on its next read */
  }
}

export function onDm(topic: DmTopic, listener: (id?: string) => void): () => void {
  getChannel();
  const handler = (e: Event) => listener((e as CustomEvent).detail as string | undefined);
  local.addEventListener(topic, handler);
  return () => local.removeEventListener(topic, handler);
}

export function newId(prefix = ""): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  const raw = c?.randomUUID ? c.randomUUID().replace(/-/g, "").slice(0, 16) : Math.random().toString(36).slice(2, 18);
  return prefix + raw;
}
