import { useEffect, useMemo, useState } from "react";
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../../obr/env";
import { LibraryIndex, MonsterEntry, entryOf, getMonster, listCustom, loadIndex } from "../../dm/library";
import type { Monster } from "../../dm/monster";
import { MonsterInstance, getInstance, getInstances } from "../../dm/instances";
import { DEFAULT_DM_SETTINGS, DmSettings, loadDmSettings, readMonsterLink } from "../../dm/tokens";
import { dmSet, notifyDm, onDm } from "../../dm/store";
import { CombatState, PublicCombat, readPublicCombat } from "../../dm/combat";
import { CombatRow, combatRows, loadCombat } from "../../dm/combatStore";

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

/** A monster on the map, kept current; null when there's no such copy in this browser. */
export function useInstance(id: string | undefined): MonsterInstance | undefined | null {
  const [inst, setInst] = useState<MonsterInstance | null>();
  useEffect(() => {
    if (!id) {
      setInst(undefined);
      return;
    }
    let alive = true;
    const read = () => void getInstance(id).then((i) => alive && setInst(i ?? null));
    read();
    const stop = onDm("instances", (changed) => {
      if (!changed || changed === id) read();
    });
    return () => {
      alive = false;
      stop();
    };
  }, [id]);
  return inst;
}

export interface SceneMonster {
  token: Item;
  instance?: MonsterInstance;
}

/** The monster tokens in the open scene, with their copies' HP and conditions. */
export function useSceneMonsters(): { monsters: SceneMonster[]; ready: boolean } {
  const [tokens, setTokens] = useState<Item[]>([]);
  const [instances, setInstances] = useState<Map<string, MonsterInstance>>(new Map());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!inOwlbear) return;
    let alive = true;
    let stopItems: (() => void) | undefined;
    const read = (items: Item[]) => {
      const monsterItems = items.filter((i) => readMonsterLink(i.metadata));
      setTokens(monsterItems);
      void getInstances(monsterItems.map((t) => readMonsterLink(t.metadata)!.i)).then((m) => alive && setInstances(m));
    };
    const watch = async (isReady: boolean) => {
      stopItems?.();
      stopItems = undefined;
      setReady(isReady);
      if (!isReady) {
        setTokens([]);
        return;
      }
      read(await OBR.scene.items.getItems());
      if (alive) stopItems = OBR.scene.items.onChange(read);
    };
    let stopReady: (() => void) | undefined;
    void whenReady().then(async () => {
      if (!alive) return;
      stopReady = OBR.scene.onReadyChange((r) => void watch(r));
      await watch(await OBR.scene.isReady());
    });
    const stopDm = onDm("instances", () => {
      void whenReady()
        .then(() => OBR.scene.isReady())
        .then((r) => (r ? OBR.scene.items.getItems() : undefined))
        .then((items) => alive && items && read(items))
        .catch(() => undefined);
    });
    return () => {
      alive = false;
      stopItems?.();
      stopReady?.();
      stopDm();
    };
  }, []);
  const monsters = useMemo(
    () =>
      tokens
        .map((token) => ({ token, instance: instances.get(readMonsterLink(token.metadata)!.i) }))
        .sort((a, b) => (a.instance?.name ?? a.token.name).localeCompare(b.instance?.name ?? b.token.name, undefined, { numeric: true })),
    [tokens, instances],
  );
  return { monsters, ready };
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
 * The fight on this scene, with what's known about each combatant now.
 * `foreign`: the scene has a fight, but it's run from another browser.
 */
export function useCombat(): { state?: CombatState; rows: CombatRow[]; ready: boolean; loaded: boolean; foreign?: PublicCombat } {
  const [data, setData] = useState<{ state?: CombatState; rows: CombatRow[]; ready: boolean; loaded: boolean; foreign?: PublicCombat }>({ rows: [], ready: false, loaded: false });
  useEffect(() => {
    if (!inOwlbear) {
      setData({ rows: [], ready: false, loaded: true });
      return;
    }
    let alive = true;
    let seq = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const my = ++seq;
      const ready = await OBR.scene.isReady().catch(() => false);
      if (!ready) {
        if (alive && my === seq) setData({ rows: [], ready: false, loaded: true });
        return;
      }
      const pub = readPublicCombat(await OBR.scene.getMetadata());
      const state = await loadCombat();
      const rows = state ? await combatRows(state) : [];
      if (alive && my === seq) setData({ state, rows, ready: true, loaded: true, foreign: pub && !state ? pub : undefined });
    };
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void read().catch((err) => console.warn("Couldn't read the fight", err)), 40);
    };
    let stopItems: (() => void) | undefined;
    let stopMeta: (() => void) | undefined;
    let stopReady: (() => void) | undefined;
    const watch = (ready: boolean) => {
      stopItems?.();
      stopItems = undefined;
      if (ready) stopItems = OBR.scene.items.onChange(schedule);
      schedule();
    };
    void whenReady().then(async () => {
      if (!alive) return;
      stopReady = OBR.scene.onReadyChange(watch);
      stopMeta = OBR.scene.onMetadataChange(schedule);
      watch(await OBR.scene.isReady().catch(() => false));
    });
    const stops = [onDm("combat", schedule), onDm("instances", schedule)];
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      stopItems?.();
      stopMeta?.();
      stopReady?.();
      stops.forEach((s) => s());
    };
  }, []);
  return data;
}

/** The players' view of the fight on this scene. */
export function usePublicCombat(): PublicCombat | undefined {
  const [combat, setCombat] = useState<PublicCombat>();
  useEffect(() => {
    if (!inOwlbear) return;
    let alive = true;
    let stopMeta: (() => void) | undefined;
    let stopReady: (() => void) | undefined;
    const read = async (ready: boolean) => {
      const c = ready ? readPublicCombat(await OBR.scene.getMetadata()) : undefined;
      if (alive) setCombat(c);
    };
    void whenReady().then(async () => {
      if (!alive) return;
      stopMeta = OBR.scene.onMetadataChange((m) => alive && setCombat(readPublicCombat(m)));
      stopReady = OBR.scene.onReadyChange((r) => void read(r).catch(() => undefined));
      await read(await OBR.scene.isReady().catch(() => false)).catch(() => undefined);
    });
    return () => {
      alive = false;
      stopMeta?.();
      stopReady?.();
    };
  }, []);
  return combat;
}
