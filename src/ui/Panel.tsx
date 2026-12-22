/**
 * The frame of a pop-out panel: a title bar to drag it by, a close button,
 * and edges and corners to resize it from. The page inside is any of the
 * extension's pages.
 *
 * How a drag works. Owlbear changes a popover's size at once but its place
 * a moment later (a frame, sometimes a few hundred milliseconds), and a page
 * can't tell where its own frame is. So a panel's frame never moves while
 * the panel is seen: an exact copy of the panel in the drag layer (see
 * dragLayer.ts) follows the pointer instead, and the panel hides.
 *
 * The layer is grown over the screen, with a copy ready in it, as soon as the
 * pointer is somewhere it could take hold of the panel, so a drag starts at
 * once. The copy is moved from the layer's own animation frames: a browser
 * draws a page when that page asks for a frame, and leaves changes another
 * page makes to it undrawn.
 *
 * When the button comes up, the panel's frame moves to the copy's place out
 * of sight, a little smaller than the panel, and then back to its size: the
 * page sees that change, and Owlbear never applies a change before the move
 * asked for ahead of it, so the frame is surely there. Then the panel shows
 * again and the copy goes. A press on the copy meanwhile picks it up again.
 */
import { PointerEvent as ReactPointerEvent, ReactNode, useEffect, useRef } from "react";
import { Edges, PanelGeom, PanelKey, clampGeom, clampMove, closePanel, layerGeom, onScreen, placePanel, resizeGeom, saveGeom, savedGeom, windowSize } from "./panels";
import { PanelCopy, UNSEEN, addCopy, closeLayer, covers, draw, ensureLayer, findLayer, growLayer, layerIsBelow, otherPanels, placeCopy, readyLayer, shrinkLayer } from "./dragLayer";
import { Icon } from "./Icon";
import { inOwlbear } from "../obr/env";

/**
 * Move the panel's frame, one call at a time: a newer place replaces one
 * that hasn't been sent yet. Resolves once Owlbear has the place asked for
 * (or a newer one).
 */
function useFrameMover(panel: PanelKey) {
  const state = useRef<{ busy: boolean; next?: { g: PanelGeom; done: (() => void)[] } }>({ busy: false });
  return (g: PanelGeom): Promise<void> =>
    new Promise((resolve) => {
      const s = state.current;
      if (s.next) {
        s.next.g = g;
        s.next.done.push(resolve);
      } else s.next = { g, done: [resolve] };
      if (s.busy) return;
      void (async () => {
        s.busy = true;
        while (s.next) {
          const job = s.next;
          s.next = undefined;
          await placePanel(panel, job.g).catch(() => undefined);
          for (const d of job.done) d();
        }
        s.busy = false;
      })();
    });
}

/**
 * Resolves when this page is this size (its frame has it), or after a while
 * regardless. Within a couple of pixels: at a zoom other than 100% a browser
 * rounds a frame's size to whole screen pixels, and the page's size from that.
 */
function sizeIs(size: { width: number; height: number }, ms: number): Promise<boolean> {
  const is = () => Math.abs(window.innerWidth - size.width) <= PROBE / 3 && Math.abs(window.innerHeight - size.height) <= PROBE / 3;
  if (is()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const check = () => {
      if (is()) done(true);
    };
    const poll = window.setInterval(check, 50);
    const timer = window.setTimeout(() => done(is()), ms);
    const done = (ok: boolean) => {
      window.removeEventListener("resize", check);
      window.clearTimeout(timer);
      window.clearInterval(poll);
      resolve(ok);
    };
    window.addEventListener("resize", check);
  });
}

const same = (a: PanelGeom, b: PanelGeom) => a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
const after = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** What a press took hold of: the title bar (to move the panel) or edges (to resize it). */
type Grab = { move: true } | { edges: Edges };

/** A press, in the coordinates of the page it was made on. */
interface Press {
  pointerId: number;
  clientX: number;
  clientY: number;
  /** What holds the pointer. */
  holder: Element | null;
}

