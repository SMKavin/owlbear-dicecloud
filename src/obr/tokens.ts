import OBR, { Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "./env";
import {
  BUBBLES_KEY,
  INITIATIVE_KEY,
  LINK_KEY,
  TokenLink,
  TokenVitals,
  VITALS_KEY,
  readLink,
} from "./ids";

async function sceneReady(): Promise<boolean> {
  if (!inOwlbear) return false;
  await whenReady();
  try {
    return await OBR.scene.isReady();
  } catch {
    return false;
  }
}

export async function getSelectedTokenIds(): Promise<string[]> {
  if (!(await sceneReady())) return [];
  return (await OBR.player.getSelection()) ?? [];
}

export async function getItems(ids: string[]): Promise<Item[]> {
  if (!ids.length || !(await sceneReady())) return [];
  return OBR.scene.items.getItems(ids);
}

export async function linkTokens(itemIds: string[], link: TokenLink) {
  if (!itemIds.length || !(await sceneReady())) return;
  await OBR.scene.items.updateItems(itemIds, (items) => {
    for (const item of items) item.metadata[LINK_KEY] = link;
  });
}

export async function unlinkTokens(itemIds: string[]) {
  if (!itemIds.length || !(await sceneReady())) return;
  await OBR.scene.items.updateItems(itemIds, (items) => {
    for (const item of items) {
      delete item.metadata[LINK_KEY];
      delete item.metadata[VITALS_KEY];
    }
  });
}

/** Tokens in the current scene linked to a character. */
export async function linkedTokens(characterId?: string): Promise<Item[]> {
  if (!(await sceneReady())) return [];
  const items = await OBR.scene.items.getItems((item) => !!readLink(item.metadata));
  return characterId ? items.filter((i) => readLink(i.metadata)?.characterId === characterId) : items;
}

export interface VitalsUpdate {
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  ac?: number;
}

/**
 * Write HP/AC onto tokens: our own metadata (read by sheets opened from the
 * token) and, optionally, Stat Bubbles' metadata so the HP bar shows.
 */
export async function writeVitalsToTokens(items: Item[], vitals: VitalsUpdate, syncBubbles: boolean) {
  if (!items.length) return;
  const stored: TokenVitals = { ...vitals, updatedAt: Date.now() };
  await OBR.scene.items.updateItems(
    items.map((i) => i.id),
    (drafts) => {
      for (const item of drafts) {
        item.metadata[VITALS_KEY] = stored;
        if (syncBubbles) {
          const existing = item.metadata[BUBBLES_KEY];
          const bubbles: Record<string, unknown> =
            existing && typeof existing === "object" ? { ...(existing as Record<string, unknown>) } : {};
          if (vitals.hp !== undefined) bubbles["health"] = vitals.hp;
          if (vitals.maxHp !== undefined) bubbles["max health"] = vitals.maxHp;
          if (vitals.tempHp !== undefined) bubbles["temporary health"] = vitals.tempHp;
          if (vitals.ac !== undefined) bubbles["armor class"] = vitals.ac;
          item.metadata[BUBBLES_KEY] = bubbles;
        }
      }
    },
  );
}

/** Read the HP values Stat Bubbles shows on a token. */
export function readBubbles(item: Item): { hp?: number; tempHp?: number; maxHp?: number } {
  const b = item.metadata[BUBBLES_KEY] as Record<string, unknown> | undefined;
  if (!b || typeof b !== "object") return {};
  const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  return { hp: num(b["health"]), tempHp: num(b["temporary health"]), maxHp: num(b["max health"]) };
}

/** Put an initiative result into the official Initiative Tracker for these tokens. */
export async function writeInitiative(items: Item[], total: number) {
  if (!items.length) return;
  await OBR.scene.items.updateItems(
    items.map((i) => i.id),
    (drafts) => {
      for (const item of drafts) {
        const existing = item.metadata[INITIATIVE_KEY] as { active?: boolean } | undefined;
        item.metadata[INITIATIVE_KEY] = { count: String(total), active: !!existing?.active };
      }
    },
  );
}
