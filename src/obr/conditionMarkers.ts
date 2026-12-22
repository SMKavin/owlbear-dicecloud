/**
 * Condition Markers (Keegan, now looked after by Seamus Finlayson) puts a
 * small picture on a token for each condition. Its markers are ordinary
 * items attached to the token, and it takes requests over Owlbear's
 * broadcast, inside the same browser ("LOCAL"), to add and remove them.
 *
 * Markers are read straight from the scene, so conditions added with
 * Condition Markers' own menu show up in this extension too.
 */
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear, whenReady } from "./env";

import { CM_ID, MARKER_PREFIX, isConditionMarker, markerName, markersByToken } from "../dm/conditionNames";

export { markersByToken };
const CM_REQUEST = `${CM_ID}/api.request`;
const CM_RESPONSE = `${CM_ID}/api.response`;

// ---------------------------------------------------------------------------
// Talking to Condition Markers
// ---------------------------------------------------------------------------

let available: { names: string[]; at: number } | undefined;
let checking: Promise<string[] | undefined> | undefined;

interface CmResponse {
  action?: string;
  success?: boolean;
  message?: string;
  data?: { tokenId?: string; condition?: string; conditions?: string[] };
}

function waitFor(match: (r: CmResponse) => boolean, ms: number): { promise: Promise<CmResponse | undefined>; cancel: () => void } {
  let stop: () => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<CmResponse | undefined>((resolve) => {
    stop = OBR.broadcast.onMessage(CM_RESPONSE, (e) => {
      const r = e.data as CmResponse;
      if (!r || typeof r !== "object" || !match(r)) return;
      clearTimeout(timer);
      stop();
      resolve(r);
    });
    timer = setTimeout(() => {
      stop();
      resolve(undefined);
    }, ms);
  });
  return {
    promise,
    cancel: () => {
      clearTimeout(timer);
      stop();
    },
  };
}

/** How long an answer holds: a minute while it's there; longer when nobody answered, since asking then takes a while. */
const holds = (names: string[]) => (names.length ? 60_000 : 300_000);

/**
 * The conditions Condition Markers can show, or undefined when it isn't
 * installed in this room.
 */
export async function markerConditions(): Promise<string[] | undefined> {
  if (!inOwlbear) return undefined;
  if (available && Date.now() - available.at < holds(available.names)) return available.names.length ? available.names : undefined;
  if (checking) return checking;
  checking = (async () => {
    await whenReady();
    const wait = waitFor((r) => r.action === "getAvailableConditions", 1500);
    try {
      await OBR.broadcast.sendMessage(CM_REQUEST, { action: "getAvailableConditions" }, { destination: "LOCAL" });
    } catch {
      wait.cancel();
      available = { names: [], at: Date.now() };
      return undefined;
    }
    const r = await wait.promise;
    const names = r?.success && Array.isArray(r.data?.conditions) ? r.data!.conditions!.filter((x) => typeof x === "string") : [];
    available = { names, at: Date.now() };
    return names.length ? names : undefined;
  })().finally(() => {
    checking = undefined;
  });
  return checking;
}

/** For tests: forget what was learned about Condition Markers. */
export function resetMarkerCheck() {
  available = undefined;
  checking = undefined;
}

// One request at a time: Condition Markers places each marker by counting
// the ones already on the token, so overlapping requests would stack them.
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

async function request(action: "addCondition" | "removeCondition", tokenId: string, condition: string): Promise<boolean> {
  return enqueue(async () => {
    const wait = waitFor((r) => r.action === action && r.data?.tokenId === tokenId && r.data?.condition === condition, 4000);
    try {
      await OBR.broadcast.sendMessage(CM_REQUEST, { action, data: { tokenId, condition } }, { destination: "LOCAL" });
    } catch {
      wait.cancel();
      return false;
    }
    const r = await wait.promise;
    return !!r?.success;
  });
}

/** Put a marker on a token. False if Condition Markers isn't here or said no. */
export async function addMarker(tokenId: string, condition: string): Promise<boolean> {
  const names = await markerConditions();
  if (!names?.includes(condition)) return false;
  return request("addCondition", tokenId, condition);
}

/**
 * Take a marker off a token. Markers added through Condition Markers' own
 * menu can carry a slightly different name than its API accepts, so those
 * are deleted directly.
 */
export async function removeMarker(tokenId: string, condition: string): Promise<boolean> {
  if (!inOwlbear) return false;
  await whenReady();
  const items = await OBR.scene.items.getItems((i) => i.attachedTo === tokenId && isConditionMarker(i));
  const matching = items.filter((i) => markerName(i) === condition);
  if (!matching.length) return true;
  const exact = matching.every((i) => i.name === `${MARKER_PREFIX}${condition}`);
  if (exact && (await markerConditions())?.includes(condition)) {
    if (await request("removeCondition", tokenId, condition)) return true;
  }
  await OBR.scene.items.deleteItems(matching.map((i) => i.id));
  return true;
}

/**
 * Show tokens to the players or hide them, with their Condition Markers.
 * Condition Markers copies a token's visibility when it adds a marker, so a
 * marker put on a hidden monster would otherwise stay hidden once the
 * monster is revealed.
 */
export async function setTokensVisible(tokenIds: string[], visible: boolean): Promise<void> {
  if (!tokenIds.length || !inOwlbear) return;
  await whenReady();
  const ids = new Set(tokenIds);
  const markers = await OBR.scene.items.getItems((i) => !!i.attachedTo && ids.has(i.attachedTo) && isConditionMarker(i) && i.visible !== visible);
  await OBR.scene.items.updateItems([...tokenIds, ...markers.map((m) => m.id)], (drafts) => {
    for (const d of drafts) d.visible = visible;
  });
}
