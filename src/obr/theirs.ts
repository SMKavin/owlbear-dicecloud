/**
 * What another player's browser may change on a sheet here by itself: an
 * effect from their own character they may end or change, and put back if
 * that was a slip. The rest is for the GM to say, or for this player.
 */
import type { OwnEffect } from "../sheet/ownEffects";
import type { SheetNote } from "./inbox";
import { type PartyMember, hasCharacter } from "./party";

type Note = Omit<SheetNote, "id" | "t">;

/** What others ended on sheets here lately, as it was, and who did. */
const ended = new Map<string, { by: string; was: OwnEffect }>();
const KEEP = 40;

/** Their note, with nothing in it but that; undefined: it isn't theirs to say. `effects`: what the sheet has now. */
export function theirsToSay(note: Note, asker: Pick<PartyMember, "id" | "info">, effects: readonly OwnEffect[]): Note | undefined {
  const { end = [], set, add = [], ...rest } = note;
  if (Object.values(rest).some((x) => x !== undefined)) return undefined;
  const from = (e: OwnEffect) => !!e.by?.id && hasCharacter(asker, e.by.id);
  // (One that's over by now needn't be ended)
  const off = effects.filter((e) => end.includes(e.id));
  const changed = set && effects.find((e) => e.id === set.id);
  // Only what they took off, as this browser remembers it
  const back = add.flatMap((e) => (ended.get(e?.id)?.by === asker.id ? ended.get(e.id)!.was : []));
  if (![...off, ...(changed ? [changed] : [])].every(from) || back.length < add.length) return undefined;
  for (const e of off) {
    ended.delete(e.id);
    ended.set(e.id, { by: asker.id, was: e });
  }
  for (const id of [...ended.keys()].slice(0, -KEEP)) ended.delete(id);
  const change = changed && set && { id: set.id, ...("left" in set ? { left: set.left } : {}), ...("pick" in set ? { pick: set.pick } : {}), ...("dc" in set ? { dc: set.dc } : {}) };
  return { end: off.length ? off.map((e) => e.id) : undefined, set: change, add: back.length ? back : undefined };
}
