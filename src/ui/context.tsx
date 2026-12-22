import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type ChoiceOption, NothingToDo } from "../engine/executor";
import type { Advantage, RollCard, Visibility } from "../engine/rollCard";
import type { PlayerInfo } from "../obr/env";
import { getPlayer, onPlayerChange } from "../obr/env";
import type { CharacterStore } from "../sheet/store";
import {
  Account,
  SavedCharacter,
  Settings,
  loadAccount,
  loadCharacters,
  loadSettings,
  onStorageKey,
  saveAccount,
  saveCharacters,
  saveSettings,
} from "../storage";
import type { RollJob } from "../sheet/rollJobs";
import { performRoll } from "./rolling";
import { situationNow } from "./situation";

interface ChoiceState {
  title: string;
  options: ChoiceOption[];
  resolve: (ids: string[]) => void;
}

/** A button on a toast, such as Undo. */
export interface ToastAction {
  label: string;
  run: () => void | Promise<unknown>;
  /** Said once it's done. */
  done?: string;
}

/** The keys held while clicking: shift for advantage, ctrl (or cmd, alt) for disadvantage. */
export interface ClickKeys {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

interface AppState {
  player: PlayerInfo;
  settings: Settings;
  setSettings: (s: Settings) => void;
  account?: Account;
  setAccount: (a: Account | undefined) => void;
  characters: SavedCharacter[];
  setCharacters: (list: SavedCharacter[]) => void;
  visibility: Visibility;
  setVisibility: (v: Visibility) => void;
  /** Sticky advantage for the next roll (for touch screens). */
  nextAdvantage: Advantage;
  setNextAdvantage: (a: Advantage) => void;
  lastCard?: RollCard;
  dismissCard: () => void;
  /** Show a roll made outside the sheet (the DM's monster rolls). */
  showCard: (card: RollCard) => void;
  /** How many of this page's rolls are under way. */
  rolling: number;
  roll: (store: CharacterStore, job: RollJob, event?: ClickKeys) => Promise<RollCard | undefined>;
  choice?: ChoiceState;
  answerChoice: (ids: string[]) => void;
  toast?: { message: string; kind: "info" | "error"; action?: ToastAction };
  /** A short message; with an action (Undo) it stays a little longer. */
  showToast: (message: string, kind?: "info" | "error", action?: ToastAction) => void;
}

const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp outside provider");
  return ctx;
}

/** Re-render when a CharacterStore changes. */
export function useStore(store: CharacterStore | undefined) {
  const subscribe = useCallback((cb: () => void) => (store ? store.subscribe(cb) : () => undefined), [store]);
  const version = useSyncExternalStore(subscribe, () => (store ? store.getVersion() : 0));
  return version;
}

/** Advantage from the click: shift = advantage, ctrl/cmd/alt = disadvantage. */
export function advantageFromEvent(e?: ClickKeys): Advantage {
  if (!e) return 0;
  if (e.shiftKey) return 1;
  if (e.ctrlKey || e.metaKey || e.altKey) return -1;
  return 0;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [player, setPlayer] = useState<PlayerInfo>({ id: "", name: "", color: "#888", role: "PLAYER", roomId: "local" });
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const [account, setAccountState] = useState<Account | undefined>(loadAccount);
  const [characters, setCharactersState] = useState<SavedCharacter[]>(loadCharacters);
  const [visibility, setVisibility] = useState<Visibility>(() => loadSettings().visibility);
  const [nextAdvantage, setNextAdvantage] = useState<Advantage>(0);
  const [lastCard, setLastCard] = useState<RollCard | undefined>();
  const [rolling, setRolling] = useState(0);
  const [choice, setChoice] = useState<ChoiceState | undefined>();
  const [toast, setToast] = useState<AppState["toast"]>();
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const cardTimer = useRef<ReturnType<typeof setTimeout>>();

  // The latest roll stays on screen for a while, then gets out of the way
  useEffect(() => {
    if (cardTimer.current) clearTimeout(cardTimer.current);
    if (lastCard) cardTimer.current = setTimeout(() => setLastCard(undefined), 15000);
    return () => {
      if (cardTimer.current) clearTimeout(cardTimer.current);
    };
  }, [lastCard]);

  useEffect(() => {
    let alive = true;
    void getPlayer().then((p) => alive && setPlayer(p));
    const stop = onPlayerChange((p) => setPlayer((prev) => ({ ...prev, ...p })));
    return () => {
      alive = false;
      stop();
    };
  }, []);

  // Stay in step with other frames (background page, modal)
  useEffect(() => {
    const stops = [
      onStorageKey("settings", () => setSettingsState(loadSettings())),
      onStorageKey("account", () => setAccountState(loadAccount())),
      onStorageKey("characters", () => setCharactersState(loadCharacters())),
    ];
    return () => stops.forEach((s) => s());
  }, []);

  const setSettings = useCallback((s: Settings) => {
    saveSettings(s);
    setSettingsState(s);
  }, []);
  const setAccount = useCallback((a: Account | undefined) => {
    saveAccount(a);
    setAccountState(a);
  }, []);
  const setCharacters = useCallback((list: SavedCharacter[]) => {
    saveCharacters(list);
    setCharactersState(list);
  }, []);

  const showToast = useCallback((message: string, kind: "info" | "error" = "info", action?: ToastAction) => {
    setToast({ message, kind, action });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(undefined), action ? 10000 : kind === "error" ? 7000 : 3500);
  }, []);

  const choose = useCallback(
    (options: ChoiceOption[], title: string) =>
      new Promise<string[]>((resolve) => {
        setChoice({ options, title, resolve });
      }),
    [],
  );

  const answerChoice = useCallback(
    (ids: string[]) => {
      choice?.resolve(ids);
      setChoice(undefined);
    },
    [choice],
  );

  const roll = useCallback<AppState["roll"]>(
    async (store, job, event) => {
      const chosen = advantageFromEvent(event) || nextAdvantage;
      // The header's choice is for one roll: this one
      if (nextAdvantage !== 0) setNextAdvantage(0);
      setRolling((n) => n + 1);
      try {
        const card = await performRoll(
          {
            store,
            player,
            settings,
            visibility,
            chosen,
            situation: situationNow(store, player.role, settings.fightEffects),
            choose,
            onNeedsDiceCloud: (names) => {
              const what = [...new Set(names)].join(", ");
              showToast(
                store.loggedIn
                  ? `${what} wasn't applied: your DiceCloud account can't edit this character.`
                  : `${what} only takes effect in DiceCloud. Sign in under Settings → DiceCloud account so Owlbear can apply it.`,
                "error",
              );
            },
          },
          job,
        );
        if (card) setLastCard(card);
        return card;
      } catch (err) {
        showToast((err as Error)?.message || String(err), err instanceof NothingToDo ? "info" : "error");
        return undefined;
      } finally {
        setRolling((n) => n - 1);
      }
    },
    [player, settings, visibility, choose, nextAdvantage, showToast],
  );

  const value = useMemo<AppState>(
    () => ({
      player,
      settings,
      setSettings,
      account,
      setAccount,
      characters,
      setCharacters,
      visibility,
      setVisibility,
      nextAdvantage,
      setNextAdvantage,
      lastCard,
      dismissCard: () => setLastCard(undefined),
      showCard: (card: RollCard) => setLastCard(card),
      rolling,
      roll,
      choice,
      answerChoice,
      toast,
      showToast,
    }),
    [player, settings, setSettings, account, setAccount, characters, setCharacters, visibility, nextAdvantage, lastCard, rolling, roll, choice, answerChoice, toast, showToast],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
