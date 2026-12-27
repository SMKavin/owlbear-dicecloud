/**
 * Monster tokens on the map: making them, numbering copies ("Goblin 2"),
 * and telling Owlbear's own copies apart. A monster's state lives on its
 * token (see instances.ts).
 */
import OBR, { Item, Image, buildImage, isImage } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { showAc } from "../obr/bubbles";
import { CONDITIONS_KEY, ENCOUNTER_KEY, IN_FIGHT_KEY, extensionPath } from "../obr/ids";
import { Monster, sizeCells } from "./monster";
import {
  HpMode,
  MONSTER_KEY,
  MonsterInstance,
  isMonsterToken,
  newInstance,
  newUid,
  nextNumber,
  readInstance,
  readLegacyLink,
  recordTokenId,
  rollHitDice,
  writeInstance,
} from "./instances";
import { allInstances, changeInstanceOn, deleteInstance, saveInstance } from "./instanceStore";
import { getMonster } from "./library";
import { dmGet, newId } from "./store";
import type { Reveal } from "../engine/rollCard";
import { averageOf } from "./monster";

export { MONSTER_KEY };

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
  return OBR.scene.items.getItems((item) => isMonsterToken(item));
}

/** Who draws monsters' HP and AC on the map. */
export type MapStats = "auto" | "stat-bubbles" | "own" | "off";

