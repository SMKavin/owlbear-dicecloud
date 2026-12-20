/**
 * Rooms: groups of monsters waiting off the map ("Room A: 3 goblins"), and
 * saved encounters to make rooms from. A room's monsters exist only in the
 * DM's browser until revealed: nothing about them is on the map before that,
 * not even a hidden token. Revealing and adding to the fight are separate.
 */
import OBR, { Image } from "@owlbear-rodeo/sdk";
import { getPlayer, inOwlbear, whenReady } from "../obr/env";
import { Monster, monsterXp, sizeCells } from "./monster";
import { MonsterInstance, allInstances, getInstance, getInstances, initiativeOf, newInstance, nextNumber, saveInstance } from "./instances";
import { getMonster } from "./library";
import { dmGet, dmSet, newId, notifyDm } from "./store";
import { buildMonsterToken, loadDmSettings, monsterTokens, readMonsterLink, viewCenter } from "./tokens";
import { changeCombat } from "./combatStore";
import { addCombatants, log } from "./combat";

export interface RoomCreature {
  key: string;
  monsterId: string;
  /** Set once it has HP of its own (when added to a fight or revealed). */
  instanceId?: string;
  /** Set once it's on the map. */
  tokenId?: string;
}

export interface Room {
  id: string;
  name: string;
  notes?: string;
  creatures: RoomCreature[];
  /** Where its monsters appear, if the DM saved a spot. */
  spot?: { x: number; y: number };
  /** The DM says it's done. */
  cleared?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface EncounterTemplate {
  id: string;
  name: string;
  notes?: string;
  monsters: { monsterId: string; count: number }[];
  createdAt: number;
}

export type RoomStatus = "waiting" | "active" | "cleared";

async function roomKey(): Promise<string> {
  const id = inOwlbear ? (await getPlayer()).roomId : "local";
  return `rooms:${id}`;
}

export async function listRooms(): Promise<Room[]> {
  return (await dmGet<Room[]>(await roomKey())) ?? [];
}

async function writeRooms(rooms: Room[]) {
  await dmSet(await roomKey(), rooms);
  notifyDm("encounters");
}

export async function saveRoom(room: Room): Promise<Room> {
  const rooms = await listRooms();
  const saved = { ...room, updatedAt: Date.now() };
  const at = rooms.findIndex((r) => r.id === room.id);
  if (at >= 0) rooms[at] = saved;
  else rooms.push(saved);
  await writeRooms(rooms);
  return saved;
}

export async function deleteRoom(id: string): Promise<Room | undefined> {
  const rooms = await listRooms();
  const room = rooms.find((r) => r.id === id);
  await writeRooms(rooms.filter((r) => r.id !== id));
  return room;
}

export function newRoom(name: string, monsters: { monsterId: string; count: number }[] = [], notes?: string): Room {
  const now = Date.now();
  return {
    id: newId("r"),
    name: name.trim() || "Room",
    notes: notes?.trim() || undefined,
    creatures: monsters.flatMap((m) => Array.from({ length: Math.max(0, Math.min(50, m.count)) }, () => ({ key: newId("k"), monsterId: m.monsterId }))),
    createdAt: now,
    updatedAt: now,
  };
}

/** How many of each monster a room has, in order of first appearance. */
export function roomCounts(room: Pick<Room, "creatures">): { monsterId: string; count: number }[] {
  const out: { monsterId: string; count: number }[] = [];
  for (const c of room.creatures) {
    const e = out.find((x) => x.monsterId === c.monsterId);
    if (e) e.count++;
    else out.push({ monsterId: c.monsterId, count: 1 });
  }
  return out;
}

/** Change how many of a monster a room has; ones already revealed or fighting stay. */
export function setCount(room: Room, monsterId: string, count: number): Room {
  const mine = room.creatures.filter((c) => c.monsterId === monsterId);
  let creatures = [...room.creatures];
  if (count > mine.length) {
    for (let i = mine.length; i < Math.min(50, count); i++) creatures.push({ key: newId("k"), monsterId });
  } else {
    let drop = mine.length - count;
    // Drop the ones that haven't started yet, last first
    for (const c of [...mine].reverse()) {
      if (drop <= 0) break;
      if (c.instanceId || c.tokenId) continue;
      creatures = creatures.filter((x) => x !== c);
      drop--;
    }
  }
  return { ...room, creatures };
}

export function roomStatus(room: Room, instances: Map<string, MonsterInstance>): RoomStatus {
  if (room.cleared) return "cleared";
  const live = room.creatures.filter((c) => c.instanceId && instances.has(c.instanceId));
  if (room.creatures.length && live.length === room.creatures.length && live.every((c) => instances.get(c.instanceId!)!.hp <= 0)) return "cleared";
  return room.creatures.some((c) => c.tokenId) ? "active" : "waiting";
}

/**
 * Give each creature (or the chosen ones) HP of its own. Numbers carry on
 * from monsters of the same kind on the map and in other rooms.
 */
async function ensureInstances(room: Room, keys?: string[]): Promise<{ room: Room; made: MonsterInstance[] }> {
  const want = room.creatures.filter((c) => !c.instanceId && (!keys || keys.includes(c.key)));
  if (!want.length) return { room, made: [] };
  const settings = await loadDmSettings();
  const onMap = new Set((await monsterTokens()).map((t) => readMonsterLink(t.metadata)!.i));
  const rooms = await listRooms();
  const inRooms = new Set(rooms.flatMap((r) => r.creatures.map((c) => c.instanceId).filter(Boolean) as string[]));
  const known = (await allInstances()).filter((i) => onMap.has(i.id) || inRooms.has(i.id));
  const made: MonsterInstance[] = [];
  const creatures = room.creatures.map((c) => ({ ...c }));
  for (const c of creatures) {
    if (c.instanceId || (keys && !keys.includes(c.key))) continue;
    const monster = await getMonster(c.monsterId);
    if (!monster) throw new Error("A monster in this room isn't in the library any more.");
    const sameKind = [...known, ...made].filter((i) => i.monsterId === monster.id);
    const total = room.creatures.filter((x) => x.monsterId === monster.id).length + known.filter((i) => i.monsterId === monster.id).length;
    // Numbered when there's more than one of it around
    const number = total > 1 ? nextNumber(monster.id, sameKind) : undefined;
    const inst = newInstance(monster, { number, hpMode: settings.hpMode });
    await saveInstance(inst);
    made.push(inst);
    c.instanceId = inst.id;
  }
  return { room: { ...room, creatures }, made };
}

async function sceneReady(): Promise<boolean> {
  if (!inOwlbear) return false;
  await whenReady();
  return OBR.scene.isReady().catch(() => false);
}

/**
 * Put a room's monsters (or the chosen ones) on the map, visible: at the
 * room's spot, else the middle of the DM's view. Monsters already on the map
 * are shown if hidden, never added twice.
 */
export async function revealRoom(roomId: string, keys?: string[]): Promise<{ placed: number; shown: number }> {
  if (!(await sceneReady())) throw new Error("Open the scene with this room first.");
  let room = (await listRooms()).find((r) => r.id === roomId);
  if (!room) throw new Error("That room is gone.");
  ({ room } = await ensureInstances(room, keys));
  const chosen = room.creatures.filter((c) => !keys || keys.includes(c.key));
  const existing = await OBR.scene.items.getItems(chosen.map((c) => c.tokenId).filter((x): x is string => !!x));
  const onMap = new Map(existing.map((t) => [t.id, t]));
  const toShow = existing.filter((t) => !t.visible).map((t) => t.id);
  if (toShow.length) {
    await OBR.scene.items.updateItems(toShow, (items) => {
      for (const item of items) item.visible = true;
    });
  }
  const gridDpi = await OBR.scene.grid.getDpi();
  const start = room.spot ?? (await viewCenter());
  const toPlace = chosen.filter((c) => !c.tokenId || !onMap.has(c.tokenId));
  const perRow = Math.max(1, Math.ceil(Math.sqrt(toPlace.length)));
  const instances = await getInstances(toPlace.map((c) => c.instanceId!));
  const tokens: Image[] = [];
  const placed: { creature: RoomCreature; inst: MonsterInstance; tokenId: string }[] = [];
  let cell = 0;
  let maxCells = 1;
  const monsters = new Map<string, Monster>();
  for (const c of toPlace) {
    const m = monsters.get(c.monsterId) ?? (await getMonster(c.monsterId));
    if (m) monsters.set(c.monsterId, m);
    if (m) maxCells = Math.max(maxCells, sizeCells(m.size));
  }
  for (const c of toPlace) {
    const monster = monsters.get(c.monsterId);
    const inst = instances.get(c.instanceId!);
    if (!monster || !inst) continue;
    const position = { x: start.x + (cell % perRow) * maxCells * gridDpi, y: start.y + Math.floor(cell / perRow) * maxCells * gridDpi };
    cell++;
    const token = buildMonsterToken(monster, inst, position);
    tokens.push(token);
    placed.push({ creature: c, inst, tokenId: token.id });
  }
  for (const p of placed) {
    p.inst.tokenId = p.tokenId;
    await saveInstance(p.inst);
  }
  if (tokens.length) await OBR.scene.items.addItems(tokens);
  const tokenOf = new Map(placed.map((p) => [p.creature.key, p.tokenId]));
  room = { ...room, creatures: room.creatures.map((c) => (tokenOf.has(c.key) ? { ...c, tokenId: tokenOf.get(c.key) } : c)) };
  await saveRoom(room);
  // Monsters already in the fight without a token now have one: players see them
  if (placed.length) {
    const byInst = new Map(placed.map((p) => [p.inst.id, p.tokenId]));
    await changeCombat((state) => {
      for (const c of state.combatants) {
        const t = c.instanceId && byInst.get(c.instanceId);
        if (t && !c.tokenId) c.tokenId = t;
      }
    });
  }
  return { placed: tokens.length, shown: toShow.length };
}

/** Add a room's monsters (or the chosen ones) to the fight, revealed or not. Never twice. */
export async function addRoomToFight(roomId: string, keys?: string[]) {
  let room = (await listRooms()).find((r) => r.id === roomId);
  if (!room) throw new Error("That room is gone.");
  ({ room } = await ensureInstances(room, keys));
  await saveRoom(room);
  const chosen = room.creatures.filter((c) => !keys || keys.includes(c.key));
  const instances = await getInstances(chosen.map((c) => c.instanceId!));
  const monsters = new Map<string, Monster | undefined>();
  for (const c of chosen) if (!monsters.has(c.monsterId)) monsters.set(c.monsterId, await getMonster(c.monsterId));
  return changeCombat(
    (state) => {
      const have = new Set(state.combatants.map((x) => x.instanceId).filter(Boolean));
      const list = chosen
        .filter((c) => c.instanceId && !have.has(c.instanceId))
        .map((c) => {
          const inst = instances.get(c.instanceId!)!;
          return {
            id: newId("c"),
            kind: "monster" as const,
            name: inst.name,
            instanceId: inst.id,
            monsterId: c.monsterId,
            tokenId: c.tokenId,
            initBonus: initiativeOf(monsters.get(c.monsterId)).bonus,
            order: 0,
            conditions: [],
          };
        });
      const added = addCombatants(state, list);
      if (added.length) log(state, `${room!.name}: ${added.map((a) => a.name).join(", ")} joined the fight.`);
      return { added: added.length, already: chosen.length - added.length };
    },
    { create: true },
  );
}

/** Remember the middle of the DM's view as where this room's monsters appear. */
export async function spotHere(): Promise<{ x: number; y: number }> {
  if (!(await sceneReady())) throw new Error("Open a scene first.");
  return viewCenter();
}

// ---------------------------------------------------------------------------
// Saved encounters
// ---------------------------------------------------------------------------

const TEMPLATES = "encounters";

export async function listTemplates(): Promise<EncounterTemplate[]> {
  return (await dmGet<EncounterTemplate[]>(TEMPLATES)) ?? [];
}

export async function saveTemplate(t: EncounterTemplate) {
  const list = (await listTemplates()).filter((x) => x.id !== t.id);
  list.push(t);
  list.sort((a, b) => a.name.localeCompare(b.name));
  await dmSet(TEMPLATES, list);
  notifyDm("encounters");
}

export async function deleteTemplate(id: string): Promise<EncounterTemplate | undefined> {
  const list = await listTemplates();
  const t = list.find((x) => x.id === id);
  await dmSet(
    TEMPLATES,
    list.filter((x) => x.id !== id),
  );
  notifyDm("encounters");
  return t;
}

export function templateFrom(room: Room, name = room.name): EncounterTemplate {
  return { id: newId("e"), name, notes: room.notes, monsters: roomCounts(room), createdAt: Date.now() };
}

// ---------------------------------------------------------------------------
// Difficulty (the 2014 Dungeon Master's Guide method)
// ---------------------------------------------------------------------------

/** XP thresholds per character level: easy, medium, hard, deadly. */
const THRESHOLDS: [number, number, number, number][] = [
  [25, 50, 75, 100],
  [50, 100, 150, 200],
  [75, 150, 225, 400],
  [125, 250, 375, 500],
  [250, 500, 750, 1100],
  [300, 600, 900, 1400],
  [350, 750, 1100, 1700],
  [450, 900, 1400, 2100],
  [550, 1100, 1600, 2400],
  [600, 1200, 1900, 2800],
  [800, 1600, 2400, 3600],
  [1000, 2000, 3000, 4500],
  [1100, 2200, 3400, 5100],
  [1250, 2500, 3800, 5700],
  [1400, 2800, 4300, 6400],
  [1600, 3200, 4800, 7200],
  [2000, 3900, 5900, 8800],
  [2100, 4200, 6300, 9500],
  [2400, 4900, 7300, 10900],
  [2800, 5700, 8500, 12700],
];

const MULTIPLIERS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];

