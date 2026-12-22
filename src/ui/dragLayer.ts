/**
 * The see-through layer pop-out panels are dragged over: a page of this site
 * in a popover of its own, which stays put at the top-left of Owlbear's
 * window and only grows and shrinks. All the panels share it.
 *
 * It's opened before the first panel, so it lies under the panels and over
 * the map: it can be made ready (grown) while the pointer is on a panel's
 * title bar without getting in that panel's way.
 *
 * Panels are pages of this site too, so they reach into the layer directly.
 */
import OBR from "@owlbear-rodeo/sdk";
import { extensionPath, pluginId } from "../obr/ids";
import type { PanelGeom } from "./panels";

/** How far in from the window's edges the layer starts (a popover can't be bigger than the window less 32 px). */
export const EDGE = 16;
const LAYER_ID = pluginId("panel-layer");
const LAYER_FILE = "drag-layer.html";
/**
 * The layer's size when no panel is dragged: a speck. (Not 1 px: Owlbear
 * sizes popovers the way MUI does, which reads 1 and less as a fraction of
 * the window, so 1 would be the whole window.)
 */
export const LAYER_IDLE = { width: 2, height: 2 };

/** Open the layer, or change its size (it never moves). */
async function sizeLayer(size: { width: number; height: number }): Promise<void> {
  await OBR.popover.open({
    id: LAYER_ID,
    url: extensionPath(LAYER_FILE),
    width: Math.max(2, Math.round(size.width)),
    height: Math.max(2, Math.round(size.height)),
    anchorReference: "POSITION",
    anchorPosition: { left: EDGE, top: EDGE },
    anchorOrigin: { horizontal: "LEFT", vertical: "TOP" },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    disableClickAway: true,
    marginThreshold: 0,
    hidePaper: true,
  });
}

export async function closeLayer(): Promise<void> {
  await OBR.popover.close(LAYER_ID);
}

/** This extension's other pages in Owlbear's window, with their place in it (later ones are on top). */
function siblings(): { w: Window; at: number }[] {
  const out: { w: Window; at: number }[] = [];
  try {
    const frames = window.parent.frames;
    for (let i = 0; i < frames.length; i++) {
      const w = frames[i];
      if (w === window) continue;
      try {
        // Throws for another site's page
        if (w.location.pathname) out.push({ w, at: i });
      } catch {
        /* not ours */
      }
    }
  } catch {
    /* no way to look */
  }
  return out;
}

const isLayer = (w: Window) => w.location.pathname.endsWith("/" + LAYER_FILE);
const isPanel = (w: Window) => w.location.search.includes("view=panel");

/** The drag layer's page, if it's open and loaded. */
export function findLayer(): Window | null {
  return siblings().find(({ w }) => isLayer(w) && w.document.readyState === "complete")?.w ?? null;
}

/** Whether the drag layer is open, loaded or not. */
export function layerIsOpen(): boolean {
  return siblings().some(({ w }) => isLayer(w));
}

/** How many other panels are open. */
export function otherPanels(): number {
  return siblings().filter(({ w }) => isPanel(w)).length;
}

/** Whether the layer lies under this page (it was opened first). */
export function layerIsBelow(): boolean {
  try {
    const frames = window.parent.frames;
    let layer = -1;
    let me = -1;
    for (let i = 0; i < frames.length; i++) {
      if (frames[i] === window) me = i;
      else {
        try {
          if (isLayer(frames[i])) layer = i;
        } catch {
          /* not ours */
        }
      }
    }
    return layer >= 0 && me >= 0 && layer < me;
  } catch {
    return false;
  }
}

/** Open the layer (small) if it isn't, before a panel opens: it must lie under the panels. */
export async function ensureLayer(): Promise<void> {
  if (!layerIsOpen()) await sizeLayer(LAYER_IDLE);
}

/**
 * Background page: a layer left behind with no panels (one closed in some
 * way its page didn't hear of) could lie over the map for good. Close it.
 */
export function watchLayer(): () => void {
  let alone = 0;
  const timer = window.setInterval(() => {
    alone = layerIsOpen() && !otherPanels() ? alone + 1 : 0;
    // (Not at once: a panel that's opening has its layer first)
    if (alone < 3) return;
    alone = 0;
    void closeLayer().catch(() => undefined);
  }, 2000);
  return () => window.clearInterval(timer);
}

// ---------------------------------------------------------------------------
// Growing and shrinking it, one request at a time (the newest wins)
// ---------------------------------------------------------------------------

let asked: { width: number; height: number } | undefined;
let sending = false;
/** When this page last asked for a bigger layer than its idle speck. */
let grownAt = 0;

function askLayerSize(size: { width: number; height: number }) {
  asked = size;
  if (sending) return;
  sending = true;
  void (async () => {
    while (asked) {
      const s = asked;
      asked = undefined;
      await sizeLayer(s).catch(() => undefined);
    }
    sending = false;
  })();
}

/** Grow the layer over this much of the screen, for this panel. */
export function growLayer(w: Window, area: PanelGeom, who: string) {
  w.document.documentElement.dataset.owner = who;
  grownAt = Date.now();
  askLayerSize(area);
}

/**
 * Make it a speck again, unless it's grown for another panel now. (One left
 * behind by a panel that has closed is anyone's to shrink.)
 */
export function shrinkLayer(w: Window, who: string) {
  const owner = w.document.documentElement.dataset.owner;
  if (owner !== who && siblings().some((s) => isPanel(s.w) && s.w.document.documentElement.dataset.panel === owner)) return;
  // Already small, and not about to grow
  if (w.innerWidth <= LAYER_IDLE.width + 1 && !sending && Date.now() - grownAt > 1000) return;
  askLayerSize(LAYER_IDLE);
}

