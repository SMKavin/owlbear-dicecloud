/**
 * Who can see a roll. "gm": the roller and the GM (sealed so only the GM's
 * browser can read it). "blind": a secret check the GM's browser rolls, so
 * the roller never learns the result.
 */
export type Visibility = "public" | "gm" | "self" | "blind";

/**
 * What players get of the GM's public roll: that it happened, the totals
 * without the dice and modifiers, or the dice without modifiers and totals.
 */
export type Reveal = "hidden" | "total" | "dice";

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
  /** Says what counted for the roll before it ("Bless: +1d4"): shown on small cards too. */
  why?: boolean;
  /** The GM changed the result. */
  edited?: boolean;
  /** What it was before the GM changed it (kept in the GM's browser only). */
  was?: number | string;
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
  /** The GM's card: what players get of it. */
  reveal?: Reveal;
  /** The copy players got: what was left out. */
  redacted?: Reveal;
  /** Stands in for a secret roll: says it happened, nothing more. */
  stub?: boolean;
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

/** Just the dice of a breakdown: "1d20 [14] + 7" → "1d20 [14]". */
export function diceOnly(breakdown: string | undefined): string | undefined {
  if (!breakdown) return undefined;
  const dice = breakdown.match(/\d*d\d+\s*\[[^\]]*\]/g);
  return dice?.length ? dice.join(" + ") : undefined;
}

/**
 * The copy of the GM's card that players get. Whatever is left out isn't in
 * the copy at all, so players' browsers never have it.
 */
export function redactCard(card: RollCard, reveal: Reveal | undefined = card.reveal): RollCard {
  const base = { ...card };
  delete base.reveal;
  if (!reveal) return base;
  if (reveal === "hidden") {
    return {
      v: 1,
      id: card.id,
      time: card.time,
      title: "Secret roll",
      character: { name: "The GM" },
      player: card.player,
      visibility: "public",
      entries: [{ kind: "info", text: "The GM rolled something in secret." }],
      redacted: "hidden",
      stub: true,
    };
  }
  const entries = card.entries.map((e): RollEntry => {
    const out: RollEntry = { ...e };
    delete out.was;
    if (reveal === "total") {
      delete out.breakdown;
      delete out.natural;
      delete out.advantage;
    } else {
      // The dice, without the modifiers or the total they make
      if (out.breakdown !== undefined || out.total !== undefined) {
        const dice = diceOnly(out.breakdown);
        if (dice) out.breakdown = dice;
        else delete out.breakdown;
        delete out.total;
        delete out.success;
      }
    }
    return out;
  });
  return { ...base, entries, redacted: reveal };
}
