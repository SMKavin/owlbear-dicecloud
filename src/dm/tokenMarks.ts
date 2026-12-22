/**
 * What the turn order keeps on tokens besides HP and conditions:
 *  - that a token is in the fight, so its menu offers to take it out;
 *  - its AC on the map with the fight's effects in it (Haste's +2), and
 *    what the AC is without them (see obr/bubbles.ts).
 */
import OBR, { Item } from "@owlbear-rodeo/sdk";
import { acWith, withoutThose } from "../engine/situation";
import { BUBBLES_KEY, IN_FIGHT_KEY, readLink, readVitals } from "../obr/ids";
import { readBubbleStats, readShownAc, showAc } from "../obr/bubbles";
import type { CombatState } from "./combat";
import { combatantForToken, namesOn } from "./combat";
import { readInstance } from "./instances";

interface Mark {
  /** Say it's in the fight, or that it isn't. */
  inFight?: boolean;
  /** Show this AC (null: its own). */
  ac?: number | null;
}

/** What's on a token in the fight, as those who can see its AC know it: players see a character's, only the DM a monster's. */
function onToken(state: CombatState | undefined, item: Item, conditions: string[], monster: boolean): string[] {
  const on = namesOn(state, combatantForToken(state, item.id)?.id, conditions, monster);
  return withoutThose(on, readVitals(item.metadata)?.has ?? []);
}

/** The tokens whose marks are out of date, and what they should be. */
export function outdatedMarks(items: readonly Item[], state: CombatState | undefined, conditionsOf: (tokenId: string) => string[]): Map<string, Mark> {
  const out = new Map<string, Mark>();
  for (const item of items) {
    const mark: Mark = {};
    const inFight = !!combatantForToken(state, item.id);
    if ((item.metadata[IN_FIGHT_KEY] !== undefined) !== inFight) mark.inFight = inFight;
    const monster = !!readInstance(item);
    const own = readBubbleStats(item.metadata).ac;
    const shown = readShownAc(item.metadata);
    if (own !== undefined && (monster || readLink(item.metadata))) {
      const wanted = acWith(onToken(state, item, conditionsOf(item.id), monster), own, readVitals(item.metadata)?.dex).value;
      const onMap = Number((item.metadata[BUBBLES_KEY] as Record<string, unknown> | undefined)?.["armor class"]);
      if (wanted !== onMap) mark.ac = wanted === own ? null : wanted;
    } else if (shown) mark.ac = null;
    if (mark.inFight !== undefined || mark.ac !== undefined) out.set(item.id, mark);
  }
  return out;
}

/** Bring tokens' marks up to date. Only the GM's browser does this. */
export async function updateMarks(items: readonly Item[], state: CombatState | undefined, conditionsOf: (tokenId: string) => string[]): Promise<void> {
  const marks = outdatedMarks(items, state, conditionsOf);
  if (!marks.size) return;
  await OBR.scene.items.updateItems([...marks.keys()], (drafts) => {
    for (const d of drafts) {
      const m = marks.get(d.id);
      if (m?.inFight === true) d.metadata[IN_FIGHT_KEY] = true;
      if (m?.inFight === false) delete d.metadata[IN_FIGHT_KEY];
      if (m?.ac !== undefined) showAc(d.metadata, m.ac ?? undefined);
    }
  });
}
