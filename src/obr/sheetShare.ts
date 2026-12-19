/**
 * The GM's copy of a player's sheet when DiceCloud won't show it to the GM
 * (a private character the GM's DiceCloud account can't read).
 *
 * The GM's browser asks over a broadcast; the owner's browser checks that the
 * asker is the room's GM and sends the copy of the character it keeps,
 * trimmed and gzipped, in pieces under Owlbear's 16 kB message limit.
 */
import OBR from "@owlbear-rodeo/sdk";
import type { ApiCreatureResponse } from "../dicecloud/types";
import { loadCharacters, loadSnapshot } from "../storage";
import type { PlayerInfo } from "./env";
import { SHEET_CHANNEL } from "./ids";

/** Characters of base64 per message (the rest of the message is small). */
const PART_CHARS = 12_000;
/** Biggest copy we send: about 40 messages. */
const MAX_PARTS = 40;

type SheetMessage =
  | { type: "request"; requestId: string; characterId: string; owner: string; from: string }
  | {
      type: "part";
      requestId: string;
      to: string;
      responder: string;
      characterId: string;
      part: number;
      of: number;
      fetchedAt: number;
      data: string;
    }
  | { type: "unavailable"; requestId: string; to: string; responder: string; reason: string };

/** Drop what the sheet doesn't need: removed properties and the full ancestor lists. */
export function trimForSharing(data: ApiCreatureResponse, creatureId: string): ApiCreatureResponse {
  const props: any[] = [];
  for (const raw of data.creatureProperties ?? []) {
    if (!raw || typeof raw !== "object" || (raw as any).removed) continue;
    const { ancestors, parent, order, libraryNodeId, fillSlots, searchable, dateAdded, ...rest } = raw as any;
    void ancestors;
    void libraryNodeId;
    void fillSlots;
    void searchable;
    void dateAdded;
    const prop: any = rest;
    if (!prop.parentId && parent && typeof parent === "object" && parent.collection === "creatureProperties" && parent.id !== creatureId) {
      prop.parentId = parent.id;
    }
    if (typeof prop.left !== "number" && typeof order === "number") prop.left = order;
    props.push(prop);
  }
  const creature = (data.creatures ?? []).find((c) => c?._id === creatureId) ?? data.creatures?.[0];
  const vars = Array.isArray(data.creatureVariables)
    ? data.creatureVariables.filter((v: any) => !v?._creatureId || v._creatureId === creatureId)
    : data.creatureVariables;
  return { creatures: creature ? [creature] : [], creatureProperties: props, creatureVariables: vars, meta: data.meta };
}

export function canCompress(): boolean {
  return typeof CompressionStream === "function" && typeof DecompressionStream === "function";
}

