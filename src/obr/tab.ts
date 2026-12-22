/**
 * This tab's own background page. The extension's pages in one Owlbear tab
 * share a site, so they can call each other directly. Unlike the messages in
 * frames.ts, which every tab of this browser hears, this reaches only the
 * tab the page is in, and at once.
 *
 * Whatever a page hands over is text: pages come and go, and nothing of a
 * closed one should stay in use here.
 */
import type { DiceCloudLive } from "../dicecloud/live";
import type { RollKeeper } from "./rollKeeper";

/** What the background page offers the other pages of its tab. */
export interface BackgroundApi {
  /** The version it's from (see version.ts). Versions before this was added don't say. */
  build?: number;
  /** A newer version runs in another tab of this browser. */
  outdated?(): boolean;
  /** A FrameMessage (as JSON) for this tab only: a roll for this scene's fight, a token to place. */
  handle(message: string): void;
  /** Rolls that are under way (see rollKeeper.ts). */
  rolls: RollKeeper;
  /**
   * The background page's connection to DiceCloud, for saving changes: they
   * go through even if the page that made them is closed meanwhile.
   */
  writer(url: string): DiceCloudLive;
}

const NAME = "dicecloudSheetsBackground";
/** On each page's window: tells one page from another opened in the same frame later. */
const PAGE = "dicecloudSheetsPage";

type Named = Window & { [NAME]?: BackgroundApi; [PAGE]?: string };

if (typeof window !== "undefined") (window as Named)[PAGE] = Math.random().toString(36).slice(2);

/** Background page: be found by the others. */
export function offerBackground(api: BackgroundApi) {
  (window as Named)[NAME] = api;
}

/** This tab's background page, if it's there (and not an older version, which doesn't offer this). */
export function background(): BackgroundApi | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    const own = (window as Named)[NAME];
    if (own) return own;
    const frames = window.parent.frames;
    for (let i = 0; i < frames.length; i++) {
      try {
        const api = (frames[i] as Named)[NAME];
        if (api) return api;
      } catch {
        /* another site's page */
      }
    }
  } catch {
    /* no way to look */
  }
  return undefined;
}

/** What tells whether a page is still there later: its frame may be gone, or show another page. */
export function pageMark(w: Window): string | undefined {
  try {
    return w.closed ? undefined : (w as Named)[PAGE];
  } catch {
    return undefined;
  }
}
