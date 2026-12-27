/**
 * Pop-out panels: any page of the extension can float over the map in its
 * own Owlbear popover, which the user drags by its title bar and resizes
 * from its edges. Owlbear moves a popover in place when it's opened again
 * with the same id, so a move doesn't reload the page. Each panel remembers
 * where it was, and panels left open come back after a reload.
 */
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { extensionPath, pluginId } from "../obr/ids";
import { readJSON, writeJSON, writeTab } from "../storage";
import { EDGE, ensureLayer } from "./dragLayer";

export { EDGE };

/** "fight", "log", "encounters", "places", "notes" (a page of the DM's vault), "music", "monsters", "party", "sheet" (the open character), "monster:<token id>", or a character's sheet (see sheetPanel). */
export type PanelKey = string;

/** A character's sheet: whose it is and from which token it was opened, if known. */
export interface SheetRef {
  characterId: string;
  itemId?: string;
  ownerId?: string;
}

export function sheetPanel(of: SheetRef): PanelKey {
  return ["sheet", of.characterId, of.ownerId ?? "", of.itemId ?? ""].join(":").replace(/:+$/, "");
}

export function readSheetPanel(key: PanelKey): SheetRef | undefined {
  const [kind, characterId, ownerId, itemId] = key.split(":");
  if (kind !== "sheet" || !characterId) return undefined;
  return { characterId, ownerId: ownerId || undefined, itemId: itemId || undefined };
}

export interface PanelGeom {
  left: number;
  top: number;
  width: number;
  height: number;
}

const SIZES: Record<string, { width: number; height: number }> = {
  fight: { width: 380, height: 560 },
  log: { width: 360, height: 520 },
  encounters: { width: 400, height: 600 },
  places: { width: 440, height: 680 },
  notes: { width: 580, height: 720 },
  // YouTube wants its player to be 200 pixels high at least
  music: { width: 380, height: 296 },
  monsters: { width: 420, height: 640 },
  party: { width: 380, height: 520 },
  sheet: { width: 440, height: 720 },
  monster: { width: 400, height: 640 },
};

export const PANEL_TITLES: Record<string, string> = {
  fight: "Turn order",
  log: "Log",
  encounters: "Encounters",
  places: "Places",
  notes: "Notes",
  music: "Music",
  monsters: "Monsters",
  party: "Party",
  sheet: "Sheet",
  monster: "Monster",
};

/** The small player (see places/music.ts), and where it's kept what it plays: nothing once its panel is closed or the room was loaded again. */
export const MUSIC = "music";
export const MUSIC_NOW = "music.now";

export const MIN_WIDTH = 260;
export const MIN_HEIGHT = 180;

function kindOf(key: PanelKey): string {
  return key.split(":")[0];
}

export function panelId(key: PanelKey): string {
  return pluginId(`panel/${key}`);
}

function panelUrl(key: PanelKey): string {
  return extensionPath(`index.html?view=panel&panel=${encodeURIComponent(key)}`);
}

const GEOM_KEY = "panels.geom";
const OPEN_KEY = "panels.open";

function allGeoms(): Record<string, PanelGeom> {
  return readJSON<Record<string, PanelGeom>>(GEOM_KEY, {});
}

/** Where a panel was last left. Monster sheets share one place. */
export function savedGeom(key: PanelKey): PanelGeom | undefined {
  const all = allGeoms();
  return all[key] ?? all[kindOf(key)];
}

export function saveGeom(key: PanelKey, geom: PanelGeom) {
  const all = allGeoms();
  all[key] = geom;
  if (key !== kindOf(key)) all[kindOf(key)] = geom;
  writeJSON(GEOM_KEY, all);
}

export function openPanels(): PanelKey[] {
  return readJSON<PanelKey[]>(OPEN_KEY, []);
}

function setOpen(key: PanelKey, open: boolean) {
  const list = openPanels().filter((k) => k !== key);
  if (open) list.push(key);
  writeJSON(OPEN_KEY, list.slice(-8));
}

// Owlbear's popovers are MUI popovers: never bigger than the window less 32 px
// each way, and kept wholly on the window (moved back if they'd go off it).
type Size = { width: number; height: number };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** Where Owlbear shows a frame of this size asked for at `at`: moved back onto the screen if it would go off it. */
export function onScreen(at: { left: number; top: number }, size: Size, screen: Size): { left: number; top: number } {
  return {
    left: Math.round(clamp(at.left, 0, Math.max(0, screen.width - size.width))),
    top: Math.round(clamp(at.top, 0, Math.max(0, screen.height - size.height))),
  };
}

/** The part of the screen panels can be dragged over: the drag layer, which stays put. */
export function layerGeom(screen: Size): PanelGeom {
  return { left: EDGE, top: EDGE, width: Math.max(1, Math.round(screen.width - 2 * EDGE)), height: Math.max(1, Math.round(screen.height - 2 * EDGE)) };
}

