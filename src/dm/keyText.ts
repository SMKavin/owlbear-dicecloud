/**
 * The text of a location key, taken apart for the Places page and put back
 * together: a title ("# The Yard"), then parts with a name in front
 * ("**Creatures:** 2x Bandit"). That's how Map Location Keys' own template
 * looks. Texts that look different work too: what isn't understood stays
 * as it is, and what isn't changed is written back to the letter.
 */

/** What a part is about. "other" has a name we don't know, "plain" has none. */
export type PartKind = "read" | "creatures" | "features" | "treasure" | "notes" | "play" | "page" | "other" | "plain";

export interface KeyPart {
  kind: PartKind;
  /** Its name as the DM wrote it ("Description"). */
  label: string;
  /** What it says, without the name. */
  text: string;
  /** The same as it stands in the key: name, stars, line ends and all. */
  raw: string;
}

export interface KeyText {
  title: string;
  /** The title's line as it stands in the key. */
  titleRaw: string;
  parts: KeyPart[];
}

/** The parts of a new key, in the order they're written, with the names Map Location Keys' template gives them. */
export const PART_LABELS: [Exclude<PartKind, "other" | "plain">, string][] = [
  ["read", "Description"],
  ["features", "Features"],
  ["creatures", "Creatures"],
  ["treasure", "Treasure"],
  ["notes", "Notes"],
  ["play", "Play"],
  ["page", "Page"],
];

const KNOWN: Record<string, PartKind> = {
  description: "read",
  "read aloud": "read",
  "read this": "read",
  "read out": "read",
  "boxed text": "read",
  features: "features",
  feature: "features",
  creatures: "creatures",
  creature: "creatures",
  monsters: "creatures",
  monster: "creatures",
  enemies: "creatures",
  treasure: "treasure",
  treasures: "treasure",
  loot: "treasure",
  notes: "notes",
  note: "notes",
  "dm notes": "notes",
  "gm notes": "notes",
  secret: "notes",
  secrets: "notes",
  play: "play",
  music: "play",
  page: "page",
  pages: "page",
};

export function kindOf(label: string): PartKind {
  return (
    KNOWN[
      label
        .toLowerCase()
        .replace(/[-_\s]+/g, " ")
        .trim()
    ] ?? "other"
  );
}

/** The words of a heading: "## The Yard ##" is "The Yard". Undefined for any other line. */
function headingOf(line: string): string | undefined {
  const words = /^[ \t]{0,3}#{1,6}[ \t]+(.*)/.exec(line)?.[1].trimEnd();
  if (words === undefined) return undefined;
  let end = words.length;
  while (end > 0 && words[end - 1] === "#") end--;
  return end === 0 || /[ \t]/.test(words[end - 1]) ? words.slice(0, end).trim() : words;
}
/** "**Label:** text", "**Label**: text" and the same with underscores, at the start of a line. */
const BOLD = /^[ \t]{0,3}(\*\*|__)[ \t]*([^*_:\n]{1,60}?)[ \t]*(?::[ \t]*\1|\1[ \t]*:)[ \t]*/;
/** "Creatures: text": only for names we know, or every sentence with a colon would be one. */
const PLAIN = /^[ \t]{0,3}([A-Za-z][A-Za-z \t-]{0,20}?)[ \t]*:(?=\s|$)[ \t]*/;
/** A name we know further on in a line, as in a text whose line breaks got lost. */
const INLINE = /(?<=\s)(\*\*|__)[ \t]*([^*_:\n]{1,60}?)[ \t]*(?::[ \t]*\1|\1[ \t]*:)[ \t]*/g;

interface Piece {
  /** None: goes on with the part before it. */
  start?: { label: string; kind: PartKind; heading: boolean };
  text: string;
  raw: string;
}

/** Cut a line where parts begin in it. */
function piecesOf(line: string): Piece[] {
  const cuts: { at: number; end: number; label: string; heading: boolean }[] = [];
  const heading = headingOf(line);
  const bold = heading !== undefined ? null : BOLD.exec(line);
  const plain = heading !== undefined || bold ? null : PLAIN.exec(line);
  if (heading !== undefined && !/\*\*|__/.test(line)) return [{ start: { label: heading.replace(/:$/, ""), kind: kindOf(heading.replace(/:$/, "")), heading: true }, text: "", raw: line }];
  if (bold) cuts.push({ at: 0, end: bold[0].length, label: bold[2], heading: false });
  else if (plain && kindOf(plain[1]) !== "other") cuts.push({ at: 0, end: plain[0].length, label: plain[1], heading: false });
  for (const m of line.matchAll(INLINE)) if (m.index >= (cuts[0]?.end ?? 0) && kindOf(m[2]) !== "other") cuts.push({ at: m.index, end: m.index + m[0].length, label: m[2], heading: false });
  if (!cuts.length) return [{ text: line, raw: line }];
  const out: Piece[] = [];
  if (cuts[0].at > 0) out.push({ text: line.slice(0, cuts[0].at), raw: line.slice(0, cuts[0].at) });
  cuts.forEach((c, i) => {
    const to = cuts[i + 1]?.at ?? line.length;
    out.push({ start: { label: c.label.trim(), kind: kindOf(c.label), heading: false }, text: line.slice(c.end, to), raw: line.slice(c.at, to) });
  });
  return out;
}

