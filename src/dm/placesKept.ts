/**
 * What the Places page keeps in this browser, by name: the background page
 * and the other pages use it to tell Places where to go.
 */
import { writeJSON } from "../storage";

/** Where it was left: the list, a place, pasting. */
export const PLACES_VIEW = "places.view";
/** The place it's asked to open: { id, at }. */
export const PLACES_SHOW = "places.show";
/** A text that's being written, until it's saved. */
export const PLACES_DRAFT = "places.draft";
/** Which number is being put on the map right now (see obr/placeKeys.ts). */
export const PLACING = "places.placing";
/** The pasted text of a scene, until all of it is on the map. In the DM's store (dm/store.ts), because it can be long. */
export const PASTED = "places.paste";

/** Places shows this one, now or when it's opened next. */
export function askForPlace(id: string) {
  writeJSON(PLACES_SHOW, { id, at: Date.now() });
}
