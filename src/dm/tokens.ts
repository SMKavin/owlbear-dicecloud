/**
 * Monster tokens on the map. A token only carries a random instance id; the
 * stat block, HP and everything else stay in the DM's browser.
 */
import OBR, { Item, Image, buildImage, isImage } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { extensionPath, pluginId } from "../obr/ids";
import { Monster, sizeCells } from "./monster";
import { HpMode, MonsterInstance, allInstances, getInstance, newInstance, nextNumber, saveInstance } from "./instances";
import { getMonster } from "./library";
import { newId, dmGet } from "./store";
import type { Reveal } from "../engine/rollCard";

export const MONSTER_KEY = pluginId("monster");

export interface MonsterLink {
  /** Instance id. */
  i: string;
}

export function readMonsterLink(metadata: Record<string, unknown> | undefined): MonsterLink | undefined {
  const v = metadata?.[MONSTER_KEY] as MonsterLink | undefined;
  return v && typeof v === "object" && typeof v.i === "string" ? v : undefined;
}

/** The token picture for a monster: its own image, or the icon for its creature type. */
export function tokenImageUrl(m: Pick<Monster, "image" | "type">): string {
  if (m.image) return m.image;
  const known = ["aberration", "beast", "celestial", "construct", "dragon", "elemental", "fey", "fiend", "giant", "humanoid", "monstrosity", "ooze", "plant", "undead"];
  const type = known.includes(m.type) ? m.type : "monster";
  return new URL(extensionPath(`tokens/${type}.png`), window.location.href).href;
}

async function sceneReady(): Promise<boolean> {
  if (!inOwlbear) return false;
  await whenReady();
  try {
    return await OBR.scene.isReady();
  } catch {
    return false;
  }
}

export async function monsterTokens(): Promise<Item[]> {
  if (!(await sceneReady())) return [];
  return OBR.scene.items.getItems((item) => !!readMonsterLink(item.metadata));
}

export interface DmSettings {
  hpMode: HpMode;
  /** Show monster HP under their tokens (drawn in the DM's browser only). */
  hpBars: boolean;
  /** Who sees the DM's rolls, and how much of them. */
  rollVisibility: RollShare;
  /** Monsters of one kind share one initiative roll. */
  groupInitiative: boolean;
}

/**
 * How the DM's rolls are shared: only the DM; everyone sees that a roll
 * happened; the totals; the dice; or everything.
 */
export type RollShare = "self" | "hidden" | "total" | "dice" | "public";

export const ROLL_SHARE_LABEL: Record<RollShare, string> = {
  self: "only me",
  hidden: "players see that I rolled",
  total: "players see totals",
  dice: "players see the dice",
  public: "players see everything",
};

/** A roll card's visibility for a way of sharing. */
export function cardSharing(share: RollShare): { visibility: "self" | "public"; reveal?: Reveal } {
  if (share === "self") return { visibility: "self" };
  if (share === "public") return { visibility: "public" };
  return { visibility: "public", reveal: share };
}

export const DEFAULT_DM_SETTINGS: DmSettings = { hpMode: "average", hpBars: true, rollVisibility: "self", groupInitiative: false };

export async function loadDmSettings(): Promise<DmSettings> {
  return { ...DEFAULT_DM_SETTINGS, ...((await dmGet<Partial<DmSettings>>("settings")) ?? {}) };
}

/** Instances of the monsters on the map now. */
async function onMapInstances(): Promise<MonsterInstance[]> {
  const ids = new Set((await monsterTokens()).map((t) => readMonsterLink(t.metadata)!.i));
  return (await allInstances()).filter((i) => ids.has(i.id));
}

/**
 * Number a new copy of a monster. When it's the second, the first one (still
 * plainly named after the monster) becomes number 1, on its token too.
 */
async function numberFor(monster: Monster): Promise<number | undefined> {
  const present = (await onMapInstances()).filter((i) => i.monsterId === monster.id);
  if (!present.length) return undefined;
  const unnumbered = present.find((i) => !i.number);
  if (unnumbered && present.length === 1) {
    unnumbered.number = 1;
    if (unnumbered.name === monster.name) {
      unnumbered.name = `${monster.name} 1`;
      if (unnumbered.tokenId) await renameToken(unnumbered.tokenId, monster.name, unnumbered.name);
    }
    await saveInstance(unnumbered);
  }
  return nextNumber(monster.id, present);
}

