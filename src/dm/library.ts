/**
 * The monster library: the stat blocks that ship with the extension (open
 * licences, see public/monsters/CREDITS.md) plus the DM's own monsters.
 * The shipped files are fetched once and kept in IndexedDB, so the library
 * opens instantly afterwards and works offline.
 */
import { extensionPath } from "../obr/ids";
import { Monster, checkMonster, crLabel } from "./monster";
import { dmGet, dmSet, newId, notifyDm } from "./store";

export interface LibrarySource {
  id: string;
  name: string;
  license: string;
  count: number;
}

/** One line of the search list. */
export interface MonsterEntry {
  id: string;
  name: string;
  cr: number;
  type: string;
  size: string;
  hp: number;
  ac: number;
  source: string;
  custom?: boolean;
}

interface IndexFile {
  v: number;
  version: string;
  sources: LibrarySource[];
  list: [string, string, number, string, string, number, number, number][];
}

export interface LibraryIndex {
  version: string;
  sources: LibrarySource[];
  entries: MonsterEntry[];
}

export const CUSTOM_SOURCE: LibrarySource = { id: "custom", name: "Your monsters", license: "", count: 0 };

let indexPromise: Promise<LibraryIndex> | undefined;

/** Fill in what the shipped files leave out to stay small. */
function normalize(m: Monster): Monster {
  for (const group of [m.actions, m.bonusActions, m.reactions, m.legendaryActions, m.lairActions, m.traits]) {
    for (const a of group ?? []) {
      a.desc ??= "";
      for (const atk of a.attacks ?? []) atk.damage ??= [];
    }
  }
  m.speed ??= {};
  return m;
}
const sourceCache = new Map<string, Promise<Map<string, Monster>>>();

async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(extensionPath(path), { cache: "no-cache" });
  if (!res.ok) throw new Error(`Couldn't load ${path} (${res.status})`);
  return (await res.json()) as T;
}

function toIndex(file: IndexFile): LibraryIndex {
  return {
    version: file.version,
    sources: file.sources,
    entries: file.list.map(([id, name, cr, type, size, hp, ac, src]) => ({
      id,
      name,
      cr,
      type,
      size,
      hp,
      ac,
      source: file.sources[src]?.id ?? "",
    })),
  };
}

/** The shipped library's list. Uses the saved copy when the network is down. */
export function loadIndex(): Promise<LibraryIndex> {
  if (!indexPromise) {
    indexPromise = (async () => {
      try {
        const file = await fetchJson<IndexFile>("monsters/index.json");
        void dmSet("lib:index", file);
        return toIndex(file);
      } catch (err) {
        const saved = await dmGet<IndexFile>("lib:index");
        if (saved) return toIndex(saved);
        indexPromise = undefined;
        throw err;
      }
    })();
  }
  return indexPromise;
}

/** The full stat blocks of one shipped source, from the saved copy when it's current. */
export function loadSource(sourceId: string): Promise<Map<string, Monster>> {
  let p = sourceCache.get(sourceId);
  if (!p) {
    p = (async () => {
      const index = await loadIndex();
      const key = `lib:source:${sourceId}`;
      const saved = await dmGet<{ version: string; monsters: Monster[] }>(key);
      let monsters = saved?.version === index.version ? saved.monsters : undefined;
      if (!monsters) {
        try {
          const file = await fetchJson<{ monsters: Monster[] }>(`monsters/${sourceId}.json`);
          monsters = file.monsters;
          void dmSet(key, { version: index.version, monsters });
        } catch (err) {
          if (!saved) throw err;
          monsters = saved.monsters; // an older copy beats nothing
        }
      }
      return new Map(monsters.map((m) => [m.id, normalize(m)]));
    })();
    p.catch(() => sourceCache.delete(sourceId));
    sourceCache.set(sourceId, p);
  }
  return p;
}

// ---------------------------------------------------------------------------
// The DM's own monsters
// ---------------------------------------------------------------------------

const CUSTOM_KEY = "custom-monsters";

export async function listCustom(): Promise<Monster[]> {
  return (await dmGet<Monster[]>(CUSTOM_KEY)) ?? [];
}

async function writeCustom(list: Monster[]) {
  await dmSet(CUSTOM_KEY, list);
  notifyDm("custom");
}

