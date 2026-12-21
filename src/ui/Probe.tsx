/**
 * A hidden page for checking how Owlbear behaves (floating popovers, other
 * extensions' items). Not linked from the UI; opened only for testing.
 */
import { useEffect, useRef, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { whenReady } from "../obr/env";
import { BUBBLES_KEY, extensionPath, pluginId } from "../obr/ids";

const POP = pluginId("probe-pop");
const loadedAt = Date.now();

function openPop(left: number, top: number, width = 260, height = 170) {
  return OBR.popover.open({
    id: POP,
    url: extensionPath(`index.html?view=probe-pop&w=${width}&h=${height}`),
    width,
    height,
    anchorReference: "POSITION",
    anchorPosition: { left, top },
    anchorOrigin: { horizontal: "LEFT", vertical: "TOP" },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    disableClickAway: true,
    marginThreshold: 0,
  });
}

export function Probe() {
  const [lines, setLines] = useState<string[]>([]);
  const add = (s: string) => setLines((l) => [...l, `${new Date().toISOString().slice(11, 23)} ${s}`]);
  const run = async (name: string, fn: () => Promise<unknown>) => {
    try {
      const r = await fn();
      add(`${name}: ${typeof r === "string" ? r : JSON.stringify(r)}`);
    } catch (err) {
      add(`${name} failed: ${(err as Error)?.message || String(err)}`);
    }
  };
  return (
    <div style={{ padding: 10, fontSize: 12 }}>
      <h1>Probe</h1>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "8px 0" }}>
        <button type="button" onClick={() => void run("open", () => whenReady().then(() => openPop(220, 160)))}>
          Open panel
        </button>
        <button type="button" onClick={() => void run("move", () => openPop(480, 300))}>
          Move panel
        </button>
        <button type="button" onClick={() => void run("resize", () => Promise.all([OBR.popover.setWidth(POP, 380), OBR.popover.setHeight(POP, 260)]))}>
          Resize panel
        </button>
        <button type="button" onClick={() => void run("close", () => OBR.popover.close(POP))}>
          Close panel
        </button>
        <button
          type="button"
          onClick={() =>
            void run("local items", async () => {
              const items = await OBR.scene.local.getItems();
              const ids = items.map((i) => i.id);
              return { count: items.length, bubbles: ids.filter((i) => i.includes("health") || i.includes("armor")).slice(0, 6), sample: ids.slice(0, 6), layers: [...new Set(items.map((i) => i.layer))] };
            })
          }
        >
          Local items
        </button>
        <button
          type="button"
          onClick={() =>
            void run("tokens", async () => {
              const items = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER" || i.layer === "MOUNT" || i.layer === "TEXT" || i.layer === "ATTACHMENT");
              return items.map((i) => ({ id: i.id.slice(0, 8), layer: i.layer, name: i.name, vis: i.visible, keys: Object.keys(i.metadata), bubbles: i.metadata[BUBBLES_KEY] }));
            })
          }
        >
          Tokens
        </button>
        <button
          type="button"
          onClick={() =>
            void run("condition markers", async () => {
              const t0 = performance.now();
              const answer = new Promise<unknown>((resolve) => {
                const stop = OBR.broadcast.onMessage("keegan.dev.condition-markers/api.response", (e) => {
                  stop();
                  resolve(e.data);
                });
                setTimeout(() => {
                  stop();
                  resolve("no answer in 3 s");
                }, 3000);
              });
              await OBR.broadcast.sendMessage("keegan.dev.condition-markers/api.request", { action: "getAvailableConditions" }, { destination: "LOCAL" });
              const r = await answer;
              return { ms: Math.round(performance.now() - t0), r };
            })
          }
        >
          Ping Condition Markers
        </button>
        <button type="button" onClick={() => void run("viewport", async () => ({ w: await OBR.viewport.getWidth(), h: await OBR.viewport.getHeight(), screen: [window.screen.width, window.screen.height] }))}>
          Viewport size
        </button>
      </div>
      <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: 11 }}>{lines.join("\n")}</pre>
    </div>
  );
}

export function ProbePop() {
  const [now, setNow] = useState(Date.now());
  const pos = useRef({ left: 220, top: 160 });
  const drag = useRef<{ x: number; y: number; left: number; top: number; last: number } | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const raw = sessionStorage.getItem("probe-pos");
    if (raw) pos.current = JSON.parse(raw);
    sessionStorage.setItem("probe-loads", String(Number(sessionStorage.getItem("probe-loads") || 0) + 1));
  }, []);
  return (
    <div style={{ padding: 8, fontSize: 12, background: "var(--paper)", height: "100vh", boxSizing: "border-box" }}>
      <div
        style={{ background: "var(--chip)", padding: 6, cursor: "grab", userSelect: "none" }}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.screenX, y: e.screenY, left: pos.current.left, top: pos.current.top, last: 0 };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const t = performance.now();
          if (t - d.last < 50) return;
          d.last = t;
          pos.current = { left: d.left + e.screenX - d.x, top: d.top + e.screenY - d.y };
          sessionStorage.setItem("probe-pos", JSON.stringify(pos.current));
          void openPop(pos.current.left, pos.current.top);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        Drag me
      </div>
      <div>loaded {((now - loadedAt) / 1000).toFixed(1)} s ago</div>
      <div>loads this session: {sessionStorage.getItem("probe-loads")}</div>
      <div>inner size: {window.innerWidth}×{window.innerHeight}</div>
      <button type="button" onClick={() => void openPop(pos.current.left + 100, pos.current.top)}>
        Move myself right
      </button>
    </div>
  );
}
