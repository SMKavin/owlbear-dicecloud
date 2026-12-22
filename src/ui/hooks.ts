import { useEffect, useMemo, useRef, useState } from "react";
import { CharacterStore } from "../sheet/store";
import { postFrameMessage } from "../obr/frames";
import { loadLog, onLogChange } from "../obr/rollLog";
import type { RollCard } from "../engine/rollCard";
import { useApp, useStore } from "./context";
import { useScene } from "./sceneStore";
import { NOTHING_ON, type OnCharacter, situationOf } from "./situation";

/** Create, load and keep a CharacterStore in sync with settings and login. */
export function useCharacterStore(id: string | undefined, editable: boolean): CharacterStore | undefined {
  const { settings, account } = useApp();
  const [store, setStore] = useState<CharacterStore>();
  const accountToken = account?.token;

  useEffect(() => {
    if (!id) {
      setStore(undefined);
      return;
    }
    const s = new CharacterStore(id, { editable });
    setStore(s);
    void s.load({ live: true });
    return () => s.dispose();
    // The store is recreated when the login changes so the live connection logs in too
  }, [id, editable, accountToken]);

  useEffect(() => {
    store?.updateSettings(settings);
  }, [store, settings]);

  return store;
}

/** Tell the background page about HP/AC changes so linked tokens follow. */
export function useVitalsSync(store: CharacterStore | undefined) {
  const version = useStore(store);
  const last = useRef<string>("");
  useEffect(() => {
    if (!store?.editable || !store.sheet) return;
    const vitals = store.vitals();
    const key = JSON.stringify(vitals);
    if (key === last.current) return;
    last.current = key;
    postFrameMessage({ type: "vitals", characterId: store.id, name: store.sheet.name, ...vitals });
  }, [store, version]);
}

/** What the fight on the open scene has on a character, kept current. */
export function useSituation(store: CharacterStore | undefined): OnCharacter {
  const scene = useScene();
  const { player, settings } = useApp();
  const version = useStore(store);
  return useMemo(() => {
    void version;
    return store ? situationOf(store, scene, player.role, settings.fightEffects) : NOTHING_ON;
  }, [store, version, scene, player.role, settings.fightEffects]);
}

export function useRollLog(roomId: string): RollCard[] {
  const [log, setLog] = useState<RollCard[]>(() => loadLog(roomId));
  useEffect(() => {
    setLog(loadLog(roomId));
    return onLogChange(roomId, () => setLog(loadLog(roomId)));
  }, [roomId]);
  return log;
}

/** Re-render every `ms` (for relative times). */
export function useTick(ms: number) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}
