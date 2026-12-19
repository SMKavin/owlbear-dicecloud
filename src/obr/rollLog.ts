/**
 * The table log: rolls, chat messages and shared descriptions from everyone
 * in the room, like a VTT chat.
 *
 * Each browser keeps the room's log in local storage. Cards are broadcast to
 * the other players as they happen, and a player who joins late (or reloads)
 * asks the table for the history they missed: the GM answers straight away,
 * anyone else after a short random delay unless someone already has.
 */
import OBR from "@owlbear-rodeo/sdk";
import { RollCard, compactCard, summarizeCard } from "../engine/rollCard";
import { onStorageKey, readJSON, writeJSON, loadSettings } from "../storage";
import { inOwlbear, notify, PlayerInfo } from "./env";
import { HISTORY_CHANNEL, ROLL_CHANNEL } from "./ids";

const MAX_LOG = 150;
/** Cards from other players are stored at most this big. */
const STORED_CARD_BYTES = 8000;
/** Broadcast messages must stay under Owlbear's 16 kB limit. */
const MESSAGE_BYTES = 14000;
const HISTORY_LIMIT = 100;

function logKey(roomId: string) {
  return `log.${roomId}`;
}

export function loadLog(roomId: string): RollCard[] {
  const log = readJSON<RollCard[]>(logKey(roomId), []);
  return Array.isArray(log) ? log.filter(isCard) : [];
}

function saveLog(roomId: string, log: RollCard[]) {
  log.sort((a, b) => b.time - a.time);
  writeJSON(logKey(roomId), log.slice(0, MAX_LOG));
  // storage events don't fire in the frame that wrote, so tell this frame too
  window.dispatchEvent(new CustomEvent("dcs-log", { detail: roomId }));
}

export function clearLog(roomId: string) {
  writeJSON(logKey(roomId), []);
  window.dispatchEvent(new CustomEvent("dcs-log", { detail: roomId }));
}

/** Add cards (ignoring ones already there). Returns the cards that were new. */
function mergeIntoLog(roomId: string, cards: RollCard[]): RollCard[] {
  if (!cards.length) return [];
  const log = loadLog(roomId);
  const known = new Set(log.map((c) => c.id));
  const added = cards.filter((c) => !known.has(c.id));
  if (!added.length) return [];
  saveLog(roomId, [...added, ...log]);
  return added;
}

export function onLogChange(roomId: string, cb: () => void): () => void {
  const stop = onStorageKey(logKey(roomId), cb);
  const local = (e: Event) => {
    if ((e as CustomEvent).detail === roomId) cb();
  };
  window.addEventListener("dcs-log", local);
  return () => {
    stop();
    window.removeEventListener("dcs-log", local);
  };
}

/** Whether a player may see a card: GM-only cards go to the GM and the roller. */
export function canSee(card: RollCard, me: Pick<PlayerInfo, "id" | "role">): boolean {
  if (card.player.id === me.id) return true;
  if (card.visibility === "self") return false;
  if (card.visibility === "gm") return me.role === "GM";
  return true;
}

function notificationText(card: RollCard): string {
  if (card.kind === "chat") {
    const who = card.character.name && card.character.name !== card.player.name ? `${card.character.name} (${card.player.name})` : card.player.name;
    return `${who}: ${(card.text ?? "").replace(/\s+/g, " ")}`;
  }
  if (card.kind === "share") return `${card.character.name} shared ${card.title}`;
  return summarizeCard(card);
}

/** Add a card to the log, send it to the table and (optionally) show a notification. */
export async function publishCard(card: RollCard, player: PlayerInfo) {
  mergeIntoLog(player.roomId, [card]);
  const settings = loadSettings();
  if (settings.notifyRolls) {
    const prefix = card.visibility === "gm" ? "(to GM) " : card.visibility === "self" ? "(private) " : "";
    void notify(prefix + notificationText(card));
  }
  if (!inOwlbear || card.visibility === "self") return;
  try {
    await OBR.broadcast.sendMessage(ROLL_CHANNEL, compactCard(card), { destination: "REMOTE" });
  } catch (err) {
    console.warn("Couldn't send to the table", err);
  }
}


