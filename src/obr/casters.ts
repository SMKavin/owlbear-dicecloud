/**
 * Whether somebody still concentrates on a spell they put on others. Each
 * creature keeps its own effects, so whoever looks after one watches its
 * caster: on their token, or in what their browser says about them.
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { heldBy, sameEffect } from "../rules";
import type { OwnEffect } from "../sheet/ownEffects";
import { readLink, readVitals } from "./ids";
import { readInbox } from "./inbox";
import type { PartyMember } from "./party";

/** What a character concentrates on and since when, as far as it can be seen from here; undefined: nobody can tell. */
export function concentrationSeen(character: string, items: readonly Item[], members: readonly PartyMember[]): { on?: string; since?: number } | undefined {
  // The newest word on it counts: a token may be from before its player came back
  const seen: { on?: string; since?: number; at: number }[] = [];
  for (const m of members) for (const c of m.info?.characters ?? []) if (c.id === character) seen.push({ on: c.concentration, since: c.concAt, at: c.updatedAt });
  for (const i of items) {
    const v = readLink(i.metadata)?.characterId === character ? readVitals(i.metadata) : undefined;
    if (!v) continue;
    seen.push({ on: v.conc, since: v.concAt, at: v.updatedAt });
    // What its sheet was told and hasn't read yet: its player isn't here
    let on = v.conc;
    for (const { t, conc } of readInbox(i.metadata)) {
      if (!conc || (conc.name ? conc.again && on : !on || (conc.was && !sameEffect(on, conc.was)))) continue;
      on = conc.name ?? undefined;
      seen.push({ on, at: t });
    }
  }
  return seen.reduce<(typeof seen)[number] | undefined>((a, b) => (a && a.at > b.at ? a : b), undefined);
}

/** Long enough for a caster's concentration to be told around after they cast it. */
export const SETTLE_MS = 10_000;

/** What became of an effect that needs somebody else's concentration: "wait": it's too new to tell. */
export function heldStill(e: Pick<OwnEffect, "name" | "at" | "since">, seen: { on?: string; since?: number } | undefined, now = Date.now()): "held" | "wait" | "over" {
  if (!seen) return "held";
  // The same spell cast again: that's another one
  if (seen.on && sameEffect(seen.on, heldBy(e.name))) return e.since !== undefined && seen.since !== undefined && seen.since > e.since ? "over" : "held";
  return now - e.at < SETTLE_MS ? "wait" : "over";
}

/** Effects whose caster was seen concentrating on them: once they aren't any more, there's nothing to wait for. */
const seenHeld = new Set<string>();

/** Those of some effects that are over because of that, and whether to look again in a while. */
export function letGo<T extends OwnEffect>(effects: readonly T[], items: readonly Item[], members: readonly PartyMember[], now = Date.now()): { over: T[]; again: boolean } {
  const over: T[] = [];
  let again = false;
  for (const e of effects) {
    if (!e.conc || !e.by?.id) continue;
    const seen = concentrationSeen(e.by.id, items, members);
    const is = heldStill(e, seen, now);
    if (is === "held" && seen) seenHeld.add(e.id);
    if (is === "over" || (is === "wait" && seenHeld.has(e.id))) over.push(e);
    else if (is === "wait") again = true;
  }
  return { over, again };
}
