/**
 * Names of conditions, and reading Condition Markers' markers from a scene.
 * Conditions are named by lower-case keys ("prone", "blessed"). Condition
 * Markers (Keegan, now looked after by Seamus Finlayson) shows each as a
 * small picture: an ordinary item attached to the token.
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { CONDITIONS } from "./monster";
import { storedConditions } from "./instances";

export const CM_ID = "keegan.dev.condition-markers";
export const CM_METADATA = `${CM_ID}/metadata`;
export const MARKER_PREFIX = "Condition Marker - ";

/** Condition Markers' names with apostrophes and hyphens dropped, as its API uses them. */
export function normalizeMarkerName(name: string): string {
  return name.replace(/['’-]/g, "").replace(/_/g, " ").trim();
}

export function isConditionMarker(item: Pick<Item, "metadata">): boolean {
  const m = item.metadata?.[CM_METADATA] as { enabled?: unknown } | undefined;
  return !!m && typeof m === "object" && m.enabled === true;
}

/** The (normalized) condition a marker shows. */
export function markerName(item: Pick<Item, "name">): string {
  const raw = item.name.startsWith(MARKER_PREFIX) ? item.name.slice(MARKER_PREFIX.length) : item.name;
  return normalizeMarkerName(raw);
}

/** Markers on each token: token id → condition names. */
export function markersByToken(items: readonly Item[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const item of items) {
    if (!item.attachedTo || !isConditionMarker(item)) continue;
    const list = out.get(item.attachedTo) ?? [];
    const name = markerName(item);
    if (!list.includes(name)) list.push(name);
    out.set(item.attachedTo, list);
  }
  return out;
}


/** The 5e conditions, in the order they're listed. */
export const BASIC_CONDITIONS: readonly string[] = CONDITIONS;

/** Marker names that mean a 5e condition under another word. */
const FROM_MARKER: Record<string, string> = { exhausted: "exhaustion" };
const TO_MARKER: Record<string, string> = { exhaustion: "Exhausted" };

/** Condition Markers' marker for concentrating (concentration is tracked on its own). */
export const CONCENTRATING_MARKER = "Concentrating";

export function conditionKey(markerName: string): string {
  const k = markerName.trim().toLowerCase();
  return FROM_MARKER[k] ?? k;
}

/** The marker Condition Markers would use for a condition, if it has one. */
export function markerFor(key: string, available: readonly string[] | undefined): string | undefined {
  if (!available?.length) return undefined;
  const wanted = (TO_MARKER[key] ?? key).toLowerCase();
  return available.find((n) => n.toLowerCase() === wanted);
}

const LABELS: Record<string, string> = {
  "hunters mark": "Hunter's Mark",
  "hexblades curse": "Hexblade's Curse",
  "slayers prey": "Slayer's Prey",
  "bears endurance": "Bear's Endurance",
  "bulls strength": "Bull's Strength",
  "cats grace": "Cat's Grace",
  "eagles splendor": "Eagle's Splendor",
  "foxs cunning": "Fox's Cunning",
  "owls wisdom": "Owl's Wisdom",
  "armor of agathys": "Armor of Agathys",
  "shield of faith": "Shield of Faith",
};

export function conditionLabel(key: string): string {
  if (LABELS[key]) return LABELS[key];
  return key.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Sort conditions: the 5e ones in their usual order, then the rest by name. */
export function sortConditions(list: readonly string[]): string[] {
  const rank = (k: string) => {
    const i = BASIC_CONDITIONS.indexOf(k);
    return i < 0 ? BASIC_CONDITIONS.length : i;
  };
  return [...new Set(list)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** A token's conditions: kept by this extension, and shown by markers. */
export function tokenConditions(item: Pick<Item, "id" | "metadata">, markers: Map<string, string[]>): string[] {
  const fromMarkers = (markers.get(item.id) ?? []).filter((n) => n !== CONCENTRATING_MARKER).map(conditionKey);
  return sortConditions([...storedConditions(item.metadata), ...fromMarkers]);
}

/** Whether a token shows Condition Markers' "Concentrating" marker. */
export function hasConcentratingMarker(tokenId: string, markers: Map<string, string[]>): boolean {
  return (markers.get(tokenId) ?? []).includes(CONCENTRATING_MARKER);
}

/** Conditions on every token, from one look at the scene's items. */
export function conditionsByToken(items: readonly Item[]): Map<string, string[]> {
  const markers = markersByToken(items);
  const out = new Map<string, string[]>();
  for (const item of items) {
    if (item.layer !== "CHARACTER" && item.layer !== "MOUNT" && item.layer !== "PROP") continue;
    const list = tokenConditions(item, markers);
    if (list.length) out.set(item.id, list);
  }
  return out;
}