function multiplierIndex(count: number): number {
  if (count <= 0) return 1;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 6) return 3;
  if (count <= 10) return 4;
  if (count <= 14) return 5;
  return 6;
}

export type Difficulty = "trivial" | "easy" | "medium" | "hard" | "deadly";

export interface DifficultyResult {
  xp: number;
  adjusted: number;
  multiplier: number;
  thresholds: [number, number, number, number];
  rating: Difficulty;
}

/** How hard a group of monsters is for a party (levels, one per character). */
export function encounterDifficulty(monsters: Pick<Monster, "cr" | "xp">[], levels: number[]): DifficultyResult | undefined {
  if (!monsters.length || !levels.length) return undefined;
  const xp = monsters.reduce((s, m) => s + monsterXp(m as Monster), 0);
  let idx = multiplierIndex(monsters.length);
  if (levels.length < 3) idx = Math.min(MULTIPLIERS.length - 1, idx + 1);
  else if (levels.length >= 6) idx = Math.max(0, idx - 1);
  const multiplier = MULTIPLIERS[idx];
  const adjusted = Math.round(xp * multiplier);
  const thresholds = levels.reduce<[number, number, number, number]>(
    (t, lvl) => {
      const row = THRESHOLDS[Math.max(1, Math.min(20, Math.round(lvl))) - 1];
      return [t[0] + row[0], t[1] + row[1], t[2] + row[2], t[3] + row[3]];
    },
    [0, 0, 0, 0],
  );
  const rating: Difficulty = adjusted >= thresholds[3] ? "deadly" : adjusted >= thresholds[2] ? "hard" : adjusted >= thresholds[1] ? "medium" : adjusted >= thresholds[0] ? "easy" : "trivial";
  return { xp, adjusted, multiplier, thresholds, rating };
}

/** "Dwarf · Fighter 3 / Rogue 2" → 5; "Level 4" → 4. */
export function levelFromSummary(summary: string | undefined): number | undefined {
  if (!summary) return undefined;
  const part = summary.split(" · ").pop() ?? summary;
  const nums = [...part.matchAll(/\b(\d{1,2})\b/g)].map((m) => Number(m[1]));
  const total = nums.reduce((a, b) => a + b, 0);
  return total >= 1 && total <= 20 ? total : undefined;
}

/** A room's creature, with its HP if it has started. */
export async function roomInstances(rooms: Room[]): Promise<Map<string, MonsterInstance>> {
  const ids = rooms.flatMap((r) => r.creatures.map((c) => c.instanceId).filter((x): x is string => !!x));
  return getInstances(ids);
}

export { getInstance };
