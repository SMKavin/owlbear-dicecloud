/**
 * Links open over the map: a video of YouTube in the small player, a
 * picture large. Only what can't be shown there opens a new tab, and says so
 * (see markLinks in dm/vaultHtml.ts).
 */
import type { MouseEvent } from "react";
import { linkKind } from "../../dm/links";
import { openPicture } from "../../obr/pictures";
import { playMusic } from "./music";

/** Open an address as what it is. False: it's one for a new tab, and nothing was done. */
export function openOver(url: string, name: string): boolean {
  const kind = linkKind(url);
  if (kind === "video") void playMusic(url, name);
  else if (kind === "picture") void openPicture(url, name);
  return kind !== "tab";
}

/** For a box with a text in it: a click on one of its links. (With Ctrl or the middle button it opens a tab, as anywhere.) */
export function onLinkClick(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  if (openOver(a.href, (a.textContent ?? "").trim())) e.preventDefault();
}
