/**
 * Which copy of the fight a frame shows. Two copies arrive: the GM's
 * broadcast (fast) and the scene's metadata (saved, a little later), in
 * no fixed order. The higher revision of the same fight wins; a fight
 * that ended stays ended whatever older copy turns up afterwards; and a
 * fight just started by broadcast isn't dropped because the scene hasn't
 * caught up yet. Pure, so it's tested without Owlbear.
 */
import type { CombatState } from "./combat";

export interface FightSync {
  fight?: CombatState;
  /** The last broadcast of a fight in progress: the scene may not have it yet. */
  live?: { id: string; at: number };
  /** The last fight that ended, and the revision it ended at. Older copies are stale. */
  ended?: { id: string; rev: number };
}

/** How long a broadcast fight outlives a scene that doesn't have it yet. */
export const LIVE_GRACE_MS = 8000;

function staleCopy(sync: FightSync, f: CombatState): boolean {
  return !!sync.ended && f.id === sync.ended.id && f.rev < sync.ended.rev;
}

function newer(current: CombatState | undefined, incoming: CombatState): CombatState {
  if (!current || incoming.id !== current.id || incoming.rev >= current.rev) return incoming;
  return current;
}

/** The scene's metadata was read: `incoming` is the fight saved on it, if any. */
export function fromScene(sync: FightSync, incoming: CombatState | undefined, now = Date.now()): FightSync {
  if (incoming) {
    if (staleCopy(sync, incoming)) return sync;
    return { ...sync, fight: newer(sync.fight, incoming) };
  }
  const cur = sync.fight;
  if (cur && sync.live?.id === cur.id && now - sync.live.at < LIVE_GRACE_MS) return sync;
  return { ...sync, fight: undefined };
}

/** The GM broadcast a change: the fight now, or `null` when fight `id` ended at revision `rev`. */
export function fromBroadcast(sync: FightSync, message: { fight: CombatState | null; id: string; rev: number }, now = Date.now()): FightSync {
  const f = message.fight;
  if (f) {
    if (staleCopy(sync, f)) return sync;
    return { ...sync, fight: newer(sync.fight, f), live: { id: f.id, at: now } };
  }
  if (!message.id) return sync;
  const ended = { id: message.id, rev: message.rev };
  const cur = sync.fight;
  const drop = !!cur && cur.id === ended.id && cur.rev < ended.rev;
  return {
    fight: drop ? undefined : cur,
    live: sync.live?.id === ended.id ? undefined : sync.live,
    ended,
  };
}

/** The scene closed, or another one opened: nothing carries over but what's ended. */
export function sceneChanged(sync: FightSync): FightSync {
  return { ended: sync.ended };
}
