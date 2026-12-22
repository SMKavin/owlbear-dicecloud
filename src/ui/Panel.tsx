/**
 * The frame of a pop-out panel: a title bar to drag it by, a close button,
 * and edges and corners to resize it from. The page inside is any of the
 * extension's pages.
 *
 * How a drag works. A panel only hears the pointer over its own frame, and
 * Owlbear moves a frame a moment after it's asked to, so the panel doesn't
 * ask Owlbear to move it while it's dragged. When it's pressed, the frame is
 * made as big as Owlbear allows (see-through around the panel); the panel
 * follows the pointer inside it, in the page itself, every frame; and when
 * the button comes up the frame shrinks back around the panel where it now
 * is. That's one call to Owlbear each way.
 *
 * Owlbear sizes and places a frame in the same picture, and a browser lays a
 * page out for its new size in the picture that shows it. The panel's place
 * in the big frame is a CSS rule that applies only while the page is bigger
 * than the panel, so it's laid out for whichever frame is showing, and
 * doesn't jump when the frame grows or shrinks.
 */
import { PointerEvent as ReactPointerEvent, ReactNode, useEffect, useRef } from "react";
import { Edges, PanelGeom, PanelKey, clampGeom, clampMove, closePanel, dragFrame, onScreen, placePanel, resizeGeom, saveGeom, savedGeom, windowSize } from "./panels";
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

/** What a press took hold of: the title bar (to move the panel) or edges (to resize it). */
type Grab = { move: true } | { edges: Edges };

interface Drag {
  pointerId: number;
  grab: Grab;
  /** The panel when pressed, where Owlbear has it. */
  start: PanelGeom;
  /** The pointer then, in Owlbear's coordinates. */
  down: { x: number; y: number };
  /** The frame it's dragged in (asked for when pressed). */
  frame: PanelGeom;
  /** The pointer has moved far enough for the panel to follow it. */
  moved: boolean;
  /** Pointer positions now come relative to the big frame (not the panel's own). */
  switched: boolean;
  /** When the page was first laid out for the big frame. */
  bigSince?: number;
  /** The pointer at the last event, in Owlbear's coordinates. */
  last: { x: number; y: number };
  /** The panel now. */
  now: PanelGeom;
  /** When the pointer was last heard of. */
  seen: number;
}

/** How far the pointer moves before the panel follows it (a click shouldn't nudge it). */
const SLOP = 3;
/** How long a drag can go unheard before it's taken to be over (the pointer left and let go out of earshot). */
const STALE_MS = 2500;

// ---------------------------------------------------------------------------
// The CSS rule that places a dragged panel in the big frame. It applies while
// the page is bigger than the panel by more than a few pixels, which is only
// ever the case in the big frame.
// ---------------------------------------------------------------------------
let rule: HTMLStyleElement | undefined;
let ruleQuery = "";

function queryFor(size: { width: number; height: number }): string {
  return `(min-width: ${Math.round(size.width) + 4}px), (min-height: ${Math.round(size.height) + 4}px)`;
}

/** Lay the page out for the big frame whenever it's bigger than a panel this size (null: never). */
function setRule(size: { width: number; height: number } | null) {
  if (!rule) {
    rule = document.createElement("style");
    rule.dataset.panelDrag = "";
    document.head.appendChild(rule);
  }
  const query = size ? queryFor(size) : "";
  if (query === ruleQuery) return;
  ruleQuery = query;
  rule.textContent = size
    ? `@media ${query} {\n  :root.panel-page .panel { position: fixed !important; left: var(--panel-x) !important; top: var(--panel-y) !important; width: var(--panel-w) !important; height: var(--panel-h) !important; }\n}`
    : "";
}

/** Whether the page is laid out for the big frame now. */
function inBigFrame(): boolean {
  return !!ruleQuery && window.matchMedia(ruleQuery).matches;
}

/** Where the panel shows inside the big frame. */
function showAt(g: PanelGeom, frame: PanelGeom) {
  const s = document.documentElement.style;
  s.setProperty("--panel-x", `${g.left - frame.left}px`);
  s.setProperty("--panel-y", `${g.top - frame.top}px`);
  s.setProperty("--panel-w", `${g.width}px`);
  s.setProperty("--panel-h", `${g.height}px`);
}