interface Drag {
  pointerId: number;
  grab: Grab;
  /** The panel when pressed, where Owlbear has it. Its frame stays there until the drag ends. */
  start: PanelGeom;
  /** The pointer then, in Owlbear's coordinates. */
  down: { x: number; y: number };
  /** Where the panel can go: the drag layer. */
  area: PanelGeom;
  /** The drag layer's page (none: the panel just moves when let go). */
  layer: Window | null;
  /** The copy of the panel in the layer, once it's there. */
  copy?: PanelCopy;
  /** The panel has made way for the copy, which goes where the pointer takes it. */
  follow: boolean;
  /** Resolves when it has. */
  shown?: Promise<void>;
  /** The pointer has moved far enough for the panel to follow it. */
  moved: boolean;
  /** The panel now. */
  now: PanelGeom;
  /** The copy is done with. */
  over: boolean;
  /** What the panel showed when the copy was made (see `version`). */
  version: number;
  /** When the pointer was last heard of. */
  seen: number;
  /** What holds the pointer (it's let go when the drag ends: the button may come up where this page doesn't hear it). */
  holder: Element | null;
  /** Stop listening to the pointer. */
  stop: () => void;
}

/** How far the pointer moves before the panel follows it (a click shouldn't nudge it). */
const SLOP = 3;
/** How long a drag can go unheard before it's taken to be over (let go out of the panel's hearing). */
const STALE_MS = 2500;
/** How long to wait for Owlbear to move or size a frame before going on anyway. */
const FRAME_WAIT_MS = 2000;
/** How much smaller the panel's frame is for a moment after it moves, so its page can tell it has moved. */
const PROBE = 8;
/** The pointer passing over a title bar doesn't grow the layer; staying on it for this long does. */
const HOVER_MS = 25;
/** The pointer left lying on a title bar for this long gives the map back. */
const HOVER_IDLE_MS = 5000;
/** The pointer this close under the title bar is probably on its way to it, and this far if it's going up. */
const NEAR_BAR = 70;
const NEARING_BAR = 260;
/** How long the copy stays under the panel once the panel shows again: until it has surely been drawn. */
const LINGER_MS = 160;
/** How long after a drop a press may go unheard: browsers drop presses on a frame that has only just moved. */
const DEAF_MS = 800;

/** Where a panel can be taken hold of. */
const HANDLES = ".panel-bar, [data-edges]";
/** ...but not by these. */
const CONTROLS = "button, input, select, textarea, a, summary";

function cursorFor(grab: Grab): string {
  if ("move" in grab) return "grabbing";
  const { l, t, r, b } = grab.edges;
  if ((l && t) || (r && b)) return "nwse-resize";
  if ((l && b) || (r && t)) return "nesw-resize";
  return l || r ? "ew-resize" : "ns-resize";
}

function setDragging(w: Window | null, cursor: string | null) {
  if (!w) return;
  const root = w.document.documentElement;
  if (cursor) {
    root.style.setProperty("--panel-cursor", cursor);
    root.classList.add("panel-dragging");
  } else root.classList.remove("panel-dragging");
}

function edgesOf(code: string): Edges {
  return { l: code.includes("l"), t: code.includes("t"), r: code.includes("r"), b: code.includes("b") };
}

/** What a press on this takes hold of, if anything. */
function grabOf(el: Element | null | undefined): Grab | undefined {
  const handle = el?.closest(HANDLES);
  if (!handle) return undefined;
  const edges = (handle as HTMLElement).dataset.edges;
  if (edges) return { edges: edgesOf(edges) };
  return el!.closest(CONTROLS) ? undefined : { move: true };
}

const SIZERS = [
  { cls: "panel-edge e", edges: "r" },
  { cls: "panel-edge w", edges: "l" },
  { cls: "panel-edge s", edges: "b" },
  { cls: "panel-edge sw", edges: "lb" },
  { cls: "panel-resize", edges: "rb" },
];

