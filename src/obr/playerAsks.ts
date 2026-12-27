/**
 * Without a GM in the room nobody decides for everyone. So what a player
 * wants to put on another player's character is asked of that player: it's
 * kept in their browser and shown on the sheet and in the small window on the
 * map, until they say yes or no (ui/effects/Asked.tsx).
 */
import { onStorageKey, readJSON, writeJSON } from "../storage";
import type { Answer, Asker, Cast } from "./ask";
import { getPartyMembers } from "./party";

/** What others ask of this browser's player, and what this one asked others. */
const ASKS = "asks.players";
const SENT = "asks.sent";
const DAY = 24 * 3600_000;
const KEEP = 20;

export interface PlayerAsk {
  id: string;
  at: number;
  /** The player who asks. */
  from: { id: string; name: string };
  /** The character it's for. */
  character: string;
  name: string;
  cast: Omit<Cast, "targets">;
}

const lately = <T extends { at: number }>(key: string): T[] => readJSON<T[]>(key, []).filter((x) => !!x && Date.now() - x.at < DAY);

export const readPlayerAsks = (): PlayerAsk[] => lately<PlayerAsk>(ASKS);

const listeners = new Set<() => void>();
function keep(key: typeof ASKS | typeof SENT, list: readonly (PlayerAsk | Sent)[]) {
  writeJSON(key, list.slice(-KEEP));
  listeners.forEach((l) => l());
}

/** Whenever one comes or goes, asked of this player or by them, on whichever page. */
export function onPlayerAsks(listener: () => void): () => void {
  listeners.add(listener);
  const stops = [onStorageKey(ASKS, listener), onStorageKey(SENT, listener)];
  return () => {
    listeners.delete(listener);
    stops.forEach((s) => s());
  };
}

/** Another player asks. `nameOf`: this player's character with that id, if they have it. */
export async function hearAsk(cast: Cast, asker: Asker, nameOf: (character: string) => Promise<string | undefined>): Promise<Answer> {
  const character = cast?.targets?.[0]?.character;
  if (!character || typeof cast.name !== "string") return { ok: false, text: "Nobody to put it on." };
  if ((await getPartyMembers()).some((m) => m.role === "GM")) return { ok: false, text: "The GM decides that." };
  const name = await nameOf(character);
  if (!name) return { ok: false, text: "The character isn't in their browser." };
  const what = { ...cast, targets: undefined, title: undefined, dealt: undefined, ask: undefined, fresh: undefined, secret: undefined } as PlayerAsk["cast"];
  const same = (a: PlayerAsk) => a.from.id === asker.id && a.character === character && a.cast.name === what.name && a.cast.pick === what.pick;
  const had = readPlayerAsks();
  const id = had.find(same)?.id ?? `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  keep(ASKS, [...had.filter((a) => !same(a)), { id, at: Date.now(), from: { id: asker.id, name: asker.name }, character, name, cast: what }]);
  return { ok: true, waits: true, about: id };
}

/** It's answered, one way or the other. */
export const dropPlayerAsk = (id: string) => keep(ASKS, readPlayerAsks().filter((a) => a.id !== id));

/** Whoever asked doesn't want it any more. Whether there was still something to forget. */
export function forgetAsk(id: string, by: string): boolean {
  const there = readPlayerAsks().some((a) => a.id === id && a.from.id === by);
  if (there) dropPlayerAsk(id);
  return there;
}

export interface Sent {
  id: string;
  at: number;
  /** The player who was asked, and their name. */
  to: string;
  who: string;
  /** What for, and on which character of theirs. */
  title: string;
  character: string;
  name: string;
  /** What this player's character concentrates on for that alone: nothing any more, if the answer is no. */
  held?: { character: string; name: string };
}

/** What this player still waits for an answer to. */
export const readSent = (): Sent[] => lately<Sent>(SENT);

export const dropSent = (id: string) => keep(SENT, readSent().filter((s) => s.id !== id));

/** This player asked that one: the answer comes back from there. */
export const noteSent = (sent: Omit<Sent, "at">) => keep(SENT, [...readSent().filter((s) => s.id !== sent.id), { ...sent, at: Date.now() }]);

/** What this player asked of that one, once it's answered. Only once. */
export function sentTo(id: string | undefined, from: string): Sent | undefined {
  const found = id ? readSent().find((s) => s.id === id && s.to === from) : undefined;
  if (found) dropSent(found.id);
  return found;
}
