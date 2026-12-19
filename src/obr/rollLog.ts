import OBR from "@owlbear-rodeo/sdk";
import { RollCard, compactCard, summarizeCard } from "../engine/rollCard";
import { onStorageKey, readJSON, writeJSON, loadSettings } from "../storage";
import { inOwlbear, notify, PlayerInfo } from "./env";
import { ROLL_CHANNEL } from "./ids";

const MAX_LOG = 80;

function logKey(roomId: string) {
  return `log.${roomId}`;
}

export function loadLog(roomId: string): RollCard[] {
  return readJSON<RollCard[]>(logKey(roomId), []);
}

export function clearLog(roomId: string) {
  writeJSON(logKey(roomId), []);
  window.dispatchEvent(new CustomEvent("dcs-log", { detail: roomId }));
}

function addToLog(roomId: string, card: RollCard) {
  const log = loadLog(roomId).filter((c) => c.id !== card.id);
  log.unshift(card);
  writeJSON(logKey(roomId), log.slice(0, MAX_LOG));
  // storage events don't fire in the frame that wrote, so tell this frame too
  window.dispatchEvent(new CustomEvent("dcs-log", { detail: roomId }));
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

/** Add a roll to the log, send it to the table and show a notification. */
export async function publishRoll(card: RollCard, player: PlayerInfo) {
  addToLog(player.roomId, card);
  const settings = loadSettings();
  if (settings.notifyRolls) {
    const prefix = card.visibility === "gm" ? "(to GM) " : card.visibility === "self" ? "(private) " : "";
    void notify(prefix + summarizeCard(card));
  }
  if (!inOwlbear || card.visibility === "self") return;
  try {
    await OBR.broadcast.sendMessage(ROLL_CHANNEL, compactCard(card), { destination: "REMOTE" });
  } catch (err) {
    console.warn("Couldn't send the roll to the table", err);
  }
}

function isCard(data: unknown): data is RollCard {
  const c = data as RollCard;
  return (
    !!c &&
    typeof c === "object" &&
    c.v === 1 &&
    typeof c.id === "string" &&
    typeof c.title === "string" &&
    Array.isArray(c.entries) &&
    !!c.character &&
    !!c.player
  );
}

/** Background script: receive rolls from other players. */
export function startRollReceiver(getPlayer: () => PlayerInfo | undefined): () => void {
  if (!inOwlbear) return () => undefined;
  return OBR.broadcast.onMessage(ROLL_CHANNEL, ({ data }) => {
    if (!isCard(data)) return;
    const me = getPlayer();
    if (!me) return;
    if (data.visibility === "self") return;
    if (data.visibility === "gm" && me.role !== "GM" && data.player.id !== me.id) return;
    const card: RollCard = {
      ...data,
      title: String(data.title).slice(0, 120),
      entries: data.entries.slice(0, 60),
    };
    addToLog(me.roomId, card);
    if (loadSettings().notifyRolls) {
      const prefix = card.visibility === "gm" ? "(GM only) " : "";
      void notify(prefix + summarizeCard(card));
    }
  });
}