export function PanelFrame({ panel, title, actions, note, children }: { panel: PanelKey; title: ReactNode; actions?: ReactNode; note?: ReactNode; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** The panel's frame is on its way to where it was dropped. */
  const settling = useRef<{ press?: Press & { from: Window; down: boolean } } | null>(null);
  /** Where the panel was last put, while that's newer than what's saved. */
  const placed = useRef<PanelGeom | null>(null);
  /** The size of Owlbear's window, once it has said. */
  const screen = useRef<{ width: number; height: number } | null>(null);
  const scr = () => screen.current ?? { width: 1280, height: 800 };
  /** A press waiting to hear the window's size before it starts a drag. */
  const waiting = useRef<number | null>(null);
  /** The pointer is somewhere it could take hold of the panel. */
  const hover = useRef({ on: false, timer: 0, idle: 0 });
  /** A copy in the layer already, under the panel: a drag can start with it if the panel hasn't changed since. */
  const ready = useRef<{ copy: PanelCopy; layer: Window; at: PanelGeom; version: number } | null>(null);
  /** Counts changes to what the panel shows. */
  const version = useRef(0);
  /** Whether the button is down, as far as the panel heard, and when the panel was last let go. */
  const button = useRef({ down: false, droppedAt: 0 });
  /** This panel's name on the drag layer. */
  const me = useRef("");
  if (!me.current) me.current = `${panel}:${Math.random().toString(36).slice(2)}`;
  const place = useFrameMover(panel);
  const busy = () => !!drag.current || !!settling.current;

  // -------------------------------------------------------------------------
  // The layer, ready before it's needed
  // -------------------------------------------------------------------------

  const dropReady = () => {
    const r = ready.current;
    if (!r) return;
    ready.current = null;
    r.copy.el.remove();
    draw(r.layer);
  };
  /** The layer has grown and the pointer is on a title bar: a copy of the panel goes in, too faint to see. */
  const prepare = () => {
    const w = findLayer();
    const el = root.current;
    if (!w || !el || busy() || !hover.current.on || !layerIsBelow()) return;
    const area = layerGeom(scr());
    if (!covers(w, area) || !readyLayer(w)) return;
    const at = here();
    const r = ready.current;
    if (r && r.layer === w && r.version === version.current && same(r.at, at)) return;
    dropReady();
    ready.current = { copy: addCopy(el, w, at, area, true), layer: w, at, version: version.current };
  };
  const grow = () => {
    const w = findLayer();
    // Over the panel (opened after it), the layer would be in its way: it grows when pressed, then
    if (!w || !screen.current || busy() || !layerIsBelow()) return;
    readyLayer(w);
    growLayer(w, layerGeom(screen.current), me.current);
    prepare();
  };
  const shrink = () => {
    const w = findLayer();
    if (busy()) return;
    dropReady();
    if (w) shrinkLayer(w, me.current);
  };
  const setHover = (on: boolean, now = false) => {
    const h = hover.current;
    window.clearTimeout(h.idle);
    if (on) h.idle = window.setTimeout(() => setHover(false, true), HOVER_IDLE_MS);
    if (on === h.on && !now) return;
    h.on = on;
    window.clearTimeout(h.timer);
    if (now && !on) shrink();
    else h.timer = window.setTimeout(on ? grow : shrink, on ? HOVER_MS : 200);
  };

  // -------------------------------------------------------------------------
  // Where things are
  // -------------------------------------------------------------------------

  /** Where the panel is: its page's size, where it was put (Owlbear keeps frames on the screen). */
  const here = (): PanelGeom => {
    const size = { width: window.innerWidth, height: window.innerHeight };
    const at = placed.current ?? savedGeom(panel) ?? { left: 0, top: 0 };
    return { ...onScreen(at, size, scr()), ...size };
  };

  /** The pointer in Owlbear's coordinates: over the layer (which starts at its corner) or the panel (which hasn't moved). */
  const pointerAt = (d: Drag, e: PointerEvent): { x: number; y: number } => {
    const o = d.layer && e.view === d.layer ? d.area : d.start;
    return { x: o.left + e.clientX, y: o.top + e.clientY };
  };

  /** The panel, for the pointer here. */
  const follow = (d: Drag, p: { x: number; y: number }): PanelGeom => {
    const dx = p.x - d.down.x;
    const dy = p.y - d.down.y;
    if ("move" in d.grab) return clampMove({ ...d.start, left: d.start.left + dx, top: d.start.top + dy }, d.area);
    return resizeGeom(d.start, d.grab.edges, dx, dy, d.area);
  };

  // -------------------------------------------------------------------------
  // The copy
  // -------------------------------------------------------------------------

  /** The copy has been drawn where the panel is: the panel makes way, and the copy follows the pointer. */
  const swap = (d: Drag) => {
    if (d.over || d.follow || !root.current) return;
    // One left from before (the panel has changed since) goes in the same frame
    if (ready.current) dropReady();
    root.current.style.opacity = UNSEEN;
    draw(window);
    d.follow = true;
  };

  /** Once the layer covers the screen: the copy in, where the panel is. */
  const showCopy = (d: Drag) => {
    const el = root.current;
    const w = d.layer;
    if (d.copy || !w || !el || drag.current !== d) return;
    if (!covers(w, d.area) || !readyLayer(w)) return;
    const r = ready.current;
    const nextFrames = () => new Promise<void>((resolve) => w.requestAnimationFrame(() => w.requestAnimationFrame(() => resolve())));
    if (r && r.layer === w && r.version === version.current && same(r.at, d.start)) {
      // It's there already: it only has to be seen
      ready.current = null;
      d.copy = r.copy;
      r.copy.el.style.opacity = "";
      d.shown = Promise.race([r.copy.drawn.then(nextFrames), after(300)]).then(() => swap(d));
    } else {
      d.copy = addCopy(el, w, d.start, d.area);
      d.shown = Promise.race([d.copy.drawn, after(300)]).then(() => swap(d));
    }
    setDragging(w, cursorFor(d.grab));
  };

  /** Put the copy where the panel is now, every frame, until it's done with. */
  const run = (d: Drag) => {
    const w = d.layer;
    if (!w) return;
    const tick = () => {
      if (d.over) return;
      if (d.copy) placeCopy(d.copy.el, d.follow ? d.now : d.start, d.area);
      w.requestAnimationFrame(tick);
    };
    w.requestAnimationFrame(tick);
  };

  /**
   * The panel back, over the copy, which stays a moment longer (the panel
   * takes a frame or two to be drawn again) and then waits, too faint to
   * see, for the next drag.
   */
  const hideCopy = (d: Drag) => {
    const copy = d.copy;
    d.over = true;
    d.copy = undefined;
    if (root.current) root.current.style.opacity = "";
    draw(window);
    if (copy && d.layer) {
      dropReady();
      // Where the panel is (after Escape, that's where it was)
      placeCopy(copy.el, d.now, d.area);
      draw(d.layer);
      ready.current = { copy, layer: d.layer, at: d.now, version: d.version };
    }
    window.setTimeout(() => {
      if (busy()) return;
      if (ready.current?.copy === copy && copy) copy.el.style.opacity = UNSEEN;
      setDragging(d.layer, null);
      if (d.layer) draw(d.layer);
      // The layer stays ready while the pointer is still on the title bar
      if (hover.current.on) {
        setHover(true);
        prepare();
      } else shrink();
    }, LINGER_MS);
  };

  // -------------------------------------------------------------------------
  // A drag
  // -------------------------------------------------------------------------

  /** The panel's frame to where the copy is, while the panel is hidden (see the top of this file). */
  const settle = async (d: Drag, end: PanelGeom) => {
    // A click: the panel hasn't made way yet, and needn't
    if (same(end, d.start) && !d.follow) return hideCopy(d);
    const s: NonNullable<typeof settling.current> = {};
    settling.current = s;
    placed.current = end;
    if (d.copy) await d.shown;
    if (!same(end, d.start)) {
      if (d.copy) {
        const probe = { ...end, height: end.height - PROBE };
        if (Math.abs(probe.width - d.start.width) <= PROBE / 3 && Math.abs(probe.height - d.start.height) <= PROBE / 3) {
          probe.height = end.height;
          probe.width = end.width - PROBE;
        }
        await place(probe);
        await sizeIs(probe, FRAME_WAIT_MS);
      }
      // (With no layer ready, the panel just moves: it may take Owlbear a moment)
      await place(end);
      await sizeIs(end, FRAME_WAIT_MS);
      saveGeom(panel, end);
    }
    settling.current = null;
    // Picked up again meanwhile: the copy goes on from here
    const p = s.press;
    if (p?.down && root.current) {
      const x = p.from === window ? p.clientX : p.clientX + d.area.left - end.left;
      const y = p.from === window ? p.clientY : p.clientY + d.area.top - end.top;
      const grab = grabOf(document.elementFromPoint(x, y));
      if (grab) {
        startDrag(grab, { pointerId: p.pointerId, clientX: x, clientY: y, holder: p.holder }, d);
        return;
      }
    }
    hideCopy(d);
  };

  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    // The button came up where the panel didn't hear it
    if (e.buttons === 0) return finish();
    d.seen = Date.now();
    showCopy(d);
    const p = pointerAt(d, e);
    if (!d.moved) {
      if (Math.abs(p.x - d.down.x) <= SLOP && Math.abs(p.y - d.down.y) <= SLOP) return;
      d.moved = true;
    }
    d.now = follow(d, p);
  };

  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    // Where the button came up (a cancelled pointer's position means nothing)
    if (d.moved && e.type === "pointerup") d.now = follow(d, pointerAt(d, e));
    finish();
  };

  const onKey = (e: KeyboardEvent) => {
    const d = drag.current;
    if (!d || e.key !== "Escape") return;
    // Put it back where it was
    d.now = d.start;
    finish();
  };

  const finish = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    button.current.droppedAt = Date.now();
    d.stop();
    try {
      d.holder?.releasePointerCapture(d.pointerId);
    } catch {
      /* already let go */
    }
    setDragging(window, null);
    // A click, or a press that never moved, leaves the panel where it was
    const end = d.moved && !same(d.now, d.start) ? clampGeom(d.now, scr()) : d.start;
    d.now = end;
    void settle(d, end);
  };

  const startDrag = (grab: Grab, press: Press, from?: Drag) => {
    const start = here();
    const area = layerGeom(scr());
    const layer = findLayer();
    const d: Drag = {
      pointerId: press.pointerId,
      grab,
      start,
      down: { x: start.left + press.clientX, y: start.top + press.clientY },
      area,
      layer,
      follow: false,
      moved: false,
      now: start,
      over: false,
      version: version.current,
      seen: Date.now(),
      holder: press.holder,
      stop: () => undefined,
    };
    // Listen to the pointer over the panel and over the layer, which covers the screen
    const windows = layer ? [window, layer] : [window];
    const onResize = () => showCopy(d);
    const watchdog = window.setInterval(() => {
      if (drag.current !== d) return;
      if (Date.now() - d.seen > STALE_MS) {
        // Gone who knows where: the map back at once
        hover.current.on = false;
        finish();
      } else showCopy(d);
    }, 250);
    for (const w of windows) {
      w.addEventListener("pointermove", onMove);
      w.addEventListener("pointerup", onUp);
      w.addEventListener("pointercancel", onUp);
      w.addEventListener("keydown", onKey);
    }
    layer?.addEventListener("resize", onResize);
    d.stop = () => {
      window.clearInterval(watchdog);
      for (const w of windows) {
        w.removeEventListener("pointermove", onMove);
        w.removeEventListener("pointerup", onUp);
        w.removeEventListener("pointercancel", onUp);
        w.removeEventListener("keydown", onKey);
      }
      layer?.removeEventListener("resize", onResize);
    };
    drag.current = d;
    setDragging(window, cursorFor(grab));
    if (!layer) {
      // No layer (it was closed, or hasn't loaded yet): open it for next time
      void ensureLayer().catch(() => undefined);
      return;
    }
    readyLayer(layer);
    growLayer(layer, area, me.current);
    if (from) from.over = true;
    if (from?.copy) {
      // Picked up again before it was put down: the same copy goes on
      d.copy = from.copy;
      d.version = from.version;
      d.follow = true;
      from.copy = undefined;
      setDragging(layer, cursorFor(grab));
    } else showCopy(d);
    run(d);
  };

  /** Take hold of the pointer on this page, wherever on it it is. */
  const capture = (w: Window, pointerId: number): Element => {
    const holder = w.document.documentElement;
    try {
      holder.setPointerCapture(pointerId);
    } catch {
      /* the pointer went away */
    }
    return holder;
  };

  /** A press while the panel's frame is still on its way: it counts once the frame is there. */
  const hold = (e: PointerEvent) => {
    const s = settling.current;
    const from = e.view;
    if (!s || !from) return;
    s.press = { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, holder: capture(from, e.pointerId), from, down: true };
  };

  /** The button is down but nobody heard it pressed (see DEAF_MS): this is the press. */
  const heardLate = (e: PointerEvent) => {
    if (!(e.buttons & 1) || button.current.down || drag.current || Date.now() - button.current.droppedAt > DEAF_MS) return;
    button.current.down = true;
    if (settling.current) return hold(e);
    const grab = e.view === window ? grabOf(e.target as Element | null) : undefined;
    if (grab) startDrag(grab, { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, holder: capture(window, e.pointerId) });
  };

  const begin = (e: ReactPointerEvent<HTMLElement>) => {
    if (!inOwlbear || e.button !== 0 || drag.current || settling.current) return;
    const grab = grabOf(e.target as Element);
    if (!grab) return;
    const holder = e.currentTarget as HTMLElement;
    try {
      holder.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer went away */
    }
    const press: Press = { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, holder };
    if (screen.current) return startDrag(grab, press);
    // The panel has only just opened and doesn't know how big Owlbear's
    // window is yet: ask (it takes a moment), then start if still pressed
    waiting.current = press.pointerId;
    const up = (ev: PointerEvent) => {
      if (ev.pointerId === press.pointerId) waiting.current = null;
    };
    window.addEventListener("pointerup", up);
    void Promise.race([windowSize().catch(() => undefined), after(1500)]).then((s) => {
      window.removeEventListener("pointerup", up);
      if (s) screen.current = s;
      if (waiting.current !== press.pointerId) {
        try {
          holder.releasePointerCapture(press.pointerId);
        } catch {
          /* already let go */
        }
        return;
      }
      waiting.current = null;
      // (Owlbear didn't say: the guess will do for now)
      startDrag(grab, press);
    });
  };

  // The listeners below live as long as the panel and call the latest of these
  const now = useRef({ finish, hold, heardLate, setHover, prepare, busy });
  now.current = { finish, hold, heardLate, setHover, prepare, busy };

  useEffect(() => {
    if (!inOwlbear) return;
    document.documentElement.dataset.panel = me.current;
    const look = () =>
      void windowSize()
        .then((s) => {
          if (s) screen.current = s;
        })
        .catch(() => undefined);
    look();

    // A press: anywhere, it means the last drag's button came up where the
    // panel didn't hear it; and while the panel's frame is on its way, it's
    // kept for when it's there
    const onDown = (e: PointerEvent) => {
      button.current.down = true;
      if (drag.current) now.current.finish();
      if (settling.current && e.button === 0) now.current.hold(e);
    };
    const onRelease = (e: PointerEvent) => {
      button.current.down = false;
      const p = settling.current?.press;
      if (p && p.pointerId === e.pointerId) p.down = false;
    };
    // Over a title bar or an edge, or nearly: have the layer ready
    const onHover = (e: PointerEvent) => {
      if (e.buttons) return now.current.heardLate(e);
      button.current.down = false;
      if (e.pointerType === "touch" || now.current.busy()) return;
      const near = e.clientY < NEAR_BAR || (e.movementY < -2 && e.clientY < NEARING_BAR);
      now.current.setHover(near || !!grabOf(e.target as Element | null));
    };
    const onLeave = () => {
      if (!now.current.busy()) now.current.setHover(false, true);
    };
    // The pointer on the layer itself, with nothing being dragged: it's only in the map's way
    const onLayer = (e: PointerEvent) => {
      if (e.buttons) now.current.heardLate(e);
      if (!now.current.busy()) now.current.setHover(false, true);
    };
    const onGrown = () => now.current.prepare();
    const page = document.documentElement;
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointerup", onRelease, true);
    window.addEventListener("pointercancel", onRelease, true);
    window.addEventListener("pointermove", onHover);
    page.addEventListener("pointerleave", onLeave);
    // Owlbear's window may have changed size: look again before the next drag
    window.addEventListener("focus", look);
    page.addEventListener("pointerenter", look);

    // What the panel shows has changed: a copy made before is out of date
    let again = 0;
    const changed = () => {
      version.current++;
      if (!ready.current || again) return;
      again = window.setTimeout(() => {
        again = 0;
        now.current.prepare();
      }, 150);
    };
    const watcher = new MutationObserver((list) => {
      // (Not the panel itself making way for its copy)
      if (list.some((m) => !(m.target === root.current && m.attributeName === "style"))) changed();
    });
    if (root.current) watcher.observe(root.current, { subtree: true, childList: true, characterData: true, attributes: true });
    window.addEventListener("scroll", changed, true);
    window.addEventListener("input", changed, true);
    window.addEventListener("change", changed, true);

    // The layer (opened before the panel; again here in case it's gone), with this page's styles
    let layer: Window | null = null;
    let tries = 0;
    void ensureLayer().catch(() => undefined);
    const attach = () => {
      const w = findLayer();
      if (w && w !== layer) {
        layer = w;
        w.addEventListener("pointerdown", onDown, true);
        w.addEventListener("pointerup", onRelease, true);
        w.addEventListener("pointercancel", onRelease, true);
        w.addEventListener("pointermove", onLayer);
        w.addEventListener("resize", onGrown);
      }
      return !!w && readyLayer(w);
    };
    const timer = window.setInterval(() => {
      if (attach() || ++tries > 40) window.clearInterval(timer);
    }, 250);
    attach();
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onRelease, true);
      window.removeEventListener("pointercancel", onRelease, true);
      window.removeEventListener("pointermove", onHover);
      page.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("focus", look);
      page.removeEventListener("pointerenter", look);
      window.clearTimeout(again);
      watcher.disconnect();
      window.removeEventListener("scroll", changed, true);
      window.removeEventListener("input", changed, true);
      window.removeEventListener("change", changed, true);
      layer?.removeEventListener("resize", onGrown);
      layer?.removeEventListener("pointerdown", onDown, true);
      layer?.removeEventListener("pointerup", onRelease, true);
      layer?.removeEventListener("pointercancel", onRelease, true);
      layer?.removeEventListener("pointermove", onLayer);
      drag.current?.stop();
    };
  }, []);

  const close = () => {
    // The drag layer goes with the last panel
    if (otherPanels() === 0) void closeLayer().catch(() => undefined);
    else setHover(false, true);
    void closePanel(panel);
  };

  return (
    <div className="panel" ref={root}>
      <header className="panel-bar" onPointerDown={begin} title="Drag to move">
        <span className="panel-grip" aria-hidden>
          ⋮⋮
        </span>
        <span className="panel-title">{title}</span>
        <span className="panel-actions">
          {actions}
          <button type="button" className="icon-btn" title="Close" aria-label="Close" onClick={close}>
            <Icon name="close" size={16} />
          </button>
        </span>
      </header>
      {note}
      <div className="panel-body">{children}</div>
      {inOwlbear
        ? SIZERS.map((s) => <div key={s.cls} className={s.cls} data-edges={s.edges} onPointerDown={begin} title={s.cls === "panel-resize" ? "Drag to resize" : undefined} aria-hidden />)
        : null}
    </div>
  );
}
