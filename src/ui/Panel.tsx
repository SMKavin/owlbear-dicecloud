/**
 * The frame of a pop-out panel: a title bar to drag it by, a close button,
 * and a corner to resize it from. The page inside is any of the
 * extension's pages.
 */
import { PointerEvent as ReactPointerEvent, ReactNode, useEffect, useRef, useState } from "react";
import { Margins, PanelGeom, PanelKey, clampGeom, clampMove, clampSize, closePanel, dragMargins, frameAround, placePanel, saveGeom, savedGeom, screenSize } from "./panels";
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

interface Drag {
  mode: "move" | "size";
  x: number;
  y: number;
  /** The panel (not its frame) when the drag began, and now. */
  start: PanelGeom;
  now: PanelGeom;
  /** The see-through margin around the panel while it's moved (fixed for the drag). */
  margins: Margins;
  /** When the pointer was last heard of, and whether it was out in the margin then. */
  seen: number;
  outside: boolean;
}

/** How long a pointer last seen in the margin can stay silent before it's taken to have left. */
const LOST_MS = 800;
/** ...and one last seen anywhere. */
const STALE_MS = 3000;

export function PanelFrame({ panel, title, actions, children }: { panel: PanelKey; title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const geom = useRef<PanelGeom>(savedGeom(panel) ?? { left: 100, top: 80, width: window.innerWidth, height: window.innerHeight });
  const drag = useRef<Drag | null>(null);
  const screen = useRef({ width: 1920, height: 1080 });
  /** While dragged: where the panel sits inside its bigger frame. */
  const [inFrame, setInFrame] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const place = useFrameMover(panel);

  useEffect(() => {
    if (!inOwlbear) return;
    const look = () => void screenSize().then((s) => (screen.current = s));
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, []);

  // The page size is the panel's size: keep the saved size in step
  useEffect(() => {
    const onResize = () => {
      if (drag.current) return;
      geom.current = { ...geom.current, width: window.innerWidth, height: window.innerHeight };
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const begin = (mode: "move" | "size") => (e: ReactPointerEvent<HTMLElement>) => {
    if (!inOwlbear || e.button !== 0 || drag.current) return;
    if (mode === "move" && (e.target as HTMLElement).closest("button, input, select, a")) return;
    e.preventDefault();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* the pointer went away */
    }
    const start = { ...geom.current, width: window.innerWidth, height: window.innerHeight };
    const margins = dragMargins(start, screen.current, mode);
    drag.current = { mode, x: e.screenX, y: e.screenY, start, now: start, margins, seen: Date.now(), outside: false };
    document.body.classList.add(mode === "move" ? "panel-moving" : "panel-sizing");
    // Grow the frame, then sit the panel inside it where it was on the screen
    void place(frameAround(start, margins)).then(() => {
      if (drag.current) setInFrame({ left: margins.l, top: margins.t, width: start.width, height: start.height });
    });
  };

  const finish = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    document.body.classList.remove("panel-moving", "panel-sizing");
    // Where it was dragged to, now without margins (they kept it off the edges)
    const end = clampGeom(d.now, screen.current);
    geom.current = end;
    void place(end).then(() => {
      setInFrame(null);
      saveGeom(panel, end);
    });
  };

  // The panel only hears the pointer over its own frame. If the pointer got
  // out past the margin, nothing more comes, not even the button coming up:
  // a pointer last seen in the margin and silent for a moment has left.
  useEffect(() => {
    const timer = setInterval(() => {
      const d = drag.current;
      const quiet = d ? Date.now() - d.seen : 0;
      if (d && ((d.outside && quiet > LOST_MS) || quiet > STALE_MS)) finish();
    }, 200);
    // A new press means the last drag's button came up where the panel didn't hear it
    const onDown = () => {
      if (drag.current) finish();
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", onDown, true);
    };
  });

  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    // The button came up outside: the drag is over
    if (e.buttons === 0) return finish();
    d.seen = Date.now();
    const box = inFrame ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    d.outside = e.clientX < box.left || e.clientY < box.top || e.clientX > box.left + box.width || e.clientY > box.top + box.height;
    const dx = e.screenX - d.x;
    const dy = e.screenY - d.y;
    if (d.mode === "move") {
      const target = { ...d.start, left: d.start.left + dx, top: d.start.top + dy };
      d.now = target;
      void place(frameAround(clampMove(target, d.margins, screen.current), d.margins));
    } else {
      const size = clampSize({ ...d.start, width: d.start.width + dx, height: d.start.height + dy }, screen.current);
      d.now = size;
      // The panel takes its new size at once; its frame, a little bigger, follows
      const m = dragMargins(size, screen.current, "size");
      setInFrame({ left: 0, top: 0, width: size.width, height: size.height });
      void place(frameAround(size, m));
    }
  };
  const end = (e: ReactPointerEvent<HTMLElement>) => {
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    finish();
  };

  const style = inFrame ? { position: "absolute" as const, left: inFrame.left, top: inFrame.top, width: inFrame.width, height: inFrame.height } : undefined;
  return (
    <div className="panel" style={style}>
      <header className="panel-bar" onPointerDown={begin("move")} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={finish} title="Drag to move">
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
        <div className="panel-resize" onPointerDown={begin("size")} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={finish} title="Drag to resize" aria-hidden />
      ) : null}
    </div>
  );
}
