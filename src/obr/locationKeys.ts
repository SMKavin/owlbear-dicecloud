/**
 * Map Location Keys (Alvaro Cavalcanti): the GM attaches a description to a
 * text item on the map ("1. Guard room") and can share a players' version.
 * The Places page shows them, and encounters can point at one. Here they're
 * read; what the GM changes or adds on that page is written in
 * placeItems.ts, the way Map Location Keys itself would.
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
  /** Players don't see the number on the map. */
  hidden: boolean;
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
    hidden: item.visible === false,
    position: item.position,
  };
}

/** 2 before 7, 7 before 7b, 7b before 10. */
export function byNumber(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

/** Every location key on the scene, in the order Map Location Keys lists them. */
export function locationKeys(items: readonly Item[]): LocationKey[] {
  return items
    .map((i) => readLocationKey(i))
    .filter((k): k is LocationKey => !!k)
    .sort(byNumber);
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
