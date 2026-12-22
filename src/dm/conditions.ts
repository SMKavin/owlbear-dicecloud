/**
 * Conditions on tokens. A token's conditions are the ones this extension
 * keeps on it plus Condition Markers' markers on it, so either way of adding
 * one shows everywhere. When Condition Markers is installed, new conditions
 * go on as markers (players see them on the map); otherwise they're kept on
 * the token. Conditions are named by lower-case keys ("prone", "blessed").
 */
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import type { OwnEffect } from "../sheet/ownEffects";
import { CONDITIONS_KEY, pluginId } from "../obr/ids";
import { addMarker, markerConditions, removeMarker } from "../obr/conditionMarkers";
import { inOwlbear, whenReady } from "../obr/env";
import { ownConditions, picturesOf } from "./combat";
import { storedConditions } from "./instances";
import { CONCENTRATING_MARKER, conditionKey, markerFor, markersByToken, sortConditions } from "./conditionNames";

export * from "./conditionNames";

async function readToken(tokenId: string): Promise<{ stored: string[]; markers: string[] } | undefined> {
  if (!inOwlbear) return undefined;
  await whenReady();
  const items = await OBR.scene.items.getItems((i) => i.id === tokenId || i.attachedTo === tokenId);
  const token = items.find((i) => i.id === tokenId);
  if (!token) return undefined;
  return { stored: storedConditions(token.metadata), markers: (markersByToken(items).get(tokenId) ?? []).map((n) => n) };
}

async function writeStored(tokenId: string, change: (list: string[]) => string[]) {
  await OBR.scene.items.updateItems([tokenId], (drafts) => {
    for (const d of drafts) {
      const next = sortConditions(change(storedConditions(d.metadata)));
      if (next.length) d.metadata[CONDITIONS_KEY] = next;
      else delete d.metadata[CONDITIONS_KEY];
    }
  });
}

/**
 * Give a token a condition or take it away. With Condition Markers, a new
 * condition goes on as a marker when it has one; otherwise it's kept on the
 * token. Taking one away removes it both ways.
 */
export async function setTokenCondition(tokenId: string, key: string, on: boolean, opts: { markerOnly?: boolean } = {}): Promise<void> {
  const now = await readToken(tokenId);
  if (!now) return;
  const markerKeys = now.markers.map((n) => ({ name: n, key: conditionKey(n) }));
  const shown = now.stored.includes(key) || markerKeys.some((m) => m.key === key);
  if (on) {
    if (shown) return;
    const marker = markerFor(key, await markerConditions());
    if (marker && (await addMarker(tokenId, marker))) return;
    if (opts.markerOnly) return;
    await writeStored(tokenId, (list) => [...list, key]);
    return;
  }
  if (now.stored.includes(key)) await writeStored(tokenId, (list) => list.filter((k) => k !== key));
  for (const m of markerKeys) if (m.key === key) await removeMarker(tokenId, m.name);
}

/** Set exactly these conditions on a token. */
export async function setTokenConditions(tokenId: string, next: readonly string[]): Promise<void> {
  const now = await readToken(tokenId);
  if (!now) return;
  const current = new Set([...now.stored, ...now.markers.filter((n) => n !== CONCENTRATING_MARKER).map(conditionKey)]);
  const want = new Set(next);
  for (const k of current) if (!want.has(k)) await setTokenCondition(tokenId, k, false);
  for (const k of want) if (!current.has(k)) await setTokenCondition(tokenId, k, true);
}

/** On a token: the Condition Markers pictures shown for effects its creature keeps itself. */
const SHOWN_KEY = pluginId("shown");

/**
 * Effects on a character's sheet, or on a monster itself, show on the map
 * like the turn order's do, when Condition Markers is installed. One that
 * somebody takes off there stays off.
 */
export async function showOwnEffects(item: Item, effects: readonly OwnEffect[]): Promise<void> {
  const had = Array.isArray(item.metadata[SHOWN_KEY]) ? (item.metadata[SHOWN_KEY] as string[]) : [];
  if (!had.length && !effects.length) return;
  const available = await markerConditions();
  if (!available) return;
  const want = [...new Set(effects.flatMap((e) => [...ownConditions(e), ...picturesOf(e)]))].filter((k) => markerFor(k, available));
  const add = want.filter((k) => !had.includes(k));
  const gone = had.filter((k) => !want.includes(k));
  if (!add.length && !gone.length) return;
  // Noted first: a marker that couldn't be put there isn't tried again and again
  await OBR.scene.items.updateItems([item.id], (drafts) => {
    for (const d of drafts) {
      if (want.length) d.metadata[SHOWN_KEY] = want;
      else delete d.metadata[SHOWN_KEY];
    }
  });
  for (const k of gone) await setTokenCondition(item.id, k, false);
  for (const k of add) await setTokenCondition(item.id, k, true, { markerOnly: true });
}

/** Show or hide Condition Markers' "Concentrating" marker, if it's installed. */
export async function setConcentratingMarker(tokenId: string, on: boolean): Promise<void> {
  const now = await readToken(tokenId);
  if (!now) return;
  const has = now.markers.includes(CONCENTRATING_MARKER);
  if (on && !has) await addMarker(tokenId, CONCENTRATING_MARKER);
  if (!on && has) await removeMarker(tokenId, CONCENTRATING_MARKER);
}
