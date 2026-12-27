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
import { Advantage, RollCard, RollEntry, compactCard, jsonBytes, redactCard, summarizeCard } from "../engine/rollCard";
import { ByteDice } from "../engine/dice";
import type { DiceSource } from "../engine/expr";
import { d20Result } from "../engine/executor";
import { Envelope, Recipient, gmRecipients, isEnvelope, myKeys, open, ownBytes, seal } from "./sealed";
import { onStorageKey, readJSON, savedKeys, writeJSON, loadSettings } from "../storage";
import { inOwlbear, notify, PlayerInfo } from "./env";
import { HISTORY_CHANNEL, ROLL_CHANNEL } from "./ids";

const MAX_LOG = 150;
/** Cards from other players are stored at most this big. */
const STORED_CARD_BYTES = 8000;
/** Broadcast messages must stay under Owlbear's 16 kB limit. */
const MESSAGE_BYTES = 14000;
const HISTORY_LIMIT = 100;
/**
 * How far back of the newest card here the history asked for starts: cards'
 * times come from different computers' clocks, and what's here already isn't
 * added twice.
 */
const HISTORY_MARGIN_MS = 10 * 60_000;
/** With several GMs: how long the others wait for the one who rolls a secret check. */
const SECRET_ROLL_WAIT_MS = 4000;

function logKey(roomId: string) {
  return `log.${roomId}`;
}
/** When this browser's log was last cleared: older cards don't come back from the others. */
function clearedKey(roomId: string) {
  return `logCleared.${roomId}`;
}

export function loadLog(roomId: string): RollCard[] {
  const log = readJSON<RollCard[]>(logKey(roomId), []);
  return Array.isArray(log) ? log.filter(isCard) : [];
}

function saveLog(roomId: string, log: RollCard[]) {
  log.sort((a, b) => b.time - a.time);
  const save = (n: number) => writeJSON(logKey(roomId), log.slice(0, n));
  if (!save(MAX_LOG)) {
    // The browser's storage is full: other rooms' logs go first, then this one's oldest cards
    for (const k of savedKeys("log.")) if (k !== logKey(roomId)) writeJSON(k, undefined);
    if (!save(MAX_LOG) && !save(60) && !save(20)) save(5);
  }
  // storage events don't fire in the frame that wrote, so tell this frame too
  window.dispatchEvent(new CustomEvent("dcs-log", { detail: roomId }));
}

export function clearLog(roomId: string) {
  writeJSON(logKey(roomId), []);
  writeJSON(clearedKey(roomId), Date.now());
  window.dispatchEvent(new CustomEvent("dcs-log", { detail: roomId }));
}

/**
 * Add cards (ignoring ones already there). A full card replaces the stub that
 * stood in for it (the GM's copy of a secret roll). Returns the cards that
 * were new.
 */
export function mergeIntoLog(roomId: string, cards: RollCard[]): RollCard[] {
  if (!cards.length) return [];
  let log = loadLog(roomId);
  // From the future (a clock that's fast): it would sit above every new roll until then
  const now = Date.now();
  for (const c of log) if (c.time >= now) c.time = now - 1;
  const byId = new Map(log.map((c) => [c.id, c]));
  const added: RollCard[] = [];
  for (const c of cards) {
    const old = byId.get(c.id);
    if (!old) {
      added.push(c);
      byId.set(c.id, c);
    } else if (old.stub && !c.stub) {
      log = log.filter((x) => x.id !== c.id);
      added.push(c);
      byId.set(c.id, c);
    }
  }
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
  if (card.visibility === "blind") return me.role === "GM";
  if (card.player.id === me.id) return true;
  if (card.visibility === "self") return false;
  if (card.visibility === "gm") return me.role === "GM";
  return true;
}

/** Sealed for one GM: only that GM's browser can read `env`. */
interface SealedMessage {
  sealed: 1;
  to: string;
  from: string;
  env: Envelope;
}

