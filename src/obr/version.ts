/**
 * Which version of the extension a page is from. A browser tab loads the
 * background page once, with the room, but the other pages each time they
 * open: after an update, a tab that's still open mixes the two until it's
 * reloaded. And a second tab of the same browser may be from before it.
 */
import { onFrameMessage, postFrameMessage } from "./frames";
import { background } from "./tab";

/** When this version's source last changed (in seconds): the greater, the newer. */
export const BUILD: number = __BUILD__;

/**
 * Whether this tab still runs (part of) an older version than the browser
 * already has. Undefined when its background page can't be found: it's still
 * starting, or from so long ago that it can't be.
 */
export function isOutdated(): boolean | undefined {
  const bg = background();
  return bg && (bg.build !== BUILD || !!bg.outdated?.());
}

/**
 * Calls the listener when a tab of this browser turns out to have a newer
 * version than this page.
 */
export function onNewerVersion(listener: () => void): () => void {
  return onFrameMessage((m) => {
    if (m.type === "build" && m.build > BUILD) listener();
  });
}

/** Background page: tell the other tabs' which version this is, now and when an older one asks. */
export function announceVersion(): () => void {
  const off = onFrameMessage((m) => {
    if (m.type === "build" && m.build < BUILD) postFrameMessage({ type: "build", build: BUILD });
  });
  postFrameMessage({ type: "build", build: BUILD });
  return off;
}
