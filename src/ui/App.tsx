import { ReactNode, useEffect, useState } from "react";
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
import { readJSON, writeJSON } from "../storage";
import { inOwlbear } from "../obr/env";
import { pluginId } from "../obr/ids";
import { DmFight } from "./dm/DmFight";
import { PlayerFight } from "./TurnOrder";
import { EncounterPicker, Encounters } from "./dm/Encounters";
import { MonsterLibrary } from "./dm/MonsterLibrary";
import { InstanceSheet } from "./dm/CombatSheet";
import { MusicPage } from "./places/MusicPage";
import { NotesPage } from "./places/NotesPage";
import { PictureView } from "./places/PictureView";
import { Places } from "./places/Places";
import { PlacingBar } from "./places/PlacingBar";
import { PanelFrame } from "./Panel";
import { OutdatedNote } from "./OutdatedNote";
import { Safe } from "./Safe";
import { PANEL_TITLES, openPanel, readSheetPanel } from "./panels";
import { AskView } from "./views/AskView";
import { CharacterSheet } from "./views/CharacterSheet";
import { useFight, useInstance } from "./dm/hooks";
import { onShowPage } from "./showPage";
import type { CharacterStore } from "../sheet/store";

const params = new URLSearchParams(window.location.search);
const VIEW = params.get("view");

export function App() {
  return (
    <Safe>
      <AppProvider>
        <Shell />
      </AppProvider>
    </Safe>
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
      ) : VIEW === "ask" ? (
        <AskView />
      ) : VIEW === "placing" ? (
        <PlacingBar />
      ) : VIEW === "picture" ? (
        <PictureView />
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
                if (!action) return;
                app.showToast(action.busy ?? "Undoing…");
                void Promise.resolve(action.run())
                  .then((said) => app.showToast(typeof said === "string" ? said : (action.done ?? "Undone.")))
                  .catch((err) => app.showToast((err as Error)?.message || String(err), "error"));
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
type Page = "sheet" | "fight" | "encounters" | "places" | "monsters" | "party" | "log";
type Screen = Page | "import" | "settings";

const PAGE_ICON: Record<Page, string> = { sheet: "sheet", fight: "swords", encounters: "map", places: "place", monsters: "monster", party: "public", log: "log" };
const PAGE_LABEL: Record<Page, string> = { sheet: "Sheet", fight: "Turn order", encounters: "Encounters", places: "Places", monsters: "Monsters", party: "Party", log: "Log" };
const THE_PAGE: Record<Page, string> = { sheet: "The sheet", fight: "The turn order", encounters: "The encounters page", places: "The places page", monsters: "The monsters page", party: "The party page", log: "The log" };
const GM_PAGES: Page[] = ["sheet", "fight", "encounters", "places", "monsters", "party", "log"];
const PLAYER_PAGES: Page[] = ["sheet", "fight", "log"];

function AppNav({ page, pages, onPage, badge }: { page: Page | undefined; pages: Page[]; onPage: (p: Page) => void; badge: Partial<Record<Page, ReactNode>> }) {
  return (
    <nav className={`app-nav ${pages.length > 6 ? "seven" : ""}`} aria-label="Pages">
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
    if (saved === "automation") return "settings";
    return saved && (GM_PAGES as string[]).includes(saved) ? (saved as Page) : "sheet";
  });
  /** Where the settings were opened from, to go back there. The DM's automation is linked from the turn order. */
  const [settingsFrom, setSettingsFrom] = useState<Page>(() => (readJSON<string | null>("page", null) === "automation" ? "fight" : "sheet"));
  const setScreen = (s: Screen) => {
    setScreenState(s);
    if ((GM_PAGES as string[]).includes(s)) writeJSON("page", s);
    if (s !== "settings") setSettingsFrom("sheet");
  };
  const fight = useFight();
  // Asked for from the map: "Add to turn order" on a token shows the turn order
  useEffect(
    () =>
      onShowPage((p) => {
        if ((GM_PAGES as string[]).includes(p)) setScreenState(p as Page);
        if (p === "automation") {
          setSettingsFrom("fight");
          setScreenState("settings");
        }
      }),
    [],
  );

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
  const page: Page | undefined = current === "settings" ? settingsFrom : current === "import" ? "sheet" : (current as Page);
  const view = fight.view;
  const badge: Partial<Record<Page, ReactNode>> = {};
  if (view?.started) badge.fight = `R${view.round}`;
  else if (view && view.rows.length) badge.fight = "•";

  let body: ReactNode;
  if (current === "fight") body = isGM ? <DmFight /> : <PlayerFight />;
  else if (current === "encounters") body = <Encounters />;
  else if (current === "places") body = <Places />;
  else if (current === "monsters") body = <MonsterLibrary />;
  else if (current === "party") body = <PartyView />;
  else if (current === "log") body = <LogPage store={store} />;
  else if (current === "settings") body = <SettingsView onBack={() => setScreen(settingsFrom)} onImport={() => setScreen("import")} activeId={activeId} focus={settingsFrom === "fight" ? "automation" : undefined} />;
  else if (current === "import" || !activeId || !store) {
    body = <ImportView onImported={open} onOpen={open} onSettings={() => setScreen("settings")} onCancel={activeId ? () => setScreen("sheet") : undefined} />;
  } else {
    body = <SheetView store={store} mode="popover" onSwitch={() => setScreen("import")} onSettings={() => setScreen("settings")} onTurnOrder={() => setScreen("fight")} />;
  }

  return (
    <div className="app-shell">
      <AppNav page={page} pages={pages} onPage={(p) => setScreen(p)} badge={badge} />
      <OutdatedNote />
      <div className="app-page">
        <Safe what={page && THE_PAGE[page]} of={`${current}:${activeId ?? ""}`}>
          {body}
        </Safe>
      </div>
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
  const of = readSheetPanel(panel);
  const [name, setName] = useState<string>();
  const [activeId] = useState<string | undefined>(() => readJSON<string | null>("active", null) ?? undefined);
  const store = useCharacterStore((kind === "sheet" && !of) || kind === "log" ? activeId : undefined, true);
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
  else if (kind === "places" && isGM) body = <Places />;
  else if (kind === "notes" && isGM) {
    title = name ?? "Notes";
    body = <NotesPage onName={setName} />;
  } else if (kind === "music" && isGM) {
    title = name ?? "Music";
    body = <MusicPage onName={setName} />;
  }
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
  else if (kind === "sheet" && of) {
    title = name ?? "Sheet";
    body = <CharacterSheet of={of} mode="popover" onName={setName} />;
  } else if (kind === "sheet") {
    title = store?.sheet?.name ?? "Sheet";
    body = store ? <SheetView store={store} mode="popover" /> : <p className="hint">Open a character in the extension first.</p>;
  }
  else body = <p className="hint">Only the GM can open this.</p>;
  return (
    <PanelFrame panel={panel} title={title} note={<OutdatedNote />}>
      <Safe>{body}</Safe>
    </PanelFrame>
  );
}

/** The bigger sheet, in Owlbear's own window over the map. */
function ModalSheet() {
  const close = () => {
    if (inOwlbear) void OBR.modal.close(pluginId("sheet-modal"));
    else window.close();
  };
  return (
    <CharacterSheet
      mode="modal"
      of={{ characterId: params.get("char") ?? "", itemId: params.get("item") ?? undefined, ownerId: params.get("owner") ?? undefined }}
      onClose={close}
    />
  );
}
