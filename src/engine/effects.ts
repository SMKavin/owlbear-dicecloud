/**
 * Whether using an action, or keeping one of its effects, would do anything.
 *
 * Some actions only exist to apply an effect, and some effects end
 * themselves. Used at the wrong moment they spend a use and change nothing:
 * - Rage while already raging adds a second Rage effect.
 * - Arcane Recovery with no Arcane Recovery Levels left applies an effect
 *   whose "Recover a slot" choices can't be paid for. Its trigger only removes
 *   it when the levels change, so it stays stuck on the character.
 * - "Recover Level 1 Spell Slot" when level 1 slots are full spends levels
 *   for nothing.
 * The Actions tab greys these out with the reason, and the executor refuses
 * them (a quick second click shouldn't spend a second use).
 */
import { activeCopies, sameEffect } from "../dicecloud/effects";
import { childrenOf, descendants, propTitle } from "../dicecloud/normalize";
import { triggerMatchTags } from "../dicecloud/triggers";
import type { CharacterData, DCProp } from "../dicecloud/types";
import { RandomDice } from "./dice";
import { EvalContext } from "./expr";
import { CharacterScope, numberFromCalc, recalculate, type PropView } from "./scope";

const RESTS: Record<string, string> = { longRest: "a long rest", shortRest: "a short rest" };

/** "back after a long rest" for something that resets on a rest, else "". */
export function backAfter(reset: unknown): string {
  return typeof reset === "string" && RESTS[reset] ? `back after ${RESTS[reset]}` : "";
}

/** Says an effect is still being added (used a moment ago, DiceCloud hasn't sent the copy yet). */
export type EffectPending = (templateId: string) => boolean;

function ctx() {
  return new EvalContext({ dice: new RandomDice() });
}

/** What using an action does, sorted by whether it can be pointless. */
interface ActionParts {
  /** Effects (buff templates) it puts on the acting character */
  effects: DCProp[];
  /** Adjustments that give back some of an attribute on the acting character */
  restores: DCProp[];
  /** Anything else: attacks, damage, healing, rolls, saves, effects on others, removing effects, spending, nested actions */
  other: boolean;
}

const OTHER_TYPES = new Set(["damage", "roll", "savingThrow", "buffRemover", "action", "spell"]);

/** Triggers aimed at this action by tag, which fire when it's used (Rage Trigger on rageAction). */
export function firedTriggers(char: CharacterData, action: DCProp): DCProp[] {
  const ids = [
    ...(action.triggerIds?.before ?? []),
    ...(action.triggerIds?.after ?? []),
    ...(action.triggerIds?.afterChildren ?? []),
  ];
  return ids
    .map((id) => char.byId.get(id))
    .filter((t): t is DCProp => !!t && !t.inactive && !t.removed && Array.isArray(t.targetTags) && t.targetTags.length > 0);
}

function actionParts(char: CharacterData, scope: CharacterScope, action: DCProp): ActionParts {
  const parts: ActionParts = { effects: [], restores: [], other: !!action.attackRoll?.calculation };
  const onSelf = (p: DCProp) => p.target === "self" || action.target === "self";
  const visit = (rootId: string) => {
    const stack = [...childrenOf(char, rootId)];
    let guard = 0;
    while (stack.length && guard++ < 500) {
      const p = stack.shift()!;
      if (p.removed || p.deactivatedByToggle) continue;
      if (p.type === "buff") {
        if (onSelf(p)) parts.effects.push(p);
        else parts.other = true;
        continue;
      }
      if (p.type === "adjustment") {
        const amount = p.operation === "set" ? undefined : numberFromCalc(p.amount, scope.withProp(p), ctx());
        if (onSelf(p) && amount !== undefined && amount < 0) parts.restores.push(p);
        else parts.other = true;
        continue;
      }
      if (OTHER_TYPES.has(p.type)) {
        parts.other = true;
        continue;
      }
      // A trigger inside an action listens for events; it isn't part of using it
      if (p.type === "trigger") continue;
      stack.unshift(...childrenOf(char, p._id));
    }
  };
  visit(action._id);
  for (const trigger of firedTriggers(char, action)) visit(trigger._id);
  return parts;
}

/** The effects (buff templates) using this action puts on the character. */
export function effectTemplatesOf(char: CharacterData, view: PropView, action: DCProp): DCProp[] {
  return actionParts(char, new CharacterScope(char, view), action).effects;
}

/**
 * Whether some action or spell on the sheet applies this effect. Such an
 * effect can always be ended by hand: using the action again brings it back.
 */
export function appliedByAction(char: CharacterData, view: PropView, buff: DCProp): boolean {
  const scope = new CharacterScope(char, view);
  return char.props.some(
    (p) =>
      (p.type === "action" || p.type === "spell") &&
      !p.inactive &&
      !p.removed &&
      actionParts(char, scope, p).effects.some((t) => sameEffect(t, buff)),
  );
}