/** Add or update one of your monsters; it's checked first. */
export async function saveCustom(input: Monster): Promise<Monster> {
  const check = checkMonster(input);
  if (!check.monster) throw new Error(check.errors.join(" "));
  const list = await listCustom();
  const monster: Monster = { ...check.monster, id: input.id?.startsWith("custom:") ? input.id : `custom:${newId()}`, source: "custom", updatedAt: Date.now() };
  const i = list.findIndex((m) => m.id === monster.id);
  if (i >= 0) list[i] = monster;
  else list.push(monster);
  await writeCustom(list);
  return monster;
}

export async function deleteCustom(id: string): Promise<void> {
  const list = await listCustom();
  await writeCustom(list.filter((m) => m.id !== id));
}

/** Put a deleted monster back (Undo). */
export async function restoreCustom(monster: Monster): Promise<void> {
  const list = await listCustom();
  if (!list.some((m) => m.id === monster.id)) list.push(monster);
  await writeCustom(list);
}

/**
 * Add imported monsters. One with the same name as one of yours replaces it
 * when `replace` is set; otherwise it's added alongside.
 */
export async function importCustom(monsters: Monster[], replace: boolean): Promise<{ added: number; replaced: number }> {
  const list = await listCustom();
  let added = 0;
  let replaced = 0;
  for (const m of monsters) {
    const same = replace ? list.findIndex((x) => x.name.toLowerCase() === m.name.toLowerCase()) : -1;
    if (same >= 0) {
      list[same] = { ...m, id: list[same].id, source: "custom", updatedAt: Date.now() };
      replaced++;
    } else {
      list.push({ ...m, id: `custom:${newId()}`, source: "custom", updatedAt: Date.now() });
      added++;
    }
  }
  await writeCustom(list);
  return { added, replaced };
}

/** A library monster copied into your own, to change it. */
export function copyAsCustom(m: Monster): Monster {
  return { ...JSON.parse(JSON.stringify(m)), id: "", source: "custom", name: `${m.name} (copy)` };
}

export function entryOf(m: Monster): MonsterEntry {
  return { id: m.id, name: m.name, cr: m.cr, type: m.type, size: m.size, hp: m.hp, ac: m.ac, source: m.source, custom: m.source === "custom" };
}

// ---------------------------------------------------------------------------
// Looking monsters up and searching
// ---------------------------------------------------------------------------

/** A monster by id, from your own or the shipped library. */
export async function getMonster(id: string): Promise<Monster | undefined> {
  if (id.startsWith("custom:")) return (await listCustom()).find((m) => m.id === id);
  const source = id.split(":")[0];
  try {
    return (await loadSource(source)).get(id);
  } catch {
    return undefined;
  }
}

export interface MonsterQuery {
  text?: string;
  crMin?: number;
  crMax?: number;
  types?: string[];
  sizes?: string[];
  sources?: string[];
  sort?: "name" | "cr";
}

/** Search the list: every word of the text has to be in the name. */
export function searchMonsters(entries: MonsterEntry[], q: MonsterQuery): MonsterEntry[] {
  const words = (q.text ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const types = q.types?.length ? new Set(q.types) : undefined;
  const sizes = q.sizes?.length ? new Set(q.sizes) : undefined;
  const sources = q.sources?.length ? new Set(q.sources) : undefined;
  const out = entries.filter((e) => {
    if (q.crMin !== undefined && e.cr < q.crMin) return false;
    if (q.crMax !== undefined && e.cr > q.crMax) return false;
    if (types && !types.has(e.type)) return false;
    if (sizes && !sizes.has(e.size === "titanic" ? "gargantuan" : e.size)) return false;
    if (sources && !sources.has(e.custom ? "custom" : e.source)) return false;
    if (!words.length) return true;
    const name = e.name.toLowerCase();
    return words.every((w) => name.includes(w));
  });
  const text = words.join(" ");
  out.sort((a, b) => {
    if (q.sort === "cr" && a.cr !== b.cr) return a.cr - b.cr;
    // Names that start with what was typed come first
    if (text) {
      const sa = a.name.toLowerCase().startsWith(text) ? 0 : 1;
      const sb = b.name.toLowerCase().startsWith(text) ? 0 : 1;
      if (sa !== sb) return sa - sb;
    }
    if (!!a.custom !== !!b.custom) return a.custom ? -1 : 1;
    return a.name.localeCompare(b.name) || a.source.localeCompare(b.source);
  });
  return out;
}

export function entryLine(e: MonsterEntry): string {
  return `CR ${crLabel(e.cr)} · ${e.size} ${e.type}`.trim();
}
