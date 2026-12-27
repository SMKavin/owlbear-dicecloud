/**
 * The music that's playing: one piece at a time, in a small panel of its
 * own, so that it goes on whatever else the DM opens. Every button that
 * plays something shows whether it's the one.
 */
import { useSyncExternalStore } from "react";
import { onStorageKey, readTab, writeTab } from "../../storage";
import { MUSIC, MUSIC_NOW, closePanel, openPanel } from "../panels";

export interface Playing {
  url: string;
  name: string;
  /** When it was started: pressing the same one again later starts it anew. */
  at: number;
}

const listeners = new Set<() => void>();
let snapshot: Playing | undefined;
let started = false;

function read() {
  const now = readTab<Playing | null>(MUSIC_NOW, null) ?? undefined;
  if (now?.at === snapshot?.at) return;
  snapshot = now;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  if (!started) {
    started = true;
    onStorageKey(MUSIC_NOW, read);
  }
  listeners.add(listener);
  read();
  return () => void listeners.delete(listener);
}

export function usePlaying(): Playing | undefined {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export async function playMusic(url: string, name: string): Promise<void> {
  writeTab(MUSIC_NOW, { url, name, at: Date.now() } satisfies Playing);
  read();
  await openPanel(MUSIC);
}

/** (Closing its panel stops it.) */
export async function stopMusic(): Promise<void> {
  await closePanel(MUSIC);
  read();
}
