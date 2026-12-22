/**
 * Bring up one of the extension's pages in this tab, from the background
 * page: the turn order when a token is added to it from its menu, say.
 */
import OBR from "@owlbear-rodeo/sdk";
import { writeJSON } from "../storage";
import { postFrameMessage } from "../obr/frames";
import { openPanels } from "./panels";

const SHOW = "dicecloudSheetsShow";
type Shower = Window & { [SHOW]?: (page: string) => void };

/** The extension's own window: go to a page when asked. */
export function onShowPage(listener: (page: string) => void): () => void {
  (window as Shower)[SHOW] = listener;
  return () => {
    delete (window as Shower)[SHOW];
  };
}

/** Show a page: popped out already, or in the extension's window (opening it if it's closed). */
export async function showPage(page: string): Promise<void> {
  if (openPanels().includes(page)) return;
  // It starts there when it opens
  writeJSON("page", page);
  try {
    const frames = window.parent.frames;
    for (let i = 0; i < frames.length; i++) {
      try {
        (frames[i] as Shower)[SHOW]?.(page);
      } catch {
        /* another site's page */
      }
    }
  } catch {
    /* no way to look */
  }
  if (!(await OBR.action.isOpen().catch(() => false))) await OBR.action.open();
}

/**
 * Show a page in the tab the player is looking at. The DM's background work
 * runs in one tab of this browser, and with the room open twice that may be
 * the other one.
 */
export async function showPageInSight(page: string): Promise<void> {
  if (document.visibilityState === "visible") return showPage(page);
  postFrameMessage({ type: "show-page", page, room: OBR.room.id });
}

/** Background page: another tab's background page asked for a page (see above). */
export function pageAsked(page: string, room: string) {
  if (room === OBR.room.id && document.visibilityState === "visible") void showPage(page);
}
