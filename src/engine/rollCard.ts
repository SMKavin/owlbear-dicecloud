/** Who can see a roll. */
export type Visibility = "public" | "gm" | "self";

export type Advantage = -1 | 0 | 1;

export interface RollEntry {
  kind:
    | "attack"
    | "check"
    | "save"
    | "damage"
    | "healing"
    | "roll"
    | "dc"
    | "note"
    | "resource"
    | "info"
    | "warning"
    | "error"
    | "branch";
  label?: string;
  /** Markdown body (notes, descriptions). */
  text?: string;
  /** Dice breakdown in DiceCloud style, e.g. "1d20 [14] + 7" (may contain ~~dropped~~ markers). */
  breakdown?: string;
  total?: number | string;
  damageType?: string;
  crit?: boolean;
  fumble?: boolean;
  advantage?: Advantage;
  dc?: number;
  /** Human name of the ability used for a save, e.g. "Dexterity". */
  stat?: string;
  saveNote?: string;
  success?: boolean;
  /** Natural d20 result, for highlighting. */
  natural?: number;
  /** Damage or healing already applied to the roller's own sheet. */
  appliedToSelf?: boolean;
}

export interface RollCard {
  v: 1;
  id: string;
  time: number;
  /** A roll (default), a chat message, or a description shared to the log. */
  kind?: "chat" | "share";
  title: string;
  subtitle?: string;
  character: { id?: string; name: string; color?: string };
  player: { id: string; name: string; color?: string };
  visibility: Visibility;
  entries: RollEntry[];
  /** True when the dice were rolled as 3D dice by another extension. */
  physical?: boolean;
  /** Chat message text (markdown). */
  text?: string;
}

export function newCardId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${rand}`;
}

/** One line summary of a roll card for notifications. */
export function summarizeCard(card: RollCard): string {
  const parts: string[] = [];
  for (const e of card.entries) {
    if (e.kind === "attack" && e.total !== undefined) {
      parts.push(`${e.crit ? "CRIT " : e.fumble ? "FUMBLE " : ""}${e.label === "To Hit" || !e.label ? "hit" : e.label} ${e.total}`);
    } else if ((e.kind === "check" || e.kind === "save") && e.total !== undefined) {
      parts.push(`${e.total}${e.natural === 20 ? " (nat 20)" : e.natural === 1 ? " (nat 1)" : ""}`);
    } else if ((e.kind === "damage" || e.kind === "healing") && e.total !== undefined) {
      const type = e.kind === "healing" ? "healing" : e.damageType ? `${e.damageType}` : "damage";
      parts.push(`${e.total} ${type}`);
    } else if (e.kind === "roll" && e.total !== undefined) {
      parts.push(`${e.label ? e.label + " " : ""}${e.total}`);
    } else if (e.kind === "dc" && e.dc !== undefined) {
      parts.push(`DC ${e.dc}${e.stat ? " " + e.stat : ""}`);
    }
    if (parts.length >= 4) break;
  }
  const head = `${card.character.name}: ${card.title}`;
  return parts.length ? `${head} → ${parts.join(" · ")}` : head;
}

const encoder = new TextEncoder();

/** Size of a value as JSON in UTF-8 bytes, the way Owlbear's 16 kB limits count it. */
export function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

/** Strip a card down so it fits in an Owlbear broadcast message (16 kB). */
export function compactCard(card: RollCard, maxBytes = 15000): RollCard {
  if (jsonBytes(card) <= maxBytes) return card;
  const copy: RollCard = JSON.parse(JSON.stringify(card));
  if (copy.text && copy.text.length > 3000) copy.text = copy.text.slice(0, 3000) + "…";
  // A shared description is the point of the card: shorten it, don't drop it
  if (copy.kind === "share") {
    for (let limit = 6000; jsonBytes(copy) > maxBytes && limit >= 200; limit = Math.floor(limit * 0.7)) {
      for (const e of copy.entries) if (e.text && e.text.length > limit) e.text = e.text.slice(0, limit) + "…";
    }
    return copy;
  }
  // Shorten long texts first
  for (const e of copy.entries) {
    if (e.text && e.text.length > 600) e.text = e.text.slice(0, 600) + "…";
    if (e.breakdown && e.breakdown.length > 400) e.breakdown = e.breakdown.slice(0, 400) + "…";
  }
  while (jsonBytes(copy) > maxBytes && copy.entries.length > 1) {
    const idx = copy.entries.findIndex((e) => e.kind === "note" || e.kind === "info");
    copy.entries.splice(idx >= 0 ? idx : copy.entries.length - 1, 1);
  }
  return copy;
}
