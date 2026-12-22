/**
 * Reading and saving monsters on their tokens in the open scene.
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { MONSTER_KEY, MonsterInstance, isMonsterToken, readInstance, writeInstance } from "./instances";
import { writeBubbleStats } from "../obr/bubbles";
import { inOwlbear, whenReady } from "../obr/env";

async function sceneReady(): Promise<boolean> {
  if (!inOwlbear) return false;
  await whenReady();
  try {
    return await OBR.scene.isReady();
  } catch {
    return false;
  }
}

export async function getInstance(id: string): Promise<MonsterInstance | undefined> {
  if (!id || !(await sceneReady())) return undefined;
  const [item] = await OBR.scene.items.getItems([id]);
  return item ? readInstance(item) : undefined;
}

export async function getInstances(ids: string[]): Promise<Map<string, MonsterInstance>> {
  const out = new Map<string, MonsterInstance>();
  if (!ids.length || !(await sceneReady())) return out;
  for (const item of await OBR.scene.items.getItems(ids)) {
    const inst = readInstance(item);
    if (inst) out.set(item.id, inst);
  }
  return out;
}

/** Every monster on this scene's map. */
export async function allInstances(): Promise<MonsterInstance[]> {
  if (!(await sceneReady())) return [];
  const items = await OBR.scene.items.getItems((i) => isMonsterToken(i));
  return items.map((i) => readInstance(i)).filter((x): x is MonsterInstance => !!x);
}

/** Save a whole monster onto its token. */
export async function saveInstance(inst: MonsterInstance): Promise<MonsterInstance> {
  const saved = { ...inst, updatedAt: Date.now() };
  if (!(await sceneReady())) throw new Error("Open a scene first.");
  await OBR.scene.items.updateItems([inst.id], (drafts) => {
    for (const d of drafts) writeInstance(d.metadata, saved);
  });
  return saved;
}

/**
 * Change the monster on a token, as Owlbear's updateItems gives it: a draft
 * (a proxy), which structuredClone can't copy.
 */
export function changeInstanceOn(d: Item, change: (inst: MonsterInstance) => MonsterInstance | void): MonsterInstance | undefined {
  const read = readInstance(d);
  if (!read) return undefined;
  const current = JSON.parse(JSON.stringify(read)) as MonsterInstance;
  const next = change(current) ?? current;
  next.updatedAt = Date.now();
  writeInstance(d.metadata, next);
  return next;
}

/**
 * Put on `now` what's different between two copies of a monster, and only
 * that: something else may have changed on its token since they were read
 * (damage just applied, while the turn moves on).
 */
export function applyDifference(now: MonsterInstance, before: MonsterInstance, after: MonsterInstance) {
  const to = now as unknown as Record<string, unknown>;
  const from = before as unknown as Record<string, unknown>;
  const next = after as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(from), ...Object.keys(next)])) {
    if (JSON.stringify(from[k]) !== JSON.stringify(next[k])) to[k] = next[k];
  }
}

/**
 * Read, change and save one monster in one step, on the token's current
 * state (so two quick changes don't undo each other). `change` must not wait.
 */
export async function updateInstance(id: string, change: (inst: MonsterInstance) => MonsterInstance | void): Promise<MonsterInstance | undefined> {
  if (!(await sceneReady())) return undefined;
  let result: MonsterInstance | undefined;
  await OBR.scene.items.updateItems([id], (drafts) => {
    for (const d of drafts) result = changeInstanceOn(d, change) ?? result;
  });
  return result;
}

/** The token stops being a monster (its HP stays for Stat Bubbles). */
export async function deleteInstance(id: string): Promise<void> {
  if (!(await sceneReady())) return;
  await OBR.scene.items.updateItems([id], (drafts) => {
    for (const d of drafts) {
      delete d.metadata[MONSTER_KEY];
      writeBubbleStats(d.metadata, { hide: false });
    }
  });
}

