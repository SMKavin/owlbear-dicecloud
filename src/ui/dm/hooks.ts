import { useEffect, useMemo, useState } from "react";
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../../obr/env";
import { LibraryIndex, MonsterEntry, entryOf, getMonster, listCustom, loadIndex } from "../../dm/library";
import type { Monster } from "../../dm/monster";
import { MonsterInstance, readInstance, readLegacyLink } from "../../dm/instances";
import { DEFAULT_DM_SETTINGS, DmSettings, loadDmSettings } from "../../dm/tokens";
import { dmSet, notifyDm, onDm } from "../../dm/store";
import { CombatState, FightEffectChip, FightView, combatantForToken, effectChips, fightView, hiddenOnes, onToken, ownOn } from "../../dm/combat";
import { type On, situationKey } from "../../engine/situation";
import { conditionsByToken } from "../../dm/conditions";
import { EncounterSummary, readEncounters, summarizeEncounters } from "../../dm/encounterModel";
import { LocationKey, locationKeys } from "../../obr/locationKeys";
import { readFightLog, FightLogEntry } from "../../dm/fightLog";
import { type SceneSnapshot, useScene } from "../sceneStore";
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

export interface OnToken {
  /** Everything that counts for its rolls and AC. */
  on: On[];
  /** What of that players don't know of (see situationKey). */
  secret: string[];
  /** Effects on it: the turn order's, and those it keeps itself. */
  effects: FightEffectChip[];
  /** Conditions on it, but not those that are only an effect's picture. */
  conditions: string[];
}

const NO_FIGHT: CombatState = { v: 2, id: "", rev: 0, started: false, round: 0, combatants: [], effects: [], createdAt: 0, updatedAt: 0 };

/** What's on a token now: effects, in the turn order or not, and conditions. For the GM secret ones too; players get what they may know. */
export function tokenNow(scene: Pick<SceneSnapshot, "items" | "fight">, tokenId: string, gm = true): OnToken {
  const token = scene.items.find((i) => i.id === tokenId);
  if (!token) return { on: [], secret: [], effects: [], conditions: [] };
  const conditions = conditionsByToken(scene.items).get(tokenId) ?? [];
  const c = combatantForToken(scene.fight, tokenId);
  const on = onToken(scene.fight, token, conditions, gm);
  const open = new Set(gm ? onToken(scene.fight, token, conditions, false).map(situationKey) : []);
  const hidden = !gm && scene.fight ? hiddenOnes(scene.fight, new Map(scene.items.map((i) => [i.id, i]))) : undefined;
  const { effects, pictures } = effectChips(scene.fight ?? NO_FIGHT, c?.id ?? "", gm, ownOn(token), hidden);
  return { on, secret: gm ? on.map(situationKey).filter((k) => !open.has(k)) : [], effects, conditions: conditions.filter((x) => !pictures.has(x)) };
}

/** What's on a monster's token now, kept current for the GM. */
export function useOnToken(tokenId: string): OnToken {
  const { items, fight } = useScene();
  return useMemo(() => tokenNow({ items, fight }, tokenId), [items, fight, tokenId]);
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
  const monsters = useMemo(() => {
    const list: SceneMonster[] = [];
    for (const token of scene.items) {
      const instance = readInstance(token);
      if (instance) list.push({ token, instance });
      else if (readLegacyLink(token.metadata)) list.push({ token, legacy: true });
    }
    return list.sort((a, b) => (a.instance?.name ?? a.token.name).localeCompare(b.instance?.name ?? b.token.name, undefined, { numeric: true }));
  }, [scene.items]);
  return { monsters, ready: scene.ready };
}

/** The settings as last read here, so another part of the page doesn't start from the defaults. */
let lastSettings: DmSettings | undefined;

export function useDmSettings(): [DmSettings, (s: DmSettings) => void] {
  const [settings, setSettings] = useState<DmSettings>(lastSettings ?? DEFAULT_DM_SETTINGS);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void loadDmSettings().then((s) => {
        lastSettings = s;
        if (alive) setSettings(s);
      });
    read();
    const stop = onDm("settings", read);
    return () => {
      alive = false;
      stop();
    };
  }, []);
  const save = (next: DmSettings) => {
    // Only what was changed: another page may have changed something else meanwhile
    const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => settings[k as keyof DmSettings] !== v));
    setSettings(next);
    lastSettings = next;
    void loadDmSettings()
      .then((now) => dmSet("settings", { ...now, ...changed }))
      .then(() => notifyDm("settings"));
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
