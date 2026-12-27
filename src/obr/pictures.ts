/**
 * A picture large over the map, and showing it to the players. Only its
 * address is sent, only when the DM presses the button, and never the name
 * it has in the DM's notes. A browser takes it from a GM alone.
 */
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear } from "./env";
import { extensionPath, pluginId } from "./ids";
import { senderIsGM } from "./rollLog";

export const PICTURE_WINDOW = pluginId("picture");
const CHANNEL = pluginId("picture");

/** An address that may be shown in a page of ours: a picture on the web. */
export function pictureUrl(x: unknown): string | undefined {
  if (typeof x !== "string" || x.length > 2000) return undefined;
  try {
    const u = new URL(x);
    return u.protocol === "https:" ? u.href : undefined;
  } catch {
    return undefined;
  }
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
}

/** And takes it away again, from whoever hasn't closed it. */
export async function takePictureAway(): Promise<void> {
  await OBR.broadcast.sendMessage(CHANNEL, { show: null }, { destination: "REMOTE" });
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
        open = true;
        await openPicture(url, "", true);
      } else if (m.show === null && open) {
        open = false;
        await OBR.modal.close(PICTURE_WINDOW);
      }
    });
  });
}
