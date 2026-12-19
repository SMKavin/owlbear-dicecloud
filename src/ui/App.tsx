import { useEffect, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { AppProvider, useApp } from "./context";
import { useCharacterStore, useVitalsSync } from "./hooks";
import { Dialog } from "./components";
import { Markdown } from "./Markdown";
import { ImportView } from "./views/ImportView";
import { SheetView } from "./views/SheetView";
import { SettingsView } from "./views/SettingsView";
import { LinkView } from "./views/LinkView";
import { readJSON, writeJSON } from "../storage";
import { inOwlbear, whenReady } from "../obr/env";
import { pluginId, readVitals, TokenVitals } from "../obr/ids";

const params = new URLSearchParams(window.location.search);
const VIEW = params.get("view");

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const app = useApp();
  return (
    <>
      {VIEW === "link" ? <LinkView itemId={params.get("item") ?? ""} /> : VIEW === "sheet" ? <ModalSheet /> : <PopoverApp />}
      {app.choice ? (
        <Dialog title={app.choice.title} onClose={() => app.answerChoice([])}>
          <div className="cast-options">
            {app.choice.options.map((o) => (
              <button type="button" key={o.id} className="cast-option" onClick={() => app.answerChoice([o.id])}>
                <span>{o.label}</span>
                {o.description ? <Markdown text={o.description} className="small muted-md" /> : null}
              </button>
            ))}
          </div>
        </Dialog>
      ) : null}
      {app.toast ? <div className={`toast ${app.toast.kind}`} role="status">{app.toast.message}</div> : null}
    </>
  );
}

type Screen = "sheet" | "import" | "settings";

function PopoverApp() {
  const { characters } = useApp();
  const [activeId, setActiveId] = useState<string | undefined>(() => {
    const saved = readJSON<string | null>("active", null);
    return saved ?? undefined;
  });
  const [screen, setScreen] = useState<Screen>("sheet");

  // Fall back to the first saved character
  useEffect(() => {
    if (activeId && characters.some((c) => c.id === activeId)) return;
    const first = characters[0]?.id;
    setActiveId(first);
    writeJSON("active", first);
  }, [characters, activeId]);

  const store = useCharacterStore(screen === "import" && !activeId ? undefined : activeId, true);
  useVitalsSync(store);

  const open = (id: string) => {
    writeJSON("active", id);
    setActiveId(id);
    setScreen("sheet");
  };

  if (screen === "settings") {
    return <SettingsView onBack={() => setScreen("sheet")} onImport={() => setScreen("import")} activeId={activeId} />;
  }
  if (screen === "import" || !activeId || !store) {
    return (
      <ImportView
        onImported={open}
        onOpen={open}
        onSettings={() => setScreen("settings")}
        onCancel={activeId ? () => setScreen("sheet") : undefined}
      />
    );
  }
  return <SheetView store={store} mode="popover" onSwitch={() => setScreen("import")} onSettings={() => setScreen("settings")} />;
}

/** Sheet opened in a modal, from a token or the "bigger sheet" button. */
function ModalSheet() {
  const { characters } = useApp();
  const characterId = params.get("char") ?? "";
  const itemId = params.get("item") ?? undefined;
  const editable = characters.some((c) => c.id === characterId);
  const store = useCharacterStore(characterId, editable);
  useVitalsSync(editable ? store : undefined);
  const [tokenVitals, setTokenVitals] = useState<TokenVitals>();

  useEffect(() => {
    if (!inOwlbear || !itemId) return;
    let stop: (() => void) | undefined;
    let alive = true;
    void whenReady().then(async () => {
      const read = (items: { id: string; metadata: Record<string, unknown> }[]) => {
        const item = items.find((i) => i.id === itemId);
        if (item) setTokenVitals(readVitals(item.metadata));
      };
      try {
        read(await OBR.scene.items.getItems([itemId]));
        if (alive) stop = OBR.scene.items.onChange(read);
      } catch {
        /* scene not ready */
      }
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, [itemId]);

  const close = () => {
    if (inOwlbear) void OBR.modal.close(pluginId("sheet-modal"));
    else window.close();
  };

  if (!store) return null;
  return <SheetView store={store} mode="modal" tokenVitals={tokenVitals} onClose={close} />;
}
