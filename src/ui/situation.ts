/**
 * What's on a character in the fight on the open scene: the turn order's
 * effects on them and the conditions on their token. The sheet shows it, and
 * its rolls, AC and speed take it into account (engine/situation.ts).
 */
import { propTitle } from "../dicecloud/normalize";
import { conditionsByToken } from "../dm/conditionNames";
import type { FightEffectChip } from "../dm/combat";
import { effectChips } from "../dm/combat";
import { situationKey, uniqueSituation, withoutThose } from "../engine/situation";
import { readLink } from "../obr/ids";
import type { CharacterStore } from "../sheet/store";
import { readJSON, writeJSON } from "../storage";
import type { SceneSnapshot } from "./sceneStore";
import { getSceneSnapshot } from "./sceneStore";

export interface OnCharacter {
  /** It's in the turn order. */
  inFight: boolean;
  /** Its tokens (the ones in the fight, if any are). */
  tokens: string[];
  /** Effects on the character, and spells it concentrates on for others (`source`). */
  effects: FightEffectChip[];
  /** Conditions on its token ("poisoned"), without those that only show an effect ("blessed"). */
  conditions: string[];
  /** What counts for its rolls, AC and speed. */
  counted: string[];
  /** Left out because DiceCloud's own numbers have it already. */
  onSheet: string[];
}

export const NOTHING_ON: OnCharacter = { inFight: false, tokens: [], effects: [], conditions: [], counted: [], onSheet: [] };

const ignoredKey = (characterId: string) => `ignored.${characterId}`;

/** Effects and conditions the player doesn't want counted for this character. */
export function ignoredOn(characterId: string): string[] {
  return readJSON<string[]>(ignoredKey(characterId), []);
}

export function setIgnored(characterId: string, name: string, ignored: boolean) {
  const key = situationKey(name);
  const list = ignoredOn(characterId).filter((k) => k !== key);
  if (ignored) list.push(key);
  writeJSON(ignoredKey(characterId), list.length ? list.slice(-20) : undefined);
}

/** What the scene says is on a character, as someone with this role may see it. */
export function onCharacter(scene: Pick<SceneSnapshot, "items" | "fight">, characterId: string, role: "GM" | "PLAYER"): Pick<OnCharacter, "inFight" | "tokens" | "effects" | "conditions"> {
  const linked = scene.items.filter((i) => readLink(i.metadata)?.characterId === characterId);
  const fighting = scene.fight?.combatants.filter((c) => (c.tokenId ? linked.some((t) => t.id === c.tokenId) : c.characterId === characterId)) ?? [];
  // A character with several tokens here: the ones in the fight
  const tokens = fighting.length ? linked.filter((t) => fighting.some((c) => c.tokenId === t.id)) : linked;
  if (!tokens.length && !fighting.length) return NOTHING_ON;
  const effects: FightEffectChip[] = [];
  const pictures = new Set<string>();
  for (const c of fighting) {
    const r = effectChips(scene.fight!, c.id, role === "GM");
    for (const e of r.effects) if (!effects.some((x) => x.id === e.id)) effects.push(e);
    for (const p of r.pictures) pictures.add(p);
  }
  const all = conditionsByToken(scene.items);
  const conditions = uniqueSituation(tokens.flatMap((t) => all.get(t.id) ?? [])).filter((c) => !pictures.has(c));
  return { inFight: fighting.length > 0, tokens: tokens.map((t) => t.id), effects, conditions };
}

/** The same, with what the sheet already counts and what the player switched off taken out of `counted`. */
export function situationOf(store: CharacterStore, scene: Pick<SceneSnapshot, "items" | "fight">, role: "GM" | "PLAYER", count: boolean): OnCharacter {
  const on = onCharacter(scene, store.id, role);
  if (!on.effects.length && !on.conditions.length) return { ...NOTHING_ON, inFight: on.inFight, tokens: on.tokens };
  const names = uniqueSituation([...on.effects.filter((e) => !e.source).map((e) => e.name), ...on.conditions]);
  const sheet = store.sheet;
  // DiceCloud's own effects on the character, and its switches that are on ("Raging")
  const own = sheet
    ? [...sheet.buffs.map((b) => propTitle(b)), ...sheet.toggles.filter((t) => t.enabled || (!t.disabled && t.condition?.value)).map((t) => propTitle(t))]
    : [];
  const left = withoutThose(names, own);
  const onSheet = names.filter((n) => !left.includes(n));
  const counted = count ? withoutThose(left, ignoredOn(store.id)) : [];
  return { ...on, counted, onSheet };
}

/** For a roll made now. */
export function situationNow(store: CharacterStore, role: "GM" | "PLAYER", count: boolean): string[] {
  return situationOf(store, getSceneSnapshot(), role, count).counted;
}