export function isCard(data: unknown): data is RollCard {
  const c = data as RollCard;
  return (
    !!c &&
    typeof c === "object" &&
    c.v === 1 &&
    typeof c.id === "string" &&
    typeof c.time === "number" &&
    typeof c.title === "string" &&
    Array.isArray(c.entries) &&
    !!c.character &&
    typeof c.character.name === "string" &&
    !!c.player &&
    typeof c.player.id === "string"
  );
}

/** Sanitize a card that came from someone else's browser. */
function cleanCard(data: RollCard): RollCard {
  const card: RollCard = {
    v: 1,
    id: String(data.id).slice(0, 64),
    time: Number(data.time) || Date.now(),
    kind: data.kind === "chat" || data.kind === "share" ? data.kind : undefined,
    title: String(data.title).slice(0, 120),
    subtitle: data.subtitle ? String(data.subtitle).slice(0, 160) : undefined,
    character: {
      id: data.character.id ? String(data.character.id).slice(0, 40) : undefined,
      name: String(data.character.name).slice(0, 80),
      color: typeof data.character.color === "string" ? data.character.color.slice(0, 40) : undefined,
    },
    player: {
      id: String(data.player.id).slice(0, 64),
      name: String(data.player.name ?? "").slice(0, 80),
      color: typeof data.player.color === "string" ? data.player.color.slice(0, 40) : undefined,
    },
    visibility: data.visibility === "gm" || data.visibility === "self" ? data.visibility : "public",
    entries: data.entries.slice(0, 60),
    text: data.text ? String(data.text).slice(0, 4000) : undefined,
    physical: data.physical ? true : undefined,
  };
  return compactCard(card, STORED_CARD_BYTES);
}

type HistoryMessage =
  | { type: "request"; requestId: string; from: string; role?: "GM" | "PLAYER"; since: number }
  | { type: "response"; requestId: string; to: string; part: number; of: number; cards: RollCard[] }
  | { type: "clear"; by: string };

