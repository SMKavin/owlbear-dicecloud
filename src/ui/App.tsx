import { useCallback, useEffect, useRef, useState } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { AppProvider, useApp, useStore } from "./context";
import { useCharacterStore, useVitalsSync } from "./hooks";
import { Dialog } from "./components";
import { Markdown } from "./Markdown";
import { ImportView } from "./views/ImportView";
import { SheetView } from "./views/SheetView";
import { SettingsView } from "./views/SettingsView";
import { LinkView } from "./views/LinkView";
import { LogTab } from "./views/LogTab";
import { PartyView } from "./views/PartyView";
import { DmView } from "./dm/DmView";
import { MonsterLinkView, MonsterSheetView } from "./dm/TokenPopovers";
import { TokenImageView } from "./TokenImage";
import { Probe, ProbePop } from "./Probe";
import { IconButton } from "./components";
import { findPartyCharacter, getPartyMembers, onPartyChange } from "../obr/party";
import { requestSharedSheet } from "../obr/sheetShare";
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
      {VIEW === "link" ? (
        <LinkView itemId={params.get("item") ?? ""} />
      ) : VIEW === "sheet" ? (
        <ModalSheet />
      ) : VIEW === "monster-link" ? (
        <MonsterLinkView itemId={params.get("item") ?? ""} />
      ) : VIEW === "monster" ? (
        <MonsterSheetView instanceId={params.get("inst") ?? ""} />
      ) : VIEW === "token-image" ? (
        <TokenImageView itemId={params.get("item") ?? ""} />
      ) : VIEW === "probe" ? (
        <Probe />
      ) : VIEW === "probe-pop" ? (
        <ProbePop />
      ) : (
        <PopoverApp />
      )}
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
      {app.toast ? (
        <div className={`toast ${app.toast.kind}`} role="status">
          <span>{app.toast.message}</span>
          {app.toast.action ? (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                const action = app.toast?.action;
                app.showToast("Undoing…");
                action?.run();
              }}
            >
              {app.toast.action.label}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

type Screen = "sheet" | "import" | "settings" | "log" | "party" | "dm";

function PopoverApp() {
  const { characters, player } = useApp();
  const [activeId, setActiveId] = useState<string | undefined>(() => {
    const saved = readJSON<string | null>("active", null);
    return saved ?? undefined;
  });
  const [screen, setScreenState] = useState<Screen>(() => (readJSON<string | null>("screen", null) === "dm" ? "dm" : "sheet"));
  // The DM tools stay open between sessions for the GM
  const setScreen = (s: Screen) => {
    setScreenState(s);
    writeJSON("screen", s === "dm" ? "dm" : null);
  };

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

  const isGM = player.role === "GM";
  if (screen === "dm" && isGM) return <DmView onBack={() => setScreen(activeId ? "sheet" : "import")} />;
  if (screen === "settings") {
    return <SettingsView onBack={() => setScreen("sheet")} onImport={() => setScreen("import")} activeId={activeId} />;
  }
  if (screen === "party" && isGM) return <PartyView onBack={() => setScreen(activeId ? "sheet" : "import")} />;
  if (screen === "log") {
    return (
      <div className="log-screen">
        <div className="import-head">
          <IconButton icon="back" label="Back" onClick={() => setScreen(activeId ? "sheet" : "import")} />
          <h1>Table log</h1>
          <span />
        </div>
        <LogTab />
      </div>
    );
  }
  if (screen === "import" || !activeId || !store) {
    return (
      <ImportView
        onImported={open}
        onOpen={open}
        onSettings={() => setScreen("settings")}
        onLog={() => setScreen("log")}
        onParty={isGM ? () => setScreen("party") : undefined}
        onDm={isGM ? () => setScreen("dm") : undefined}
        onCancel={activeId ? () => setScreen("sheet") : undefined}
      />
    );
  }
  return (
    <SheetView
      store={store}
      mode="popover"
      onSwitch={() => setScreen("import")}
      onSettings={() => setScreen("settings")}
      onParty={isGM ? () => setScreen("party") : undefined}
      onDm={isGM ? () => setScreen("dm") : undefined}
    />
  );
}

/**
 * Sheet opened in a modal: from a token, the "bigger sheet" button, or the
 * GM's party list. Your own characters are editable; the GM sees other
 * players' characters read-only, with the state their browser publishes.
 */
function ModalSheet() {
  const { characters, player } = useApp();
  const characterId = params.get("char") ?? "";
  const itemId = params.get("item") ?? undefined;
  const ownerId = params.get("owner") ?? undefined;
  const mine = characters.some((c) => c.id === characterId) && (!ownerId || ownerId === player.id || !player.id);
  const store = useCharacterStore(characterId, mine);
  useVitalsSync(mine ? store : undefined);
  const [tokenVitals, setTokenVitals] = useState<TokenVitals>();
  const [owner, setOwner] = useState<{ name?: string; found: boolean; fetchedAt?: number }>({ found: false });
  const allowed = mine || player.role === "GM";
  const version = useStore(store);
  const [sharing, setSharing] = useState<{ state: "idle" | "asking" | "failed"; error?: string }>({ state: "idle" });
  const lastAsk = useRef(0);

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

  // Someone else's character: follow the state their browser publishes
  useEffect(() => {
    if (!store || mine || !inOwlbear) return;
    const apply = (members: Awaited<ReturnType<typeof getPartyMembers>>) => {
      const found = findPartyCharacter(members, characterId, ownerId);
      store.setExternalState(found?.character.state);
      setOwner({ name: found?.member.name, found: !!found, fetchedAt: found?.character.fetchedAt });
    };
    void getPartyMembers().then(apply);
    return onPartyChange(apply);
  }, [store, mine, characterId, ownerId]);

  // GM: DiceCloud won't show this character to the GM's account, so get a
  // copy from the owner's browser (and a fresh one when theirs is newer)
  const asking = useRef(false);
  const ownerName = useRef<string | undefined>(undefined);
  ownerName.current = owner.name;
  const askOwner = useCallback(async () => {
    if (!store || !ownerId || asking.current) return;
    asking.current = true;
    lastAsk.current = Date.now();
    setSharing({ state: "asking" });
    try {
      const { data, fetchedAt } = await requestSharedSheet(characterId, ownerId, player);
      store.setSharedData(data, fetchedAt, ownerName.current || "the player");
      setSharing({ state: "idle" });
    } catch (err) {
      setSharing({ state: "failed", error: (err as Error)?.message || String(err) });
    } finally {
      asking.current = false;
    }
  }, [store, ownerId, characterId, player]);

  useEffect(() => {
    if (!store || mine || !inOwlbear || player.role !== "GM" || !ownerId || ownerId === player.id) return;
    if (sharing.state !== "idle") return;
    const status = store.status;
    if (!store.char) {
      if (status.error) void askOwner();
      return;
    }
    if (!status.refreshError && !status.sharedFrom) return; // DiceCloud shows it to us
    if (status.sharedFrom) {
      const newer = (owner.fetchedAt ?? 0) > (store.char.fetchedAt ?? 0);
      if (!newer || Date.now() - lastAsk.current < 20_000) return;
    }
    void askOwner();
  }, [store, version, mine, player, ownerId, sharing.state, owner.fetchedAt, askOwner]);

  const close = () => {
    if (inOwlbear) void OBR.modal.close(pluginId("sheet-modal"));
    else window.close();
  };

  if (player.id && !allowed) {
    return (
      <div className="import-view">
        <p className="lead">This sheet belongs to another player. Only they and the GM can open it.</p>
        <button type="button" onClick={close}>
          Close
        </button>
      </div>
    );
  }
  if (!store) return null;
  return (
    <SheetView
      store={store}
      mode="modal"
      tokenVitals={mine || owner.found ? undefined : tokenVitals}
      ownerName={mine ? undefined : owner.name}
      onClose={close}
      sharing={
        sharing.state === "idle"
          ? undefined
          : {
              state: sharing.state,
              error: sharing.error,
              retry: () => {
                setSharing({ state: "idle" });
                void store.refresh();
              },
            }
      }
    />
  );
}
