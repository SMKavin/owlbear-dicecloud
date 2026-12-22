import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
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
import { LastRollCard, MonsterLinkView, MonsterSheetView } from "./dm/TokenPopovers";
import { TokenImageView } from "./TokenImage";
import { Icon } from "./Icon";
import { findPartyCharacter, getPartyMembers, onPartyChange } from "../obr/party";
import { requestSharedSheet, watchOwnerState } from "../obr/sheetShare";
import { readJSON, writeJSON } from "../storage";
import { inOwlbear, whenReady } from "../obr/env";
import { pluginId, readVitals, TokenVitals } from "../obr/ids";
import { DmFight } from "./dm/DmFight";
import { PlayerFight } from "./TurnOrder";
import { EncounterPicker, Encounters } from "./dm/Encounters";
import { MonsterLibrary } from "./dm/MonsterLibrary";
import { InstanceSheet } from "./dm/CombatSheet";
import { PanelFrame } from "./Panel";
import { PANEL_TITLES, openPanel } from "./panels";
import { useFight, useInstance } from "./dm/hooks";
import type { CharacterStore } from "../sheet/store";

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
        <MonsterSheetView tokenId={params.get("item") ?? params.get("inst") ?? ""} />
      ) : VIEW === "token-image" ? (
        <TokenImageView itemId={params.get("item") ?? ""} />
      ) : VIEW === "panel" ? (
        <PanelView panel={params.get("panel") ?? "log"} />
      ) : VIEW === "encounter-pick" ? (
        <EncounterPicker itemIds={(params.get("items") ?? "").split(",").filter(Boolean)} />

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

/** The top-level pages: one bar across the top of the extension. */
type Page = "sheet" | "fight" | "encounters" | "monsters" | "party" | "log";
type Screen = Page | "import" | "settings";

const PAGE_ICON: Record<Page, string> = { sheet: "sheet", fight: "swords", encounters: "map", monsters: "monster", party: "public", log: "log" };
const PAGE_LABEL: Record<Page, string> = { sheet: "Sheet", fight: "Turn order", encounters: "Encounters", monsters: "Monsters", party: "Party", log: "Log" };
const GM_PAGES: Page[] = ["sheet", "fight", "encounters", "monsters", "party", "log"];
const PLAYER_PAGES: Page[] = ["sheet", "fight", "log"];

function AppNav({ page, pages, onPage, badge }: { page: Page | undefined; pages: Page[]; onPage: (p: Page) => void; badge: Partial<Record<Page, ReactNode>> }) {
  return (
    <nav className="app-nav" aria-label="Pages">
      <div className="app-nav-pages" role="tablist">
        {pages.map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={page === p}
            className={`app-nav-btn ${page === p ? "selected" : ""}`}
            onClick={() => onPage(p)}
            title={PAGE_LABEL[p]}
          >
            <Icon name={PAGE_ICON[p]} size={18} />
            <span className="app-nav-label">{PAGE_LABEL[p]}</span>
            {badge[p] ? <span className="app-nav-badge">{badge[p]}</span> : null}
          </button>
        ))}
      </div>
      {page ? (
        <button
          type="button"
          className="app-nav-pop"
          title={`Pop out ${PAGE_LABEL[page]}: it floats over the map, where you can move and resize it`}
          aria-label={`Pop out ${PAGE_LABEL[page]}`}
          onClick={() => void openPanel(page)}
        >
          <Icon name="expand" size={16} />
        </button>
      ) : null}
    </nav>
  );
}

function PopoverApp() {
  const { characters, player } = useApp();
  const isGM = player.role === "GM";
  const pages = isGM ? GM_PAGES : PLAYER_PAGES;
  const [activeId, setActiveId] = useState<string | undefined>(() => readJSON<string | null>("active", null) ?? undefined);
  const [screen, setScreenState] = useState<Screen>(() => {
    const saved = readJSON<string | null>("page", null);
    return saved && (GM_PAGES as string[]).includes(saved) ? (saved as Page) : "sheet";
  });
  const setScreen = (s: Screen) => {
    setScreenState(s);
    if ((GM_PAGES as string[]).includes(s)) writeJSON("page", s);
  };
  const fight = useFight();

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

  // A page only the GM has, for someone who isn't (any more)
  const current: Screen = (GM_PAGES as string[]).includes(screen) && !(pages as string[]).includes(screen) ? "sheet" : screen;
  const page: Page | undefined = current === "import" || current === "settings" ? "sheet" : (current as Page);
  const view = fight.view;
  const badge: Partial<Record<Page, ReactNode>> = {};
  if (view?.started) badge.fight = `R${view.round}`;
  else if (view && view.rows.length) badge.fight = "•";

  let body: ReactNode;
  if (current === "fight") body = isGM ? <DmFight /> : <PlayerFight />;
  else if (current === "encounters") body = <Encounters />;
  else if (current === "monsters") body = <MonsterLibrary />;
  else if (current === "party") body = <PartyView />;
  else if (current === "log") body = <LogPage store={store} />;
  else if (current === "settings") body = <SettingsView onBack={() => setScreen("sheet")} onImport={() => setScreen("import")} activeId={activeId} />;
  else if (current === "import" || !activeId || !store) {
    body = <ImportView onImported={open} onOpen={open} onSettings={() => setScreen("settings")} onCancel={activeId ? () => setScreen("sheet") : undefined} />;
  } else {
    body = <SheetView store={store} mode="popover" onSwitch={() => setScreen("import")} onSettings={() => setScreen("settings")} onTurnOrder={() => setScreen("fight")} />;
  }

  return (
    <div className="app-shell">
      <AppNav page={page} pages={pages} onPage={(p) => setScreen(p)} badge={badge} />
      <div className="app-page">{body}</div>
    </div>
  );
}

