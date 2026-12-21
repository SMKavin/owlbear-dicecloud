/**
 * The frame of a pop-out panel: a title bar to drag it by, a close button,
 * and a corner to resize it from. The page inside is any of the
 * extension's pages.
 */
import { PointerEvent as ReactPointerEvent, ReactNode, useEffect, useRef } from "react";
import { MIN_HEIGHT, MIN_WIDTH, PanelGeom, PanelKey, closePanel, movePanel, resizePanel, saveGeom, savedGeom } from "./panels";
import { Icon } from "./Icon";
import { inOwlbear } from "../obr/env";

/** Send the latest wanted value, one call at a time. */
function useLatest<T>(send: (value: T) => Promise<unknown>) {
  const state = useRef<{ busy: boolean; next?: T }>({ busy: false });
  return (value: T) => {
    const s = state.current;
    s.next = value;
    if (s.busy) return;
    const pump = async () => {
      s.busy = true;
      while (s.next !== undefined) {
        const v = s.next;
        s.next = undefined;
        await send(v).catch(() => undefined);
      }
      s.busy = false;
    };
    void pump();
  };
}

export function PanelFrame({ panel, title, actions, children }: { panel: PanelKey; title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const geom = useRef<PanelGeom>(savedGeom(panel) ?? { left: 100, top: 80, width: window.innerWidth, height: window.innerHeight });
  const drag = useRef<{ x: number; y: number; start: PanelGeom; mode: "move" | "size" } | null>(null);
  const move = useLatest<PanelGeom>(async (g) => {
    geom.current = await movePanel(panel, g);
  });
  const size = useLatest<{ width: number; height: number }>((s) => resizePanel(panel, s.width, s.height));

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
    if (!inOwlbear || e.button !== 0) return;
    if (mode === "move" && (e.target as HTMLElement).closest("button, input, select, a")) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.screenX, y: e.screenY, start: { ...geom.current, width: window.innerWidth, height: window.innerHeight }, mode };
    document.body.classList.add(mode === "move" ? "panel-moving" : "panel-sizing");
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.screenX - d.x;
    const dy = e.screenY - d.y;
    if (d.mode === "move") move({ ...d.start, left: d.start.left + dx, top: d.start.top + dy });
    else {
      const width = Math.max(MIN_WIDTH, d.start.width + dx);
      const height = Math.max(MIN_HEIGHT, d.start.height + dy);
      geom.current = { ...geom.current, width, height };
      size({ width, height });
    }
  };
  const end = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    document.body.classList.remove("panel-moving", "panel-sizing");
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    // Remember it once it has settled
    setTimeout(() => saveGeom(panel, geom.current), 300);
  };

  return (
    <div className="panel">
      <header className="panel-bar" onPointerDown={begin("move")} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} title="Drag to move">
        <span className="panel-grip" aria-hidden>
          ⋮⋮
        </span>
        <span className="panel-title">{title}</span>
        <span className="panel-actions">
          {actions}
          <button type="button" className="icon-button" title="Close" aria-label="Close" onClick={() => void closePanel(panel)}>
            <Icon name="close" size={16} />
          </button>
        </span>
      </header>
      <div className="panel-body">{children}</div>
      {inOwlbear ? (
        <div className="panel-resize" onPointerDown={begin("size")} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} title="Drag to resize" aria-hidden />
      ) : null}
    </div>
  );
}