async function renameToken(tokenId: string, from: string | undefined, to: string) {
  await OBR.scene.items.updateItems([tokenId], (items) => {
    for (const item of items) {
      if (from !== undefined && item.name !== from && (item as Image).text?.plainText !== from) continue;
      item.name = to;
      if (isImage(item)) item.text.plainText = to;
    }
  });
}

/** Make a token on the map this monster: a fresh copy with its own HP, named after it. */
export async function linkToken(tokenId: string, monster: Monster, rename = true): Promise<MonsterInstance> {
  const settings = await loadDmSettings();
  const number = await numberFor(monster);
  const inst = newInstance(monster, { number, hpMode: settings.hpMode, tokenId });
  await saveInstance(inst);
  await OBR.scene.items.updateItems([tokenId], (items) => {
    for (const item of items) {
      item.metadata[MONSTER_KEY] = { i: inst.id } satisfies MonsterLink;
      if (rename) {
        item.name = inst.name;
        if (isImage(item)) {
          item.text.plainText = inst.name;
          item.textItemType = "LABEL";
        }
      }
    }
  });
  return inst;
}

export async function unlinkToken(tokenId: string): Promise<void> {
  await OBR.scene.items.updateItems([tokenId], (items) => {
    for (const item of items) delete item.metadata[MONSTER_KEY];
  });
}

/** Where the middle of the DM's view is on the map, snapped to the grid. */
export async function viewCenter(): Promise<{ x: number; y: number }> {
  const [w, h] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]);
  const p = await OBR.viewport.inverseTransformPoint({ x: w / 2, y: h / 2 });
  return OBR.scene.grid.snapPosition(p);
}

/**
 * Grid spots around `start` for `count` tokens `cells` squares wide, where
 * no other token stands: the start first, then rings around it.
 */
export function pickSpots(start: { x: number; y: number }, count: number, step: number, taken: { x: number; y: number; half?: number }[]): { x: number; y: number }[] {
  const spots: { x: number; y: number }[] = [];
  const mine = step / 2;
  // Overlapping: closer than their half-sizes together, both ways
  const near = (a: { x: number; y: number; half?: number }, b: { x: number; y: number }) => {
    const reach = ((a.half ?? mine) + mine) * 0.9;
    return Math.abs(a.x - b.x) < reach && Math.abs(a.y - b.y) < reach;
  };
  for (let ring = 0; spots.length < count && ring < 40; ring++) {
    // This ring's squares, nearest first, then going round from the right
    const ringCells: { dx: number; dy: number }[] = [];
    for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) ringCells.push({ dx, dy });
    const angle = (c: { dx: number; dy: number }) => (Math.atan2(c.dy, c.dx) + 2 * Math.PI) % (2 * Math.PI);
    ringCells.sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy) || angle(a) - angle(b));
    for (const c of ringCells) {
      if (spots.length >= count) break;
      const p = { x: start.x + c.dx * step, y: start.y + c.dy * step };
      if (taken.some((t) => near(t, p)) || spots.some((t) => near(t, p))) continue;
      spots.push(p);
    }
  }
  // A crowded map: stack the rest at the start rather than fail
  while (spots.length < count) spots.push({ ...start });
  return spots;
}

/** Free spots near `start` on this scene, for new tokens. */
export async function freeSpots(start: { x: number; y: number }, count: number, cells: number): Promise<{ x: number; y: number }[]> {
  const gridDpi = await OBR.scene.grid.getDpi();
  const others = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER" || i.layer === "MOUNT");
  return pickSpots(
    start,
    count,
    Math.max(1, cells) * gridDpi,
    others.map((i) => ({
      ...i.position,
      // Half its width on the map: big tokens take more room
      half: isImage(i) ? ((i.image.width / (i.grid.dpi || i.image.width)) * Math.abs(i.scale.x || 1) * gridDpi) / 2 : gridDpi / 2,
    })),
  );
}

export function buildMonsterToken(monster: Monster, inst: MonsterInstance, position: { x: number; y: number }): Image {
  const cells = sizeCells(monster.size);
  const px = 256;
  return buildImage(
    { url: tokenImageUrl(monster), mime: "image/png", width: px, height: px },
    { dpi: px / cells, offset: { x: px / 2, y: px / 2 } },
  )
    .id(newId("t"))
    .name(inst.name)
    .plainText(inst.name)
    .textItemType("LABEL")
    .layer("CHARACTER")
    .position(position)
    .metadata({ [MONSTER_KEY]: { i: inst.id } satisfies MonsterLink })
    .build();
}

/**
 * Put copies of a monster on the map near the middle of the DM's view, side
 * by side. Each gets its own HP and number.
 */
