/**
 * Map Location Keys (Alvaro Cavalcanti): the GM attaches a description to a
 * text item on the map ("1. Guard room") and can share a players' version.
 * Encounters can point at one, so its notes show next to the monsters.
 * This extension only reads them, except to share one with players when
 * the GM asks (the same switch Map Location Keys' own menu flips).
 */
import type { Item, Vector2 } from "@owlbear-rodeo/sdk";

export const MLK_KEY = "es.memorablenaton.map-location-keys/metadata";

export interface LocationKey {
  id: string;
  /** The text on the map. */
  name: string;
  /** The GM's description (Markdown). */
  description: string;
  /** What players may read. */
  playerInfo: string;
  playerVisible: boolean;
  position: Vector2;
}

interface MlkData {
  locationKey?: unknown;
  playerInfo?: unknown;
  isPlayerVisible?: unknown;
}

function itemText(item: Item): string {
  const text = (item as Item & { text?: { plainText?: string; richText?: { children?: { text?: string }[] }[] } }).text;
  if (!text) return item.name || "";
  if (Array.isArray(text.richText) && text.richText.length) {
    const s = text.richText.map((line) => (line.children ?? []).map((c) => c.text ?? "").join("")).join(" ").trim();
    if (s) return s;
  }
  return (text.plainText || item.name || "").trim();
}

export function readLocationKey(item: Item): LocationKey | undefined {
  const d = item.metadata?.[MLK_KEY] as MlkData | undefined;
  if (!d || typeof d !== "object") return undefined;
  return {
    id: item.id,
    name: itemText(item) || "Location",
    description: typeof d.locationKey === "string" ? d.locationKey : "",
    playerInfo: typeof d.playerInfo === "string" ? d.playerInfo : "",
    playerVisible: d.isPlayerVisible === true,
    position: item.position,
  };
}

/** Every location key on the scene, in the order Map Location Keys lists them. */
export function locationKeys(items: readonly Item[]): LocationKey[] {
  return items
    .map((i) => readLocationKey(i))
    .filter((k): k is LocationKey => !!k)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}

/** The location key nearest to a group of tokens, within `maxDistance`. */
export function nearestLocation(keys: readonly LocationKey[], points: readonly Vector2[], maxDistance: number): LocationKey | undefined {
  if (!keys.length || !points.length) return undefined;
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  let best: LocationKey | undefined;
  let bestD = Infinity;
  for (const k of keys) {
    const d = Math.hypot(k.position.x - cx, k.position.y - cy);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  return bestD <= maxDistance ? best : undefined;
}

/** Share a location key's players' info, or stop sharing it (on an Owlbear draft). */
export function setLocationShared(metadata: Record<string, unknown>, shared: boolean) {
  const d = metadata[MLK_KEY];
  if (!d || typeof d !== "object") return;
  metadata[MLK_KEY] = { ...(d as Record<string, unknown>), isPlayerVisible: shared };
}
