import { createStore, get, set, del } from "idb-keyval";
import type { ApiCreatureResponse } from "./dicecloud/types";

const PREFIX = "dcs.";

export function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Save something in this browser. False when it couldn't be (storage is full, or off). */
export function writeJSON(key: string, value: unknown): boolean {
  try {
    if (value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn("Couldn't save to local storage", err);
    return false;
  }
}

/** Names of what's saved that start like this, without this extension's own prefix. */
export function savedKeys(start: string): string[] {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX + start))
      .map((k) => k.slice(PREFIX.length));
  } catch {
    return [];
  }
}

export function removeKey(key: string) {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    /* ignore */
  }
}

/** The same for this tab alone: two tabs of the same room each play their own music. (onStorageKey hears of these too.) */
export function readTab<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeTab(key: string, value: unknown) {
  try {
    sessionStorage.setItem(PREFIX + key, JSON.stringify(value ?? null));
  } catch (err) {
    console.warn("Couldn't save to session storage", err);
  }
}

/** Listen for changes made by other frames of this extension (popover, modal, background). */
export function onStorageKey(key: string, listener: () => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key === PREFIX + key || e.key === null) listener();
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

let idbStore: ReturnType<typeof createStore> | undefined;
function store() {
  if (!idbStore) idbStore = createStore("dicecloud-sheets", "characters");
  return idbStore;
}

/** Cached raw API responses so sheets open instantly and work offline. */
export async function loadSnapshot(id: string): Promise<{ data: ApiCreatureResponse; fetchedAt: number } | undefined> {
  try {
    return (await get(`char:${id}`, store())) as { data: ApiCreatureResponse; fetchedAt: number } | undefined;
  } catch {
    return undefined;
  }
}

export async function saveSnapshot(id: string, data: ApiCreatureResponse, fetchedAt: number) {
  try {
    await set(`char:${id}`, { data, fetchedAt }, store());
    // Lets the background page (another frame) know a fresh copy is in
    writeJSON(`fetched.${id}`, fetchedAt);
  } catch (err) {
    console.warn("Couldn't cache the character", err);
  }
}

export async function deleteSnapshot(id: string) {
  try {
    await del(`char:${id}`, store());
    removeKey(`fetched.${id}`);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Typed settings
// ---------------------------------------------------------------------------

export interface SavedCharacter {
  id: string;
  name: string;
  picture?: string;
  summary?: string;
  addedAt: number;
}

export interface Account {
  userId: string;
  token: string;
  username?: string;
  tokenExpires?: string;
}

export interface Settings {
  /** Default visibility of rolls. */
  visibility: "public" | "gm" | "self";
  /** Use Dice+ 3D dice when it's installed. */
  use3dDice: boolean;
  /** Write HP/AC to Stat Bubbles metadata on the linked token. */
  syncBubbles: boolean;
  /** Put initiative rolls into the Initiative Tracker on the linked token. */
  syncInitiative: boolean;
  /** Save changes back to DiceCloud when logged in with edit rights. */
  writeBack: boolean;
  /** Show a notification for every roll in the room. */
  notifyRolls: boolean;
  /** Only list prepared spells. */
  preparedOnly: boolean;
  /** Count the fight's effects and conditions (Bless, Poisoned) in the sheet's rolls, AC and speed. */
  fightEffects: boolean;
  /** After a spell or feature is used, put its effect on somebody: on the character by itself, or asking who it's on. */
  placeEffects: boolean;
  /** A small window on the map when there's something to roll. */
  rollPrompts: boolean;
  /** Tell this player when it's their turn, and when they're next. */
  turnNotices: boolean;
  /** Move this player's map to whoever's turn it is. */
  followTurn: boolean;
  dicecloudUrl: string;
}

export const DEFAULT_SETTINGS: Settings = {
  visibility: "public",
  use3dDice: true,
  syncBubbles: true,
  syncInitiative: false,
  writeBack: true,
  notifyRolls: true,
  preparedOnly: false,
  fightEffects: true,
  placeEffects: true,
  rollPrompts: true,
  turnNotices: true,
  followTurn: false,
  dicecloudUrl: "https://dicecloud.com",
};

export function loadSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...readJSON<Partial<Settings>>("settings", {}) };
}

export function saveSettings(settings: Settings) {
  writeJSON("settings", settings);
}

export function loadCharacters(): SavedCharacter[] {
  return readJSON<SavedCharacter[]>("characters", []);
}

export function saveCharacters(list: SavedCharacter[]) {
  writeJSON("characters", list);
}

export function loadAccount(): Account | undefined {
  const account = readJSON<Account | null>("account", null);
  if (!account?.token) return undefined;
  if (account.tokenExpires && Date.parse(account.tokenExpires) < Date.now()) return undefined;
  return account;
}

export function saveAccount(account: Account | undefined) {
  writeJSON("account", account ?? undefined);
}