/** Whether a text is only links ("[battle](https://…)."): one more of them after "Play:" is music too. */
function onlyLinks(text: string): boolean {
  const rest = text.replace(/\[[^\]\n]*\]\([^)\n]*\)|<?https?:\/\/[^\s>]+>?/g, "");
  return rest !== text && !/[\p{L}\p{N}]/u.test(rest);
}

export function readKeyText(text: string): KeyText {
  const out: KeyText = { title: "", titleRaw: "", parts: [] };
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let i = 0;
  // The title: the first line that isn't empty, if it's a heading and not already a part's name
  while (i < lines.length && !lines[i].trim()) i++;
  const first = lines[i] ?? "";
  const pieces: Piece[] = [];
  if (/^[ \t]{0,3}#{1,6}[ \t]/.test(first)) {
    const [head, ...rest] = piecesOf(first);
    const title = (headingOf(head.raw) ?? head.raw.replace(/^[ \t#]+/, "")).trim();
    if (kindOf(title.replace(/:$/, "")) === "other") {
      out.title = plainWords(title);
      out.titleRaw = lines.slice(0, i).join("") + head.raw;
      pieces.push(...rest);
      i++;
    } else i = 0;
  } else i = 0;
  for (; i < lines.length; i++) pieces.push(...piecesOf(lines[i]));

  let current: (KeyPart & { heading?: boolean }) | undefined;
  for (const p of pieces) {
    const s = p.start;
    // In a text made of headings, a line that starts bold is only a line that starts bold
    const inside = s && s.kind === "other" && !s.heading && current?.heading && current.kind !== "read";
    const moreMusic = s && s.kind === "other" && current?.kind === "play" && onlyLinks(p.text);
    if (s && !inside && !moreMusic) {
      current = { kind: s.kind, label: s.label, text: p.text, raw: p.raw, heading: s.heading };
      out.parts.push(current);
    } else if (current) {
      current.text += s ? p.raw : p.text;
      current.raw += p.raw;
    } else if (p.raw.trim() || out.parts.length) {
      current = { kind: "plain", label: "", text: p.text, raw: p.raw };
      out.parts.push(current);
    } else out.titleRaw += p.raw;
  }
  out.parts = out.parts.map(({ kind, label, text: t, raw }) => ({ kind, label, text: t.replace(/^\s*\n/, "").trimEnd().replace(/^[ \t]+(?=\S)/, ""), raw }));
  return out;
}

/** Text without Markdown's signs: for titles, names and the words behind a creature. */
export function plainWords(text: string): string {
  return text
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|[\s(])[*_](\S(?:[^*_\n]*\S)?)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/** A part in the form where it's changed; `was` is the part it was read from. */
export interface PartDraft {
  kind: PartKind;
  label: string;
  text: string;
  was?: KeyPart;
}

export interface KeyDraft {
  title: string;
  parts: PartDraft[];
}

/** Where a part stands in a key that's written from the start; what has no place of its own goes with the features. */
export function rankOf(kind: PartKind): number {
  if (kind === "plain") return -1;
  const i = PART_LABELS.findIndex(([k]) => k === kind);
  return i < 0 ? 1 : i;
}

/** What the key has, and an empty part for each usual one it hasn't. */
export function draftOf(text: string): KeyDraft {
  const read = readKeyText(text);
  const missing = PART_LABELS.filter(([kind]) => !read.parts.some((p) => p.kind === kind));
  return {
    title: read.title,
    parts: [...read.parts.map((p) => ({ kind: p.kind, label: p.label, text: p.text, was: p })), ...missing.map(([kind, label]) => ({ kind, label, text: "" }))],
  };
}

/** The key's text from the form. Whatever wasn't touched stays to the letter, and where it was. */
export function textOf(draft: KeyDraft, before = ""): string {
  const old = readKeyText(before);
  const parts = draft.parts.filter((p) => p.was);
  for (const p of draft.parts) {
    if (p.was || !p.text.trim()) continue;
    const i = parts.findIndex((x) => rankOf(x.kind) > rankOf(p.kind));
    parts.splice(i < 0 ? parts.length : i, 0, p);
  }
  let out = draft.title.trim() === old.title ? old.titleRaw : draft.title.trim() ? `# ${draft.title.trim()}\n` : "";
  // The place in the old text of what was written last, if it's as it was
  let last = draft.title.trim() === old.title ? -1 : undefined;
  for (const p of parts) {
    const text = p.text.trim();
    const same = !!p.was && text === p.was.text.trim();
    if (!same && !text) continue;
    const at = same ? old.parts.findIndex((o) => o.raw === p.was!.raw) : undefined;
    // What's new or changed begins a line of its own
    const goesOn = at !== undefined && last !== undefined && at === last + 1;
    if (out && !goesOn && !out.endsWith("\n")) out += "\n";
    if (same) out += p.was!.raw;
    else if (!p.label) out += `${text}\n`;
    else if (p.was && headingOf(p.was.raw.split("\n")[0]) !== undefined) out += `${p.was.raw.split("\n")[0]}\n${text}\n`;
    else out += `**${p.label}:**${/^(?:[-*+>#|]|\d+[.)])\s/.test(text) ? "\n" : " "}${text}\n`;
    last = at;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Numbers and names
// ---------------------------------------------------------------------------

/** "7b", "A4", "1.10", with or without a name behind it ("1. Guard room"). */
const NUMBER = /^\s*([A-Za-z]{0,3}\d+(?:[.-]\d+)*[a-z]?(?![\p{L}\p{N}])|[A-Za-z](?=\s*(?:[.):]|$)))\s*(?:[.):–—-]+\s*|\s+|$)(.*)$/su;

export interface PlaceLabel {
  /** What stands on the map, short enough for a button: "7b", or the whole name of a key without a number. */
  number: string;
  /** "The Wheelhouse", from the first line of its text or from the map. */
  title: string;
}

export function placeLabel(key: { name: string; description: string }): PlaceLabel {
  const title = readKeyText(key.description).title;
  const m = NUMBER.exec(key.name);
  if (!m) return { number: key.name, title: title.toLowerCase() === key.name.toLowerCase() ? "" : title };
  return { number: m[1], title: title || m[2].trim() };
}

/** "10. Guard Room": what a place is called where there's no room for more, and what an encounter made there is called. */
export function placeName(key: { name: string; description: string }): string {
  const { number, title } = placeLabel(key);
  if (!title) return key.name;
  if (number === key.name && !NUMBER.test(key.name)) return `${number}: ${title}`;
  return key.name.trim().endsWith(title) ? key.name.trim() : `${number}. ${title}`;
}

/** The number that would come next on a map: one more than the highest. */
export function nextNumber(names: readonly string[]): string {
  let max = 0;
  let prefix = "";
  for (const n of names) {
    const m = /^\s*([A-Za-z]{0,3})(\d+)/.exec(n);
    if (!m || Number(m[2]) <= max || Number(m[2]) > 9998) continue;
    max = Number(m[2]);
    prefix = m[1];
  }
  return `${prefix}${max + 1}`;
}

// ---------------------------------------------------------------------------
// Music and pages in a key
// ---------------------------------------------------------------------------

export interface TextLink {
  /** What it's for: "In a fight". */
  group: string;
  name: string;
  url: string;
}

/** An address as a browser takes it: YouTube's also without the https in front. Undefined for one that isn't finished ("https://…"). */
function addressOf(text: string): string | undefined {
  const url = /^https?:/i.test(text) ? text : `https://${text}`;
  try {
    return new URL(url).hostname.includes(".") ? url : undefined;
  } catch {
    return undefined;
  }
}

/** The links of a "Play:" part: "[forest](…). **In a fight:** [battle](…)". Addresses without a name in brackets count too. */
export function linksIn(text: string): TextLink[] {
  const out: TextLink[] = [];
  let group = "";
  // The words since the last link: the name of an address that has none of its own
  let words = "";
  const token = /(\*\*|__)[ \t]*([^*_:\n]{1,60}?)[ \t]*(?::[ \t]*\1|\1[ \t]*:)|\[([^\]\n]*)\]\(\s*<?((?:https?:\/\/|(?:www\.|m\.|music\.)?youtu\.?be)[^\s)>]+)>?[^)\n]*\)|<?((?:https?:\/\/|\b(?:www\.|m\.|music\.)?youtu(?:\.be|be\.com)\/)[^\s<>]+)>?/gi;
  let from = 0;
  for (const m of text.matchAll(token)) {
    words += text.slice(from, m.index);
    from = m.index + m[0].length;
    if (m[2] !== undefined) {
      group = m[2].trim();
      words = "";
      continue;
    }
    const url = addressOf((m[4] ?? m[5]).replace(/[.,;:!?)]+$/, ""));
    const near = plainWords(words).replace(/^[\s.,;:–—-]+|[\s.,;:–—-]+$/g, "");
    if (url) out.push({ group, name: plainWords(m[3] ?? "") || (near.length <= 40 ? near : ""), url });
    words = "";
  }
  return out;
}

/** The pages a "Page:" part names: the whole of it, or several, each on a line of its own or with a ";" between them. */
export function pagesIn(text: string): string[] {
  return text
    .split(/\n|;/)
    .map((s) => plainWords(s.replace(/^\s*[-*+]\s+/, "").replace(/\[\[([^\]]+)\]\]/g, "$1")))
    .filter(Boolean);
}
