/**
 * Encounters: groups of tokens the DM has put on the map ahead of time,
 * usually hidden ("the goblins in the guard room"). When the party meets
 * them, the DM adds them to the fight and reveals them. Each token says
 * which encounter it's in; the scene keeps the encounters' names and notes.
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { ENCOUNTERS_KEY, ENCOUNTER_KEY } from "../obr/ids";
import { MonsterInstance, readInstance } from "./instances";
import type { CombatState } from "./combat";
import { LocationKey, readLocationKey } from "../obr/locationKeys";

export interface Encounter {
  id: string;
  name: string;
  /** A Map Location Key's text item. */
  loc?: string;
  notes?: string;
  at: number;
}

interface EncountersRecord {
  v: 1;
  list: Encounter[];
}

export function readEncounters(metadata: Record<string, unknown> | undefined): Encounter[] {
  const r = metadata?.[ENCOUNTERS_KEY] as EncountersRecord | undefined;
  if (!r || typeof r !== "object" || r.v !== 1 || !Array.isArray(r.list)) return [];
  return r.list.filter((e) => e && typeof e.id === "string" && typeof e.name === "string");
}

export function encountersRecord(list: Encounter[]): EncountersRecord {
  return { v: 1, list };
}

export function encounterOf(item: Pick<Item, "metadata">): string | undefined {
  const v = item.metadata?.[ENCOUNTER_KEY];
  return typeof v === "string" && v ? v : undefined;
}

export type EncounterStatus = "empty" | "hidden" | "partly" | "revealed" | "fighting" | "defeated";

export const STATUS_LABEL: Record<EncounterStatus, string> = {
  empty: "No tokens",
  hidden: "Hidden",
  partly: "Partly revealed",
  revealed: "Revealed",
  fighting: "In the fight",
  defeated: "Defeated",
};

export interface EncounterSummary {
  enc: Encounter;
  /** Its tokens on the map. */
  members: Item[];
  monsters: MonsterInstance[];
  hidden: number;
  inFight: number;
  down: number;
  status: EncounterStatus;
  location?: LocationKey;
}

/** Each encounter with its tokens and how it stands. */
export function summarizeEncounters(list: Encounter[], items: readonly Item[], fight: CombatState | undefined): EncounterSummary[] {
  const inFight = new Set(fight?.combatants.map((c) => c.tokenId).filter(Boolean));
  const byId = new Map(items.map((i) => [i.id, i]));
  return list.map((enc) => {
    const members = items.filter((i) => encounterOf(i) === enc.id && (i.layer === "CHARACTER" || i.layer === "MOUNT" || i.layer === "PROP"));
    const monsters = members.map((m) => readInstance(m)).filter((x): x is MonsterInstance => !!x);
    const hidden = members.filter((m) => !m.visible).length;
    const fighting = members.filter((m) => inFight.has(m.id)).length;
    const down = monsters.filter((m) => m.hp <= 0).length;
    let status: EncounterStatus;
    if (!members.length) status = "empty";
    else if (monsters.length && down === monsters.length) status = "defeated";
    else if (fighting) status = "fighting";
    else if (hidden === members.length) status = "hidden";
    else if (hidden) status = "partly";
    else status = "revealed";
    const locItem = enc.loc ? byId.get(enc.loc) : undefined;
    return { enc, members, monsters, hidden, inFight: fighting, down, status, location: locItem ? readLocationKey(locItem) : undefined };
  });
}

/** "Encounter 3": the next free number. */
export function nextEncounterName(list: Encounter[]): string {
  let n = list.length + 1;
  const names = new Set(list.map((e) => e.name.toLowerCase()));
  while (names.has(`encounter ${n}`)) n++;
  return `Encounter ${n}`;
}