export async function gzipBase64(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function gunzipBase64(base64: string): Promise<string> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function send(message: SheetMessage) {
  // Space messages out and retry once if Owlbear turns one away
  for (let attempt = 0; ; attempt++) {
    try {
      await OBR.broadcast.sendMessage(SHEET_CHANNEL, message, { destination: "REMOTE" });
      return;
    } catch (err) {
      if (attempt >= 2) throw err;
      await sleep(800 * (attempt + 1));
    }
  }
}

async function playerForConnection(connectionId: string | undefined) {
  if (!connectionId) return undefined;
  try {
    return (await OBR.party.getPlayers()).find((p) => p.connectionId === connectionId);
  } catch {
    return undefined;
  }
}

/** Background script: answer the GM's requests for this player's sheets. */
export function startSheetSharing(getPlayer: () => PlayerInfo | undefined): () => void {
  const served = new Set<string>();
  const cache = new Map<string, { fetchedAt: number; parts: string[] }>();
  return OBR.broadcast.onMessage(SHEET_CHANNEL, ({ data, connectionId }) => {
    const message = data as SheetMessage;
    const me = getPlayer();
    if (!me || !message || typeof message !== "object" || message.type !== "request") return;
    if (message.owner !== me.id || typeof message.requestId !== "string" || served.has(message.requestId)) return;
    if (!loadCharacters().some((c) => c.id === message.characterId)) return;
    served.add(message.requestId);
    void (async () => {
      const unavailable = (reason: string) =>
        send({ type: "unavailable", requestId: message.requestId, to: message.from, responder: me.id, reason });
      // Only the GM gets copies of other players' sheets
      const asker = await playerForConnection(connectionId);
      if (!asker || asker.role !== "GM" || asker.id !== message.from) return;
      if (!canCompress()) return unavailable("Their browser can't send the sheet (it's too old).");
      const snap = await loadSnapshot(message.characterId);
      if (!snap) return unavailable("Their browser hasn't loaded the character yet. Ask them to open it.");
      let entry = cache.get(message.characterId);
      if (!entry || entry.fetchedAt !== snap.fetchedAt) {
        const text = JSON.stringify(trimForSharing(snap.data, message.characterId));
        const base64 = await gzipBase64(text);
        const parts: string[] = [];
        for (let i = 0; i < base64.length; i += PART_CHARS) parts.push(base64.slice(i, i + PART_CHARS));
        entry = { fetchedAt: snap.fetchedAt, parts };
        cache.set(message.characterId, entry);
      }
      if (entry.parts.length > MAX_PARTS) return unavailable("The character is too big to send through Owlbear.");
      for (let i = 0; i < entry.parts.length; i++) {
        await send({
          type: "part",
          requestId: message.requestId,
          to: message.from,
          responder: me.id,
          characterId: message.characterId,
          part: i,
          of: entry.parts.length,
          fetchedAt: entry.fetchedAt,
          data: entry.parts[i],
        });
        await sleep(60);
      }
    })().catch((err) => console.warn("Couldn't send the sheet to the GM", err));
  });
}

/**
 * GM: ask the owner's browser for a copy of their character. Resolves with
 * the DiceCloud data and when the owner fetched it.
 */
export function requestSharedSheet(
  characterId: string,
  ownerId: string,
  me: PlayerInfo,
  timeoutMs = 12_000,
): Promise<{ data: ApiCreatureResponse; fetchedAt: number }> {
  const requestId = `${me.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    const parts: string[] = [];
    let received = 0;
    let timer: ReturnType<typeof setTimeout>;
    let stop: () => void = () => undefined;
    const finish = (fn: () => void) => {
      clearTimeout(timer);
      stop();
      fn();
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => finish(() => reject(new Error("Their browser didn't answer. They need the room open, with this extension on."))),
        timeoutMs,
      );
    };
    stop = OBR.broadcast.onMessage(SHEET_CHANNEL, ({ data }) => {
      const message = data as SheetMessage;
      if (!message || typeof message !== "object" || message.type === "request") return;
      if (message.requestId !== requestId || message.to !== me.id || message.responder !== ownerId) return;
      if (message.type === "unavailable") {
        finish(() => reject(new Error(String(message.reason || "Their browser couldn't send it."))));
        return;
      }
      const of = Number(message.of);
      const part = Number(message.part);
      if (!(of > 0 && of <= MAX_PARTS && part >= 0 && part < of) || typeof message.data !== "string") return;
      arm();
      if (parts[part] === undefined) {
        parts[part] = message.data;
        received += 1;
      }
      if (received < of) return;
      finish(() => {
        gunzipBase64(parts.slice(0, of).join(""))
          .then((text) => resolve({ data: JSON.parse(text) as ApiCreatureResponse, fetchedAt: Number(message.fetchedAt) || Date.now() }))
          .catch(() => reject(new Error("The sheet arrived damaged. Try again.")));
      });
    });
    arm();
    const request: SheetMessage = { type: "request", requestId, characterId, owner: ownerId, from: me.id };
    OBR.broadcast.sendMessage(SHEET_CHANNEL, request, { destination: "REMOTE" }).catch((err) =>
      finish(() => reject(err instanceof Error ? err : new Error(String(err)))),
    );
  });
}
