/**
 * What the Places page does with a location key: its creatures go on the
 * map beside it, hidden and in its encounter, and its players' part goes to
 * the table. See keyText.ts and creatures.ts for how a key is read.
 */
import OBR from "@owlbear-rodeo/sdk";
import type { PlayerInfo } from "../obr/env";
import type { LocationKey } from "../obr/locationKeys";
import { changeKeys } from "../obr/placeItems";
import { publishCard } from "../obr/rollLog";
import { type RollCard, newCardId } from "../engine/rollCard";
import { deleteEncounter, encounterAt, encounterTokens } from "./encounters";
import type { MonsterInstance } from "./instances";
import type { Monster } from "./monster";
import { dmGet, dmSet, notifyDm } from "./store";
import { addMonsterTokens } from "./tokens";

/** More than this of one kind at once is a typo, or too much for a map. */
export const MOST = 40;

export interface PutResult {
  made: MonsterInstance[];
  /** Takes them off the map again, and their encounter if it was made for them. */
  undo: () => Promise<void>;
}

/** Put creatures on the map beside a key: hidden from players, in the key's encounter. */
export async function putCreatures(key: LocationKey, list: { monster: Monster; count: number }[]): Promise<PutResult> {
  const enc = await encounterAt(key);
  const undo = async (made: MonsterInstance[]) => {
    await OBR.scene.items.deleteItems(made.map((m) => m.id));
    if (enc.made && !(await encounterTokens(enc.id)).length) await deleteEncounter(enc.id);
  };
  const made: MonsterInstance[] = [];
  try {
    const box = await OBR.scene.items.getItemBounds([key.id]);
    const dpi = await OBR.scene.grid.getDpi();
    // The first square to the right of the number, and nowhere on the number itself
    const at = await OBR.scene.grid.snapPosition({ x: box.max.x + dpi / 2, y: box.center.y });
    const clear = [{ ...box.center, half: Math.max(box.width, box.height) / 2 }];
    for (const { monster, count } of list) made.push(...(await addMonsterTokens(monster, Math.min(MOST, count), { hidden: true, at, encounter: enc.id, clear })));
  } catch (err) {
    // Not half of them, and no empty encounter
    await undo(made).catch(() => undefined);
    throw err;
  }
  notifyDm("encounters");
  return { made, undo: () => undo(made) };
}

/**
 * Let the players read their part: it's switched on in the key, where they
 * find it in Map Location Keys, and shown in the table's log, for those who
 * don't have that extension. The DM's title for the place stays out of it.
 */
export async function sharePlayersPart(key: LocationKey, player: PlayerInfo): Promise<void> {
  await changeKeys(new Map([[key.id, { shared: true }]]));
  const card: RollCard = {
    v: 1,
    id: newCardId(),
    time: Date.now(),
    kind: "share",
    title: "What you see here",
    character: { name: player.name, color: player.color },
    player: { id: player.id, name: player.name, color: player.color },
    visibility: "public",
    entries: [{ kind: "note", text: key.playerInfo }],
  };
  await publishCard(card, player);
}

export async function unsharePlayersPart(key: LocationKey): Promise<void> {
  await changeKeys(new Map([[key.id, { shared: false }]]));
}

// ---------------------------------------------------------------------------
// Which monster a name means, where the DM picked another one
// ---------------------------------------------------------------------------

const PICKS = "places.picks";

export async function loadPicks(): Promise<Record<string, string>> {
  return (await dmGet<Record<string, string>>(PICKS)) ?? {};
}

export async function savePick(name: string, monsterId: string): Promise<void> {
  await dmSet(PICKS, { ...(await loadPicks()), [name]: monsterId });
  notifyDm("places");
}
