/**
 * Links open over the map: a video of YouTube in the small player, a
 * picture large, and so does a picture that's in the text itself. Only what
 * can't be shown there opens a new tab, and says so (see markLinks in
 * dm/vaultHtml.ts).
 */
import type { KeyboardEvent, MouseEvent } from "react";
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

/** For a box with a text in it: a click on one of its links or pictures. (With Ctrl or the middle button a link opens a tab, as anywhere.) */
export function onTextClick(e: MouseEvent) {
  const at = e.target as HTMLElement;
  const a = at.closest<HTMLAnchorElement>("a[href]");
  if (!a) {
    if (at instanceof HTMLImageElement && at.getAttribute("role") === "button") void openPicture(at.src, at.alt);
    return;
  }
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  if (openOver(a.href, (a.textContent ?? "").trim())) e.preventDefault();
}

/** Enter and the space bar press what's marked as a button in a text. */
export function onTextKey(e: KeyboardEvent) {
  const at = e.target as HTMLElement;
  if ((e.key === "Enter" || e.key === " ") && at.getAttribute("role") === "button") {
    e.preventDefault();
    at.click();
  }
}
