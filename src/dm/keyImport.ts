/**
 * A scene's location keys as one text: the format of Map Location Keys' own
 * import, a YAML list with an entry for each key. Reads it, says in plain
 * words which line is wrong, and compares it with the keys on the map. The
 * YAML reader is only loaded when somebody pastes something.
 */
import type { Vector2 } from "@owlbear-rodeo/sdk";
import type { LocationKey } from "../obr/locationKeys";
import { placeLabel } from "./keyText";

export interface ImportKey {
  /** The number on the map. */
  name: string;
  description: string;
  playerInfo: string;
  /** Whether players may read their part; not every text says. */
  shared?: boolean;
  /** Where it goes, if the text says (an export does). */
  position?: Vector2;
  /** Whether players see the number, if the text says. */
  visible?: boolean;
  /** The line it begins on. */
  line: number;
}

export interface Problem {
  /** Counted from 1. */
  line?: number;
  /** What stands there. */
  excerpt?: string;
  text: string;
}

export interface KeyImport {
  keys: ImportKey[];
  /** Nothing can come in, or not this key. */
  errors: Problem[];
  /** Worth knowing, but it comes in. */
  warnings: Problem[];
}

export const EXAMPLE = `- name: "1"
  description: |
    # The Yard
    **Description:** A cart blocks the gate. Upstairs, a light moves.
    **Creatures:** 2x Bandit, one asleep under the cart
    **Treasure:** 7 sp each
    **Notes:** They'd rather talk than fight.
  playerInfo: |
    A silent mill with a cart across its gate.
- name: "2"
  description: |
    # The Grinding Floor
    **Description:** Two millstones, taller than a man.
`;

type Yaml = typeof import("js-yaml");

/** A node of the text with the place where it begins. A mapping's kids are a name, its value, the next name… */
interface Spot {
  at: number;
  kids: Spot[];
}

function spotsOf(yaml: Yaml, text: string): Spot[] {
  const { EVENT_ID } = yaml;
  const docs: Spot[] = [];
  const stack: Spot[] = [];
  for (const e of yaml.parseEvents(text, {})) {
    if (e.type === EVENT_ID.POP) {
      stack.pop();
      continue;
    }
    const at = "start" in e ? e.start : e.type === EVENT_ID.SCALAR ? e.valueStart : e.type === EVENT_ID.ALIAS ? e.anchorStart : -1;
    const spot: Spot = { at, kids: [] };
    (stack[stack.length - 1]?.kids ?? docs).push(spot);
    if (e.type !== EVENT_ID.SCALAR && e.type !== EVENT_ID.ALIAS) stack.push(spot);
  }
  return docs.map((d) => d.kids[0] ?? { at: 0, kids: [] });
}

