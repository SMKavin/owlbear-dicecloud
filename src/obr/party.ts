/**
 * Party info: each player's browser publishes a short list of the
 * characters it has (names, pictures, HP) as player metadata, so the GM can
 * see who's playing what. Player metadata is shared by every extension in
 * the room, so it stays small: the session state (slots, uses) is sent to
 * the GM over a broadcast only while a sheet is open (sheetShare.ts).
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
  /** Passive Perception, Investigation and Insight, and the six saving throws. */
  passive?: number[];
  saves?: number[];
  /** Name of the spell being concentrated on, and since when (or since when on nothing). */
  concentration?: string;
  concAt?: number;
  /** Older versions sent the session state here; it's sent on request now. */
  state?: Partial<LocalState>;
  /** When the player's browser last got the character from DiceCloud. */
  fetchedAt?: number;
  updatedAt: number;
}

export interface PartyInfo {
  v: 1;
  characters: PartyCharacter[];
  /** Ids of those there's no room for: their tokens are this player's as well. */
  more?: string[];
  updatedAt: number;
}

/** Player metadata is shared with other extensions: keep this well under 4 kB. */
const MAX_BYTES = 3000;
/** So many characters are only named by their ids. */
const MOST_MORE = 30;

/** Whether a player has a character, whether there was room for it or not. */
export const hasCharacter = (m: { info?: PartyInfo }, id: string): boolean => !!m.info && (m.info.characters.some((c) => c.id === id) || (Array.isArray(m.info.more) && m.info.more.includes(id)));

export function readParty(metadata: Record<string, unknown> | undefined): PartyInfo | undefined {
  const info = metadata?.[PARTY_KEY] as PartyInfo | undefined;
  if (!info || typeof info !== "object" || info.v !== 1 || !Array.isArray(info.characters)) return undefined;
  return info;
}

/** Fit the info into the metadata budget: drop state of older characters first, then all but their ids. */
export function fitParty(info: PartyInfo): PartyInfo {
  const copy: PartyInfo = JSON.parse(JSON.stringify(info));
  for (const c of copy.characters) {
    delete c.state;
    // A picture as a data URL would fill the budget alone
    if (c.picture && (c.picture.length > 400 || c.picture.startsWith("data:"))) delete c.picture;
    if (c.summary && c.summary.length > 120) c.summary = c.summary.slice(0, 120);
  }
  if (copy.more) copy.more = copy.more.slice(0, MOST_MORE);
  const size = () => jsonBytes(copy);
  while (copy.characters.length > 1 && size() > MAX_BYTES) copy.more = [copy.characters.pop()!.id, ...(copy.more ?? [])];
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

/** The same, and this player. */
export async function getEveryone(): Promise<PartyMember[]> {
  if (!inOwlbear) return [];
  const others = await getPartyMembers();
  const [id, name, color, role, metadata] = await Promise.all([OBR.player.getId(), OBR.player.getName(), OBR.player.getColor(), OBR.player.getRole(), OBR.player.getMetadata()]);
  return [...others.filter((m) => m.id !== id), { id, name, color, role, info: readParty(metadata) }];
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
