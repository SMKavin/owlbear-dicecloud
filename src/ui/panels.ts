/**
 * Pop-out panels: any page of the extension can float over the map in its
 * own Owlbear popover, which the user drags by its title bar and resizes
 * by its corner. Owlbear moves a popover in place when it's opened again
 * with the same id, so dragging doesn't reload the page. Each panel
 * remembers where it was, and panels left open come back after a reload.
 */
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { extensionPath, pluginId } from "../obr/ids";
import { readJSON, writeJSON } from "../storage";

/** "fight", "log", "encounters", "monsters", "party", "sheet", "monster:<token id>". */
export type PanelKey = string;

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
  monsters: { width: 420, height: 640 },
  party: { width: 380, height: 520 },
  sheet: { width: 440, height: 720 },
  monster: { width: 400, height: 640 },
};

export const PANEL_TITLES: Record<string, string> = {
  fight: "Turn order",
  log: "Log",
  encounters: "Encounters",
  monsters: "Monsters",
  party: "Party",
  sheet: "Sheet",
  monster: "Monster",
};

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
/** How much smaller than the window Owlbear keeps a popover. */
export const FRAME_GAP = 32;
/** Panels stay a little smaller than that, so the frame they're dragged in is always bigger than them. */
export const PANEL_GAP = 40;

type Size = { width: number; height: number };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** Where Owlbear shows a frame of this size asked for at `at`: moved back onto the screen if it would go off it. */
export function onScreen(at: { left: number; top: number }, size: Size, screen: Size): { left: number; top: number } {
  return {
    left: Math.round(clamp(at.left, 0, Math.max(0, screen.width - size.width))),
    top: Math.round(clamp(at.top, 0, Math.max(0, screen.height - size.height))),
  };
}

/** A panel wholly on the screen at a size Owlbear can show: where Owlbear itself would put it. */
export function clampGeom(g: PanelGeom, screen: Size): PanelGeom {
  const width = Math.round(clamp(g.width, MIN_WIDTH, Math.max(MIN_WIDTH, screen.width - PANEL_GAP)));
  const height = Math.round(clamp(g.height, MIN_HEIGHT, Math.max(MIN_HEIGHT, screen.height - PANEL_GAP)));
  return { ...onScreen(g, { width, height }, screen), width, height };
}

/** The size of Owlbear's window, to keep panels on it (a guess if Owlbear doesn't say). */
export async function screenSize(): Promise<{ width: number; height: number }> {
  return (await windowSize()) ?? { width: 1280, height: 800 };
}

/** The size of Owlbear's window as Owlbear says it, once it can (undefined if it doesn't). */
export async function windowSize(): Promise<{ width: number; height: number } | undefined> {
  if (!inOwlbear) return undefined;
  // Asked before Owlbear has connected to the page, it can't answer
  await whenReady();
  try {
    const [width, height] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
    if (width > 0 && height > 0) return { width, height };
  } catch {
    /* Owlbear didn't say */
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
    // The panel draws its own background, so the popover can be bigger than
    // it while it's dragged (see dragFrame) without showing
    hidePaper: true,
  };
}

// ---------------------------------------------------------------------------
// Dragging. A panel only hears the pointer over its own frame, and Owlbear
// moves a frame a moment after it's asked to. So when a drag begins, the
// frame is made as big as Owlbear allows (see-through around the panel), the
// panel follows the pointer inside it, and the frame shrinks back around the
// panel when the drag ends (see Panel.tsx).
// ---------------------------------------------------------------------------

/**
 * The frame a panel is dragged in: as big as Owlbear allows, and placed (it
 * can sit up to 32 px from the top-left corner) to take in the panel where it
 * is. Pulling an edge, it reaches the screen's edge that way (the pointer
 * goes that way); otherwise it's as centred as it can be.
 */
export function dragFrame(g: PanelGeom, screen: Size, edges: Edges = {}): PanelGeom {
  const width = Math.max(1, Math.round(screen.width - FRAME_GAP));
  const height = Math.max(1, Math.round(screen.height - FRAME_GAP));
  const pick = (start: number, size: number, frame: number, room: number, toStart?: boolean, toEnd?: boolean) => {
    const lo = Math.max(0, start + size - frame);
    const hi = Math.max(0, Math.min(room, start));
    const want = toEnd && !toStart ? room : toStart && !toEnd ? 0 : FRAME_GAP / 2;
    return Math.round(clamp(want, lo, Math.max(lo, hi)));
  };
  return {
    left: pick(g.left, g.width, width, screen.width - width, edges.l, edges.r),
    top: pick(g.top, g.height, height, screen.height - height, edges.t, edges.b),
    width,
    height,
  };
}

/** Where a panel being moved can go: anywhere inside the frame it's dragged in. */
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

/** A panel resized by pulling these edges by (dx, dy) from where they were, kept inside the frame it's dragged in. */
export function resizeGeom(start: PanelGeom, edges: Edges, dx: number, dy: number, f: PanelGeom, screen: Size): PanelGeom {
  const maxW = Math.max(MIN_WIDTH, screen.width - PANEL_GAP);
  const maxH = Math.max(MIN_HEIGHT, screen.height - PANEL_GAP);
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
  const screen = await screenSize();
  const g = clampGeom(savedGeom(key) ?? defaultGeom(key, screen, openPanels().length), screen);
  await OBR.popover.open(popover(key, g));
  saveGeom(key, g);
  setOpen(key, true);
}

export async function closePanel(key: PanelKey): Promise<void> {
  setOpen(key, false);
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
