import OBR, { Item } from "@owlbear-rodeo/sdk";
import { onToken, readCombat } from "../dm/combat";
import { conditionsByToken } from "../dm/conditionNames";
import { damage, heal, readInstance } from "../dm/instances";
import { updateInstance } from "../dm/instanceStore";
import { struckAtZero } from "../dm/atZero";
import { getMonster } from "../dm/library";
import { type Situation, cannot, damageTaken } from "../engine/situation";
import { inOwlbear, whenReady } from "./env";
import { writeBubbleStats } from "./bubbles";
import { leaveNote, newNoteId } from "./inbox";
import { readRules } from "./openCalls";
import {
  BUBBLES_KEY,
  INITIATIVE_KEY,
  INIT_ROLL_KEY,
  LINK_KEY,
  TokenLink,
  TokenVitals,
  VITALS_KEY,
  readLink,
  readVitals,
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
    for (const item of items) {
      // What another character's sheet wrote there says nothing about this one
      if (readLink(item.metadata)?.characterId !== link.characterId) delete item.metadata[VITALS_KEY];
      item.metadata[LINK_KEY] = link;
    }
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

export type VitalsUpdate = Omit<TokenVitals, "updatedAt" | "synced">;

/** Each time a sheet writes on a token has a time of its own. */
let lastWrite = 0;

/**
 * Write HP/AC onto tokens: our own metadata (read by sheets opened from the
 * token) and, optionally, Stat Bubbles' metadata so the HP bar shows. A token
 * whose hit points aren't what they were in `items` any more is left alone:
 * somebody changed them just now. Returns whether there was one.
 */
export async function writeVitalsToTokens(items: Item[], vitals: VitalsUpdate, syncBubbles: boolean): Promise<boolean> {
  if (!items.length) return false;
  lastWrite = Math.max(Date.now(), lastWrite + 1);
  const stored: TokenVitals = { ...vitals, updatedAt: lastWrite };
  if (!syncBubbles) stored.synced = false;
  const numbers = (i: Item) => JSON.stringify(readBubbles(i));
  const owner = (i: Item) => readLink(i.metadata)?.ownerId;
  const seen = new Map(items.map((i) => [i.id, { numbers: numbers(i), owner: owner(i) }]));
  let missed = false;
  await OBR.scene.items.updateItems(
    items.map((i) => i.id),
    (drafts) => {
      for (const item of drafts) {
        const was = seen.get(item.id);
        // Another player's by now: only one browser keeps a token's numbers
        if (owner(item) !== was?.owner) continue;
        if (syncBubbles && numbers(item) !== was?.numbers) {
          missed = true;
          continue;
        }
        item.metadata[VITALS_KEY] = stored;
        if (syncBubbles) writeBubbleStats(item.metadata, { hp: vitals.hp, maxHp: vitals.maxHp, tempHp: vitals.tempHp, ac: vitals.ac });
      }
    },
  );
  return missed;
}

/** Read the HP values Stat Bubbles shows on a token. */
export function readBubbles(item: Pick<Item, "metadata">): { hp?: number; tempHp?: number; maxHp?: number } {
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
  /** Death saves a character failed because of it. */
  struck?: number;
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
  return applyToTokens(ids, amount, kind, damageType);
}

/** The same for these tokens. What's on each (Stoneskin, a rage on the sheet) counts for what it resists. */
export async function applyToTokens(ids: string[], amount: number, kind: "damage" | "healing", damageType?: string, magical = false, crit = false, more = false): Promise<AppliedChange[]> {
  if (!(await sceneReady())) throw new Error("Open a scene first.");
  const [items, all, metadata] = await Promise.all([OBR.scene.items.getItems(ids), OBR.scene.items.getItems(), OBR.scene.getMetadata()]);
  const fight = readCombat(metadata);
  const conditions = conditionsByToken(all);
  const onIt = (item: Item) => onToken(fight, item, conditions.get(item.id) ?? [], true);
  /** Characters and plain tokens: what to take off (or give), and where to say how it went. */
  const plans = new Map<string, { amount: number; note?: string; at: number }>();
  const { at0 } = readRules(metadata);
  const results: AppliedChange[] = [];
  for (const item of items) {
    const name = item.name || "Token";
    // A monster: its resistances count
    const inst = readInstance(item);
    if (inst) {
      results.push(await applyToMonster(item.id, inst.monsterId, name, amount, kind, damageType, onIt(item), magical, crit));
      continue;
    }
    const b = readBubbles(item);
    if (b.hp === undefined) {
      results.push({ name, skipped: "it has no HP (Stat Bubbles)" });
      continue;
    }
    const on = onIt(item);
    const barred = kind === "healing" ? cannot(on, "heal") : [];
    if (barred.length) {
      results.push({ name, skipped: `it can't regain hit points (${barred.join(", ")})` });
      continue;
    }
    const taken = kind === "damage" ? damageTaken(amount, damageType, on, readVitals(item.metadata)?.def, magical) : undefined;
    plans.set(item.id, { amount: taken?.amount ?? amount, note: taken?.because, at: results.length });
    results.push({ name });
  }
  if (plans.size) {
    await OBR.scene.items.updateItems([...plans.keys()], (drafts) => {
      for (const item of drafts) {
        const plan = plans.get(item.id);
        if (!plan) continue;
        // From what it has now: another hit may have landed since
        const b = readBubbles(item);
        const next = applyHpChange(b, plan.amount, kind);
        const temp = b.tempHp !== undefined;
        const existing = item.metadata[BUBBLES_KEY];
        const bubbles: Record<string, unknown> =
          existing && typeof existing === "object" ? { ...(existing as Record<string, unknown>) } : {};
        bubbles["health"] = next.hp;
        if (temp) bubbles["temporary health"] = next.tempHp;
        item.metadata[BUBBLES_KEY] = bubbles;
        const struck = kind === "damage" && at0 && !more && readLink(item.metadata) ? struckAtZero(b, plan.amount, crit) : undefined;
        if (struck) leaveNote(item.metadata, { id: newNoteId(), t: Date.now(), struck: struck.note });
        results[plan.at] = { name: results[plan.at].name, before: b.hp, after: next.hp, tempBefore: b.tempHp, tempAfter: temp ? next.tempHp : undefined, note: [plan.note, struck?.text].filter(Boolean).join("; ") || undefined, struck: struck?.failed };
      }
    });
  }
  return results;
}

async function applyToMonster(tokenId: string, monsterId: string, name: string, amount: number, kind: "damage" | "healing", damageType: string | undefined, on: Situation, magical: boolean, crit: boolean): Promise<AppliedChange> {
  const barred = kind === "healing" ? cannot(on, "heal") : [];
  if (barred.length) return { name, skipped: `it can't regain hit points (${barred.join(", ")})` };
  const monster = await getMonster(monsterId).catch(() => undefined);
  let out: AppliedChange = { name, skipped: "it isn't a monster any more" };
  await updateInstance(tokenId, (inst) => {
    const before = inst.hp;
    const tempBefore = inst.tempHp;
    const notes: string[] = [];
    if (kind === "damage") {
      const rose = inst.rises;
      const r = damage(inst, monster, amount, damageType, magical, on, crit);
      if (r.reason) notes.push(r.because ?? r.reason);
      if (rose && !inst.rises) notes.push("it won't get up again");
      if (r.concentrationDc) notes.push(`concentration save DC ${r.concentrationDc}`);
    } else heal(inst, amount);
    out = {
      name: inst.name,
      before,
      after: inst.hp,
      tempBefore: tempBefore || undefined,
      tempAfter: tempBefore ? inst.tempHp : undefined,
      note: notes.join(", ") || undefined,
    };
  });
  return out;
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
