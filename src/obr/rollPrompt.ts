/**
 * A small window on the map that asks for a roll: "Bob, make a Dexterity
 * save against Fireball". It opens by itself when there's something to roll
 * for one of this player's characters, or (for the DM) when a player's spell
 * waits for the monsters' saves, or for a yes, and no page shows that
 * already. Closing it leaves the roll on the sheet and in the turn order.
 */
import OBR from "@owlbear-rodeo/sdk";
import { type Call, isDecided, toRoll } from "../dm/calls";
import { loadCalls } from "../dm/callStore";
import { onDm } from "../dm/store";
import { loadCharacters, loadSettings, readJSON, writeJSON } from "../storage";
import { cardsInSight } from "../ui/cardsInSight";
import { asMine } from "../ui/dueRolls";
import { getSceneSnapshot, subscribeScene } from "../ui/sceneStore";
import { screenSize } from "../ui/panels";
import { type PlayerInfo, notify } from "./env";
import { extensionPath, pluginId } from "./ids";
import { dueRolls } from "./myRolls";
import { onPlayerAsks, readPlayerAsks } from "./playerAsks";

export const ASK_WINDOW = pluginId("ask-window");
export const ASK_WIDTH = 350;
const OFF_KEY = "asks.off";
const OPEN = "dicecloudSheetsAsk";
type Asking = Window & { [OPEN]?: boolean };

/** What was closed without rolling: it doesn't pop up again. */
export const asksOff = (): Set<string> => new Set(readJSON<string[]>(OFF_KEY, []));
export function turnOff(keys: readonly string[]) {
  writeJSON(OFF_KEY, [...asksOff(), ...keys].slice(-60));
}

/** The window's page: it's there. */
export function markAsking(on: boolean) {
  if (on) (window as Asking)[OPEN] = true;
  else delete (window as Asking)[OPEN];
}

function isAsking(): boolean {
  try {
    const frames = window.parent.frames;
    for (let i = 0; i < frames.length; i++) {
      try {
        if ((frames[i] as Asking)[OPEN]) return true;
      } catch {
        /* another site's page */
      }
    }
  } catch {
    /* no way to look */
  }
  return false;
}

/** Whether there's something in it for the DM to roll or to decide. */
export function needsTheDm(call: Call): boolean {
  if (call.done || call.plain) return false;
  if (call.maybe) return true;
  if (isDecided(call)) return !call.busy;
  if (toRoll(call).some(({ w }) => !w.player)) return true;
  return call.who.some((w) => (!!call.attack && w.missed === undefined) || (!!call.pool && w.spared === undefined) || (w.total !== undefined && w.ok === undefined));
}

/** "Perception check: Mira 19, Bob 14, Ann 8". */
export function allRolled(call: Pick<Call, "title" | "who">): string {
  const list = [...call.who].sort((a, b) => (b.total ?? 0) - (a.total ?? 0));
  return `${call.title}: ${list.map((w) => `${w.whose.name ?? "someone"} ${w.total ?? "—"}${w.ok === undefined ? "" : w.ok ? " ✓" : " ✗"}`).join(", ")}`;
}

async function openAskWindow() {
  const screen = await screenSize();
  const width = Math.min(ASK_WIDTH, screen.width - 32);
  await OBR.popover.open({
    id: ASK_WINDOW,
    url: extensionPath("index.html?view=ask"),
    width,
    height: 150,
    anchorReference: "POSITION",
    anchorPosition: { left: Math.round((screen.width - width) / 2), top: 68 },
    anchorOrigin: { horizontal: "LEFT", vertical: "TOP" },
    transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
    disableClickAway: true,
    hidePaper: true,
  });
}

/** Background page: opens the window when there's something for it. */
export function startRollPrompts(me: () => PlayerInfo | undefined): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let openedAt = 0;
  /** Checks the DM asked for that everyone has rolled, and what happened by itself: said once. */
  const told = new Set<string>();
  const look = async () => {
    const player = me();
    if (stopped || !player || !getSceneSnapshot().loaded) return;
    if (player.role === "GM") {
      for (const c of await loadCalls()) {
        // (A troll regenerates: nobody rolled anything)
        const itself = !c.who.length;
        if (!(c.plain || itself) || !c.done || c.secret || c.rest || told.has(c.id)) continue;
        told.add(c.id);
        if (Date.now() - c.done.at < 10_000 && !(await cardsInSight())) void notify(itself ? c.done.lines.join(" ") : allRolled(c), "INFO");
      }
    }
    if (!loadSettings().rollPrompts) return;
    const off = asksOff();
    const waiting = player.role === "GM" ? (await loadCalls()).filter((c) => needsTheDm(c) && !off.has(`dm:${c.id}`)) : [];
    // (The page that shows it, or this window, may be closed without an answer)
    if (waiting.length) schedule(2000);
    if (isAsking()) return;
    // (It takes a moment before the page says it's there. By then it may have closed again: look once more)
    const wait = openedAt + 2500 - Date.now();
    if (wait > 0) return schedule(wait + 50);
    const due = dueRolls(getSceneSnapshot(), player.id, loadCharacters().map(asMine)).filter((d) => !off.has(d.key));
    const asked = readPlayerAsks().filter((a) => !off.has(`ask:${a.id}`));
    if (!due.length && !asked.length && !(waiting.length && !(await cardsInSight()))) return;
    openedAt = Date.now();
    await openAskWindow();
  };
  const schedule = (ms = 200) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void look().catch((err) => console.warn("Couldn't ask for a roll", err)), ms);
  };
  const stops = [subscribeScene(() => schedule()), onDm("calls", () => schedule(350)), onPlayerAsks(() => schedule())];
  const onStorage = (e: StorageEvent) => {
    if (e.key?.startsWith("dcs.state.")) schedule(300);
  };
  window.addEventListener("storage", onStorage);
  schedule(1500);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    window.removeEventListener("storage", onStorage);
    stops.forEach((s) => s());
  };
}