function isSealedMessage(x: unknown): x is SealedMessage {
  const m = x as SealedMessage;
  return !!m && typeof m === "object" && m.sealed === 1 && typeof m.to === "string" && typeof m.from === "string" && isEnvelope(m.env);
}

/** A secret check for the GM's browser to roll: the roller never sees the dice. */
export interface BlindRequest {
  type: "blind";
  stubId: string;
  /** With several GMs: the key of the one who rolls it. The others get the result from them. */
  roller?: string;
  title: string;
  subtitle?: string;
  kind: "check" | "save";
  bonus: number;
  advantage: Advantage;
  autoFail?: boolean;
  /** Dice to add (Bless) or take off (Bane), and plain bonuses, from the fight. */
  dice?: { size: number; sign: 1 | -1 }[];
  flat?: number[];
  /** What the fight does to it, for the card. */
  note?: string;
  character: RollCard["character"];
  player: RollCard["player"];
}

/** `now`: the sender's clock as it was sent. */
type SealedInner = { type: "card"; card: RollCard; now?: number } | BlindRequest;

/** The GM changed a result; everyone's copy follows. */
interface EditMessage {
  type: "edit";
  cardId: string;
  index: number;
  total: number;
}

function isEditMessage(x: unknown): x is EditMessage {
  const m = x as EditMessage;
  return !!m && typeof m === "object" && m.type === "edit" && typeof m.cardId === "string" && Number.isInteger(m.index) && typeof m.total === "number";
}

async function sendSealed(recipients: Recipient[], inner: SealedInner, from: PlayerInfo) {
  for (const r of recipients) {
    const message: SealedMessage = { sealed: 1, to: r.playerId, from: from.id, env: await seal(r, inner) };
    await OBR.broadcast.sendMessage(ROLL_CHANNEL, message, { destination: "REMOTE" });
  }
}

/** Cards this tab has said something about. (The log is shared with other tabs: a card being new there says nothing about this one.) */
const told = new Set<string>();

/** Say what a card from the table is, if the player wants to be told: once in each tab. */
function tell(card: RollCard, me: PlayerInfo, prefix: string, always = false) {
  // (Of a secret check, a GM gets the result as well)
  if (told.has(card.id) || (card.stub && me.role === "GM")) return;
  told.add(card.id);
  // Their own roll, in the tab behind the one it was made in
  if (card.player.id === me.id && document.visibilityState !== "visible") return;
  if (always || loadSettings().notifyRolls) void notify(prefix + notificationText(card));
}

function notificationText(card: RollCard): string {
  if (card.kind === "chat") {
    const who = card.character.name && card.character.name !== card.player.name ? `${card.character.name} (${card.player.name})` : card.player.name;
    return `${who}: ${(card.text ?? "").replace(/\s+/g, " ")}`;
  }
  if (card.kind === "share") return `${card.character.name} shared ${card.title}`;
  return summarizeCard(card);
}

/**
 * Add a card to the log, send it to the table and (optionally) show a
 * notification. Public cards go to everyone (a GM's card as much of it as
 * the GM reveals); GM-only cards are sealed so only GMs' browsers can read
 * them; private cards stay here. Returns the card as logged.
 */
export async function publishCard(card: RollCard, player: PlayerInfo): Promise<RollCard> {
  // A GM's roll "to the GM" is just the GM's own
  if (card.visibility === "gm" && player.role === "GM") card = { ...card, visibility: "self" };
  if (card.visibility === "blind") card = { ...card, visibility: "gm" };
  let recipients: Recipient[] = [];
  if (card.visibility === "gm" && inOwlbear) {
    recipients = await gmRecipients().catch(() => []);
    if (!recipients.length) card = { ...card, entries: [...card.entries, { kind: "info", text: "No GM is online, so this stayed in your browser." }] };
  }
  mergeIntoLog(player.roomId, [card]);
  const settings = loadSettings();
  if (settings.notifyRolls) {
    const prefix = card.visibility === "gm" ? "(to GM) " : card.visibility === "self" ? "(private) " : "";
    void notify(prefix + notificationText(card));
  }
  if (!inOwlbear || card.visibility === "self") return card;
  try {
    if (card.visibility === "gm") await sendSealed(recipients, { type: "card", card: compactCard(card, 9000), now: Date.now() }, player);
    else await OBR.broadcast.sendMessage(ROLL_CHANNEL, compactCard(card.reveal ? redactCard(card) : card), { destination: "REMOTE" });
  } catch (err) {
    console.warn("Couldn't send to the table", err);
  }
  return card;
}