/** Whether the layer covers this much of the screen now. */
export function covers(w: Window, area: PanelGeom): boolean {
  return w.innerWidth >= area.width - 1 && w.innerHeight >= area.height - 1;
}

// ---------------------------------------------------------------------------
// The copy of a panel in it
// ---------------------------------------------------------------------------

/** Give the layer this page's styles, so a copy of the panel looks the same. True once they've loaded. */
export function readyLayer(w: Window): boolean {
  const doc = w.document;
  const root = doc.documentElement;
  if (!root.dataset.dcsStyles) {
    for (const el of Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))) doc.head.appendChild(doc.importNode(el, true));
    root.dataset.dcsStyles = "1";
  }
  // The same page-wide classes, colours and light or dark mode (keeping the layer's own drag marks)
  for (const c of Array.from(document.documentElement.classList)) if (c !== "panel-dragging") root.classList.add(c);
  if (document.documentElement.dataset.mode) root.dataset.mode = document.documentElement.dataset.mode;
  const from = document.documentElement.style;
  for (let i = 0; i < from.length; i++) {
    const name = from[i];
    if (name.startsWith("--") && name !== "--panel-cursor") root.style.setProperty(name, from.getPropertyValue(name));
  }
  return Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).every((l) => !!(l as HTMLLinkElement).sheet);
}

/**
 * Drawn, but too faint for anyone to see: what's to be shown in a moment is
 * ready then. (At 0, browsers don't draw a thing.)
 */
export const UNSEEN = "0.001";

/** A copy of a panel in the layer. */
export interface PanelCopy {
  el: HTMLElement;
  /** Resolves once the browser has put it on the screen. */
  drawn: Promise<void>;
}

let copies = 0;

/** Resolves once the browser has drawn this for the first time (or after a while, where it can't say). */
function firstDrawn(w: Window, el: Element | null, name: string): Promise<void> {
  const frames = (n: number) =>
    new Promise<void>((resolve) => {
      const tick = () => (n-- > 0 ? w.requestAnimationFrame(tick) : resolve());
      tick();
    });
  const Observer = (w as Window & { PerformanceObserver?: typeof PerformanceObserver }).PerformanceObserver;
  if (!el || !Observer?.supportedEntryTypes?.includes("element")) return frames(5);
  el.setAttribute("elementtiming", name);
  const seen = new Promise<void>((resolve) => {
    const o = new Observer((list) => {
      if (!list.getEntries().some((e) => (e as PerformanceEntry & { identifier?: string }).identifier === name)) return;
      o.disconnect();
      resolve();
    });
    o.observe({ type: "element", buffered: true });
  });
  return Promise.race([seen, frames(18)]);
}

/** Put a copy of the panel, as it is now, in the layer: what's typed in it and how far it's scrolled, too. */
export function addCopy(panel: HTMLElement, w: Window, at: PanelGeom, area: PanelGeom, unseen = false): PanelCopy {
  const copy = w.document.importNode(panel, true) as HTMLElement;
  const from = panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select");
  const to = copy.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select");
  from.forEach((el, i) => {
    const c = to[i];
    if (!c) return;
    if (el.tagName === "SELECT") (c as HTMLSelectElement).selectedIndex = (el as HTMLSelectElement).selectedIndex;
    else if ((el as HTMLInputElement).type === "checkbox" || (el as HTMLInputElement).type === "radio") (c as HTMLInputElement).checked = (el as HTMLInputElement).checked;
    else c.value = el.value;
  });
  // Pictures are drawn with the rest, not a moment later
  copy.querySelectorAll("img").forEach((img) => (img.decoding = "sync"));
  const s = copy.style;
  s.position = "fixed";
  s.left = "0";
  s.top = "0";
  s.margin = "0";
  s.pointerEvents = "none";
  s.opacity = unseen ? UNSEEN : "";
  // Moved and faded by the graphics card, without drawing it again
  s.willChange = "transform, opacity";
  copy.setAttribute("aria-hidden", "true");
  placeCopy(copy, at, area);
  const drawn = firstDrawn(w, copy.querySelector(".panel-title"), `panel-copy-${++copies}`);
  w.document.body.appendChild(copy);
  // Scrolled as far as the panel is
  const all = [panel, ...Array.from(panel.querySelectorAll<HTMLElement>("*"))];
  const mine = [copy, ...Array.from(copy.querySelectorAll<HTMLElement>("*"))];
  all.forEach((el, i) => {
    if ((el.scrollTop || el.scrollLeft) && mine[i]) {
      mine[i].scrollTop = el.scrollTop;
      mine[i].scrollLeft = el.scrollLeft;
    }
  });
  draw(w);
  return { el: copy, drawn };
}

/** Put the copy here: on the same screen pixels Owlbear would put the panel's frame on. */
export function placeCopy(copy: HTMLElement, g: PanelGeom, area: PanelGeom) {
  const dpr = copy.ownerDocument.defaultView?.devicePixelRatio || 1;
  const from = (v: number, origin: number) => (Math.round(v * dpr) - Math.round(origin * dpr)) / dpr;
  const transform = `translate(${from(g.left, area.left)}px, ${from(g.top, area.top)}px)`;
  if (copy.style.transform !== transform) copy.style.transform = transform;
  const width = `${g.width}px`;
  const height = `${g.height}px`;
  if (copy.style.width !== width) copy.style.width = width;
  if (copy.style.height !== height) copy.style.height = height;
}

/**
 * Have the browser draw this page. It draws a page when that page itself asks
 * for a frame; a change made to it from another page of this site can go
 * undrawn until then.
 */
export function draw(w: Window) {
  w.requestAnimationFrame(() => undefined);
}
