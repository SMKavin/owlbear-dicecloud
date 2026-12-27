/**
 * Notes for a character's sheet, left on its token: put this effect on, end
 * that one, stop concentrating. The GM's browser leaves them; the one of the
 * character's player does what they say and takes them off, right away or
 * when it's next here.
 */
import type { OwnEffect } from "../sheet/ownEffects";
import { INBOX_KEY } from "./ids";

export interface SheetNote {
  /** Its own id: each is done once. */
  id: string;
  /** When it was left. */
  t: number;
  /** Effects to put on the sheet. */
  add?: OwnEffect[];
  /** Effects of the sheet to end, by id. */
  end?: string[];
  /** Changes to one of them; null takes something off it (it has no end any more). */
  set?: { id: string } & { [K in "left" | "pick" | "dc" | "saves" | "conds"]?: OwnEffect[K] | null };
  /** Concentrate on this (`again`: unless it's on something else by now); `null`: stop concentrating on `was`. */
  conc?: { name: string | null; was?: string; again?: boolean };
  /** So many rounds went by outside a fight ("1 hour went by"). */
  pass?: { rounds: number; say?: string };
  /** Damage it took with no hit points left (or over and above them): failed death saves. `back`: so many of those are taken back. */
  struck?: { n: number; crit?: boolean; back?: number };
  /** What its token said of it while it was somebody else's (dm/handOver.ts): what the sheet doesn't know of yet goes on it. */
  had?: { fx?: OwnEffect[]; conc?: { name: string; at?: number } };
  /** What the player is told ("The GM ended Bob's concentration on Bless."). */
  say?: string;
}

/** More than this waiting for a player who never comes back: the oldest go. */
const KEEP = 20;

export function newNoteId(): string {
  return `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function readInbox(metadata: Record<string, unknown> | undefined): SheetNote[] {
  const list = metadata?.[INBOX_KEY];
  return Array.isArray(list) ? (list as SheetNote[]).filter((n) => n && typeof n === "object" && typeof n.id === "string") : [];
}

/** Leave a note. On an Owlbear draft. */
export function leaveNote(metadata: Record<string, unknown>, note: SheetNote) {
  metadata[INBOX_KEY] = [...readInbox(metadata), plain(note)].map((n) => JSON.parse(JSON.stringify(n)) as SheetNote).slice(-KEEP);
}

/** A note as it survives the trip: what's undefined would be lost on the way. */
export function plain<T extends { set?: SheetNote["set"] }>(note: T): T {
  if (!note.set) return note;
  return { ...note, set: Object.fromEntries(Object.entries(note.set).map(([k, v]) => [k, v === undefined ? null : v])) as SheetNote["set"] };
}

/** Take notes off that are done with. On an Owlbear draft. */
export function clearNotes(metadata: Record<string, unknown>, ids: ReadonlySet<string>) {
  const left = readInbox(metadata).filter((n) => !ids.has(n.id));
  if (left.length) metadata[INBOX_KEY] = JSON.parse(JSON.stringify(left));
  else delete metadata[INBOX_KEY];
}
