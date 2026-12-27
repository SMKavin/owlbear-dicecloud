/**
 * Cleaning the text of a page from the DM's vault before it's shown.
 * Nothing in it may run, load a frame that isn't a video, or lie over the
 * rest of the window; its colours, tables and boxes stay, because they mean
 * something to the DM. (Sheets have a stricter cleaner, see ui/Markdown.tsx.)
 */
import createDOMPurify from "dompurify";
import { type LinkKind, linkKind, pictureUrl, playerUrl, videoOf } from "./links";

const TAGS =
  "a abbr b blockquote br button caption code col colgroup dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i iframe img input ins kbd li mark ol p pre q s small span strong sub summary sup table tbody td tfoot th thead time tr u ul video".split(" ");
/** Attributes with an address in them, and the others. */
const ADDRESSES = "data-image-url href poster src".split(" ");
const ATTRIBUTES = "alt checked class colspan controls data-image-caption data-mention-page-id data-mention-page-name height hidden open reversed rowspan start style title type width".split(" ");

/** What a style may set: how a text looks, never where it lies on the window. */
const STYLES =
  /^(?:color|opacity|background(?:-color)?|font(?:-(?:size|weight|style|family|variant|variant-caps))?|line-height|letter-spacing|text-(?:align|transform|indent|shadow|decoration(?:-(?:line|color|style|thickness))?)|white-space|word-break|overflow-wrap|vertical-align|(?:margin|padding)(?:-(?:top|right|bottom|left))?|border(?:-(?:top|right|bottom|left))?(?:-(?:width|style|color))?|border-(?:radius|collapse|spacing)|box-shadow|(?:min-|max-)?(?:width|height)|display|gap|row-gap|column-gap|flex(?:-(?:direction|wrap|flow|grow|shrink|basis))?|align-(?:items|self|content)|justify-(?:content|items|self)|grid-(?:template-columns|column|row)|columns|column-(?:count|width|rule)|break-inside|float|clear|list-style(?:-type)?|table-layout|object-fit|aspect-ratio)$/;