/** The table log, speaking as the open character. */
function LogPage({ store }: { store?: CharacterStore }) {
  const app = useApp();
  useStore(store);
  const sheet = store?.sheet;
  const own = !!sheet && !!store?.editable;
  return (
    <div className="log-screen">
      <LogTab
        // Players roll as their character; the GM rolls as the DM here (and as a character from its sheet)
        store={own && app.player.role !== "GM" ? store : undefined}
        character={own ? { id: store!.id, name: sheet!.name, color: sheet!.color } : undefined}
        onHealSelf={
          own
            ? (amount) => {
                store!.changeHealth(-amount);
                app.showToast(`${sheet!.name} healed ${amount} HP`);
              }
            : undefined
        }
      />
    </div>
  );
}

/** A page popped out over the map. */
function PanelView({ panel }: { panel: string }) {
  const app = useApp();
  const isGM = app.player.role === "GM";
  const [kind, arg] = panel.split(":");
  const [activeId] = useState<string | undefined>(() => readJSON<string | null>("active", null) ?? undefined);
  const store = useCharacterStore(kind === "sheet" || kind === "log" ? activeId : undefined, true);
  useVitalsSync(kind === "sheet" ? store : undefined);
  const fight = useFight();
  const monster = useInstance(kind === "monster" ? arg : undefined);
  let title: ReactNode = PANEL_TITLES[kind] ?? "Panel";
  let body: ReactNode;
  // Wait for the player's role before showing GM pages
  if (!app.player.id && inOwlbear) body = null;
  else if (kind === "fight") {
    if (fight.view?.started) title = `Turn order · Round ${fight.view.round}`;
    body = isGM ? <DmFight compact /> : <PlayerFight />;
  } else if (kind === "log") body = <LogPage store={store} />;
  else if (kind === "encounters" && isGM) body = <Encounters />;
  else if (kind === "monsters" && isGM) body = <MonsterLibrary />;
  else if (kind === "party" && isGM) body = <PartyView />;
  else if (kind === "monster" && isGM && arg) {
    title = monster?.name ?? "Monster";
    body = (
      <>
        <InstanceSheet id={arg} />
        <LastRollCard />
      </>
    );
  }
  else if (kind === "sheet") body = store ? <SheetView store={store} mode="popover" /> : <p className="hint">Open a character in the extension first.</p>;
  else body = <p className="hint">Only the GM can open this.</p>;
  return (
    <PanelFrame panel={panel} title={title}>
      {body}
    </PanelFrame>
  );
}

/**
 * Sheet opened in a modal: from a token, the "bigger sheet" button, or the
 * GM's party list. Your own characters are editable; the GM sees other
 * players' characters read-only, with the state their browser sends.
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
  const [owner, setOwner] = useState<{ name?: string; found: boolean; fetchedAt?: number; picture?: string }>({ found: false });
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

  // Someone else's character: who it belongs to, from the party list
  useEffect(() => {
    if (!store || mine || !inOwlbear) return;
    const apply = (members: Awaited<ReturnType<typeof getPartyMembers>>) => {
      const found = findPartyCharacter(members, characterId, ownerId);
      setOwner({ name: found?.member.name, found: !!found, fetchedAt: found?.character.fetchedAt, picture: found?.character.picture });
    };
    void getPartyMembers().then(apply);
    return onPartyChange(apply);
  }, [store, mine, characterId, ownerId]);

  // ...and their session state (HP spent, slots, uses), sent by their browser while this is open
  useEffect(() => {
    if (!store || mine || !inOwlbear || player.role !== "GM" || !ownerId || !player.id) return;
    return watchOwnerState(characterId, ownerId, player, (state) => store.setExternalState(state));
  }, [store, mine, characterId, ownerId, player]);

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
      portrait={mine ? undefined : owner.picture}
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
