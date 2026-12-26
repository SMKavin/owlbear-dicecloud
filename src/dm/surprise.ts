/**
 * Who is surprised as a fight starts (2014 rules): whoever notices none of
 * those who hid. Their Stealth is compared with the other side's passive
 * Perception; the DM has the last word on it.
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { readVitals } from "../obr/ids";
import { sameEffect } from "../rules";
import type { CombatState, Combatant } from "./combat";
import { endEffect, setEffectTargets } from "./fightStore";
import { readInstance } from "./instances";
import { getMonster } from "./library";
import { passivePerception } from "./monster";
import { type Put, putEffect } from "./placing";

const NAME = "Surprised";

export interface Fighter {
  id: string;
  name: string;
  side: "party" | "monsters";
  passive?: number;
}

/** Everyone in the turn order who can be surprised, with their passive Perception where it's known. */
export async function fightersOf(state: CombatState, items: readonly Item[]): Promise<Fighter[]> {
  const tokens = new Map(items.map((i) => [i.id, i]));
  const one = async (c: Combatant): Promise<Fighter[]> => {
    if (c.kind === "other") return [];
    const token = c.tokenId ? tokens.get(c.tokenId) : undefined;
    const inst = token && c.kind === "monster" ? readInstance(token) : undefined;
    if (inst && inst.hp <= 0) return [];
    const monster = inst && (await getMonster(inst.monsterId).catch(() => undefined));
    const passive = monster ? passivePerception(monster) : token ? readVitals(token.metadata)?.passive?.[0] : undefined;
    return [{ id: c.id, name: inst?.name ?? c.name, side: c.kind === "monster" ? "monsters" : "party", passive }];
  };
  return (await Promise.all(state.combatants.map(one))).flat();
}

/** Those who notice nobody: not even whoever hid worst. (As high as the passive score is enough to hide, as with any DC.) */
export function unaware(stealth: readonly number[], watchers: readonly Fighter[]): string[] {
  if (!stealth.length) return [];
  const worst = Math.min(...stealth);
  return watchers.filter((w) => w.passive !== undefined && w.passive <= worst).map((w) => w.id);
}

const surprises = (state: CombatState) => state.effects.filter((e) => sameEffect(e.name, NAME));

/** Who is marked as surprised now. */
export const surprisedIn = (state: CombatState): string[] => [...new Set(surprises(state).flatMap((e) => e.targets))];

/** These are surprised, and nobody else. */
export async function setSurprised(state: CombatState, ids: readonly string[]): Promise<Put | undefined> {
  for (const e of surprises(state)) {
    const left = e.targets.filter((t) => ids.includes(t));
    if (left.length === e.targets.length) continue;
    if (left.length) await setEffectTargets(e.id, left);
    else await endEffect(e.id, true);
  }
  const had = surprisedIn(state);
  const add = ids.filter((id) => !had.includes(id));
  if (!add.length) return undefined;
  return putEffect({ name: NAME, targets: add.map((id) => ({ combatant: id, name: state.combatants.find((c) => c.id === id)?.name })) });
}