const BAD_VALUE = /url\s*\(|image-set|expression\s*\(|@import|(?:javascript|vbscript|data)\s*:|[\\<>]/i;

export function cleanStyle(css: string): string {
  const out: string[] = [];
  for (const part of css.replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const at = part.indexOf(":");
    const name = part.slice(0, at).trim().toLowerCase();
    const value = part.slice(at + 1).trim();
    if (at > 0 && value && STYLES.test(name) && !BAD_VALUE.test(value)) out.push(`${name}:${value}`);
  }
  return out.join(";");
}

const TITLE: Record<LinkKind, string> = { video: "Plays over the map", picture: "Shows it large", tab: "Opens a new tab" };

/** Links say where they lead: over the map or into a new tab. Used for the texts of location keys too. */
export function markLinks(root: ParentNode) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>("a:not(.vp-tab)")) {
    let href = a.getAttribute("href");
    if (!href) continue;
    if (!/^[a-z][a-z\d+.-]*:/i.test(href)) {
      // Without https in front it would lead to a page of our own site, which has none
      href = /^(?:www\.|(?:[\w-]+\.)+[a-z]{2,}\/)/i.test(href) ? `https://${href}` : "";
      if (href) a.setAttribute("href", href);
      else a.removeAttribute("href");
      if (!href) continue;
    }
    const kind = linkKind(href);
    a.classList.add("to-link", `to-${kind}`);
    if (!a.title) a.title = TITLE[kind];
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
}

/** A picture that can be shown large is a button for that. (One that's in the page itself has no address it could be opened by.) */
export function markPictures(root: ParentNode) {
  for (const img of root.querySelectorAll("img")) {
    if (img.closest("a") || !pictureUrl(img.getAttribute("src"))) continue;
    img.setAttribute("role", "button");
    img.setAttribute("tabindex", "0");
    if (!img.title) img.title = TITLE.picture;
  }
}

/** Whether a page's own colours are made for a dark page: most of them can't be read on white. */
function madeForDark(root: ParentNode): boolean {
  let light = 0;
  let dark = 0;
  for (const el of root.querySelectorAll("[style]")) {
    const m = /(?:^|;)\s*color\s*:\s*#([0-9a-f]{3,8})\b/i.exec(el.getAttribute("style") ?? "");
    if (!m) continue;
    const hex = m[1].length < 6 ? [...m[1].slice(0, 3)].map((c) => c + c).join("") : m[1].slice(0, 6);
    const [r, g, b] = [0, 2, 4].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
    if (0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3) light += 1;
    else dark += 1;
  }
  return light > dark;
}

export interface CleanPage {
  html: string;
  /** Its colours are for a dark page. */
  dark: boolean;
}

/** The website an address is on; undefined if it isn't one ("https://"). */
function hostOf(src: string): string | undefined {
  try {
    return /^https?:/i.test(src) ? new URL(src).hostname : undefined;
  } catch {
    return undefined;
  }
}

let purify: ReturnType<typeof createDOMPurify> | undefined;

/**
 * A page's text, safe to show. `known` says whether a page that it links to
 * is there; the link carries its id. One that only has an address opens in
 * GM Vault's window, and can be opened in a new tab beside it.
 */
export function cleanPage(html: string, known: (id: string, name: string) => { id: string; url?: string } | undefined): CleanPage {
  // One of its own: the hook that sheets need would be for this one too
  purify ??= createDOMPurify(window);
  const root = purify.sanitize(html, {
    ALLOWED_TAGS: TAGS,
    ALLOWED_ATTR: [...ADDRESSES, ...ATTRIBUTES],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:https?|mailto|tel):/i,
    // Without this the others would have to look like addresses too
    ADD_URI_SAFE_ATTR: ATTRIBUTES,
    RETURN_DOM_FRAGMENT: true,
  });
  if (!root) return { html: "", dark: false };
  const doc = root.ownerDocument;

  for (const el of root.querySelectorAll("[class]")) {
    // Its own classes only: one of ours could lay it over the window
    const own = [...el.classList].filter((c) => c.startsWith("notion-"));
    if (own.length) el.className = own.join(" ");
    else el.removeAttribute("class");
  }
  for (const el of root.querySelectorAll("[style]")) {
    const style = cleanStyle(el.getAttribute("style") ?? "");
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }
  for (const frame of root.querySelectorAll("iframe")) {
    const src = frame.getAttribute("src") ?? "";
    const video = videoOf(src);
    const vimeo = /^https:\/\/player\.vimeo\.com\/video\/\d+/.exec(src)?.[0];
    if (video || vimeo) {
      const box = doc.createElement("div");
      box.className = "vp-video";
      const player = doc.createElement("iframe");
      player.src = video ? playerUrl(video, false) : vimeo!;
      player.title = frame.title || "Video";
      player.setAttribute("allow", "encrypted-media; picture-in-picture; fullscreen");
      player.setAttribute("allowfullscreen", "");
      player.setAttribute("loading", "lazy");
      player.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      box.append(player);
      frame.replaceWith(box);
    } else if (hostOf(src)) {
      // Any other website as a link to it
      const a = doc.createElement("a");
      a.href = src;
      a.textContent = frame.title || hostOf(src)!;
      frame.replaceWith(a);
    } else frame.remove();
  }
  for (const video of root.querySelectorAll("video")) {
    video.setAttribute("controls", "");
    video.setAttribute("preload", "metadata");
  }
  for (const input of root.querySelectorAll("input")) {
    if (input.getAttribute("type") === "checkbox") input.setAttribute("disabled", "");
    else input.remove();
  }
  for (const button of root.querySelectorAll("button")) {
    const url = button.dataset.imageUrl;
    if (button.classList.contains("notion-image-share-button") && url && /^https:/i.test(url)) {
      button.type = "button";
      button.textContent = "Show to players";
    } else button.replaceWith(...button.childNodes);
  }
  for (const img of root.querySelectorAll("img")) {
    if (!img.getAttribute("src")) {
      img.remove();
      continue;
    }
    img.setAttribute("loading", "lazy");
  }
  markPictures(root);
  for (const el of root.querySelectorAll<HTMLElement>("[data-mention-page-id], [data-mention-page-name]")) {
    const to = known(el.dataset.mentionPageId ?? "", el.dataset.mentionPageName || (el.textContent ?? ""));
    const id = to?.id;
    el.removeAttribute("data-mention-page-name");
    el.removeAttribute("data-mention-page-id");
    el.className = id ? "vp-page-link" : "vp-gone";
    if (id) {
      el.dataset.page = id;
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      if (to?.url && linkKind(to.url) === "tab") {
        const tab = doc.createElement("a");
        tab.className = "vp-tab";
        tab.href = to.url;
        tab.title = "Opens the page in a new tab: for when GM Vault's window stays empty";
        tab.target = "_blank";
        tab.rel = "noopener noreferrer";
        tab.textContent = "↗";
        el.after(tab);
      }
    } else el.title = "This page isn't among those you've loaded";
  }
  markLinks(root);
  const box = doc.createElement("div");
  box.append(root);
  return { html: box.innerHTML, dark: madeForDark(box) };
}
