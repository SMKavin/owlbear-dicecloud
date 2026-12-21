/**
 * One subscription per frame to the open scene: its items, its metadata,
 * and the fight (from the scene, or sooner from the GM's broadcast).
 * Components read it with useScene(); nothing subscribes twice.
 */
import { useSyncExternalStore } from "react";
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { FIGHT_CHANNEL } from "../obr/ids";
import { type CombatState, readCombat } from "../dm/combat";
import { readFightMessage } from "../dm/fightStore";
import { FightSync, fromBroadcast, fromScene, sceneChanged } from "../dm/fightSync";

export interface SceneSnapshot {
  /** A scene is open. */
  ready: boolean;
  /** Read once at least (or not in Owlbear). */
  loaded: boolean;
  items: Item[];
  metadata: Record<string, unknown>;
  fight?: CombatState;
  /** How long the last broadcast fight change took to arrive, in ms. */
  fightDelay?: number;
}

let snapshot: SceneSnapshot = { ready: false, loaded: !inOwlbear, items: [], metadata: {} };
const listeners = new Set<() => void>();
let started = false;
/** Which fight copy is newest: see fightSync. */
let sync: FightSync = {};

function emit(next: Partial<SceneSnapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const l of listeners) l();
}

function start() {
  if (started || !inOwlbear) return;
  started = true;
  let stopItems: (() => void) | undefined;
  let stopMeta: (() => void) | undefined;
  const watch = async (ready: boolean) => {
    stopItems?.();
    stopMeta?.();
    stopItems = stopMeta = undefined;
    sync = sceneChanged(sync);
    if (!ready) {
      emit({ ready: false, loaded: true, items: [], metadata: {}, fight: undefined });
      return;
    }
    try {
      const [items, metadata] = await Promise.all([OBR.scene.items.getItems(), OBR.scene.getMetadata()]);
      sync = fromScene(sync, readCombat(metadata));
      emit({ ready: true, loaded: true, items, metadata, fight: sync.fight });
    } catch {
      emit({ loaded: true });
    }
    stopItems = OBR.scene.items.onChange((items) => emit({ items }));
    stopMeta = OBR.scene.onMetadataChange((metadata) => {
      sync = fromScene(sync, readCombat(metadata));
      emit({ metadata, fight: sync.fight });
    });
  };
  void whenReady().then(async () => {
    OBR.scene.onReadyChange((r) => void watch(r));
    OBR.broadcast.onMessage(FIGHT_CHANNEL, (e) => {
      const m = readFightMessage(e.data);
      if (!m) return;
      sync = fromBroadcast(sync, m);
      emit({ fight: sync.fight, fightDelay: m.at ? Math.max(0, Date.now() - m.at) : undefined });
    });
    await watch(await OBR.scene.isReady().catch(() => false));
  });
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSceneSnapshot(): SceneSnapshot {
  return snapshot;
}

/** The open scene, kept current. */
export function useScene(): SceneSnapshot {
  return useSyncExternalStore(subscribe, getSceneSnapshot, getSceneSnapshot);
}

/** For tests: start over. */
export function resetSceneStore() {
  snapshot = { ready: false, loaded: !inOwlbear, items: [], metadata: {} };
  started = false;
  sync = {};
}
