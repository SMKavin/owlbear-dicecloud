/**
 * The music that's playing: one piece at a time, in a small panel of its
 * own, so that it goes on whatever else the DM opens. Every button that
 * plays something shows whether it's the one.
 */
import { useSyncExternalStore } from "react";
import { onStorageKey, readJSON, writeJSON } from "../../storage";
import { closePanel, openPanel, openPanels } from "../panels";

export interface Playing {
  url: string;
  name: string;
  /** When it was started: pressing the same one again later starts it anew. */
  at: number;
}

const NOW = "music.now";
export const MUSIC = "music";

const listeners = new Set<() => void>();
let snapshot: Playing | undefined;
let started = false;

function read() {
  const now = readJSON<Playing | null>(NOW, null);
  // Its panel was closed: it stopped, whatever was playing
  const next = now && openPanels().includes(MUSIC) ? now : undefined;
  if (next?.at === snapshot?.at) return;
  snapshot = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  if (!started) {
    started = true;
    onStorageKey(NOW, read);
    onStorageKey("panels.open", read);
  }
  listeners.add(listener);
  read();
  return () => void listeners.delete(listener);
}

export function usePlaying(): Playing | undefined {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export async function playMusic(url: string, name: string): Promise<void> {
  writeJSON(NOW, { url, name, at: Date.now() } satisfies Playing);
  await openPanel(MUSIC);
  read();
}

export async function stopMusic(): Promise<void> {
  writeJSON(NOW, null);
  await closePanel(MUSIC);
  read();
}