export async function addMonsterTokens(monster: Monster, count: number, opts: { hidden?: boolean; at?: { x: number; y: number } } = {}): Promise<MonsterInstance[]> {
  if (!(await sceneReady())) throw new Error("Open a scene in Owlbear first.");
  const settings = await loadDmSettings();
  const start = opts.at ?? (await viewCenter());
  const cells = Math.max(1, sizeCells(monster.size));
  const spots = await freeSpots(start, count, cells);
  const made: MonsterInstance[] = [];
  const items: Image[] = [];
  let number = await numberFor(monster);
  if (count > 1 && number === undefined) number = 1;
  for (let i = 0; i < count; i++) {
    const inst = newInstance(monster, { number, hpMode: settings.hpMode });
    if (number !== undefined) number++;
    const token = buildMonsterToken(monster, inst, spots[i]);
    token.visible = !opts.hidden;
    inst.tokenId = token.id;
    items.push(token);
    made.push(inst);
  }
  for (const inst of made) await saveInstance(inst);
  await OBR.scene.items.addItems(items);
  return made;
}

/** Copy a monster's token next to it, as a new copy of the monster with its own HP. */
export async function duplicateToken(tokenId: string): Promise<MonsterInstance | undefined> {
  const [item] = await OBR.scene.items.getItems([tokenId]);
  const link = item && readMonsterLink(item.metadata);
  if (!item || !link) return undefined;
  const source = await getInstance(link.i);
  const monster = source && (await getMonster(source.monsterId));
  if (!monster) throw new Error("This monster's stat block isn't in this browser, so it can't be copied here.");
  const settings = await loadDmSettings();
  const gridDpi = await OBR.scene.grid.getDpi();
  const number = await numberFor(monster);
  const inst = newInstance(monster, { number, hpMode: settings.hpMode });
  const copy = { ...structuredClone(item), id: newId("t") } as Item;
  copy.position = { x: item.position.x + Math.max(1, sizeCells(monster.size)) * gridDpi, y: item.position.y };
  copy.metadata = { ...copy.metadata, [MONSTER_KEY]: { i: inst.id } satisfies MonsterLink };
  copy.name = inst.name;
  if (isImage(copy)) copy.text.plainText = inst.name;
  inst.tokenId = copy.id;
  await saveInstance(inst);
  await OBR.scene.items.addItems([copy]);
  return inst;
}

/**
 * Tokens copied with Owlbear's own Duplicate (or copy and paste) carry the
 * original's instance id. Give each copy its own instance, so damage to one
 * doesn't hit the other. Also keeps each instance's token id current.
 */
export async function separateCopies(items: Item[]): Promise<number> {
  const byInstance = new Map<string, Item[]>();
  for (const item of items) {
    const link = readMonsterLink(item.metadata);
    if (link) byInstance.set(link.i, [...(byInstance.get(link.i) ?? []), item]);
  }
  let fixed = 0;
  for (const [instId, tokens] of byInstance) {
    const inst = await getInstance(instId);
    if (!inst) continue;
    // The token it was made for keeps it; the others are copies
    const owner = tokens.find((t) => t.id === inst.tokenId) ?? (inst.tokenId ? undefined : tokens[0]);
    if (owner && inst.tokenId !== owner.id) await saveInstance({ ...inst, tokenId: owner.id });
    const copies = tokens.filter((t) => t !== owner);
    if (!copies.length) continue;
    const monster = await getMonster(inst.monsterId);
    if (!monster) continue;
    const settings = await loadDmSettings();
    for (const copy of copies) {
      const number = await numberFor(monster);
      const fresh = newInstance(monster, { number, hpMode: settings.hpMode, tokenId: copy.id });
      await saveInstance(fresh);
      await OBR.scene.items.updateItems([copy.id], (drafts) => {
        for (const d of drafts) {
          d.metadata[MONSTER_KEY] = { i: fresh.id } satisfies MonsterLink;
          if (d.name === inst.name || (isImage(d) && d.text.plainText === inst.name)) {
            d.name = fresh.name;
            if (isImage(d)) d.text.plainText = fresh.name;
          }
        }
      });
      fixed++;
    }
  }
  return fixed;
}

/** Rename a monster and its token. */
export async function renameMonster(inst: MonsterInstance, name: string): Promise<MonsterInstance> {
  const saved = await saveInstance({ ...inst, name });
  if (inst.tokenId && (await sceneReady())) {
    await OBR.scene.items.updateItems([inst.tokenId], (items) => {
      for (const item of items) {
        item.name = name;
        if (isImage(item)) item.text.plainText = name;
      }
    });
  }
  return saved;
}
