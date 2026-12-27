/**
 * A picture large over the map, and showing it to the players. Only its
 * address is sent, only when the DM presses the button, and never the name
 * it has in the DM's notes. A browser takes it from a GM alone.
 */
import OBR from "@owlbear-rodeo/sdk";
import { pictureUrl } from "../dm/links";
import { inOwlbear } from "./env";
import { extensionPath, pluginId } from "./ids";
import { onStorageKey, readTab, writeTab } from "../storage";
import { senderIsGM } from "./rollLog";

export const PICTURE_WINDOW = pluginId("picture");
const CHANNEL = pluginId("picture");

// What the DM is showing them. A player may have closed it since: nobody hears of that.
const SHOWN = "picture.shown";
const listeners = new Set<() => void>();
export const shownPicture = () => readTab<string | null>(SHOWN, null) ?? undefined;
export function onShownPicture(listener: () => void): () => void {
  listeners.add(listener);
  const stop = onStorageKey(SHOWN, listener);
  return () => {
    listeners.delete(listener);
    stop();
  };
}
function setShown(url: string | null) {
  writeTab(SHOWN, url);
  for (const l of listeners) l();
}

/** Show a picture in this browser. `shown`: the DM shows it, and it has no more than a way to close it. */
export async function openPicture(url: string, name = "", shown = false): Promise<void> {
  if (!inOwlbear) {
    window.open(url, "_blank", "noopener");
    return;
  }
  const query = new URLSearchParams({ view: "picture", url, ...(name ? { name } : {}), ...(shown ? { shown: "1" } : {}) });
  await OBR.modal.open({ id: PICTURE_WINDOW, url: extensionPath(`index.html?${query}`), fullScreen: true, hidePaper: true });
}

/** The DM shows a picture to everybody else in the room. */
export async function sharePicture(url: string): Promise<void> {
  if (!pictureUrl(url)) throw new Error("Only a picture with an https address can be shown to the players.");
  await OBR.broadcast.sendMessage(CHANNEL, { show: url }, { destination: "REMOTE" });
  setShown(url);
}

/** And takes it away again, from whoever hasn't closed it. */
export async function takePictureAway(): Promise<void> {
  await OBR.broadcast.sendMessage(CHANNEL, { show: null }, { destination: "REMOTE" });
  setShown(null);
}

/** Every browser's background page: show what the DM shows. */
export function startPictures(): () => void {
  let open = false;
  return OBR.broadcast.onMessage(CHANNEL, ({ data, connectionId }) => {
    const m = data as { show?: unknown } | undefined;
    if (!m || typeof m !== "object" || !("show" in m)) return;
    void senderIsGM(connectionId).then(async (isGM) => {
      if (!isGM) return;
      const url = pictureUrl(m.show);
      if (url) {
        // (One they haven't closed yet makes room for the next)
        if (open) await OBR.modal.close(PICTURE_WINDOW).catch(() => undefined);
        open = true;
        await openPicture(url, "", true);
      } else if (m.show === null && open) {
        open = false;
        await OBR.modal.close(PICTURE_WINDOW);
      }
    });
  });
}
