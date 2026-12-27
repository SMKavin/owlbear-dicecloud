/**
 * The pages of the DM's GM Vault. That extension keeps them where ours can't
 * read them, but the DM can give us the file once: the backup it saves, or
 * the file the vault was made from. It's kept in this browser, for this
 * room, and nothing of it goes into the scene or to anybody else.
 */
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear } from "../obr/env";
import { dmDelMany, dmGet, dmSet, dmSetMany, notifyDm } from "./store";

export interface VaultPage {
  id: string;
  name: string;
  /** The folders it's in, the outermost first. */
  path: string[];
  /** Its address, if the file has only that: a page of Notion, or another website. */
  url?: string;
  /** Only these kinds of blocks of a Notion page are shown (chosen in GM Vault). */
  blockTypes?: string[];
}

/** The list of pages. Their texts are kept one by one beside it: a whole campaign is a lot to read at once. */
export interface Vault {
  /** The file it's from, and when it was loaded. */
  file: string;
  at: number;
  pages: VaultPage[];
}

export interface VaultFile {
  pages: VaultPage[];
  /** The texts (HTML, not cleaned) by the page's id. */
  texts: Map<string, string>;
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

type Dict = Record<string, unknown>;
const isDict = (x: unknown): x is Dict => !!x && typeof x === "object" && !Array.isArray(x);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const words = (x: unknown) => (typeof x === "string" ? x.trim().replace(/\s+/g, " ") : "");
const holds = (x: Dict) => ["categories", "items", "pages"].some((k) => Array.isArray(x[k]));

/**
 * A file of GM Vault: folders in folders with pages in them, each with its
 * text (`htmlContent`) or an address (`url`). Both of its shapes are read:
 * `items` with folders and pages mixed, and the older `pages` beside
 * `categories`.
 */
export function readVault(source: string): VaultFile {
  const text = source.replace(/^\uFEFF/, "").trim();
  if (/^-\s+["']?name["']?\s*:/m.test(text) && !text.startsWith("{")) throw new Error("This is a text with the keys of a scene. It goes under “Paste keys” on the Places page.");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("This isn't a file of GM Vault, or it's only a part of one. In GM Vault, Settings has “Backup GM Vault”: it saves the right one.");
  }
  // The folders may lie one level further in
  const root = isDict(data) && !holds(data) ? (Object.values(data).find((v) => isDict(v) && holds(v)) ?? data) : data;
  const out: VaultFile = { pages: [], texts: new Map() };
  const taken = new Set<string>();

  const page = (x: Dict, path: string[]) => {
    const name = words(x.name);
    const url = typeof x.url === "string" ? x.url.trim() : "";
    const html = typeof x.htmlContent === "string" && x.htmlContent.trim() ? x.htmlContent : "";
    if (!name || (!url && !html)) return;
    // Without an id of its own, one that's the same the next time the file is loaded
    const own = words(x.id) || ["page", ...path, name].join("/");
    let id = own;
    for (let n = 2; taken.has(id); n++) id = `${own}/${n}`;
    taken.add(id);
    const types = list(x.blockTypes).filter((t): t is string => typeof t === "string");
    out.pages.push({ id, name, path, ...(html ? {} : { url }), ...(!html && types.length ? { blockTypes: types } : {}) });
    if (html) out.texts.set(id, html);
  };
  const folder = (x: Dict, path: string[]) => {
    const name = words(x.name);
    const inside = name ? [...path, name] : path;
    for (const i of list(x.items)) if (isDict(i)) entry(i, inside);
    for (const p of list(x.pages)) if (isDict(p)) page(p, inside);
    for (const c of list(x.categories)) if (isDict(c)) folder(c, inside);
  };
  const entry = (x: Dict, path: string[]) => (x.type === "category" || holds(x) ? folder(x, path) : page(x, path));

  if (isDict(root)) folder({ ...root, name: "" }, []);
  else for (const x of list(root)) if (isDict(x)) entry(x, []);
  if (!out.pages.length) throw new Error("There are no pages in this file. In GM Vault, Settings has “Backup GM Vault”: it saves a file with all of them.");
  return out;
}

// ---------------------------------------------------------------------------
// Kept in this browser
// ---------------------------------------------------------------------------

/** GM Vault has a vault for each room, so this has too. */
const here = () => (inOwlbear ? OBR.room.id : "local");
const listKey = () => `vault:${here()}`;
const textKey = (id: string) => `vault:${here()}/${id}`;

export async function loadVault(): Promise<Vault | undefined> {
  return dmGet<Vault>(listKey());
}

export async function pageText(id: string): Promise<string | undefined> {
  return dmGet<string>(textKey(id));
}

/**
 * Keep a file's pages. A page that was there before is replaced, and those
 * that aren't in this file stay: a DM can have a file for each adventure.
 * Returns how many stayed.
 */
export async function saveVault(file: string, read: VaultFile): Promise<number> {
  const before = (await loadVault())?.pages ?? [];
  const now = new Set(read.pages.map((p) => p.id));
  const stay = before.filter((p) => !now.has(p.id));
  await dmSetMany([...read.texts].map(([id, html]) => [textKey(id), html]));
  await dmSet(listKey(), { file, at: Date.now(), pages: [...read.pages, ...stay] } satisfies Vault);
  await dmDelMany(read.pages.filter((p) => !read.texts.has(p.id)).map((p) => textKey(p.id)));
  notifyDm("vault");
  return stay.length;
}

/** Forget these pages, or all of them. */
export async function forgetPages(gone?: (p: VaultPage) => boolean): Promise<void> {
  const vault = await loadVault();
  if (!vault) return;
  const stay = gone ? vault.pages.filter((p) => !gone(p)) : [];
  const ids = new Set(stay.map((p) => p.id));
  if (stay.length) await dmSet(listKey(), { ...vault, pages: stay } satisfies Vault);
  await dmDelMany([...(stay.length ? [] : [listKey()]), ...vault.pages.filter((p) => !ids.has(p.id)).map((p) => textKey(p.id))]);
  notifyDm("vault");
}

// ---------------------------------------------------------------------------
// Finding a page
// ---------------------------------------------------------------------------

const plain = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
/** Only letters and digits: a page's name is typed without its emoji and commas. */
const bare = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");

/** The page a key names: by its name, with its folder in front ("The Old Mill / The Yard"), or by how its name begins if only one does. */
export function findPage(pages: readonly VaultPage[], name: string): VaultPage | undefined {
  const [full, letters] = [plain(name), bare(name)];
  if (!letters) return undefined;
  const exact = pages.find((p) => plain(p.name) === full) ?? pages.find((p) => bare(p.name) === letters);
  if (exact) return exact;
  const inFolder = pages.find((p) => p.path.some((_, i) => bare([...p.path.slice(i), p.name].join("")) === letters));
  if (inFolder) return inFolder;
  const begin = letters.length >= 3 ? pages.filter((p) => bare(p.name).startsWith(letters)) : [];
  return begin.length === 1 ? begin[0] : undefined;
}

/** Pages whose name (or folder) has every word of a search in it. */
export function searchPages(pages: readonly VaultPage[], query: string): VaultPage[] {
  const parts = plain(query).split(" ").filter(Boolean);
  if (!parts.length) return [];
  const named = (p: VaultPage) => parts.every((w) => plain(p.name).includes(w));
  const placed = (p: VaultPage) => parts.every((w) => plain([...p.path, p.name].join(" ")).includes(w));
  return [...pages.filter(named), ...pages.filter((p) => !named(p) && placed(p))];
}
