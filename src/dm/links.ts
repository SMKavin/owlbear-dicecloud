/**
 * What a web address leads to, and so how it's opened: a video or a
 * playlist of YouTube in our small player, a picture large over the map,
 * and anything else in a new tab.
 */

export interface Video {
  /** The video… */
  id?: string;
  /** …or a whole playlist. */
  list?: string;
  /** Seconds into it. */
  start: number;
}

function parse(url: string): URL | undefined {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u : undefined;
  } catch {
    return undefined;
  }
}

/** An address of the web, wherever it came from. Nothing for one that would run something. */
export function webUrl(x: unknown): string | undefined {
  return typeof x === "string" && parse(x) ? x.trim() : undefined;
}

/** "90", "90s", "1m30s", "1h2m3s" as seconds. */
function seconds(t: string | null): number {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec((t ?? "").trim());
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
}

const YOUTUBE = /^(?:(?:www|m|music)\.)?youtube(?:-nocookie)?\.com$/;
const ID = /^[\w-]{11}$/;
const LIST = /^[\w-]{10,80}$/;

export function videoOf(url: string): Video | undefined {
  const u = parse(url);
  if (!u) return undefined;
  const host = u.hostname.toLowerCase();
  const path = u.pathname.split("/").filter(Boolean);
  let id: string | undefined;
  if (host === "youtu.be") id = path[0];
  else if (YOUTUBE.test(host)) id = path[0] === "watch" ? (u.searchParams.get("v") ?? undefined) : ["embed", "shorts", "live", "v"].includes(path[0]) ? path[1] : undefined;
  else return undefined;
  const list = u.searchParams.get("list") ?? "";
  const video: Video = { start: seconds(u.searchParams.get("t") ?? u.searchParams.get("start") ?? (/^#t=(.+)$/.exec(u.hash)?.[1] ?? null)) };
  if (id && ID.test(id)) video.id = id;
  // A list that YouTube makes up for whoever is looking ("RD…") isn't one that can be played here
  if (LIST.test(list) && !(video.id && /^(?:RD|UL)/.test(list))) video.list = list;
  return video.id || video.list ? video : undefined;
}

/** YouTube's player for it. In a page it waits to be started; as music it starts by itself, and again when it's over. */
export function playerUrl(v: Video, music: boolean): string {
  const u = new URL(`https://www.youtube.com/embed/${v.id ?? "videoseries"}`);
  const set = (k: string, x: string) => u.searchParams.set(k, x);
  if (v.start) set("start", String(v.start));
  if (v.list) set("list", v.list);
  if (music) {
    set("autoplay", "1");
    set("loop", "1");
    // One video only goes round as a playlist of itself
    if (!v.list) set("playlist", v.id!);
  }
  set("rel", "0");
  return u.toString();
}

const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp)$/i;

/** (Only one with https: a browser doesn't show others in a page of ours.) */
export function isPicture(url: string): boolean {
  const u = parse(url);
  return u?.protocol === "https:" && (PICTURE.test(u.pathname) || u.hostname === "images.unsplash.com");
}

/** An address as one that a picture may be shown from, wherever it came from. */
export function pictureUrl(x: unknown): string | undefined {
  const u = typeof x === "string" && x.length <= 2000 ? parse(x) : undefined;
  return u?.protocol === "https:" ? u.href : undefined;
}

export type LinkKind = "video" | "picture" | "tab";

export function linkKind(url: string): LinkKind {
  return videoOf(url) ? "video" : isPicture(url) ? "picture" : "tab";
}
