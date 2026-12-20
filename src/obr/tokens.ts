import OBR, { Item } from "@owlbear-rodeo/sdk";
import { readMonsterLink } from "../dm/tokens";
import { damage, getInstance, heal, saveInstance } from "../dm/instances";
import { getMonster } from "../dm/library";
import { inOwlbear, whenReady } from "./env";
import {
  BUBBLES_KEY,
  INITIATIVE_KEY,
  INIT_ROLL_KEY,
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

/**
 * Put an initiative result on these tokens: for the DM's turn order, and for
 * Owlbear's own Initiative Tracker if asked.
 */
export async function writeInitiative(items: Item[], total: number, owlbearTracker: boolean) {
  if (!items.length) return;
  const t = Date.now();
  await OBR.scene.items.updateItems(
    items.map((i) => i.id),
    (drafts) => {
      for (const item of drafts) {
        item.metadata[INIT_ROLL_KEY] = { v: total, t };
        if (!owlbearTracker) continue;
        const existing = item.metadata[INITIATIVE_KEY] as { active?: boolean } | undefined;
        item.metadata[INITIATIVE_KEY] = { count: String(total), active: !!existing?.active };
      }
    },
  );
}

/** New HP for a token after damage (temp HP first, never below 0) or healing (up to max). */
export function applyHpChange(
  b: { hp?: number; tempHp?: number; maxHp?: number },
  amount: number,
  kind: "damage" | "healing",
): { hp: number; tempHp: number } {
  let hp = b.hp ?? 0;
  let tempHp = b.tempHp ?? 0;
  amount = Math.max(0, Math.floor(amount));
  if (kind === "damage") {
    const fromTemp = Math.min(Math.max(0, tempHp), amount);
    tempHp -= fromTemp;
    hp = Math.max(0, hp - (amount - fromTemp));
  } else {
    hp = b.maxHp !== undefined && b.maxHp > 0 ? Math.max(hp, Math.min(b.maxHp, hp + amount)) : hp + amount;
  }
  return { hp, tempHp };
}

export interface AppliedChange {
  name: string;
  before?: number;
  after?: number;
  tempBefore?: number;
  tempAfter?: number;
  /** Why the token was left alone. */
  skipped?: string;
  /** "resistant", "immune", "concentration: DC 12"… */
  note?: string;
}

/**
 * Deal damage to, or heal, the selected tokens through their Stat Bubbles HP.
 * Linked characters pick the change up from their token and save it to
 * DiceCloud, like an edit to the token's HP.
 */
export async function applyToSelected(amount: number, kind: "damage" | "healing", damageType?: string): Promise<AppliedChange[]> {
  if (!(await sceneReady())) throw new Error("Open a scene first.");
  const ids = (await OBR.player.getSelection()) ?? [];
  if (!ids.length) throw new Error("Select the tokens to apply it to first.");
  const items = await OBR.scene.items.getItems(ids);
  const plans = new Map<string, { hp: number; tempHp: number; hadTemp: boolean }>();
  const results: AppliedChange[] = [];
  for (const item of items) {
    const name = item.name || "Token";
    // A monster: its HP is kept in the DM's browser, with its resistances
    const monsterLink = readMonsterLink(item.metadata);
    if (monsterLink) {
      results.push(await applyToMonster(monsterLink.i, name, amount, kind, damageType));
      continue;
    }
    const b = readBubbles(item);
    if (b.hp === undefined) {
      results.push({ name, skipped: "it has no HP (Stat Bubbles)" });
      continue;
    }
    const next = applyHpChange(b, amount, kind);
    plans.set(item.id, { ...next, hadTemp: b.tempHp !== undefined });
    results.push({ name, before: b.hp, after: next.hp, tempBefore: b.tempHp, tempAfter: b.tempHp !== undefined ? next.tempHp : undefined });
  }
  if (plans.size) {
    await OBR.scene.items.updateItems([...plans.keys()], (drafts) => {
      for (const item of drafts) {
        const plan = plans.get(item.id);
        if (!plan) continue;
        const existing = item.metadata[BUBBLES_KEY];
        const bubbles: Record<string, unknown> =
          existing && typeof existing === "object" ? { ...(existing as Record<string, unknown>) } : {};
        bubbles["health"] = plan.hp;
        if (plan.hadTemp) bubbles["temporary health"] = plan.tempHp;
        item.metadata[BUBBLES_KEY] = bubbles;
      }
    });
  }
  return results;
}

async function applyToMonster(instanceId: string, name: string, amount: number, kind: "damage" | "healing", damageType?: string): Promise<AppliedChange> {
  const inst = await getInstance(instanceId);
  if (!inst) return { name, skipped: "its stat block is in another browser" };
  const monster = await getMonster(inst.monsterId);
  const before = inst.hp;
  const tempBefore = inst.tempHp;
  const notes: string[] = [];
  if (kind === "damage") {
    const r = damage(inst, monster, amount, damageType);
    if (r.reason) notes.push(r.reason);
    if (r.concentrationDc) notes.push(`concentration save DC ${r.concentrationDc}`);
  } else heal(inst, amount);
  await saveInstance(inst);
  return {
    name: inst.name,
    before,
    after: inst.hp,
    tempBefore: tempBefore || undefined,
    tempAfter: tempBefore ? inst.tempHp : undefined,
    note: notes.join(", ") || undefined,
  };
}

/** "Goblin 7 → 0 HP, Orc 15 → 8 HP" */
export function describeApplied(results: AppliedChange[]): string {
  return results
    .map((r) => {
      if (r.skipped) return `${r.name}: skipped, ${r.skipped}`;
      const temp =
        r.tempBefore !== undefined && r.tempAfter !== undefined && r.tempBefore !== r.tempAfter
          ? ` (temp ${r.tempBefore} → ${r.tempAfter})`
          : "";
      return `${r.name} ${r.before} → ${r.after} HP${temp}${r.note ? ` (${r.note})` : ""}`;
    })
    .join(", ");
}