export interface DmSettings {
  hpMode: HpMode;
  /** Who draws HP and AC on the map: Stat Bubbles when it's there, or this extension. */
  mapStats: MapStats;
  /** Who sees the DM's rolls, and how much of them. */
  rollVisibility: RollShare;
  /** Monsters of one kind share one initiative roll. */
  groupInitiative: boolean;
  /** Monsters added from the library start hidden from players. */
  placeHidden: boolean;
  /** Show Condition Markers' "Concentrating" marker on whoever concentrates. */
  concentrationMarkers: boolean;
  /** Revealing an encounter also shows its Map Location Key to players. */
  revealLocation: boolean;
  /** "Add to Initiative" of Owlbear's own Initiative Tracker adds to this turn order too. */
  followTracker: boolean;
  /** A token goes to the player who has its character, whoever linked it (see handOver.ts). */
  handOver: boolean;
  /** Who rolls monsters' saves: the DM with a click, the DM's browser at once, or the player who cast the spell. */
  monsterSaves: "dm" | "auto" | "caster";
  /** Who rolls characters' saves: their players on their own screens, the DM, or the DM's browser at once. */
  characterSaves: "player" | "dm" | "auto";
  /** What players put on others, with nothing to roll first: it waits for the DM's yes, only on what the DM plays, or it's on at once (requests.ts). */
  playerEffects: "ask" | "monsters" | "free";
  /** Players see the DC of what they roll against. */
  showDc: boolean;
  /** Once it's clear who something got, its damage is taken off and its effect put on by itself. */
  settleRolls: boolean;
  /** Players hear whether their attack hit and who saved. */
  tellPlayers: boolean;
  /** Attacks and spells that hurt ask who they're on, and are compared with their AC here. */
  askTargets: boolean;
  /** Players may end their own turns. */
  endTurn: boolean;
  /** Legendary and lair actions between turns, and Legendary Resistance on a failed save, are pointed out. */
  legendary: boolean;
  /** A breath weapon that's rolled is marked as used, and rolls to recharge as its monster's turn starts. */
  limited: boolean;
  /** Who has used their reaction is kept track of. */
  reactions: boolean;
  /** A monster that's hurt while it concentrates is asked for its save. */
  monsterConcentration: boolean;
  /** Regeneration, Undead Fortitude and Relentless do what they say by themselves. */
  monsterTraits: boolean;
  /** Characters who drop to 0 hit points are unconscious, and awake again once they have some; damage at 0 is a failed death save. */
  dropAt0: boolean;
  /** A ring on the map around whoever's turn it is, for everyone. */
  turnRing: boolean;
  /** Monsters that are down are crossed out on the map, for everyone. */
  downMarks: boolean;
  /** Auras that bite whoever starts their turn in them (Stench) are pointed out, by the distance on the map. */
  auras: boolean;
  /** A Stealth check is compared with everyone's passive Perception. */
  stealth: boolean;
  /** At the end of a fight: what it's worth. */
  xp: boolean;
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

export const DEFAULT_DM_SETTINGS: DmSettings = {
  hpMode: "average",
  mapStats: "auto",
  rollVisibility: "self",
  groupInitiative: false,
  placeHidden: true,
  concentrationMarkers: true,
  revealLocation: false,
  followTracker: true,
  handOver: true,
  monsterSaves: "dm",
  characterSaves: "player",
  playerEffects: "ask",
  showDc: true,
  settleRolls: true,
  tellPlayers: true,
  askTargets: true,
  endTurn: true,
  legendary: true,
  limited: true,
  reactions: true,
  monsterConcentration: true,
  monsterTraits: true,
  dropAt0: true,
  turnRing: true,
  downMarks: true,
  auras: true,
  stealth: true,
  xp: true,
};

export async function loadDmSettings(): Promise<DmSettings> {
  const saved = ((await dmGet<Partial<DmSettings> & { hpBars?: boolean }>("settings")) ?? {}) as Partial<DmSettings> & { hpBars?: boolean };
  const out = { ...DEFAULT_DM_SETTINGS, ...saved };
  // Older versions had an on/off switch for HP under tokens
  if (saved.mapStats === undefined && saved.hpBars === false) out.mapStats = "off";
  return out;
}

/**
 * Number a new copy of a monster. When it's the second, the first one (still
 * plainly named after the monster) becomes number 1, on its token too.
 */
async function numberFor(monster: Monster, present?: MonsterInstance[]): Promise<number | undefined> {
  const same = (present ?? (await allInstances())).filter((i) => i.monsterId === monster.id);
  if (!same.length) return undefined;
  const unnumbered = same.find((i) => !i.number);
  if (unnumbered && same.length === 1) {
    unnumbered.number = 1;
    if (unnumbered.name === monster.name) unnumbered.name = `${monster.name} 1`;
    await saveInstance(unnumbered);
    await renameToken(unnumbered.id, monster.name, unnumbered.name);
  }
  return nextNumber(monster.id, same);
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

async function hpModeNow(): Promise<HpMode> {
  return (await loadDmSettings()).hpMode;
}

/** Make a token on the map this monster: a fresh copy with its own HP, named after it. */
export async function linkToken(tokenId: string, monster: Monster, rename = true): Promise<MonsterInstance> {
  const number = await numberFor(monster);
  const inst = newInstance(monster, { number, hpMode: await hpModeNow(), tokenId });
  await OBR.scene.items.updateItems([tokenId], (items) => {
    for (const item of items) {
      writeInstance(item.metadata, inst);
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
  await deleteInstance(tokenId);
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
  const item = buildImage(
    { url: tokenImageUrl(monster), mime: "image/png", width: px, height: px },
    { dpi: px / cells, offset: { x: px / 2, y: px / 2 } },
  )
    .id(inst.id)
    .name(inst.name)
    .plainText(inst.name)
    .textItemType("LABEL")
    .layer("CHARACTER")
    .position(position)
    .build();
  writeInstance(item.metadata, inst);
  return item;
}

/**
 * Put copies of a monster on the map near the middle of the DM's view (or
 * `at`), side by side. Each gets its own HP and number. Optionally hidden
 * from players, and part of an encounter.
 */
export async function addMonsterTokens(
  monster: Monster,
  count: number,
  opts: { hidden?: boolean; at?: { x: number; y: number }; encounter?: string } = {},
): Promise<MonsterInstance[]> {
  if (!(await sceneReady())) throw new Error("Open a scene in Owlbear first.");
  const hpMode = await hpModeNow();
  const start = opts.at ?? (await viewCenter());
  const cells = Math.max(1, sizeCells(monster.size));
  const spots = await freeSpots(start, count, cells);
  const made: MonsterInstance[] = [];
  const items: Image[] = [];
  let number = await numberFor(monster);
  if (count > 1 && number === undefined) number = 1;
  for (let i = 0; i < count; i++) {
    const inst = newInstance(monster, { number, hpMode, tokenId: newId("t") });
    if (number !== undefined) number++;
    const token = buildMonsterToken(monster, inst, spots[i]);
    token.visible = !opts.hidden;
    if (opts.encounter) token.metadata[ENCOUNTER_KEY] = opts.encounter;
    items.push(token);
    made.push(inst);
  }
  await OBR.scene.items.addItems(items);
  return made;
}

/** Copy a monster's token next to it, as a new copy of the monster with its own HP. */
export async function duplicateToken(tokenId: string): Promise<MonsterInstance | undefined> {
  const [item] = await OBR.scene.items.getItems([tokenId]);
  const source = item && readInstance(item);
  if (!item || !source) return undefined;
  const monster = await getMonster(source.monsterId);
  const gridDpi = await OBR.scene.grid.getDpi();
  const copyId = newId("t");
  const inst = monster
    ? newInstance(monster, { number: await numberFor(monster), hpMode: await hpModeNow(), tokenId: copyId })
    : { ...structuredClone(source), id: copyId, tokenId: copyId, uid: newUid(), hp: source.maxHp, tempHp: 0, history: [], spent: {}, concentration: undefined };
  const copy = { ...structuredClone(item), id: copyId } as Item;
  copy.position = { x: item.position.x + Math.max(1, monster ? sizeCells(monster.size) : 1) * gridDpi, y: item.position.y };
  // A new one: what's on the other (conditions, its place in the fight) isn't on it
  const { [CONDITIONS_KEY]: _conditions, [IN_FIGHT_KEY]: _inFight, ...metadata } = copy.metadata;
  copy.metadata = metadata;
  showAc(copy.metadata, undefined);
  writeInstance(copy.metadata, inst);
  copy.name = inst.name;
  if (isImage(copy)) copy.text.plainText = inst.name;
  await OBR.scene.items.addItems([copy]);
  return inst;
}

/**
 * Tokens copied with Owlbear's own Duplicate (or copy and paste) carry the
 * original's monster, HP and all. Each copy becomes a fresh monster of the
 * same kind, with its own HP and number. Returns how many were fixed.
 */
export async function separateCopies(items: Item[]): Promise<number> {
  const groups = new Map<string, { item: Item; inst: MonsterInstance }[]>();
  for (const item of items) {
    const inst = readInstance(item);
    if (inst) groups.set(inst.uid, [...(groups.get(inst.uid) ?? []), { item, inst }]);
  }
  const all = [...groups.values()].flat().map((g) => g.inst);
  let fixed = 0;
  const writes = new Map<string, { inst: MonsterInstance; name?: string }>();
  for (const list of groups.values()) {
    // The token it was made on keeps it; the others are copies
    const owner = list.find((g) => recordTokenId(g.item.metadata) === g.item.id) ?? list[0];
    for (const g of list) {
      if (g === owner) {
        if (recordTokenId(g.item.metadata) !== g.item.id) writes.set(g.item.id, { inst: { ...g.inst } });
        continue;
      }
      const monster = await getMonster(g.inst.monsterId).catch(() => undefined);
      const number = nextNumber(g.inst.monsterId, all);
      const base = g.inst.monsterName || monster?.name || g.inst.name.replace(/\s+\d+$/, "");
      const maxHp = monster ? (((await hpModeNow()) === "roll" && monster.hitDice ? rollHitDice(monster.hitDice) : undefined) ?? monster.hp ?? averageOf(monster.hitDice) ?? g.inst.maxHp) : g.inst.maxHp;
      const fresh: MonsterInstance = {
        ...g.inst,
        uid: newUid(),
        number,
        name: `${base} ${number}`,
        hp: maxHp,
        maxHp,
        tempHp: 0,
        spent: {},
        legendaryUsed: 0,
        legendaryResistanceUsed: 0,
        concentration: undefined,
        history: [],
        createdAt: Date.now(),
      };
      all.push(fresh);
      writes.set(g.item.id, { inst: fresh, name: fresh.name });
      fixed++;
    }
  }
  if (writes.size) {
    await OBR.scene.items.updateItems([...writes.keys()], (drafts) => {
      for (const d of drafts) {
        const w = writes.get(d.id);
        if (!w) continue;
        writeInstance(d.metadata, { ...w.inst, id: d.id, tokenId: d.id });
        if (w.name) {
          d.name = w.name;
          if (isImage(d)) d.text.plainText = w.name;
        }
      }
    });
  }
  return fixed;
}

/** Rename a monster and its token. */
export async function renameMonster(inst: Pick<MonsterInstance, "id">, name: string): Promise<void> {
  await OBR.scene.items.updateItems([inst.id], (items) => {
    for (const item of items) {
      changeInstanceOn(item, (m) => void (m.name = name));
      item.name = name;
      if (isImage(item)) item.text.plainText = name;
    }
  });
}

interface LegacyInstance {
  monsterId: string;
  monsterName: string;
  type?: string;
  size?: string;
  name: string;
  number?: number;
  hp: number;
  maxHp: number;
  tempHp: number;
  ac: number;
  conditions?: string[];
  exhaustion?: number;
  concentration?: string;
  spent?: Record<string, number>;
  legendaryUsed?: number;
  legendaryResistanceUsed?: number;
  notes?: string;
  createdAt?: number;
}

/**
 * Monster tokens made by an older version keep only an id into the DM's
 * browser storage. Move what this browser has onto the tokens. Returns how
 * many were moved; tokens made in another browser are left as they are.
 */
export async function migrateLegacy(items: Item[]): Promise<number> {
  const legacy = items.map((i) => ({ item: i, link: readLegacyLink(i.metadata) })).filter((x) => x.link);
  if (!legacy.length) return 0;
  const writes = new Map<string, MonsterInstance>();
  const conditionsOf = new Map<string, string[]>();
  for (const { item, link } of legacy) {
    const old = await dmGet<LegacyInstance>(`inst:${link!.i}`);
    if (!old) continue;
    if (old.conditions?.length) conditionsOf.set(item.id, old.conditions);
    writes.set(item.id, {
      id: item.id,
      uid: newUid(),
      monsterId: old.monsterId,
      monsterName: old.monsterName,
      type: old.type,
      size: old.size,
      name: old.name,
      number: old.number,
      hp: old.hp,
      maxHp: old.maxHp,
      tempHp: old.tempHp ?? 0,
      ac: old.ac,
      conditions: [],
      exhaustion: old.exhaustion,
      concentration: old.concentration,
      spent: old.spent,
      legendaryUsed: old.legendaryUsed,
      legendaryResistanceUsed: old.legendaryResistanceUsed,
      notes: old.notes,
      tokenId: item.id,
      createdAt: old.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    });
  }
  if (!writes.size) return 0;
  await OBR.scene.items.updateItems([...writes.keys()], (drafts) => {
    for (const d of drafts) {
      const inst = writes.get(d.id);
      if (!inst) continue;
      writeInstance(d.metadata, inst);
      // Conditions it had are kept on the token now
      const conditions = conditionsOf.get(d.id);
      if (conditions?.length) d.metadata[CONDITIONS_KEY] = [...conditions];
    }
  });
  return writes.size;
}
