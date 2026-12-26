/**
 * One subscription per frame to the open scene: its items, its metadata,
 * and the fight (from the scene, or sooner from the GM's broadcast).
 * Components read it with useScene(); nothing subscribes twice.
 */
import { useSyncExternalStore } from "react";
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { readRules } from "../obr/openCalls";
import { watchScene } from "../obr/scene";
import { FIGHT_CHANNEL } from "../obr/ids";
import { type CombatState, readCombat } from "../dm/combat";
import { readFightMessage } from "../dm/fightStore";
import { followTableRules } from "../sheet/store";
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
  /** The last fight known to have ended. */
  ended?: string;
}

let snapshot: SceneSnapshot = { ready: false, loaded: !inOwlbear, items: [], metadata: {} };
const listeners = new Set<() => void>();
// A sheet does what this table does at 0 hit points
followTableRules(() => readRules(snapshot.metadata).at0);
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
  void whenReady().then(() => {
    OBR.broadcast.onMessage(FIGHT_CHANNEL, (e) => {
      const m = readFightMessage(e.data);
      if (!m) return;
      sync = fromBroadcast(sync, m);
      emit({ fight: sync.fight, ended: sync.ended?.id, fightDelay: m.at ? Math.max(0, Date.now() - m.at) : undefined });
    });
    watchScene(
      async (current) => {
        sync = sceneChanged(sync);
        const readMeta = (metadata: Record<string, unknown>) => {
          sync = fromScene(sync, readCombat(metadata));
          emit({ metadata, fight: sync.fight });
        };
        // Listening before asking, so no change in between is missed
        const stopItems = OBR.scene.items.onChange((items) => emit({ items }));
        const stopMeta = OBR.scene.onMetadataChange(readMeta);
        try {
          const [items, metadata] = await Promise.all([OBR.scene.items.getItems(), OBR.scene.getMetadata()]);
          if (current()) {
            readMeta(metadata);
            emit({ ready: true, loaded: true, items });
          }
        } catch {
          if (current()) emit({ loaded: true });
        }
        return () => {
          stopItems();
          stopMeta();
        };
      },
      () => {
        sync = sceneChanged(sync);
        emit({ ready: false, loaded: true, items: [], metadata: {}, fight: undefined });
      },
    );
  });
}

/** Called whenever anything of it changes. */
export function subscribeScene(listener: () => void) {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSceneSnapshot(): SceneSnapshot {
  return snapshot;
}

/** The open scene, kept current. */
export function useScene(): SceneSnapshot {
  return useSyncExternalStore(subscribeScene, getSceneSnapshot, getSceneSnapshot);
}