const isMap = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const FIRST = /^\s*-\s+["']?name["']?\s*:/i;

/**
 * What a copied text brings along: the marks around a code block, tabs and
 * odd spaces in front of a line, words before the first key. The lines
 * themselves stay where they are, so a problem's line is the one the DM sees.
 */
function tidyUp(source: string): string {
  let lines = source
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/^[\t\u00a0\u2000-\u200b\u202f\u3000 ]+/, (space) => space.replace(/\t/g, "  ").replace(/[^ ]/g, " ")));
  const fences = lines.flatMap((l, i) => (/^\s*(?:```|~~~)/.test(l) ? [i] : []));
  if (fences.length) {
    // Only what's in the blocks that have keys in them (the last one may not be closed)
    const inKeys = new Set<number>();
    for (let f = 0; f < fences.length; f += 2) {
      const to = fences[f + 1] ?? lines.length;
      const block = lines.slice(fences[f] + 1, to);
      if (block.some((l) => FIRST.test(l) || /^\s*["']?name["']?\s*:/i.test(l))) block.forEach((_, i) => inKeys.add(fences[f] + 1 + i));
    }
    lines = lines.map((l, i) => ((inKeys.size ? !inKeys.has(i) : fences.includes(i)) ? "" : l));
  }
  return lines.join("\n");
}

const NAMES: Record<string, keyof ImportKey> = { name: "name", description: "description", playerinfo: "playerInfo", isplayervisible: "shared", position: "position", visible: "visible" };
/** Written by an export of Map Location Keys, and not needed: a new key looks like the others on the map. */
const PASSED_OVER = new Set(["id", "isplayereditable", "style", "textsize"]);

function yes(x: unknown): boolean | undefined {
  const s = String(x).trim().toLowerCase();
  return s === "true" || s === "yes" || s === "on" ? true : s === "false" || s === "no" || s === "off" ? false : undefined;
}

/** What's wrong with a text that can't be read at all, in plain words. */
function explain(text: string, reason: string, at: number | undefined): Problem {
  const lines = text.split("\n");
  if (at === undefined) return { text: `This text can't be read (${reason}).` };
  let n = Math.min(at, lines.length - 1);
  while (n > 0 && !lines[n].trim()) n--;
  const indent = (l: string) => /^ */.exec(l)![0].length;
  const problem = (line: number, words: string): Problem => ({ line: line + 1, excerpt: lines[line].trim().slice(0, 70), text: words });
  if (/duplicated mapping key/.test(reason)) return problem(n, `This place has the same line twice. Does another one begin here? Every place begins with a dash: - name: "7"`);
  // A quotation mark that's opened and not closed, here or on the lines above
  for (let i = n; i >= 0 && i > n - 4; i--) {
    const value = /^\s*(?:-\s+)?\w+\s*:\s*(["'])(.*)$/.exec(lines[i]);
    if (value && !new RegExp(`${value[1]}\\s*(?:#.*)?$`).test(value[2])) return problem(i, `The quotation mark (${value[1]}) that opens on this line isn't closed.`);
  }
  // A line of a text that doesn't stand as far in as the ones above it
  for (let i = n - 1; i >= 0; i--) {
    const block = /^( *)(?:- +)?\w+ *: *[|>][-+\d]* *$/.exec(lines[i]);
    if (!block) {
      if (FIRST.test(lines[i])) break;
      continue;
    }
    const first = lines.slice(i + 1).find((l) => l.trim());
    if (first && indent(lines[n]) < indent(first)) return problem(n, `This line has fewer spaces in front than the text it belongs to. Every line of a text begins as far in as its first line.`);
    break;
  }
  const value = /^\s*(?:-\s+)?(\w+)\s*:\s+(\S.*)$/.exec(lines[n]);
  if (value && (/:\s/.test(value[2]) || /^[*&!%@`#[{]/.test(value[2]))) return problem(n, `A text with signs like : or ** goes on the lines below. Write ${value[1]}: | and begin the text on the next line, a little further in.`);
  return problem(n, `This line doesn't fit in here. Is there a dash in front of each place (- name: "7"), and does everything else of it stand two spaces further in?`);
}

const unquote = (s: string) => s.trim().replace(/^[“”„"'‘’]+|[“”"'‘’]+$/g, "").trim();

export async function readKeys(source: string): Promise<KeyImport> {
  const out: KeyImport = { keys: [], errors: [], warnings: [] };
  if (!source.trim()) return out;
  const yaml: Yaml = await import("js-yaml");
  let text = tidyUp(source);
  const read = () => {
    // Everything as text: 1.10 stays 1.10, and 07 stays 07
    const docs = yaml.loadAll(text, { schema: yaml.FAILSAFE_SCHEMA });
    return { docs, spots: spotsOf(yaml, text) };
  };
  let docs: unknown[];
  let spots: Spot[];
  try {
    try {
      ({ docs, spots } = read());
      if (!docs.some((d) => d && typeof d === "object")) throw new Error("no list");
    } catch (err) {
      // Words before the first key, as in an answer that was copied whole
      const lines = text.split("\n");
      const first = lines.findIndex((l) => FIRST.test(l));
      if (first <= 0 || !lines.slice(0, first).some((l) => l.trim() && !/^\s*(?:#|---)/.test(l))) throw err;
      text = lines.map((l, i) => (i < first ? "" : l)).join("\n");
      ({ docs, spots } = read());
      out.warnings.push({ line: 1, text: "What stands before the first place is left out." });
    }
  } catch (err) {
    const e = err as { reason?: string; mark?: { line: number }; message?: string };
    if (e.message === "no list") out.errors.push({ text: `There's no place in this text. The first one begins like this: - name: "1"` });
    else out.errors.push(explain(text, e.reason ?? e.message ?? "", e.mark?.line));
    return out;
  }

  const lineAt = (at: number) => (at < 0 ? undefined : text.slice(0, at).split("\n").length);
  const lineOf = (line: number) => text.split("\n")[line - 1] ?? "";
  const entry = (raw: unknown, spot: Spot | undefined) => {
    const line = lineAt(spot?.at ?? -1) ?? 1;
    const excerpt = lineOf(line).trim().slice(0, 70);
    if (!isMap(raw)) return void out.errors.push({ line, excerpt, text: `This isn't a place: it has no name. A place begins like this: - name: "7"` });
    const key: ImportKey = { name: "", description: "", playerInfo: "", line };
    Object.entries(raw).forEach(([field, value], i) => {
      const fieldLine = lineAt(spot?.kids[i * 2]?.at ?? -1) ?? line;
      const known = NAMES[field.toLowerCase().replace(/[\s_-]/g, "")];
      if (known === "name") key.name = isMap(value) || Array.isArray(value) ? "" : unquote(String(value ?? "")).replace(/\s+/g, " ");
      else if (known === "description" || known === "playerInfo") {
        if (value && typeof value === "object") out.warnings.push({ line: fieldLine, text: `“${field}” isn't a text here, so it's left out. Write ${field}: | and begin the text on the next line, a little further in.` });
        else {
          const text = String(value ?? "").trimEnd();
          // Written for "nothing" on the line itself, and not a text of that one word
          key[known] = /^(?:~|null)$/i.test(text) && !/[|>]/.test(lineOf(fieldLine).split(":").slice(1).join(":")) ? "" : text;
        }
      } else if (known === "shared" || known === "visible") key[known] = yes(value);
      else if (known === "position") {
        const [x, y] = isMap(value) ? [value.x, value.y].map((v) => parseFloat(String(v))) : [NaN, NaN];
        if (Number.isFinite(x) && Number.isFinite(y)) key.position = { x, y };
      } else if (!PASSED_OVER.has(field.toLowerCase().replace(/[\s_-]/g, ""))) out.warnings.push({ line: fieldLine, text: `“${field.slice(0, 40)}” is left out: a place has name, description, playerInfo and isPlayerVisible.` });
    });
    if (!key.name) return void out.errors.push({ line, excerpt, text: `This place has no name, so it's left out. It needs its number: - name: "7"` });
    out.keys.push(key);
  };
  docs.forEach((doc, d) => {
    const spot = spots[d];
    if (Array.isArray(doc)) doc.forEach((x, i) => entry(x, spot?.kids[i]));
    else if (isMap(doc)) {
      // One key without a dash, or a list with a name of its own ("keys:")
      const list = Object.keys(doc).some((k) => NAMES[k.toLowerCase()] === "name") ? -1 : Object.values(doc).findIndex((v) => Array.isArray(v) && v.some(isMap));
      if (list < 0) entry(doc, spot);
      else (Object.values(doc)[list] as unknown[]).forEach((x, i) => entry(x, spot?.kids[list * 2 + 1]?.kids[i]));
    }
  });
  for (const k of out.keys) if (!k.description.trim()) out.warnings.push({ line: k.line, text: `${k.name} has no text.` });
  const seen = new Map<string, ImportKey>();
  for (const k of out.keys) {
    const before = seen.get(sameName(k.name));
    if (before) out.warnings.push({ line: k.line, text: `${k.name} is there twice (it's on line ${before.line} too). Both come in.` });
    else seen.set(sameName(k.name), k);
  }
  out.warnings.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return out;
}

// ---------------------------------------------------------------------------
// Against what's on the map
// ---------------------------------------------------------------------------

export interface Planned {
  key: ImportKey;
  /** The key on the map with this number. */
  on?: LocationKey;
  state: "new" | "changed" | "same";
  /** What's called this on the map is another place: the text is for another scene, or the DM gave the place a new name. */
  instead?: string;
}

const sameName = (name: string) => name.trim().toLowerCase().replace(/[.):]+$/, "");
const plainTitle = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** What a key on the map says afterwards. Only what the text has to say is changed: a part that's missing in it stays, and so does sharing. */
export function merged(key: ImportKey, on: LocationKey): { description: string; playerInfo: string; shared: boolean } {
  return {
    description: key.description.trim() ? key.description : on.description,
    playerInfo: key.playerInfo.trim() ? key.playerInfo : on.playerInfo,
    shared: on.playerVisible || key.shared === true,
  };
}

/**
 * Which keys are new and which are on the map already, by their number. Two
 * with the same number are paired in the order they come. Those on the map
 * that the text doesn't have aren't touched.
 */
export function planImport(keys: readonly ImportKey[], there: readonly LocationKey[]): Planned[] {
  const free = [...there];
  const take = (test: (k: LocationKey) => boolean) => {
    const i = free.findIndex(test);
    return i < 0 ? undefined : free.splice(i, 1)[0];
  };
  const number = (k: { name: string }) => sameName(placeLabel({ name: k.name, description: "" }).number);
  // The same name first, then the same number under another name ("7" and "7. The Wheelhouse")
  const exact = keys.map((key) => take((k) => sameName(k.name) === sameName(key.name)));
  return keys.map((key, i) => {
    const on = exact[i] ?? take((k) => number(k) === number(key));
    if (!on) return { key, state: "new" };
    const next = merged(key, on);
    const same = next.description.trim() === on.description.trim() && next.playerInfo.trim() === on.playerInfo.trim() && next.shared === on.playerVisible;
    const [was, will] = [on, key].map((k) => placeLabel(k).title);
    const instead = !same && was && will && plainTitle(was) !== plainTitle(will) ? { instead: was } : {};
    return { key, on, state: same ? "same" : "changed", ...instead };
  });
}
