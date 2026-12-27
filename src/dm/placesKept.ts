/**
 * What the Places page keeps in this browser, by name: the background page
 * and the other pages use it to tell Places where to go.
 */
import type { KeyContent } from "../obr/placeItems";
import { readJSON, writeJSON } from "../storage";

/** Where it was left: the list, a place, pasting. */
export const PLACES_VIEW = "places.view";
/** The place it's asked to open: { id, at }. */
export const PLACES_SHOW = "places.show";
/** The texts that are being written, until they're saved (see drafts below). */
const PLACES_DRAFTS = "places.drafts";
/** Which number is being put on the map right now (see obr/placeKeys.ts). */
export const PLACING = "places.placing";
/** The pasted text of a scene, until all of it is on the map. In the DM's store (dm/store.ts), because it can be long. */
export const PASTED = "places.paste";

/** What's being written for a place, by its id, and for a new one ("new"). The newest few are kept. */
interface Draft {
  /** The text it started from: one for a text that has changed since isn't used. */
  from: string;
  content: KeyContent;
  at: number;
}

const drafts = () => readJSON<Record<string, Draft>>(PLACES_DRAFTS, {});

export function draftFor(id: string, from: string): KeyContent | undefined {
  const d = drafts()[id];
  return d?.from === from ? d.content : undefined;
}

export function keepDraft(id: string, from: string, content: KeyContent) {
  const all = Object.entries({ ...drafts(), [id]: { from, content, at: Date.now() } });
  writeJSON(PLACES_DRAFTS, Object.fromEntries(all.sort(([, a], [, b]) => b.at - a.at).slice(0, 10)));
}

export function forgetDraft(id: string) {
  const { [id]: gone, ...rest } = drafts();
  if (gone) writeJSON(PLACES_DRAFTS, rest);
}

/** Places shows this one, now or when it's opened next. */
export function askForPlace(id: string) {
  writeJSON(PLACES_SHOW, { id, at: Date.now() });
}
