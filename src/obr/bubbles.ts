/**
 * Hit points and armor class on tokens, in the format of Stat Bubbles for
 * D&D (Seamus Finlayson), so that extension draws them on the map. This
 * extension reads and writes the same fields for every token: characters'
 * sheets keep their token's HP there, and monsters keep theirs there too,
 * with Stat Bubbles' "hide" flag so players don't see monster numbers.
 */
import { BUBBLES_KEY } from "./ids";

export interface BubbleStats {
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  ac?: number;
  /** Stat Bubbles hides the numbers from players. */
  hide?: boolean;
}

function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function readBubbleStats(metadata: Record<string, unknown> | undefined): BubbleStats {
  const b = metadata?.[BUBBLES_KEY] as Record<string, unknown> | undefined;
  if (!b || typeof b !== "object") return {};
  const out: BubbleStats = {};
  const hp = num(b["health"]);
  const maxHp = num(b["max health"]);
  const tempHp = num(b["temporary health"]);
  const ac = num(b["armor class"]);
  if (hp !== undefined) out.hp = hp;
  if (maxHp !== undefined) out.maxHp = maxHp;
  if (tempHp !== undefined) out.tempHp = tempHp;
  if (ac !== undefined) out.ac = ac;
  if (b["hide"] === true) out.hide = true;
  return out;
}

/** Change some of the fields on a token's metadata (an Owlbear draft), keeping the others. */
export function writeBubbleStats(metadata: Record<string, unknown>, patch: BubbleStats) {
  const existing = metadata[BUBBLES_KEY];
  const b: Record<string, unknown> = existing && typeof existing === "object" ? { ...(existing as Record<string, unknown>) } : {};
  if (patch.hp !== undefined) b["health"] = Math.round(patch.hp);
  if (patch.maxHp !== undefined) b["max health"] = Math.round(patch.maxHp);
  if (patch.tempHp !== undefined) b["temporary health"] = Math.round(patch.tempHp);
  if (patch.ac !== undefined) b["armor class"] = Math.round(patch.ac);
  if (patch.hide !== undefined) b["hide"] = patch.hide;
  metadata[BUBBLES_KEY] = b;
}

/** The ids Stat Bubbles gives the health bar it draws for a token (in each browser's local items). */
export function statBubblesBarId(tokenId: string): string {
  return `${tokenId}-health-background`;
}
