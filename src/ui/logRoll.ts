/**
 * Dice rolled from the log: as the open character (with its formulas and
 * values, and 3D dice), as the DM, or, with no character open, as the player.
 */
import { expandKeepNotation } from "../engine/checks";
import { parseFormula } from "../engine/parser";
import { newCardId, RollCard, Visibility } from "../engine/rollCard";
import { rollDice } from "../dm/rolls";
import type { PlayerInfo } from "../obr/env";

/** A roll typed into the message box, like Roll20's: "/r 2d6+3" or "/roll 1d20". */
export function chatRoll(text: string): string | undefined {
  const m = /^\/r(?:oll)?\s+([\s\S]+)$/i.exec(text.trim());
  return m ? m[1].trim() || undefined : undefined;
}

/** Whether a character's formula can be read (it may use the character's values, like dexterity.modifier). */
export function readableFormula(formula: string): boolean {
  if (!formula.trim()) return false;
  try {
    parseFormula(expandKeepNotation(formula));
    return true;
  } catch {
    return false;
  }
}

/** A player's roll with no character open: plain dice, under their own name. */
export function playerDiceCard(player: PlayerInfo, formula: string, visibility: Visibility): RollCard | undefined {
  const rolled = rollDice(formula, false, undefined, null);
  if (!rolled) return undefined;
  return {
    v: 1,
    id: newCardId(),
    time: Date.now(),
    title: formula,
    subtitle: "Custom roll",
    character: { name: player.name, color: player.color },
    player: { id: player.id, name: player.name, color: player.color },
    visibility,
    entries: [{ kind: "roll", label: formula, breakdown: rolled.breakdown, total: rolled.total }],
  };
}

/** The quick dice under the roll box. */
export const QUICK_DICE = [4, 6, 8, 10, 12, 20, 100];
