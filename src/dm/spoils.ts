/**
 * What a fight was worth: the monsters that went down, their experience, and
 * a share for each character. Kept in the DM's browser until they've told
 * the players or closed it.
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import type { RollCard } from "../engine/rollCard";
import { type PlayerInfo, inOwlbear } from "../obr/env";
import type { CombatState } from "./combat";
import { readInstance } from "./instances";
import { getMonster } from "./library";
import { monsterXp } from "./monster";
import { cardOf } from "./rolls";
import { dmGet, dmSet, notifyDm } from "./store";
import { loadDmSettings } from "./tokens";

export interface Fallen {
  id: string;
  name: string;
  /** What kind of monster it is, for counting them together. */
  kind: string;
  xp: number;
  /** Counted: it went down. (Those that fled may count too, if the DM says so.) */
  down: boolean;
}

export interface Spoils {
  fight: string;
  at: number;
  room?: string;
  monsters: Fallen[];
  characters: string[];
}

const KEY = "spoils";
const TAKEN_KEY = "spoils-taken";
const STALE_MS = 6 * 3600_000;
type Taken = { fight: string; list: { id: string; name: string; monsterId: string }[] };

const room = () => {
  try {
    return inOwlbear ? OBR.room.id : undefined;
  } catch {
    return undefined;
  }
};

/** Monsters that were down as they were taken out of the turn order count at its end. */
export async function rememberTaken(fight: string, list: Taken["list"]): Promise<void> {
  if (!list.length) return;
  const was = await dmGet<Taken>(TAKEN_KEY);
  const before = was?.fight === fight ? was.list : [];
  await dmSet(TAKEN_KEY, { fight, list: [...before.filter((x) => !list.some((y) => y.id === x.id)), ...list] } satisfies Taken);
}

/** The fight is over. `items`: the scene as it was at the end. */
export async function countSpoils(state: CombatState, items: readonly Item[]): Promise<void> {
  if (!(await loadDmSettings()).xp || !state.started) return;
  const byId = new Map(items.map((i) => [i.id, i]));
  const taken = await dmGet<Taken>(TAKEN_KEY);
  const gone = (taken?.fight === state.id ? taken.list : []).filter((x) => !state.combatants.some((c) => c.id === x.id));
  const monsters: Fallen[] = [];
  const add = async (id: string, name: string, monsterId: string | undefined, down: boolean) => {
    const m = monsterId ? await getMonster(monsterId).catch(() => undefined) : undefined;
    if (m) monsters.push({ id, name, kind: m.name, xp: monsterXp(m), down });
  };
  for (const g of gone) await add(g.id, g.name, g.monsterId, true);
  for (const c of state.combatants) {
    if (c.kind !== "monster") continue;
    const token = c.tokenId ? byId.get(c.tokenId) : undefined;
    const inst = token && readInstance(token);
    // (Its token was taken off the map: that's what's done with the dead)
    await add(c.id, inst?.name ?? c.name, inst?.monsterId ?? c.monsterId, inst ? inst.hp <= 0 : true);
  }
  await dmSet(TAKEN_KEY, undefined);
  if (!monsters.some((m) => m.down)) return;
  const characters = state.combatants.filter((c) => c.kind === "character").map((c) => c.name);
  await dmSet(KEY, { fight: state.id, at: Date.now(), room: room(), monsters, characters } satisfies Spoils);
  notifyDm("spoils");
}

export async function loadSpoils(): Promise<Spoils | undefined> {
  const s = await dmGet<Spoils>(KEY);
  return s && Date.now() - s.at < STALE_MS && (s.room === undefined || s.room === room()) ? s : undefined;
}

export async function dropSpoils(): Promise<void> {
  await dmSet(KEY, undefined);
  notifyDm("spoils");
}

/** "3 × Goblin", "Bugbear". */
export function groupsOf(monsters: readonly Fallen[]): { kind: string; ids: string[]; xp: number; down: number }[] {
  const out = new Map<string, { kind: string; ids: string[]; xp: number; down: number }>();
  for (const m of monsters) {
    const key = `${m.kind}|${m.xp}|${m.down}`;
    const g = out.get(key) ?? { kind: m.kind, ids: [], xp: m.xp, down: 0 };
    g.ids.push(m.id);
    if (m.down) g.down += 1;
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) => Number(!!b.down) - Number(!!a.down) || b.xp - a.xp);
}

/** Everyone's share, rounded down. */
export const shareOf = (total: number, of: number): number => (of > 0 ? Math.floor(total / of) : 0);

/** For the log: what everyone gets, without what it's from. */
export function spoilsCard(total: number, each: number, characters: readonly string[], of: number, player: PlayerInfo): RollCard {
  const who = characters.length === of && of > 0 ? ` (${characters.join(", ")})` : "";
  return cardOf({ inst: { id: "dm", name: "DM" }, player, visibility: "public" }, "Experience", [{ kind: "info", text: of > 1 ? `${each.toLocaleString()} XP each for ${of} characters${who}, ${total.toLocaleString()} in all.` : `${total.toLocaleString()} XP${who}.` }]);
}
