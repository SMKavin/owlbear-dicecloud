/**
 * The frame of a pop-out panel: a title bar to drag it by, a close button,
 * and edges and corners to resize it from. The page inside is any of the
 * extension's pages.
 *
 * How a drag works. Owlbear changes a popover's size at once but its place
 * a moment later (a frame, sometimes a few hundred milliseconds), and a page
 * can't tell where its own frame is. So a panel's frame never moves while
 * the panel is seen. Instead there's a see-through drag layer: a popover
 * that stays put at the top-left of the screen and only grows and shrinks.
 *
 * Pressed, a panel has the layer grow over the screen. Once it has, an exact
 * copy of the panel goes into it, where the panel is, and the panel hides;
 * the copy follows the pointer every frame. When the button comes up, the
 * panel's frame moves under the copy, out of sight, and then changes its
 * size by a pixel: the page sees that change, and Owlbear never applies a
 * change before the move asked for ahead of it, so the frame is surely
 * there. Then the panel shows again and the copy goes.
 *
 * The layer is a page of this site, so a panel's page reaches into it
 * directly (and hears the pointer over it) without messages in between.
 */
import { PointerEvent as ReactPointerEvent, ReactNode, useEffect, useRef } from "react";
import { Edges, LAYER_FILE, LAYER_IDLE, PanelGeom, PanelKey, clampGeom, clampMove, closeLayer, closePanel, layerGeom, onScreen, placePanel, resizeGeom, saveGeom, savedGeom, sizeLayer, windowSize } from "./panels";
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

// ---------------------------------------------------------------------------
// The drag layer
// ---------------------------------------------------------------------------

/** The drag layer's page, if it's open and loaded. */
function findLayer(): Window | null {
  try {
    const frames = window.parent.frames;
    for (let i = 0; i < frames.length; i++) {
      const w = frames[i];
      if (w === window) continue;
      try {
        if (w.location.pathname.endsWith("/" + LAYER_FILE) && w.document.readyState === "complete") return w;
      } catch {
        /* another site's page */
      }
    }
  } catch {
    /* no way to look */
  }
  return null;
}

/** How many other panels are open (their pages are on this site too). */
function otherPanels(): number {
  let n = 0;
  try {
    const frames = window.parent.frames;
    for (let i = 0; i < frames.length; i++) {
      const w = frames[i];
      if (w === window) continue;
      try {
        if (w.location.search.includes("view=panel")) n++;
      } catch {
        /* another site's page */
      }
    }
  } catch {
    /* no way to look */
  }
  return n;
}

/** Give the layer this page's styles, so a copy of the panel looks the same. True once they've loaded. */
function readyLayer(w: Window): boolean {
  const doc = w.document;
  const root = doc.documentElement;
  if (!root.dataset.dcsStyles) {
    for (const el of Array.from(document.querySelectorAll('link[rel="stylesheet"], style'))) doc.head.appendChild(doc.importNode(el, true));
    root.dataset.dcsStyles = "1";
  }
  // The same page-wide classes and light or dark mode (keeping the layer's own drag marks)
  for (const c of Array.from(document.documentElement.classList)) if (c !== "panel-dragging") root.classList.add(c);
  if (document.documentElement.dataset.mode) root.dataset.mode = document.documentElement.dataset.mode;
  return Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).every((l) => !!(l as HTMLLinkElement).sheet);
}

/** A copy of the panel for the layer: what's typed in it too. */
function copyOf(panel: HTMLElement, w: Window): HTMLElement {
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
  copy.style.position = "fixed";
  copy.style.margin = "0";
  copy.style.pointerEvents = "none";
  copy.style.visibility = "visible";
  copy.setAttribute("aria-hidden", "true");
  return copy;
}

/** After the copy is in the layer: scrolled as far as the panel is. */
function scrollLike(panel: HTMLElement, copy: HTMLElement) {
  const from = [panel, ...Array.from(panel.querySelectorAll<HTMLElement>("*"))];
  const to = [copy, ...Array.from(copy.querySelectorAll<HTMLElement>("*"))];
  from.forEach((el, i) => {
    if ((el.scrollTop || el.scrollLeft) && to[i]) {
      to[i].scrollTop = el.scrollTop;
      to[i].scrollLeft = el.scrollLeft;
    }
  });
}

