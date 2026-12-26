/**
 * Who somebody's attacks are aimed at. Kept for each attacker in this
 * browser: the sheet, a pop-out and the token's menu all set the same one,
 * and it stays until it's changed or that creature is down.
 */
import { useSyncExternalStore } from "react";
import { hintsOf, type TargetHint } from "../../engine/against";
import type { AttackTarget } from "../../engine/executor";
import { onToken } from "../../dm/combat";
import { conditionsByToken } from "../../dm/conditionNames";
import { readInstance } from "../../dm/instances";
import { readRules } from "../../obr/openCalls";
import type { Whose } from "../../obr/ask";
import { onStorageKey, readJSON, writeJSON } from "../../storage";
import { type SceneSnapshot, getSceneSnapshot } from "../sceneStore";
import { type Creature, creatureOf } from "./creatures";

const KEY = "aims";
/** From yesterday's fight: not any more. */
const STALE_MS = 6 * 3600_000;

export interface Aim {
  token?: string;
  character?: string;
  name: string;
  at: number;
}

/** Whose aim it is: a character's by its id, a monster's by its token. */
export const aimerOf = (c: Pick<Creature, "whose" | "token"> | undefined): string | undefined => c?.whose.character ?? c?.token;

type Aims = Readonly<Record<string, Aim>>;
const listeners = new Set<() => void>();
let current: Aims | undefined;
let stop: (() => void) | undefined;

const read = (): Aims => Object.fromEntries(Object.entries(readJSON<Aims>(KEY, {})).filter(([, a]) => a && Date.now() - a.at < STALE_MS));
function changed() {
  current = read();
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  if (!listeners.size) {
    current = read();
    stop = onStorageKey(KEY, changed);
  }
  listeners.add(l);
  return () => {
    listeners.delete(l);
    if (!listeners.size) stop?.();
  };
}
const snapshot = () => (current ??= read());

export const aimNow = (by: string | undefined): Aim | undefined => (by ? read()[by] : undefined);

/** Aim somebody's attacks at a creature; undefined: at nobody any more. */
export function setAim(by: string | undefined, at: Whose | undefined) {
  if (!by) return;
  const all: Record<string, Aim> = { ...read() };
  if (at && (at.token || at.character)) all[by] = { token: at.token, character: at.token ? undefined : at.character, name: at.name ?? "It", at: Date.now() };
  else delete all[by];
  writeJSON(KEY, all);
  changed();
}

export function useAim(by: string | undefined): Aim | undefined {
  const all = useSyncExternalStore(subscribe, snapshot, snapshot);
  return by ? all[by] : undefined;
}

/** The creature it's aimed at, if it's still there and up. */
export function aimedAt(aim: Aim | undefined, creatures: readonly Creature[]): Creature | undefined {
  const c = aim && creatureOf(creatures, aim);
  return c?.out ? undefined : c;
}

/** For a roll made now: who it's aimed at, and what that does to it. */
export function targetNow(by: string | undefined, gm: boolean): AttackTarget | undefined {
  const scene = getSceneSnapshot();
  const aim = aimNow(by);
  const item = aim?.token ? scene.items.find((i) => i.id === aim.token) : undefined;
  if (!aim || !item || !readRules(scene.metadata).targets || (readInstance(item)?.hp ?? 1) <= 0) return undefined;
  return { name: aim.name, hints: targetHints(aim, gm, scene) };
}

/** What's on a target for whoever attacks it, as far as this viewer may know. */
export function targetHints(aim: Pick<Aim, "token"> | undefined, gm: boolean, scene: SceneSnapshot = getSceneSnapshot()): TargetHint[] {
  const item = aim?.token ? scene.items.find((i) => i.id === aim.token) : undefined;
  return item ? hintsOf(onToken(scene.fight, item, conditionsByToken(scene.items).get(item.id) ?? [], gm)) : [];
}
