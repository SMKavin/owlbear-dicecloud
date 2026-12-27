/**
 * What's on a character now: the turn order's effects on it, the conditions
 * on its token and the effects its own sheet keeps. The sheet shows them all
 * in one place, and its rolls, AC, speed and hit points take them into
 * account (engine/situation.ts).
 */
import type { Item } from "@owlbear-rodeo/sdk";
import { type CombatState, type FightEffectChip, effectChips, hiddenOnes, situationIn, withThoseInIt } from "../dm/combat";
import { conditionsByToken } from "../dm/conditionNames";
import { shownForEffects } from "../dm/instances";
import { type On, situationKey, titleOn, uniqueSituation, withoutThose } from "../engine/situation";
import { readLink } from "../obr/ids";
import { type CharacterStore, ignoredFor } from "./store";
import { onOf } from "./ownEffects";

export interface SceneNow {
  items: readonly Item[];
  fight?: CombatState;
}

export interface OnCharacter {
  /** It's in the turn order. */
  inFight: boolean;
  /** Its place in it. */
  combatant?: string;
  /** Its tokens (the ones in the fight, if any are). */
  tokens: string[];
  /** Effects on the character, the fight's and its own (`sheet`), and what it has from those on others (`source`). */
  effects: FightEffectChip[];
  /** Conditions on its token ("poisoned"), without those that only show an effect ("blessed"). */
  conditions: string[];
  /** What counts for its rolls, AC and speed. */
  counted: On[];
  /** The part of that which its sheet doesn't keep itself. */
  outside: On[];
  /** Left out because DiceCloud's own numbers have it already: their keys (see situationKey). */
  onSheet: string[];
}

export const NOTHING_ON: OnCharacter = { inFight: false, tokens: [], effects: [], conditions: [], counted: [], outside: [], onSheet: [] };

/** What the scene says is on a character, as someone with this role may see it. `own`: pictures of the effects its own sheet keeps. */
export function onCharacter(
  scene: SceneNow,
  characterId: string,
  role: "GM" | "PLAYER",
  own: ReadonlySet<string>,
): Pick<OnCharacter, "inFight" | "combatant" | "tokens" | "effects" | "conditions" | "outside"> {
  const linked = scene.items.filter((i) => readLink(i.metadata)?.characterId === characterId);
  const fighting = scene.fight?.combatants.filter((c) => (c.tokenId ? linked.some((t) => t.id === c.tokenId) : c.characterId === characterId)) ?? [];
  // A character with several tokens here: the ones in the fight
  const tokens = fighting.length ? linked.filter((t) => fighting.some((c) => c.tokenId === t.id)) : linked;
  if (!tokens.length && !fighting.length) return NOTHING_ON;
  const effects: FightEffectChip[] = [];
  const pictures = new Set<string>();
  const outside: On[] = [];
  const ids = new Set<string>();
  // A hidden creature's curse doesn't say whose it is
  const hidden = role === "GM" || !fighting.length ? undefined : hiddenOnes(scene.fight!, new Map(scene.items.map((i) => [i.id, i])));
  for (const c of fighting) {
    const r = effectChips(scene.fight!, c.id, role === "GM", [], hidden);
    for (const e of r.effects) if (!effects.some((x) => x.id === e.id)) effects.push(e);
    for (const p of r.pictures) pictures.add(p);
    for (const on of situationIn(scene.fight, c.id, [], role === "GM", [], hidden)) {
      const key = typeof on === "string" ? on : `${on.id}:${on.mine ?? ""}`;
      if (!ids.has(key)) outside.push(on);
      ids.add(key);
    }
  }
  const all = conditionsByToken(scene.items);
  // An effect of its own that's over leaves its picture on the map for a moment, or until the DM is there: that's nothing on it
  const onTokens = uniqueSituation(
    tokens.flatMap((t) => {
      const shown = shownForEffects(t.metadata);
      return (all.get(t.id) ?? []).filter((c) => own.has(c) || !shown.includes(c));
    }),
  );
  return {
    inFight: fighting.length > 0,
    combatant: fighting[0]?.id,
    tokens: tokens.map((t) => t.id),
    effects,
    conditions: onTokens.filter((c) => !pictures.has(c)),
    outside: [...outside, ...onTokens],
  };
}

/** Effects the sheet keeps itself, as the turn order shows its own. */
function ownChips(store: CharacterStore): { effects: FightEffectChip[]; pictures: Set<string> } {
  const nobody: CombatState = { v: 2, id: "", rev: 0, started: false, round: 0, combatants: [], effects: [], createdAt: 0, updatedAt: 0 };
  return effectChips(
    nobody,
    "",
    true,
    store.effects.filter((e) => !e.timer),
  );
}

/** The same with the sheet's own effects, and with what its numbers already count and what the player switched off taken out of `counted`. */
export function situationOf(store: CharacterStore, scene: SceneNow, role: "GM" | "PLAYER", count: boolean): OnCharacter {
  const own = ownChips(store);
  const on = onCharacter(scene, store.id, role, own.pictures);
  // (What it concentrates on for others changes nothing here, but the sheet shows it)
  if (!on.outside.length && !on.effects.length && !own.effects.length) return { ...NOTHING_ON, inFight: on.inFight, combatant: on.combatant, tokens: on.tokens };
  const has = store.ownEffects();
  const off = ignoredFor(store.id);
  const all = [...on.outside, ...store.effects.map(onOf)];
  const left = withoutThose(all, has);
  const onSheet = [...new Set(all.filter((x) => !left.includes(x)).map(situationKey))];
  const counting = (list: On[]) => (count ? withoutThose(withoutThose(list, has), off) : []);
  return {
    ...on,
    effects: withThoseInIt([...on.effects, ...own.effects]),
    conditions: on.conditions.filter((c) => !own.pictures.has(c)),
    counted: counting(all),
    outside: counting(on.outside),
    onSheet,
  };
}

/** Names of what counts, for a message. */
export const titlesOf = (on: readonly On[]): string[] => [...new Set(on.map(titleOn))];
