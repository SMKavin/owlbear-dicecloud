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

/** Keep a panel on the screen: at least its title bar stays reachable. */
export function clampGeom(g: PanelGeom, screen: { width: number; height: number }): PanelGeom {
  const width = Math.round(Math.max(MIN_WIDTH, Math.min(g.width, Math.max(MIN_WIDTH, screen.width - 16))));
  const height = Math.round(Math.max(MIN_HEIGHT, Math.min(g.height, Math.max(MIN_HEIGHT, screen.height - 16))));
  const left = Math.round(Math.max(-width + 120, Math.min(g.left, screen.width - 120)));
  const top = Math.round(Math.max(0, Math.min(g.top, screen.height - 48)));
  return { left, top, width, height };
}

async function screenSize(): Promise<{ width: number; height: number }> {
  try {
    const [width, height] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
    if (width > 0 && height > 0) return { width, height };
  } catch {
    /* fall through */
  }
  return { width: 1280, height: 800 };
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
  };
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

/** Move a panel (Owlbear moves the open popover without reloading it). */
export async function movePanel(key: PanelKey, g: PanelGeom): Promise<PanelGeom> {
  const screen = await screenSize();
  const next = clampGeom(g, screen);
  await OBR.popover.open(popover(key, next));
  return next;
}

export async function resizePanel(key: PanelKey, width: number, height: number): Promise<void> {
  const id = panelId(key);
  await Promise.all([OBR.popover.setWidth(id, Math.round(width)), OBR.popover.setHeight(id, Math.round(height))]);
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
