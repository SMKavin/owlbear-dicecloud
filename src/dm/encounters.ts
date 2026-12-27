/**
 * Encounters on the open scene: making them from tokens on the map,
 * revealing them, putting them in the fight. See encounterModel.ts.
 */
import { setTokensVisible } from "../obr/conditionMarkers";
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "../obr/env";
import { ENCOUNTERS_KEY, ENCOUNTER_KEY } from "../obr/ids";
import { locationKeys, nearestLocation, setLocationShared } from "../obr/locationKeys";
import { placeName } from "./keyText";
import { newId, notifyDm } from "./store";
import { Encounter, encounterOf, encountersRecord, nextEncounterName, readEncounters } from "./encounterModel";
import { addTokens } from "./fightStore";

export * from "./encounterModel";

async function sceneReady(): Promise<boolean> {
  if (!inOwlbear) return false;
  await whenReady();
  try {
    return await OBR.scene.isReady();
  } catch {
    return false;
  }
}

let chain: Promise<unknown> = Promise.resolve();
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager })?.locks;
  if (locks?.request) return locks.request("dicecloud-sheets-encounters", fn) as Promise<T>;
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

export async function listEncounters(): Promise<Encounter[]> {
  if (!(await sceneReady())) return [];
  return readEncounters(await OBR.scene.getMetadata());
}

async function changeList<T>(fn: (list: Encounter[]) => T): Promise<T> {
  return withLock(async () => {
    if (!(await sceneReady())) throw new Error("Open a scene first.");
    const list = readEncounters(await OBR.scene.getMetadata());
    const result = fn(list);
    await OBR.scene.setMetadata({
      [ENCOUNTERS_KEY]: list.length ? encountersRecord(list) : undefined,
    });
    notifyDm("encounters");
    return result;
  });
}

/** Tokens that can be in an encounter: characters, mounts, props. */
function isToken(i: Item) {
  return i.layer === "CHARACTER" || i.layer === "MOUNT" || i.layer === "PROP";
}

/**
 * Make an encounter of these tokens. Named after the nearest Map Location
 * Key when there is one close by, unless a name is given.
 */
export async function createEncounter(tokenIds: string[], name?: string): Promise<Encounter> {
  if (!(await sceneReady())) throw new Error("Open a scene first.");
  const items = await OBR.scene.items.getItems();
  const tokens = items.filter((i) => tokenIds.includes(i.id) && isToken(i));
  const dpi = await OBR.scene.grid.getDpi();
  const loc = nearestLocation(
    locationKeys(items),
    tokens.map((t) => t.position),
    dpi * 12,
  );
  const enc = await changeList((list) => {
    const e: Encounter = {
      id: newId("enc"),
      name: name?.trim() || (loc && placeName(loc)) || nextEncounterName(list),
      at: Date.now(),
    };
    if (loc) e.loc = loc.id;
    list.push(e);
    return e;
  });
  if (tokens.length)
    await setMembership(
      tokens.map((t) => t.id),
      enc.id,
    );
  return enc;
}

/** The encounter at a location key, made if there's none: creatures put on the map from the key go into it. */
export async function encounterAt(key: { id: string; name: string; description: string }): Promise<{ id: string; made: boolean }> {
  const there = (await listEncounters()).find((e) => e.loc === key.id);
  if (there) return { id: there.id, made: false };
  return changeList((list) => {
    const other = list.find((e) => e.loc === key.id);
    if (other) return { id: other.id, made: false };
    const e: Encounter = { id: newId("enc"), name: placeName(key), at: Date.now(), loc: key.id };
    list.push(e);
    return { id: e.id, made: true };
  });
}

export async function updateEncounter(id: string, patch: Partial<Pick<Encounter, "name" | "notes" | "loc">>) {
  await changeList((list) => {
    const e = list.find((x) => x.id === id);
    if (!e) return;
    if (patch.name !== undefined && patch.name.trim()) e.name = patch.name.trim();
    if (patch.notes !== undefined) e.notes = patch.notes.trim() ? patch.notes.slice(0, 3000) : undefined;
    if ("loc" in patch) e.loc = patch.loc || undefined;
  });
}

/** Delete an encounter. Its tokens stay on the map unless `withTokens`. */
export async function deleteEncounter(id: string, withTokens = false) {
  const items = (await sceneReady()) ? await OBR.scene.items.getItems((i) => encounterOf(i) === id) : [];
  await changeList((list) => {
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0) list.splice(i, 1);
  });
  if (!items.length) return;
  if (withTokens) await OBR.scene.items.deleteItems(items.map((i) => i.id));
  else
    await setMembership(
      items.map((i) => i.id),
      undefined,
    );
}

/** Put tokens in an encounter (out of any other), or out of all with `undefined`. */
export async function setMembership(tokenIds: string[], encounterId: string | undefined) {
  if (!tokenIds.length || !(await sceneReady())) return;
  await OBR.scene.items.updateItems(tokenIds, (drafts) => {
    for (const d of drafts) {
      if (encounterId) d.metadata[ENCOUNTER_KEY] = encounterId;
      else delete d.metadata[ENCOUNTER_KEY];
    }
  });
  notifyDm("encounters");
}

export async function encounterTokens(id: string): Promise<Item[]> {
  if (!(await sceneReady())) return [];
  return OBR.scene.items.getItems((i) => encounterOf(i) === id && isToken(i));
}

/**
 * Show an encounter's tokens to players, or hide them again. With
 * `location`, its Map Location Key is shared (or unshared) too.
 */
export async function revealEncounter(id: string, visible: boolean, opts: { location?: boolean } = {}) {
  const tokens = await encounterTokens(id);
  if (tokens.length)
    await setTokensVisible(
      tokens.map((t) => t.id),
      visible,
    );
  if (opts.location) {
    const enc = (await listEncounters()).find((e) => e.id === id);
    if (enc?.loc) {
      await OBR.scene.items.updateItems([enc.loc], (drafts) => {
        for (const d of drafts) setLocationShared(d.metadata, visible);
      });
    }
  }
}

/** Put an encounter's tokens in the fight, rolling their initiative. Returns how many joined. */
export async function encounterToFight(id: string): Promise<number> {
  const tokens = await encounterTokens(id);
  if (!tokens.length) return 0;
  const r = await addTokens(
    tokens.map((t) => t.id),
    { roll: true },
  );
  return r?.added.length ?? 0;
}

/** Select an encounter's tokens and bring them into view. */
export async function showEncounter(id: string) {
  const tokens = await encounterTokens(id);
  if (!tokens.length) return;
  await OBR.player.select(tokens.map((t) => t.id));
  const bounds = await OBR.scene.items.getItemBounds(tokens.map((t) => t.id));
  const pad = Math.max(bounds.width, bounds.height) * 0.6 + 150;
  await OBR.viewport.animateToBounds({
    ...bounds,
    min: { x: bounds.min.x - pad, y: bounds.min.y - pad },
    max: { x: bounds.max.x + pad, y: bounds.max.y + pad },
    width: bounds.width + pad * 2,
    height: bounds.height + pad * 2,
    center: bounds.center,
  });
}

/** Bring a map item (a location key) into view. */
export async function showItem(itemId: string) {
  if (!(await sceneReady())) return;
  const bounds = await OBR.scene.items.getItemBounds([itemId]);
  const pad = 600;
  await OBR.viewport.animateToBounds({
    ...bounds,
    min: { x: bounds.min.x - pad, y: bounds.min.y - pad },
    max: { x: bounds.max.x + pad, y: bounds.max.y + pad },
    width: bounds.width + pad * 2,
    height: bounds.height + pad * 2,
    center: bounds.center,
  });
}