/** Split cards into broadcast-sized groups. */
function chunkCards(cards: RollCard[]): RollCard[][] {
  const chunks: RollCard[][] = [];
  let current: RollCard[] = [];
  let size = 200;
  for (const card of cards) {
    const c = compactCard(card, MESSAGE_BYTES - 400);
    const bytes = JSON.stringify(c).length + 1;
    if (current.length && size + bytes > MESSAGE_BYTES) {
      chunks.push(current);
      current = [];
      size = 200;
    }
    current.push(c);
    size += bytes;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/**
 * Background script: receive cards from other players, answer history
 * requests and ask for the history this browser missed.
 */
export function startTableLog(getPlayer: () => PlayerInfo | undefined): () => void {
  if (!inOwlbear) return () => undefined;
  const answered = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const stopCards = OBR.broadcast.onMessage(ROLL_CHANNEL, ({ data }) => {
    if (!isCard(data)) return;
    const me = getPlayer();
    if (!me || !canSee(data, me)) return;
    const card = cleanCard(data);
    const added = mergeIntoLog(me.roomId, [card]);
    if (added.length && loadSettings().notifyRolls) {
      const prefix = card.visibility === "gm" ? "(GM only) " : "";
      void notify(prefix + notificationText(card));
    }
  });

  const respond = async (requestId: string, to: string, toRole: "GM" | "PLAYER", since: number) => {
    const me = getPlayer();
    if (!me || answered.has(requestId)) return;
    answered.add(requestId);
    // Only send what the asker may see (GM-only cards go to the GM)
    const cards = loadLog(me.roomId)
      .filter((c) => c.time > since && c.visibility !== "self" && canSee(c, { id: to, role: toRole }))
      .slice(0, HISTORY_LIMIT)
      .reverse();
    const chunks = chunkCards(cards);
    for (let i = 0; i < chunks.length; i++) {
      const message: HistoryMessage = { type: "response", requestId, to, part: i, of: chunks.length, cards: chunks[i] };
      try {
        await OBR.broadcast.sendMessage(HISTORY_CHANNEL, message, { destination: "REMOTE" });
      } catch (err) {
        console.warn("Couldn't send the log history", err);
        return;
      }
    }
  };

  const stopHistory = OBR.broadcast.onMessage(HISTORY_CHANNEL, ({ data, connectionId }) => {
    const message = data as HistoryMessage;
    const me = getPlayer();
    if (!me || !message || typeof message !== "object") return;
    if (message.type === "request" && typeof message.requestId === "string" && typeof message.from === "string" && message.from !== me.id) {
      const since = Number(message.since) || 0;
      const toRole = message.role === "GM" ? "GM" : "PLAYER";
      const hasNewer = loadLog(me.roomId).some(
        (c) => c.time > since && c.visibility !== "self" && canSee(c, { id: message.from, role: toRole }),
      );
      if (!hasNewer || answered.has(message.requestId)) return;
      // The GM answers at once; others wait a moment in case someone else does
      const delay = me.role === "GM" ? 0 : 400 + Math.random() * 1200;
      timers.set(message.requestId, setTimeout(() => {
        timers.delete(message.requestId);
        void respond(message.requestId, message.from, toRole, since);
      }, delay));
    } else if (message.type === "response" && typeof message.requestId === "string") {
      // Someone answered: nobody else needs to
      answered.add(message.requestId);
      const timer = timers.get(message.requestId);
      if (timer) {
        clearTimeout(timer);
        timers.delete(message.requestId);
      }
      if (message.to !== me.id || !Array.isArray(message.cards)) return;
      const cards = message.cards.filter(isCard).filter((c) => canSee(c, me)).map(cleanCard);
      mergeIntoLog(me.roomId, cards);
    } else if (message.type === "clear") {
      // Only the GM can clear everyone's log
      void senderIsGM(connectionId).then((isGM) => {
        if (isGM) clearLog(me.roomId);
      });
    }
  });

  // Ask for what we missed
  const ask = setTimeout(() => {
    const me = getPlayer();
    if (!me) return;
    const newest = loadLog(me.roomId)[0]?.time ?? 0;
    const message: HistoryMessage = {
      type: "request",
      requestId: `${me.id}-${Date.now().toString(36)}`,
      from: me.id,
      role: me.role,
      since: newest,
    };
    void OBR.broadcast.sendMessage(HISTORY_CHANNEL, message, { destination: "REMOTE" }).catch((err) =>
      console.warn("Couldn't ask for the log history", err),
    );
  }, 1500);

  return () => {
    clearTimeout(ask);
    timers.forEach((t) => clearTimeout(t));
    stopCards();
    stopHistory();
  };
}

async function senderIsGM(connectionId: string | undefined): Promise<boolean> {
  if (!connectionId) return false;
  try {
    const players = await OBR.party.getPlayers();
    return players.some((p) => p.connectionId === connectionId && p.role === "GM");
  } catch {
    return false;
  }
}

/** GM: clear the log in everyone's browser. */
export async function clearLogForEveryone(player: PlayerInfo) {
  clearLog(player.roomId);
  if (!inOwlbear) return;
  const message: HistoryMessage = { type: "clear", by: player.id };
  await OBR.broadcast.sendMessage(HISTORY_CHANNEL, message, { destination: "REMOTE" });
}

/** Post a chat message to the table. */
export async function sendChat(
  text: string,
  opts: { player: PlayerInfo; character?: { id?: string; name: string; color?: string }; visibility: "public" | "gm" },
) {
  const trimmed = text.trim().slice(0, 4000);
  if (!trimmed) return;
  const card: RollCard = {
    v: 1,
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    time: Date.now(),
    kind: "chat",
    title: "Message",
    character: opts.character ?? { name: opts.player.name },
    player: { id: opts.player.id, name: opts.player.name, color: opts.player.color },
    visibility: opts.visibility,
    entries: [],
    text: trimmed,
  };
  await publishCard(card, opts.player);
}