/**
 * A secret check: ask the GM's browser to roll it. The roller's log only
 * gets a stub saying it happened, and so does everyone else's.
 */
export async function requestBlindRoll(req: Omit<BlindRequest, "type" | "stubId">, player: PlayerInfo): Promise<RollCard> {
  const recipients = inOwlbear ? await gmRecipients().catch(() => []) : [];
  if (!recipients.length) throw new Error("No GM is online to roll it in secret.");
  const stub: RollCard = {
    v: 1,
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    time: Date.now(),
    title: `Secret ${req.title.toLowerCase().startsWith("secret") ? req.title.slice(7) : req.title}`,
    character: req.character,
    player: req.player,
    visibility: "public",
    entries: [{ kind: "info", text: "The GM rolls this in secret." }],
    stub: true,
  };
  await sendSealed(recipients, { ...req, type: "blind", stubId: stub.id, roller: recipients.length > 1 ? recipients[0].kid : undefined }, player);
  mergeIntoLog(player.roomId, [stub]);
  try {
    await OBR.broadcast.sendMessage(ROLL_CHANNEL, stub, { destination: "REMOTE" });
  } catch (err) {
    console.warn("Couldn't send to the table", err);
  }
  return stub;
}

/** GM: roll a player's secret check here, and keep the result here. */
export function rollBlind(req: BlindRequest, dice: DiceSource): RollCard {
  // From another player's browser: only what makes sense
  const extras = (Array.isArray(req.dice) ? req.dice : [])
    .filter((d) => Number.isInteger(d?.size) && d.size > 1 && d.size <= 20)
    .slice(0, 6)
    .map((d) => ({ size: d.size, sign: d.sign === -1 ? (-1 as const) : (1 as const), value: dice.roll(1, d.size)[0] }));
  const flat = (Array.isArray(req.flat) ? req.flat : []).filter((n) => Number.isFinite(n)).slice(0, 6);
  const r = d20Result(dice.roll(req.advantage === 0 ? 1 : 2, 20), req.advantage, Number(req.bonus) || 0, extras, flat);
  const entries: RollEntry[] = [
    {
      kind: req.kind,
      label: req.advantage === 1 ? "Advantage" : req.advantage === -1 ? "Disadvantage" : undefined,
      breakdown: r.breakdown,
      total: r.total,
      advantage: req.advantage,
      natural: r.natural,
      crit: r.natural === 20,
      fumble: r.natural === 1,
    },
  ];
  if (req.autoFail) entries.push({ kind: "error", text: "An effect makes this roll fail automatically." });
  if (typeof req.note === "string" && req.note) entries.push({ kind: "info", text: req.note.slice(0, 400), why: true });
  entries.push({ kind: "info", text: `Rolled in secret: ${req.player.name} doesn't know the result.` });
  return { v: 1, id: req.stubId, time: Date.now(), title: req.title, subtitle: req.subtitle, character: req.character, player: req.player, visibility: "gm", entries };
}

function isBlindRequest(x: unknown): x is BlindRequest {
  const r = x as BlindRequest;
  return (
    !!r &&
    r.type === "blind" &&
    typeof r.stubId === "string" &&
    typeof r.title === "string" &&
    (r.kind === "check" || r.kind === "save") &&
    typeof r.bonus === "number" &&
    [-1, 0, 1].includes(r.advantage) &&
    !!r.character &&
    !!r.player &&
    typeof r.player.id === "string"
  );
}

