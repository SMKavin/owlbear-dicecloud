/**
 * One subscription per frame to the open scene: its items, its metadata,
 * and the fight (from the scene, or sooner from the GM's broadcast).
 * Components read it with useScene(); nothing subscribes twice.
 */
import { useSyncExternalStore } from "react";
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { FIGHT_CHANNEL } from "../obr/ids";
import { CombatState, readCombat } from "../dm/combat";
import { readFightMessage } from "../dm/fightStore";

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
/** The fight id and time of the last broadcast, so an older scene read doesn't undo it. */
let lastBroadcast: { id: string; at: number } | undefined;

function emit(next: Partial<SceneSnapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const l of listeners) l();
}

/** Take the newer of the fight we have and one just read. */
function pickFight(current: CombatState | undefined, incoming: CombatState | undefined, fromScene: boolean): CombatState | undefined {
  if (incoming) {
    if (!current || incoming.id !== current.id || incoming.rev >= current.rev) return incoming;
    return current;
  }
  // The scene says there's no fight: unless a broadcast just started this one
  if (fromScene && current && lastBroadcast?.id === current.id && Date.now() - lastBroadcast.at < 8000) return current;
  return undefined;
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
    if (!ready) {
      emit({ ready: false, loaded: true, items: [], metadata: {}, fight: undefined });
      return;
    }
    try {
      const [items, metadata] = await Promise.all([OBR.scene.items.getItems(), OBR.scene.getMetadata()]);
      emit({ ready: true, loaded: true, items, metadata, fight: pickFight(snapshot.fight, readCombat(metadata), true) });
    } catch {
      emit({ loaded: true });
    }
    stopItems = OBR.scene.items.onChange((items) => emit({ items }));
    stopMeta = OBR.scene.onMetadataChange((metadata) => emit({ metadata, fight: pickFight(snapshot.fight, readCombat(metadata), true) }));
  };
  void whenReady().then(async () => {
    OBR.scene.onReadyChange((r) => void watch(r));
    OBR.broadcast.onMessage(FIGHT_CHANNEL, (e) => {
      const m = readFightMessage(e.data);
      if (!m) return;
      lastBroadcast = { id: m.id, at: Date.now() };
      const fightDelay = m.at ? Math.max(0, Date.now() - m.at) : undefined;
      if (m.fight) emit({ fight: pickFight(snapshot.fight, m.fight, false), fightDelay });
      else if (snapshot.fight?.id === m.id) emit({ fight: undefined, fightDelay });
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
  lastBroadcast = undefined;
}