/** A panel at a size Owlbear can show, wholly inside the part of the screen panels can be dragged over. */
export function clampGeom(g: PanelGeom, screen: Size): PanelGeom {
  const area = layerGeom(screen);
  const width = Math.round(clamp(g.width, MIN_WIDTH, Math.max(MIN_WIDTH, area.width)));
  const height = Math.round(clamp(g.height, MIN_HEIGHT, Math.max(MIN_HEIGHT, area.height)));
  return {
    left: Math.round(clamp(g.left, area.left, Math.max(area.left, area.left + area.width - width))),
    top: Math.round(clamp(g.top, area.top, Math.max(area.top, area.top + area.height - height))),
    width,
    height,
  };
}

/** The size of Owlbear's window, to keep panels on it (a guess if Owlbear doesn't say). */
export async function screenSize(): Promise<{ width: number; height: number }> {
  return (await windowSize()) ?? { width: 1280, height: 800 };
}

/** The size of Owlbear's window as Owlbear says it, once it can (undefined if it doesn't, after a few tries). */
export async function windowSize(): Promise<{ width: number; height: number } | undefined> {
  if (!inOwlbear) return undefined;
  // Asked before Owlbear has connected to the page, it can't answer; just
  // after a room loads, it may not know yet
  await whenReady();
  for (let i = 0; i < 6; i++) {
    try {
      // (Owlbear may not answer at all yet: don't wait for it forever)
      const answer = await Promise.race([Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]), new Promise<null>((r) => setTimeout(() => r(null), 800))]);
      if (answer && answer[0] > 0 && answer[1] > 0) return { width: answer[0], height: answer[1] };
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 250 * (i + 1)));
  }
  return undefined;
}

/** A first place for a panel: down the right side, clear of Owlbear's tools. */
export function defaultGeom(key: PanelKey, screen: { width: number; height: number }, index: number): PanelGeom {
  const size = SIZES[kindOf(key)] ?? { width: 380, height: 560 };
  const width = Math.min(size.width, screen.width - 40);
  const height = Math.min(size.height, screen.height - 100);
  return { left: screen.width - width - 72 - index * 28, top: 64 + index * 28, width, height };
}

/** Panels that belong to another one, and shouldn't lie on it: a page of the vault, the small player. */
const BESIDE = ["notes", MUSIC];

/** A first place beside what's open already: of a few places, the one where it covers the least of the other panels and of the window behind the extension's button (at the top left). */
export function besideGeom(key: PanelKey, screen: Size, open: readonly PanelGeom[]): PanelGeom {
  const first = clampGeom(defaultGeom(key, screen, 0), screen);
  // A place is kept from then on: the player's is one where a page can open later
  const others = kindOf(key) === MUSIC ? [...open, clampGeom(defaultGeom("notes", screen, 0), screen)] : open;
  const window = { left: 0, top: 0, width: 456, height: 850 };
  const lefts = [first.left, ...others.map((o) => o.left - first.width - 8), window.width + 8];
  const tops = [first.top, screen.height - first.height - 40];
  const covered = (g: PanelGeom, o: PanelGeom) =>
    Math.max(0, Math.min(g.left + g.width, o.left + o.width) - Math.max(g.left, o.left)) * Math.max(0, Math.min(g.top + g.height, o.top + o.height) - Math.max(g.top, o.top));
  let best = first;
  let least = Infinity;
  for (const top of tops)
    for (const left of lefts) {
      const g = clampGeom({ ...first, left, top }, screen);
      // The window first: it's where the button was pressed. And rather the foot of a panel than its head
      const sum = 3 * covered(g, window) + others.reduce((n, o) => n + covered(g, o), 0);
      if (sum < least || (sum === least && sum > 0)) [best, least] = [g, sum];
    }
  return best;
}

function popover(key: PanelKey, g: PanelGeom) {
  return {
    id: panelId(key),
    url: panelUrl(key),
    width: g.width,
    height: g.height,
    anchorReference: "POSITION" as const,
    anchorPosition: { left: g.left, top: g.top },
    anchorOrigin: { horizontal: "LEFT" as const, vertical: "TOP" as const },
    transformOrigin: { horizontal: "LEFT" as const, vertical: "TOP" as const },
    disableClickAway: true,
    marginThreshold: 0,
    // The panel draws its own background (and hides while a copy of it is dragged)
    hidePaper: true,
  };
}

// ---------------------------------------------------------------------------
// Dragging. Owlbear changes a popover's size at once but its place a moment
// later, and a page can't tell where its frame is, so a panel's own frame
// never moves while it's seen. A see-through layer that stays put at the
// top-left only grows while a panel is dragged; a copy of the panel follows
// the pointer in it, and the panel's frame moves to the copy's place out of
// sight (see dragLayer.ts and Panel.tsx).
// ---------------------------------------------------------------------------

