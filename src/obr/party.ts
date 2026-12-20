/**
 * Party info: each player's browser publishes the characters it has, with
 * their HP and the session state tracked in Owlbear, as player metadata.
 * The GM reads it to see every player's sheet as the player sees it.
 */
import OBR, { Player } from "@owlbear-rodeo/sdk";
import type { LocalState } from "../sheet/state";
import { inOwlbear, whenReady } from "./env";
import { PARTY_KEY } from "./ids";
import { jsonBytes } from "../engine/rollCard";

export interface PartyCharacter {
  id: string;
  name: string;
  summary?: string;
  picture?: string;
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  ac?: number;
  /** Name of the spell being concentrated on. */
  concentration?: string;
  /** Session state tracked in the player's browser (HP, slots, uses...). */
  state?: Partial<LocalState>;
  /** When the player's browser last got the character from DiceCloud. */
  fetchedAt?: number;
  updatedAt: number;
}

export interface PartyInfo {
  v: 1;
  characters: PartyCharacter[];
  updatedAt: number;
}

/** Player metadata is limited (16 kB, shared with other extensions). */
const MAX_BYTES = 12000;

export function readParty(metadata: Record<string, unknown> | undefined): PartyInfo | undefined {
  const info = metadata?.[PARTY_KEY] as PartyInfo | undefined;
  if (!info || typeof info !== "object" || info.v !== 1 || !Array.isArray(info.characters)) return undefined;
  return info;
}

/** Fit the info into the metadata budget: drop state of older characters first. */
export function fitParty(info: PartyInfo): PartyInfo {
  const copy: PartyInfo = JSON.parse(JSON.stringify(info));
  const size = () => jsonBytes(copy);
  for (let i = copy.characters.length - 1; i >= 0 && size() > MAX_BYTES; i--) delete copy.characters[i].state;
  while (copy.characters.length > 1 && size() > MAX_BYTES) copy.characters.pop();
  return copy;
}

let lastPublished = "";

export async function publishParty(info: PartyInfo) {
  if (!inOwlbear) return;
  const fitted = fitParty(info);
  const key = JSON.stringify({ ...fitted, updatedAt: 0 });
  if (key === lastPublished) return;
  await whenReady();
  await OBR.player.setMetadata({ [PARTY_KEY]: fitted });
  lastPublished = key;
}

export interface PartyMember {
  id: string;
  name: string;
  color: string;
  role: "GM" | "PLAYER";
  info?: PartyInfo;
}

function toMember(p: Player): PartyMember {
  return { id: p.id, name: p.name, color: p.color, role: p.role, info: readParty(p.metadata) };
}

/** Everyone else in the room, with their party info. Players with several tabs open appear once. */
export async function getPartyMembers(): Promise<PartyMember[]> {
  if (!inOwlbear) return [];
  await whenReady();
  return dedupe((await OBR.party.getPlayers()).map(toMember));
}

export function onPartyChange(cb: (members: PartyMember[]) => void): () => void {
  if (!inOwlbear) return () => undefined;
  let stop: (() => void) | undefined;
  let cancelled = false;
  void whenReady().then(() => {
    if (cancelled) return;
    stop = OBR.party.onChange((players) => cb(dedupe(players.map(toMember))));
  });
  return () => {
    cancelled = true;
    stop?.();
  };
}

function dedupe(members: PartyMember[]): PartyMember[] {
  const byId = new Map<string, PartyMember>();
  for (const m of members) {
    const existing = byId.get(m.id);
    // keep the connection with the newest info
    if (!existing || (m.info?.updatedAt ?? 0) > (existing.info?.updatedAt ?? 0)) byId.set(m.id, m);
  }
  return [...byId.values()];
}

/** The latest published state of one character, from whichever player has it. */
export function findPartyCharacter(members: PartyMember[], characterId: string, ownerId?: string) {
  const candidates = members.filter((m) => !ownerId || m.id === ownerId);
  let best: { member: PartyMember; character: PartyCharacter } | undefined;
  for (const member of candidates) {
    const character = member.info?.characters.find((c) => c.id === characterId);
    if (character && (!best || character.updatedAt > best.character.updatedAt)) best = { member, character };
  }
  return best;
}
