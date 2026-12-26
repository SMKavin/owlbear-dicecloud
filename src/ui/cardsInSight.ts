/**
 * Whether a page in this tab shows the rolls that wait for the DM already:
 * the turn order, in the extension's window or popped out. Then nothing has
 * to pop up over the map for them.
 */
import { useEffect } from "react";
import OBR from "@owlbear-rodeo/sdk";
import { inOwlbear } from "../obr/env";

const SHOWS = "dicecloudSheetsCards";
/** "window": the extension's own, which Owlbear hides without closing the page. */
type Shower = Window & { [SHOWS]?: "window" | "panel" };

/** This page shows them, as long as it's there. */
export function useShowsCards(on: boolean) {
  useEffect(() => {
    if (!on) return;
    (window as Shower)[SHOWS] = new URLSearchParams(window.location.search).get("view") ? "panel" : "window";
    return () => {
      delete (window as Shower)[SHOWS];
    };
  }, [on]);
}

export async function cardsInSight(): Promise<boolean> {
  if (!inOwlbear) return false;
  const found = new Set<string>();
  try {
    const frames = window.parent.frames;
    for (let i = 0; i < frames.length; i++) {
      try {
        const shows = frames[i] === window ? undefined : (frames[i] as Shower)[SHOWS];
        if (shows) found.add(shows);
      } catch {
        /* another site's page */
      }
    }
  } catch {
    /* no way to look */
  }
  if (found.has("panel")) return true;
  return found.has("window") && (await OBR.action.isOpen().catch(() => true));
}