/** The choices (actions) an effect brings, leaving out ones its toggles switch off. */
export function effectChoices(char: CharacterData, buff: DCProp): DCProp[] {
  const choices: DCProp[] = [];
  const stack = [...childrenOf(char, buff._id)];
  let guard = 0;
  while (stack.length && guard++ < 500) {
    const p = stack.shift()!;
    if (p.removed || p.deactivatedByToggle) continue;
    if (p.type === "action") {
      choices.push(p);
      continue;
    }
    stack.unshift(...childrenOf(char, p._id));
  }
  return choices;
}

/** Effects this action puts on the character that are on it now (or on their way). */
export function activeEffectsOf(char: CharacterData, view: PropView, action: DCProp, pending?: EffectPending): DCProp[] {
  const { effects } = actionParts(char, new CharacterScope(char, view), action);
  return effects.filter((e) => activeCopies(char, e).length > 0 || !!pending?.(e._id));
}

/** Triggers in an effect that remove it when an attribute it watches is damaged (spent). */
function selfEndingTriggers(char: CharacterData, buff: DCProp): DCProp[] {
  return descendants(char, buff._id).filter(
    (t) =>
      t.type === "trigger" &&
      !t.removed &&
      t.event === "damageProperty" &&
      !!t.condition?.calculation &&
      childrenOf(char, t._id).some((c) => c.type === "buffRemover" && c.targetParentBuff),
  );
}

/** Worked out with the sheet's values: DiceCloud doesn't keep a template's results up to date. */
function conditionHolds(char: CharacterData, view: PropView, trigger: DCProp): boolean {
  try {
    const node = recalculate(trigger.condition, new CharacterScope(char, view).withProp(trigger), "reduce", ctx());
    return node?.parseType === "constant" ? !!node.value : false;
  } catch {
    return false;
  }
}

/** The attribute a trigger watches, for saying what ran out. */
function watchedAttribute(char: CharacterData, view: PropView, trigger: DCProp): DCProp | undefined {
  if (!Array.isArray(trigger.targetTags) || !trigger.targetTags.length) return undefined;
  const prop = char.props.find(
    (p) => p.type === "attribute" && !p.inactive && !p.removed && !p.overridden && triggerMatchTags(trigger, p),
  );
  return prop ? view(prop) : undefined;
}

/**
 * Why an effect's own end condition is already met ("No Arcane Recovery
 * Levels left (back after a long rest)"), or undefined if it isn't.
 */
export function endConditionMet(char: CharacterData, view: PropView, buff: DCProp): string | undefined {
  for (const trigger of selfEndingTriggers(char, buff)) {
    if (!conditionHolds(char, view, trigger)) continue;
    const attr = watchedAttribute(char, view, trigger);
    if (attr && (Number(attr.value) || 0) <= 0) {
      const back = backAfter(attr.reset);
      return `No ${propTitle(attr)} left${back ? ` (${back})` : ""}`;
    }
    return attr ? `${propTitle(attr)} is ${Number(attr.value) || 0}, which ends ${propTitle(buff)}` : `${propTitle(buff)} has already run out`;
  }
  return undefined;
}

/** Why a choice can't be used, and whether it's about something this character has. */
interface Blocked {
  text: string;
  /** False for a choice about something the character doesn't have (5th-level slots at level 1) */
  relevant: boolean;
}

/**
 * "1st Level is full (2/2)" when an adjustment would give back something
 * that's full, or "missing" when the character doesn't have it (TLoE turns
 * off the slot levels a character hasn't reached).
 */
function alreadyFull(scope: CharacterScope, adjustment: DCProp): Blocked | "missing" | undefined {
  if (!adjustment.stat) return undefined;
  const stat = scope.get(adjustment.stat) as DCProp | undefined;
  if (stat === undefined) return "missing";
  if (!stat || typeof stat !== "object" || stat.type !== "attribute") return undefined;
  // Going past the total is how counters like Lay on Hands' Amount work. Spell
  // slots can too (TLoE allows it), but recovering one past the maximum isn't
  // a thing, so a full slot level counts as full
  if (stat.ignoreUpperLimit && stat.attributeType !== "spellSlot") return undefined;
  if ((Number(stat.damage) || 0) > 0) return undefined;
  const total = Number(stat.total) || 0;
  return { text: `${propTitle(stat)} is full (${Number(stat.value) || 0}/${total})`, relevant: total > 0 };
}

/** What an action spends that the character doesn't have enough of. */
function cantAfford(scope: CharacterScope, action: DCProp): Blocked | undefined {
  for (const cost of action.resources?.attributesConsumed ?? []) {
    const need = numberFromCalc(cost.quantity, scope.withProp(action), ctx());
    const attr = cost.variableName ? (scope.get(cost.variableName) as DCProp | undefined) : undefined;
    if (!need || need <= 0 || !attr || typeof attr !== "object") continue;
    const have = Number(attr.value) || 0;
    if (need > have) return { text: `Needs ${need} ${propTitle(attr)}, ${have} left`, relevant: have > 0 };
  }
  return undefined;
}