/** Where a panel being moved can go: anywhere inside the drag layer. */
export function clampMove(g: PanelGeom, f: PanelGeom): PanelGeom {
  return {
    ...g,
    left: Math.round(clamp(g.left, f.left, Math.max(f.left, f.left + f.width - g.width))),
    top: Math.round(clamp(g.top, f.top, Math.max(f.top, f.top + f.height - g.height))),
  };
}

/** The edges a resize pulls. */
export interface Edges {
  l?: boolean;
  t?: boolean;
  r?: boolean;
  b?: boolean;
}

/** A panel resized by pulling these edges by (dx, dy) from where they were, kept inside the drag layer. */
export function resizeGeom(start: PanelGeom, edges: Edges, dx: number, dy: number, f: PanelGeom): PanelGeom {
  const maxW = Math.max(MIN_WIDTH, f.width);
  const maxH = Math.max(MIN_HEIGHT, f.height);
  let left = start.left;
  let top = start.top;
  let right = start.left + start.width;
  let bottom = start.top + start.height;
  if (edges.r) right = clamp(right + dx, left + MIN_WIDTH, Math.max(left + MIN_WIDTH, Math.min(f.left + f.width, left + maxW)));
  if (edges.l) left = clamp(left + dx, Math.min(right - MIN_WIDTH, Math.max(f.left, right - maxW)), right - MIN_WIDTH);
  if (edges.b) bottom = clamp(bottom + dy, top + MIN_HEIGHT, Math.max(top + MIN_HEIGHT, Math.min(f.top + f.height, top + maxH)));
  if (edges.t) top = clamp(top + dy, Math.min(bottom - MIN_HEIGHT, Math.max(f.top, bottom - maxH)), bottom - MIN_HEIGHT);
  // Round the sides, not the size, so the sides that weren't pulled stay exactly where they were
  const [l, t, r, b] = [left, top, right, bottom].map(Math.round);
  return { left: l, top: t, width: r - l, height: b - t };
}

/** Clear of the other open panels' places: a little down and to the right of any it would cover exactly. */
export function clearOf(g: PanelGeom, others: readonly PanelGeom[]): PanelGeom {
  let { left, top } = g;
  for (let i = 0; i < 8 && others.some((o) => Math.abs(o.left - left) < 14 && Math.abs(o.top - top) < 14); i++) {
    left += 28;
    top += 28;
  }
  return { ...g, left, top };
}

/** Put a panel's frame exactly here (moving it in place). */
export async function placePanel(key: PanelKey, frame: PanelGeom): Promise<void> {
  await OBR.popover.open(popover(key, frame));
}

/** Pop a page out over the map (or bring it back where it was). */
export async function openPanel(key: PanelKey): Promise<void> {
  if (!inOwlbear) {
    window.open(panelUrl(key), `dcs-${key}`, "width=420,height=640");
    return;
  }
  await whenReady();
  // The drag layer first, so it lies under the panel (see dragLayer.ts)
  await ensureLayer().catch(() => undefined);
  const known = await windowSize();
  const screen = known ?? { width: 1280, height: 800 };
  const saved = savedGeom(key);
  // Not knowing the window's size, a panel goes back where it was (Owlbear
  // keeps it on the screen) rather than being kept to a guess
  const open = openPanels();
  const others = open.filter((k) => k !== key).map((k) => allGeoms()[k]).filter((o): o is PanelGeom => !!o);
  const first = () => (BESIDE.includes(kindOf(key)) ? besideGeom(key, screen, others) : defaultGeom(key, screen, open.length));
  let g = saved && !known ? saved : clampGeom(saved ?? first(), screen);
  if (known && !open.includes(key)) {
    g = clampGeom(clearOf(g, others), screen);
  }
  await OBR.popover.open(popover(key, g));
  saveGeom(key, g);
  setOpen(key, true);
}

/** A character's sheet, floating over the map: it stays open while you play. */
export function openSheet(of: SheetRef): Promise<void> {
  return openPanel(sheetPanel(of));
}

/** The bigger sheet, over everything until it's closed. */
export async function openBigSheet(of: SheetRef): Promise<void> {
  const query = [["char", of.characterId], ["item", of.itemId], ["owner", of.ownerId]].filter((p): p is [string, string] => !!p[1]);
  const url = extensionPath(`index.html?view=sheet&${query.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`);
  if (!inOwlbear) {
    window.open(url, "_blank");
    return;
  }
  await whenReady();
  await OBR.modal.open({ id: pluginId("sheet-modal"), url, width: 860, height: 900 });
}

export async function closePanel(key: PanelKey): Promise<void> {
  setOpen(key, false);
  if (key === MUSIC) writeTab(MUSIC_NOW, null);
  if (!inOwlbear) {
    window.close();
    return;
  }
  await OBR.popover.close(panelId(key));
}

/** Background page: open again the panels that were open before a reload. */
export async function restorePanels(allowed: (key: PanelKey) => boolean): Promise<void> {
  for (const key of openPanels()) {
    if (!allowed(key)) {
      setOpen(key, false);
      continue;
    }
    await openPanel(key).catch(() => undefined);
  }
}