function cursorFor(grab: Grab): string {
  if ("move" in grab) return "grabbing";
  const { l, t, r, b } = grab.edges;
  if ((l && t) || (r && b)) return "nwse-resize";
  if ((l && b) || (r && t)) return "nesw-resize";
  return l || r ? "ew-resize" : "ns-resize";
}

const SIZERS: { cls: string; edges: Edges }[] = [
  { cls: "e", edges: { r: true } },
  { cls: "w", edges: { l: true } },
  { cls: "s", edges: { b: true } },
  { cls: "sw", edges: { l: true, b: true } },
];

export function PanelFrame({ panel, title, actions, children }: { panel: PanelKey; title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const drag = useRef<Drag | null>(null);
  /** Where the panel was last put, while that's newer than what's saved. */
  const placed = useRef<PanelGeom | null>(null);
  /** The size of Owlbear's window, once it has said. */
  const screen = useRef<{ width: number; height: number } | null>(null);
  const scr = () => screen.current ?? { width: 1280, height: 800 };
  /** A press waiting to hear the window's size before it starts a drag. */
  const waiting = useRef<number | null>(null);
  /** Counts drags, so a finished drag's tidying up doesn't undo a newer one. */
  const generation = useRef(0);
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
    return () => {
      window.removeEventListener("focus", look);
      document.documentElement.removeEventListener("pointerenter", look);
    };
  }, []);

  /** Where the panel is: its page's size, where it was put (Owlbear keeps frames on the screen). */
  const here = (): PanelGeom => {
    if (placed.current && inBigFrame()) return placed.current;
    const size = { width: window.innerWidth, height: window.innerHeight };
    const at = placed.current ?? savedGeom(panel) ?? { left: 0, top: 0 };
    return { ...onScreen(at, size, scr()), ...size };
  };

  /**
   * The pointer, in Owlbear's coordinates. A page hears the pointer relative
   * to its frame, and for an event or two after the frame grows the browser
   * may still give it relative to the old frame (even while the page already
   * has its new size). Pointers move a little between events and the frame's
   * corner moved a lot, so of the two readings the one nearer the last
   * position is right.
   */
  const pointerAt = (d: Drag, e: PointerEvent): { x: number; y: number } => {
    if (!d.switched && inBigFrame()) {
      const now = performance.now();
      d.bigSince ??= now;
      const sx = d.frame.left - d.start.left;
      const sy = d.frame.top - d.start.top;
      const far = (o: PanelGeom) => Math.hypot(o.left + e.clientX - d.last.x, o.top + e.clientY - d.last.y);
      // (and a moment after the page was laid out for the big frame, events are surely relative to it)
      if (Math.hypot(sx, sy) <= 2 || far(d.frame) < far(d.start) || now - d.bigSince > 250) d.switched = true;
    }
    const o = d.switched ? d.frame : d.start;
    d.last = { x: o.left + e.clientX, y: o.top + e.clientY };
    return d.last;
  };

  /** The panel, for the pointer here. */
  const follow = (d: Drag, p: { x: number; y: number }): PanelGeom => {
    const dx = p.x - d.down.x;
    const dy = p.y - d.down.y;
    if ("move" in d.grab) return clampMove({ ...d.start, left: d.start.left + dx, top: d.start.top + dy }, d.frame);
    return resizeGeom(d.start, d.grab.edges, dx, dy, d.frame, scr());
  };

  /** The page is laid out for the big frame while it's bigger than the panel at any size it had in this drag. */
  const biggest = (d: Drag, g: PanelGeom) => ({ width: Math.max(d.start.width, g.width), height: Math.max(d.start.height, g.height) });

  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    // The button came up where the panel didn't hear it
    if (e.buttons === 0) return finish();
    d.seen = Date.now();
    const p = pointerAt(d, e);
    if (!d.moved) {
      if (Math.abs(p.x - d.down.x) <= SLOP && Math.abs(p.y - d.down.y) <= SLOP) return;
      d.moved = true;
    }
    d.now = follow(d, p);
    showAt(d.now, d.frame);
    if (!("move" in d.grab)) setRule(biggest(d, d.now));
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
    stopListening();
    document.documentElement.classList.remove("panel-dragging");
    // A click, or a press that never moved, leaves the panel where it was
    const end = clampGeom(d.moved ? d.now : d.start, scr());
    placed.current = end;
    showAt(end, d.frame);
    setRule(biggest(d, end));
    const mine = generation.current;
    void place(end).then(() => {
      if (d.moved) saveGeom(panel, end);
      // Once the frame is back around the panel, the rule can go
      let checks = 0;
      const timer = window.setInterval(() => {
        if (generation.current !== mine) return window.clearInterval(timer);
        if (!inBigFrame()) {
          window.clearInterval(timer);
          setRule(null);
          return;
        }
        // Owlbear didn't shrink it: ask again, then leave it laid out for the big frame
        if (++checks === 8) void place(end);
        if (checks > 40) window.clearInterval(timer);
      }, 200);
    });
  };

  // While a drag is on: the pointer, Escape, and a check for drags whose
  // button came up out of the panel's hearing
  const listening = useRef<(() => void) | null>(null);
  const stopListening = () => {
    listening.current?.();
    listening.current = null;
  };
  const startListening = () => {
    stopListening();
    const timer = window.setInterval(() => {
      const d = drag.current;
      if (d && Date.now() - d.seen > STALE_MS) finish();
    }, 250);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
    listening.current = () => {
      window.clearInterval(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
    };
  };
  useEffect(() => () => stopListening(), []);

  // A new press anywhere means the last drag's button came up where the panel didn't hear it
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const d = drag.current;
      if (d && e.pointerId !== d.pointerId) finish();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  });

  const begin = (grab: Grab) => (e: ReactPointerEvent<HTMLElement>) => {
    if (!inOwlbear || e.button !== 0) return;
    if ("move" in grab && (e.target as HTMLElement).closest("button, input, select, textarea, a, summary")) return;
    if (drag.current) finish();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* the pointer went away */
    }
    const press = { pointerId: e.pointerId, clientX: e.clientX, clientY: e.clientY };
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
      if (waiting.current !== press.pointerId) return;
      waiting.current = null;
      // (Owlbear didn't say: this window's guess will do for now)
      startDrag(grab, press);
    });
  };

  const startDrag = (grab: Grab, press: { pointerId: number; clientX: number; clientY: number }) => {
    const size = scr();
    const start = here();
    const frame = dragFrame(start, size, "edges" in grab ? grab.edges : {});
    if (frame.width < start.width + 8 && frame.height < start.height + 8) {
      // As big as a frame can be (Owlbear's window got smaller): fit it to the window first
      const fit = clampGeom(start, size);
      placed.current = fit;
      void place(fit).then(() => saveGeom(panel, fit));
      return;
    }
    // The big frame now, before the pointer moves: it may be about to leave
    // the panel's own frame (pulling an edge outwards does at once)
    generation.current++;
    const at = { x: start.left + press.clientX, y: start.top + press.clientY };
    drag.current = {
      pointerId: press.pointerId,
      grab,
      start,
      down: at,
      frame,
      moved: false,
      switched: false,
      last: at,
      now: start,
      seen: Date.now(),
    };
    const root = document.documentElement;
    root.style.setProperty("--panel-cursor", cursorFor(grab));
    root.classList.add("panel-dragging");
    showAt(start, frame);
    setRule(start);
    void place(frame);
    startListening();
  };

  return (
    <div className="panel">
      <header className="panel-bar" onPointerDown={begin({ move: true })} title="Drag to move">
        <span className="panel-grip" aria-hidden>
          ⋮⋮
        </span>
        <span className="panel-title">{title}</span>
        <span className="panel-actions">
          {actions}
          <button type="button" className="icon-btn" title="Close" aria-label="Close" onClick={() => void closePanel(panel)}>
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