/** Inside an effect, things that only hold or describe its choices */
const CHOICE_HOLDERS = new Set(["folder", "note", "toggle"]);

/**
 * The choices an effect brings, when choices are all it brings (Arcane
 * Recovery). Undefined if it also does something just by being on (Rage's
 * bonuses), since applying that is never pointless.
 */
function onlyChoices(char: CharacterData, buff: DCProp): DCProp[] | undefined {
  const ending = new Set(selfEndingTriggers(char, buff).flatMap((t) => [t._id, ...descendants(char, t._id).map((d) => d._id)]));
  const choices: DCProp[] = [];
  const stack = [...childrenOf(char, buff._id)];
  let guard = 0;
  while (stack.length && guard++ < 500) {
    const p = stack.shift()!;
    // Choices its toggles switch off (Recover Level 3 for a 3rd-level wizard) aren't on offer
    if (p.removed || p.deactivatedByToggle || ending.has(p._id)) continue;
    if (p.type === "action") {
      choices.push(p);
      continue;
    }
    if (!CHOICE_HOLDERS.has(p.type)) return undefined;
    stack.unshift(...childrenOf(char, p._id));
  }
  return choices.length ? choices : undefined;
}

/** Why none of an effect's choices could be used now, or undefined if one could. */
function choicesBlocked(char: CharacterData, view: PropView, buff: DCProp, depth: number): string | undefined {
  const choices = onlyChoices(char, buff);
  if (!choices) return undefined;
  const scope = new CharacterScope(char, view);
  const blocked: Blocked[] = [];
  for (const choice of choices) {
    const useless = uselessParts(char, view, choice, undefined, depth + 1);
    const short = cantAfford(scope, choice);
    if (!useless && !short) return undefined;
    // A choice about something the character doesn't have (2nd-level slots at
    // level 1) isn't worth mentioning, whatever it costs
    blocked.push(useless && !useless.relevant ? useless : (short ?? useless!));
  }
  const relevant = [...new Set(blocked.filter((b) => b.relevant).map((b) => b.text))];
  return relevant.length ? relevant.join("; ") : "None of its choices can be used now";
}

/**
 * Why an effect on the character can't do anything right now: its own end
 * condition is met but DiceCloud hasn't removed it (it only checks when the
 * watched attribute changes), or none of its choices can be used.
 */
export function effectBlockedBecause(char: CharacterData, view: PropView, buff: DCProp): string | undefined {
  return endConditionMet(char, view, buff) ?? choicesBlocked(char, view, buff, 0);
}

/**
 * Why using this action now would change nothing, or undefined if it would
 * do something. Only actions whose whole job is applying effects or giving
 * back an attribute can be pointless.
 */
export function uselessBecause(char: CharacterData, view: PropView, action: DCProp, pending?: EffectPending): string | undefined {
  return uselessParts(char, view, action, pending, 0)?.text;
}

function uselessParts(char: CharacterData, view: PropView, action: DCProp, pending: EffectPending | undefined, depth: number): Blocked | undefined {
  // Effects that bring choices that apply effects... are checked two deep
  if (depth > 2) return undefined;
  const scope = new CharacterScope(char, view);
  const parts = actionParts(char, scope, action);
  if (parts.other || (!parts.effects.length && !parts.restores.length)) return undefined;
  const reasons: Blocked[] = [];
  for (const effect of parts.effects) {
    if (activeCopies(char, effect).length || pending?.(effect._id)) {
      reasons.push({ text: `${propTitle(effect)} is already active`, relevant: true });
      continue;
    }
    // Arcane Recovery with no levels left, or with nothing to recover
    const blocked = endConditionMet(char, view, effect) ?? choicesBlocked(char, view, effect, depth);
    if (!blocked) return undefined;
    reasons.push({ text: blocked, relevant: true });
  }
  for (const adjustment of parts.restores) {
    const full = alreadyFull(scope, adjustment);
    if (full === "missing") {
      // An action of its own reports that when used; a choice about it just isn't worth mentioning
      if (depth === 0) return undefined;
      reasons.push({ text: `No ${adjustment.stat} on this character`, relevant: false });
      continue;
    }
    if (!full) return undefined;
    reasons.push({ text: `Nothing to restore: ${full.text}`, relevant: full.relevant });
  }
  return { text: [...new Set(reasons.map((r) => r.text))].join("; "), relevant: reasons.some((r) => r.relevant) };
}

/**
 * Whether the sheet offers to end an effect. Libraries hide the remove button
 * on effects that end themselves (Arcane Recovery); the sheet still offers it
 * once that has failed (the effect is stuck) or there's more than one copy.
 */
export function canOfferEnd(buff: DCProp, copies: number, stuck: string | undefined): boolean {
  return !buff.hideRemoveButton || copies > 1 || !!stuck;
}