/** Change a result in this browser's log. */
function editInLog(roomId: string, cardId: string, index: number, total: number, keepWas: boolean): RollCard | undefined {
  const log = loadLog(roomId);
  const card = log.find((c) => c.id === cardId);
  const entry = card?.entries[index];
  if (!card || !entry || entry.total === undefined) return undefined;
  if (keepWas && entry.was === undefined) entry.was = entry.total;
  entry.total = total;
  entry.edited = true;
  saveLog(roomId, log);
  return card;
}

/** GM: change a roll's result. Everyone's copy of a public card follows. */
export async function editCardResult(player: PlayerInfo, cardId: string, index: number, total: number) {
  if (player.role !== "GM") throw new Error("Only the GM can change results.");
  const card = editInLog(player.roomId, cardId, index, total, true);
  if (!card || !inOwlbear || card.visibility !== "public") return;
  const message: EditMessage = { type: "edit", cardId, index, total };
  await OBR.broadcast.sendMessage(ROLL_CHANNEL, message, { destination: "REMOTE" });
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

/**
 * Sanitize a card that came from someone else's browser. Its time is by that
 * computer's clock, which may be minutes off; `theirNow` is what that clock
 * said when it was sent, so the time can be put in this one's.
 */
export function cleanCard(data: RollCard, theirNow: number | undefined, now = Date.now()): RollCard {
  const sent = Number(theirNow);
  const age = Number.isFinite(sent) && sent > 0 ? sent - Number(data.time) : now - Number(data.time);
  const card: RollCard = {
    v: 1,
    id: String(data.id).slice(0, 64),
    time: now - (Number.isFinite(age) && age > 0 ? age : 0),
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
    entries: data.entries.slice(0, 60).map((e) => {
      const out = { ...e };
      delete out.was;
      return out;
    }),
    text: data.text ? String(data.text).slice(0, 4000) : undefined,
    physical: data.physical ? true : undefined,
    stub: data.stub ? true : undefined,
    redacted: data.redacted === "hidden" || data.redacted === "total" || data.redacted === "dice" ? data.redacted : undefined,
  };
  return compactCard(card, STORED_CARD_BYTES);
}

type HistoryMessage =
  | { type: "request"; requestId: string; from: string; role?: "GM" | "PLAYER"; since: number }
  | { type: "response"; requestId: string; to: string; part: number; of: number; cards: RollCard[]; now?: number }
  | { type: "clear"; by: string };

/** Split cards into broadcast-sized groups. */
function chunkCards(cards: RollCard[]): RollCard[][] {
  const chunks: RollCard[][] = [];
  let current: RollCard[] = [];
  let size = 200;
  for (const card of cards) {
    const c = compactCard(card, MESSAGE_BYTES - 400);
    const bytes = jsonBytes(c) + 1;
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

  const stopCards = OBR.broadcast.onMessage(ROLL_CHANNEL, ({ data, connectionId }) => {
    const me = getPlayer();
    if (!me) return;
    if (isSealedMessage(data)) {
      // For one GM: anyone else can't read it, and ignores it
      if (data.to === me.id && me.role === "GM") void receiveSealed(data, me, connectionId);
      return;
    }
    if (isEditMessage(data)) {
      void senderIsGM(connectionId).then((isGM) => {
        if (isGM) editInLog(me.roomId, data.cardId, data.index, data.total, false);
      });
      return;
    }
    if (!isCard(data)) return;
    if (!canSee(data, me)) return;
    // It was made just now, whatever its own time says
    const card = cleanCard(data, Number(data.time));
    mergeIntoLog(me.roomId, [card]);
    tell(card, me, card.visibility === "gm" ? "(GM only) " : "");
  });

  const sealedAnswered = new Set<string>();
  /** A GM who just joined may not have published their key yet: wait a little for it. */
  const sendOwnToGm = async (gmId: string, cards: RollCard[], me: PlayerInfo) => {
    let recipients: Recipient[] = [];
    for (let tries = 0; tries < 20 && !recipients.length; tries++) {
      if (tries) await new Promise((r) => setTimeout(r, 500));
      recipients = await gmRecipients(gmId).catch(() => []);
    }
    for (const card of cards.slice(0, 30)) await sendSealed(recipients, { type: "card", card: compactCard(card, 9000), now: Date.now() }, me).catch(() => undefined);
  };

  const respond = async (requestId: string, to: string, since: number) => {
    const me = getPlayer();
    if (!me || answered.has(requestId)) return;
    answered.add(requestId);
    // Only public cards, as much of them as everyone may see
    const cards = loadLog(me.roomId)
      .filter((c) => c.time > since && c.visibility === "public")
      .map((c) => (c.reveal ? redactCard(c) : c))
      .slice(0, HISTORY_LIMIT)
      .reverse();
    const chunks = chunkCards(cards);
    for (let i = 0; i < chunks.length; i++) {
      const message: HistoryMessage = { type: "response", requestId, to, part: i, of: chunks.length, cards: chunks[i], now: Date.now() };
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
      // Everyone sends a GM who missed them their own rolls for the GM, sealed
      if (toRole === "GM" && !sealedAnswered.has(message.requestId)) {
        sealedAnswered.add(message.requestId);
        const mine = loadLog(me.roomId).filter((c) => c.time > since && c.visibility === "gm" && c.player.id === me.id);
        if (mine.length) void sendOwnToGm(message.from, mine, me);
      }
      const hasNewer = loadLog(me.roomId).some((c) => c.time > since && c.visibility === "public");
      if (!hasNewer || answered.has(message.requestId)) return;
      // The GM answers at once; others wait a moment in case someone else does
      const delay = me.role === "GM" ? 0 : 400 + Math.random() * 1200;
      timers.set(message.requestId, setTimeout(() => {
        timers.delete(message.requestId);
        void respond(message.requestId, message.from, since);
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
      const cards = message.cards.filter(isCard).filter((c) => canSee(c, me)).map((c) => cleanCard(c, message.now));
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
    const since = Math.max(readJSON<number>(clearedKey(me.roomId), 0), newest - HISTORY_MARGIN_MS);
    const message: HistoryMessage = {
      type: "request",
      requestId: `${me.id}-${Date.now().toString(36)}`,
      from: me.id,
      role: me.role,
      since,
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

/** GM: a sealed message for us: a card for our eyes, or a secret check to roll. */
async function receiveSealed(message: SealedMessage, me: PlayerInfo, connectionId: string | undefined) {
  let inner: unknown;
  try {
    inner = await open(await myKeys(), message.env);
  } catch {
    return;
  }
  if (!inner || typeof inner !== "object") return;
  const msg = inner as SealedInner;
  if (msg.type === "card" && isCard(msg.card)) {
    // A card says who made it; it must be whoever sent it (or another GM, who rolled a secret check for them)
    const theirOwn = msg.card.player.id === message.from;
    if (!theirOwn && !(await senderIsGM(connectionId))) return;
    const card = cleanCard(msg.card, msg.now);
    mergeIntoLog(me.roomId, [card]);
    tell(card, me, theirOwn ? "(to GM) " : "(secret) ", !theirOwn);
  } else if (isBlindRequest(msg) && msg.player.id === message.from) {
    const mine = (await myKeys()).pub.kid;
    const rolled = () => loadLog(me.roomId).some((c) => c.id === msg.stubId && !c.stub);
    if (msg.roller && msg.roller !== mine) {
      // Another GM rolls it, and says so in a moment: unless their browser is asleep
      await new Promise((r) => setTimeout(r, SECRET_ROLL_WAIT_MS));
      if (rolled()) return;
    }
    // Every tab of this browser is asked: they all roll the same
    const card = rollBlind(msg, new ByteDice(await ownBytes(msg.stubId)));
    mergeIntoLog(me.roomId, [card]);
    tell(card, me, "(secret) ", true);
    const others = (await gmRecipients().catch(() => [])).filter((r) => r.kid !== mine);
    await sendSealed(others, { type: "card", card: compactCard(card, 9000), now: Date.now() }, me).catch(() => undefined);
  }
}

export async function senderIsGM(connectionId: string | undefined): Promise<boolean> {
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
