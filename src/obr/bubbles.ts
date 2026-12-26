/**
 * Hit points and armor class on tokens, in the format of Stat Bubbles for
 * D&D (Seamus Finlayson), so that extension draws them on the map. This
 * extension reads and writes the same fields for every token: characters'
 * sheets keep their token's HP there, and monsters keep theirs there too,
 * with Stat Bubbles' "hide" flag so players don't see monster numbers.
 */
import { BUBBLES_KEY, pluginId } from "./ids";

/** On a token whose AC on the map has the fight's effects in it (Haste's +2): `from` without them, `shown` with. */
const AC_KEY = pluginId("ac");

export interface ShownAc {
  from: number;
  shown: number;
}

export function readShownAc(metadata: Record<string, unknown> | undefined): ShownAc | undefined {
  const a = metadata?.[AC_KEY] as ShownAc | undefined;
  return a && typeof a === "object" && typeof a.from === "number" && typeof a.shown === "number" ? a : undefined;
}

export interface BubbleStats {
  hp?: number;
  maxHp?: number;
  tempHp?: number;
  /** Without what the fight adds: the map may show it with that (see ShownAc). */
  ac?: number;
  /** Stat Bubbles hides the numbers from players. */
  hide?: boolean;
}

function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function readBubbleStats(metadata: Record<string, unknown> | undefined): BubbleStats {
  const b = metadata?.[BUBBLES_KEY] as Record<string, unknown> | undefined;
  if (!b || typeof b !== "object") return {};
  const out: BubbleStats = {};
  const hp = num(b["health"]);
  const maxHp = num(b["max health"]);
  const tempHp = num(b["temporary health"]);
  const onMap = num(b["armor class"]);
  const adjusted = readShownAc(metadata);
  const ac = adjusted && onMap === adjusted.shown ? adjusted.from : onMap;
  if (hp !== undefined) out.hp = hp;
  if (maxHp !== undefined) out.maxHp = maxHp;
  if (tempHp !== undefined) out.tempHp = tempHp;
  if (ac !== undefined) out.ac = ac;
  if (b["hide"] === true) out.hide = true;
  return out;
}

/** Change some of the fields on a token's metadata (an Owlbear draft), keeping the others. */
export function writeBubbleStats(metadata: Record<string, unknown>, patch: BubbleStats) {
  const existing = metadata[BUBBLES_KEY];
  const b: Record<string, unknown> = existing && typeof existing === "object" ? { ...(existing as Record<string, unknown>) } : {};
  if (patch.hp !== undefined) b["health"] = Math.round(patch.hp);
  if (patch.maxHp !== undefined) b["max health"] = Math.round(patch.maxHp);
  if (patch.tempHp !== undefined) b["temporary health"] = Math.round(patch.tempHp);
  if (patch.ac !== undefined) {
    const from = Math.round(patch.ac);
    const a = readShownAc(metadata);
    // What the fight adds stays on top
    const shown = a ? from + a.shown - a.from : from;
    if (a) metadata[AC_KEY] = { from, shown };
    b["armor class"] = shown;
  }
  if (patch.hide !== undefined) b["hide"] = patch.hide;
  metadata[BUBBLES_KEY] = b;
}

/** Show this AC on the map in place of the token's own (undefined: its own again). On an Owlbear draft. */
export function showAc(metadata: Record<string, unknown>, shown: number | undefined) {
  const from = readBubbleStats(metadata).ac;
  const b = metadata[BUBBLES_KEY];
  if (from === undefined || !b || typeof b !== "object") {
    delete metadata[AC_KEY];
    return;
  }
  if (shown === undefined || shown === from) delete metadata[AC_KEY];
  else metadata[AC_KEY] = { from, shown };
  metadata[BUBBLES_KEY] = { ...(b as Record<string, unknown>), "armor class": shown ?? from };
}

const HP_KEY = pluginId("hp");

/** On a token whose hit points effects change (not a character's: its sheet does that). */
export interface HpNote {
  /** What effects do to its maximum now ("5" for Aid), to undo when they end. */
  raised?: number;
  /** When its hit points last went down without it being hurt, and by how many. */
  quiet?: number;
  by?: number;
}

export function readHpNote(metadata: Record<string, unknown> | undefined): HpNote {
  const n = metadata?.[HP_KEY] as HpNote | undefined;
  return n && typeof n === "object" ? n : {};
}

/** On an Owlbear draft. */
export function writeHpNote(metadata: Record<string, unknown>, note: HpNote) {
  const next: HpNote = {};
  if (note.raised) next.raised = note.raised;
  if (note.quiet) next.quiet = note.quiet;
  if (note.quiet && note.by) next.by = note.by;
  if (next.raised || next.quiet) metadata[HP_KEY] = next;
  else delete metadata[HP_KEY];
}

/** The ids Stat Bubbles gives the health bar it draws for a token (in each browser's local items). */
export function statBubblesBarId(tokenId: string): string {
  return `${tokenId}-health-background`;
}
