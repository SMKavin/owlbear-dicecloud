/**
 * The vault's list of pages for whatever shows a page's button, read once
 * for this window and kept current, and the way to open one: its text in a
 * panel of ours, or, if the file has only its address, in GM Vault's window.
 */
import { useSyncExternalStore } from "react";
import { onDm } from "../../dm/store";
import { type Vault, type VaultPage, loadVault } from "../../dm/vault";
import { inOwlbear } from "../../obr/env";
import { openInGmVault } from "../../obr/gmVault";
import { readJSON, writeJSON } from "../../storage";
import { openPanel, openPanels } from "../panels";
import { openOver } from "./openLink";

export interface VaultSnapshot {
  pages: readonly VaultPage[];
  /** Undefined as long as no file has been loaded here. */
  vault?: Vault;
  /** Looked once. */
  ready: boolean;
}

let snapshot: VaultSnapshot = { pages: [], ready: false };
const listeners = new Set<() => void>();
let started = false;

function read() {
  void loadVault()
    .catch(() => undefined)
    .then((vault) => {
      snapshot = { vault, pages: vault?.pages ?? [], ready: true };
      for (const l of listeners) l();
    });
}

function subscribe(listener: () => void) {
  if (!started) {
    started = true;
    onDm("vault", read);
    read();
  }
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useVault(): VaultSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** The pages looked at one after the other, the open one last, with how far each was read. */
export interface Step {
  id: string;
  top?: number;
}

export const TRAIL = "notes.trail";
export const readTrail = () => readJSON<Step[]>(TRAIL, []);
export const writeTrail = (steps: Step[]) => void writeJSON(TRAIL, steps.slice(-30));

export async function openPage(page: VaultPage): Promise<void> {
  if (page.url) {
    if (openOver(page.url, page.name)) return;
    if (inOwlbear) await openInGmVault(page);
    else window.open(page.url, "_blank", "noopener");
    return;
  }
  // Closed meanwhile: what was read then isn't where Back should lead
  const trail = openPanels().includes("notes") ? readTrail() : [];
  if (trail[trail.length - 1]?.id !== page.id) trail.push({ id: page.id });
  writeTrail(trail);
  await openPanel("notes");
}
