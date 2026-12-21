import { useEffect, useMemo, useState } from "react";
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../../obr/env";
import { LibraryIndex, MonsterEntry, entryOf, getMonster, listCustom, loadIndex } from "../../dm/library";
import type { Monster } from "../../dm/monster";
import { MonsterInstance, readInstance, readLegacyLink } from "../../dm/instances";
import { DEFAULT_DM_SETTINGS, DmSettings, loadDmSettings } from "../../dm/tokens";
import { dmSet, notifyDm, onDm } from "../../dm/store";
import { CombatState, FightView, fightView } from "../../dm/combat";
import { conditionsByToken } from "../../dm/conditions";
import { EncounterSummary, readEncounters, summarizeEncounters } from "../../dm/encounterModel";
import { LocationKey, locationKeys } from "../../obr/locationKeys";
import { readFightLog, FightLogEntry } from "../../dm/fightLog";
import { useScene } from "../sceneStore";
import { useApp } from "../context";

export { useScene };

/** The shipped library's list and your own monsters, kept current. */
export function useLibrary(): { index?: LibraryIndex; custom: Monster[]; entries: MonsterEntry[]; error?: string; loading: boolean } {
  const [index, setIndex] = useState<LibraryIndex>();
  const [custom, setCustom] = useState<Monster[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    loadIndex()
      .then((i) => alive && setIndex(i))
      .catch((err) => alive && setError((err as Error)?.message || String(err)))
      .finally(() => alive && setLoading(false));
    const readCustom = () => void listCustom().then((list) => alive && setCustom(list));
    readCustom();
    const stop = onDm("custom", readCustom);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  const entries = useMemo(() => [...custom.map(entryOf), ...(index?.entries ?? [])], [custom, index]);
  return { index, custom, entries, error, loading };
}

/** A monster by id; null when it can't be found. */
export function useMonster(id: string | undefined): Monster | undefined | null {
  const [monster, setMonster] = useState<Monster | null>();
  useEffect(() => {
    if (!id) {
      setMonster(undefined);
      return;
    }
    let alive = true;
    const read = () => void getMonster(id).then((m) => alive && setMonster(m ?? null));
    read();
    const stop = id.startsWith("custom:") ? onDm("custom", read) : () => undefined;
    return () => {
      alive = false;
      stop();
    };
  }, [id]);
  return monster;
}

/** The monster on a token, kept current; null when the token isn't (or is no longer) a monster here. */
export function useInstance(tokenId: string | undefined): MonsterInstance | undefined | null {
  const scene = useScene();
  return useMemo(() => {
    if (!tokenId) return undefined;
    if (!scene.loaded) return undefined;
    const token = scene.items.find((i) => i.id === tokenId);
    return (token && readInstance(token)) ?? null;
  }, [scene.items, scene.loaded, tokenId]);
}

/** Conditions on every token (kept by this extension, and Condition Markers' markers). */
export function useConditions(): Map<string, string[]> {
  const scene = useScene();
  return useMemo(() => conditionsByToken(scene.items), [scene.items]);
}

export interface SceneMonster {
  token: Item;
  instance?: MonsterInstance;
  /** Made by an older version in another browser: its stat block isn't known here. */
  legacy?: boolean;
}

/** The monster tokens in the open scene. */
export function useSceneMonsters(): { monsters: SceneMonster[]; ready: boolean } {
  const scene = useScene();
  const monsters = useMemo(
    () =>
      scene.items
        .map((token) => {
          const instance = readInstance(token);
          if (instance) return { token, instance };
          if (readLegacyLink(token.metadata)) return { token, legacy: true };
          return undefined;
        })
        .filter((x): x is SceneMonster => !!x)
        .sort((a, b) => (a.instance?.name ?? a.token.name).localeCompare(b.instance?.name ?? b.token.name, undefined, { numeric: true })),
    [scene.items],
  );
  return { monsters, ready: scene.ready };
}

export function useDmSettings(): [DmSettings, (s: DmSettings) => void] {
  const [settings, setSettings] = useState<DmSettings>(DEFAULT_DM_SETTINGS);
  useEffect(() => {
    let alive = true;
    const read = () => void loadDmSettings().then((s) => alive && setSettings(s));
    read();
    const stop = onDm("settings", read);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  const save = (s: DmSettings) => {
    setSettings(s);
    void dmSet("settings", s).then(() => notifyDm("settings"));
  };
  return [settings, save];
}

/** What's selected on the map. */
export function useSelection(): string[] {
  const [selection, setSelection] = useState<string[]>([]);
  useEffect(() => {
    if (!inOwlbear) return;
    let stop: (() => void) | undefined;
    let alive = true;
    void whenReady().then(async () => {
      if (!alive) return;
      setSelection((await OBR.player.getSelection()) ?? []);
      stop = OBR.player.onChange((p) => setSelection(p.selection ?? []));
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, []);
  return selection;
}

/**
 * The fight on this scene as this player sees it: the GM sees everyone and
 * every number; players see what isn't hidden, and monsters' health only
 * as "Hurt" or "Bloodied".
 */
export function useFight(roleOverride?: "GM" | "PLAYER"): { state?: CombatState; view?: FightView; ready: boolean; loaded: boolean; delay?: number } {
  const scene = useScene();
  const { player } = useApp();
  const role = roleOverride ?? player.role;
  const conditions = useMemo(() => conditionsByToken(scene.items), [scene.items]);
  const view = useMemo(() => {
    if (!scene.fight) return undefined;
    const tokens = new Map(scene.items.map((i) => [i.id, i]));
    return fightView(scene.fight, { role, tokens, conditions });
  }, [scene.fight, scene.items, conditions, role]);
  return { state: scene.fight, view, ready: scene.ready, loaded: scene.loaded, delay: scene.fightDelay };
}

/** The DM's log of the current fight. */
export function useFightLog(fightId: string | undefined): FightLogEntry[] {
  const [log, setLog] = useState<FightLogEntry[]>([]);
  useEffect(() => {
    if (!fightId) {
      setLog([]);
      return;
    }
    let alive = true;
    const read = () => void readFightLog(fightId).then((l) => alive && setLog(l));
    read();
    const stop = onDm("combat", read);
    return () => {
      alive = false;
      stop();
    };
  }, [fightId]);
  return log;
}

/** This scene's encounters, each with its tokens and how it stands. */
export function useEncounters(): { encounters: EncounterSummary[]; locations: LocationKey[]; ready: boolean } {
  const scene = useScene();
  const encounters = useMemo(() => summarizeEncounters(readEncounters(scene.metadata), scene.items, scene.fight), [scene.metadata, scene.items, scene.fight]);
  const locations = useMemo(() => locationKeys(scene.items), [scene.items]);
  return { encounters, locations, ready: scene.ready };
}