function placeCopy(copy: HTMLElement, g: PanelGeom, area: PanelGeom) {
  copy.style.left = `${g.left - area.left}px`;
  copy.style.top = `${g.top - area.top}px`;
  copy.style.width = `${g.width}px`;
  copy.style.height = `${g.height}px`;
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

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

/** What a press took hold of: the title bar (to move the panel) or edges (to resize it). */
type Grab = { move: true } | { edges: Edges };

interface Drag {
  id: number;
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
  copy?: HTMLElement;
  /** The pointer has moved far enough for the panel to follow it. */
  moved: boolean;
  /** The panel now. */
  now: PanelGeom;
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

/** Steps of a drag, posted to Owlbear's page (which ignores them) for a while, to see in a real room how long each takes. */
function trace(step: string, extra: Record<string, unknown> = {}) {
  try {
    window.parent.postMessage({ dcsPanelTrace: { step, t: Math.round(performance.timeOrigin + performance.now()), w: window.innerWidth, h: window.innerHeight, ...extra } }, "*");
  } catch {
    /* nowhere to post */
  }
}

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

const SIZERS: { cls: string; edges: Edges }[] = [
  { cls: "e", edges: { r: true } },
  { cls: "w", edges: { l: true } },
  { cls: "s", edges: { b: true } },
  { cls: "sw", edges: { l: true, b: true } },
];

let dragIds = 0;

export function PanelFrame({ panel, title, actions, children }: { panel: PanelKey; title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  /** Where the panel was last put, while that's newer than what's saved. */
  const placed = useRef<PanelGeom | null>(null);
  /** The size of Owlbear's window, once it has said. */
  const screen = useRef<{ width: number; height: number } | null>(null);
  const scr = () => screen.current ?? { width: 1280, height: 800 };
  /** A press waiting to hear the window's size before it starts a drag. */
  const waiting = useRef<number | null>(null);
  const place = useFrameMover(panel);

  useEffect(() => {
    if (!inOwlbear) return;
    const look = () =>
      void windowSize()
        .then((s) => {
          if (s) screen.current = s;
        })
        .catch(() => undefined);
    look();
    // Owlbear's window may have changed size: look again before the next drag
    window.addEventListener("focus", look);
    document.documentElement.addEventListener("pointerenter", look);
    // The drag layer: open it now (it takes a moment to load), and give it this page's styles
    let tries = 0;
    void windowSize().then(() => {
      if (!findLayer()) void sizeLayer(LAYER_IDLE).catch(() => undefined);
    });
    const timer = window.setInterval(() => {
      const w = findLayer();
      if ((w && readyLayer(w)) || ++tries > 40) window.clearInterval(timer);
    }, 250);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", look);
      document.documentElement.removeEventListener("pointerenter", look);
    };
  }, []);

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

  /** Once the layer covers the screen: the copy in, where the panel is, and the panel out. */
  const showCopy = (d: Drag) => {
    const el = root.current;
    if (d.copy || !d.layer || !el || drag.current !== d) return;
    const w = d.layer;
    if (w.innerWidth < d.area.width - 1 || w.innerHeight < d.area.height - 1 || !readyLayer(w)) return;
    const copy = copyOf(el, w);
    placeCopy(copy, d.now, d.area);
    w.document.body.appendChild(copy);
    scrollLike(el, copy);
    d.copy = copy;
    trace("copy shown", { layer: [w.innerWidth, w.innerHeight] });
    setDragging(w, cursorFor(d.grab));
    // The panel hides once the copy has been on the screen, so it never blinks
    w.requestAnimationFrame(() =>
      w.requestAnimationFrame(() => {
        if (d.copy && root.current) root.current.style.visibility = "hidden";
      }),
    );
  };

  /** The panel back, then the copy away (in that order, so it never blinks), and the layer small again. */
  const hideCopy = (d: Drag) => {
    if (root.current) root.current.style.visibility = "";
    const done = () => {
      d.copy?.remove();
      d.copy = undefined;
      if (d.layer) setDragging(d.layer, null);
      // Unless another drag has the layer now
      if (d.layer && d.layer.document.documentElement.dataset.dragId === String(d.id)) void sizeLayer(LAYER_IDLE).catch(() => undefined);
    };
    if (d.copy) requestAnimationFrame(() => requestAnimationFrame(done));
    else done();
  };

  /**
   * The panel's frame to where the copy is, while the panel is hidden: first
   * there at a pixel smaller, then (once this page has that size) at its own
   * size. Owlbear applies a frame's place before any later change to it, so
   * once this page has its own size back, the frame is there.
   */
  const settle = async (d: Drag, end: PanelGeom) => {
    placed.current = end;
    if (same(end, d.start)) return hideCopy(d);
    if (!d.copy) {
      // The layer wasn't ready: the panel just moves (it may take Owlbear a moment)
      hideCopy(d);
      await place(end);
      saveGeom(panel, end);
      return;
    }
    const probe = { ...end, height: end.height - PROBE };
    if (Math.abs(probe.width - d.start.width) <= PROBE / 3 && Math.abs(probe.height - d.start.height) <= PROBE / 3) {
      probe.height = end.height;
      probe.width = end.width - PROBE;
    }
    trace("settle", { end, probe });
    await place(probe);
    trace("probe placed");
    const sawProbe = await sizeIs(probe, FRAME_WAIT_MS);
    trace("probe seen", { ok: sawProbe });
    await place(end);
    trace("end placed");
    const sawEnd = await sizeIs(end, FRAME_WAIT_MS);
    trace("end seen", { ok: sawEnd });
    saveGeom(panel, end);
    hideCopy(d);
  };

  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    // The button came up where the panel didn't hear it
    if (e.buttons === 0) return finish("buttons up");
    d.seen = Date.now();
    showCopy(d);
    const p = pointerAt(d, e);
    if (!d.moved) {
      if (Math.abs(p.x - d.down.x) <= SLOP && Math.abs(p.y - d.down.y) <= SLOP) return;
      d.moved = true;
    }
    d.now = follow(d, p);
    if (d.copy) placeCopy(d.copy, d.now, d.area);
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
    finish("escape");
  };

  const finish = (why = "up") => {
    const d = drag.current;
    if (!d) return;
    trace("finish", { why, copy: !!d.copy, moved: d.moved });
    drag.current = null;
    d.stop();
    try {
      d.holder?.releasePointerCapture(d.pointerId);
    } catch {
      /* already let go */
    }
    setDragging(window, null);
    // A click, or a press that never moved, leaves the panel where it was
    const end = d.moved && !same(d.now, d.start) ? clampGeom(d.now, scr()) : d.start;
    if (d.copy) placeCopy(d.copy, end, d.area);
    void settle(d, end);
  };

  // A new press anywhere means the last drag's button came up where the panel didn't hear it
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const d = drag.current;
      if (d && e.pointerId !== d.pointerId) finish("new press");
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  });
  useEffect(() => () => drag.current?.stop(), []);

  const begin = (grab: Grab) => (e: ReactPointerEvent<HTMLElement>) => {
    if (!inOwlbear || e.button !== 0) return;
    if ("move" in grab && (e.target as HTMLElement).closest("button, input, select, textarea, a, summary")) return;
    if (drag.current) finish("new press");
    const holder = e.currentTarget as HTMLElement;
    try {
      holder.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer went away */
    }
    const press = { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY, holder };
    if (screen.current) return startDrag(grab, press);
    // The panel has only just opened and doesn't know how big Owlbear's
    // window is yet: ask (it takes a moment), then start if still pressed
    waiting.current = press.pointerId;
    const up = (ev: PointerEvent) => {
      if (ev.pointerId === press.pointerId) waiting.current = null;
    };
    window.addEventListener("pointerup", up);
    const timeout = new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 1500));
    void Promise.race([windowSize().catch(() => undefined), timeout]).then((s) => {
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

  const startDrag = (grab: Grab, press: { pointerId: number; clientX: number; clientY: number; holder: Element }) => {
    const start = here();
    const area = layerGeom(scr());
    const layer = findLayer();
    const at = { x: start.left + press.clientX, y: start.top + press.clientY };
    const d: Drag = {
      id: ++dragIds,
      pointerId: press.pointerId,
      grab,
      start,
      down: at,
      area,
      layer,
      moved: false,
      now: start,
      seen: Date.now(),
      holder: press.holder,
      stop: () => undefined,
    };
    // Listen to the pointer over the panel and over the layer, which will cover the screen
    const windows = layer ? [window, layer] : [window];
    const onResize = () => showCopy(d);
    const watchdog = window.setInterval(() => {
      if (drag.current !== d) return;
      if (Date.now() - d.seen > STALE_MS) finish("stale");
      else showCopy(d);
    }, 250);
    // A press on the layer means the button came up where neither page heard it
    const onLayerDown = () => {
      if (drag.current === d) finish("press on the layer");
    };
    for (const w of windows) {
      w.addEventListener("pointermove", onMove);
      w.addEventListener("pointerup", onUp);
      w.addEventListener("pointercancel", onUp);
      w.addEventListener("keydown", onKey);
    }
    layer?.addEventListener("resize", onResize);
    layer?.addEventListener("pointerdown", onLayerDown, true);
    d.stop = () => {
      window.clearInterval(watchdog);
      for (const w of windows) {
        w.removeEventListener("pointermove", onMove);
        w.removeEventListener("pointerup", onUp);
        w.removeEventListener("pointercancel", onUp);
        w.removeEventListener("keydown", onKey);
      }
      layer?.removeEventListener("resize", onResize);
      layer?.removeEventListener("pointerdown", onLayerDown, true);
    };
    drag.current = d;
    trace("start", { layer: !!layer, start });
    setDragging(window, cursorFor(grab));
    if (layer) {
      // Grow the layer now: by the time the pointer moves, it's there
      layer.document.documentElement.dataset.dragId = String(d.id);
      readyLayer(layer);
      void sizeLayer(area).catch(() => undefined);
    } else {
      // No layer (it was closed, or hasn't loaded yet): open it for next time
      void sizeLayer(LAYER_IDLE).catch(() => undefined);
    }
  };

  const close = () => {
    // The drag layer goes with the last panel
    if (otherPanels() === 0) void closeLayer().catch(() => undefined);
    void closePanel(panel);
  };

  return (
    <div className="panel" ref={root}>
      <header className="panel-bar" onPointerDown={begin({ move: true })} title="Drag to move">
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
      <div className="panel-body">{children}</div>
      {inOwlbear ? (
        <>
          {SIZERS.map((s) => (
            <div key={s.cls} className={`panel-edge ${s.cls}`} onPointerDown={begin({ edges: s.edges })} aria-hidden />
          ))}
          <div className="panel-resize" onPointerDown={begin({ edges: { r: true, b: true } })} title="Drag to resize" aria-hidden />
        </>
      ) : null}
    </div>
  );
}
