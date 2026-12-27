/**
 * Applies DiceCloud actions, spells and checks the way DiceCloud's own action
 * engine does (rolling attacks, damage, saves, child properties, triggers and
 * resource use), producing roll card entries and a list of state changes.
 *
 * Owlbear tokens don't carry DiceCloud stats, so like DiceCloud without a
 * selected target, rolls that target "a target" are reported, while anything
 * that targets "self" is applied to the character.
 */
import type { CalcField, CharacterData, DCProp, InlineCalcField } from "../dicecloud/types";
import { childrenOf, propTitle } from "../dicecloud/normalize";
import { activeCopies } from "../dicecloud/effects";
import { type EffectPending, uselessBecause } from "./effects";
import { eventTriggers, triggerMatchTags } from "../dicecloud/triggers";
import {
  EvalContext,
  ParseNode,
  constant,
  isFiniteNode,
  resolve,
  toPrimitiveOrString,
  toString,
} from "./expr";
import { DiceRoller, PoolDice, RandomDice, RecordingDice } from "./dice";
import type { DiceSource } from "./expr";
import {
  ActionScope,
  CharacterScope,
  PropView,
  compiledCalc,
  needsActionScope,
  numberFromCalc,
  recalculate,
  truthyCalc,
} from "./scope";
import type { Advantage, RollEntry } from "./rollCard";
import { signed } from "./format";
import type { AttackKind } from "../rules";
import { type TargetHint, hintsFor } from "./against";
import { abilityScores, attackKinds } from "./attacks";
import { type D20Kind, type Offer, type Situation, cannot, combineAdvantage, d20Mods, damageMods, damageTaken, describeMods, failNote } from "./situation";

export type StateChange =
  /** Damage (positive) or restore (negative) an attribute, or set its value. */
  | { kind: "attribute"; propId: string; operation: "increment" | "set"; value: number; title?: string }
  /** Change how many uses of an action/spell have been used. */
  | { kind: "uses"; propId: string; delta: number }
  /** Change an item's quantity. */
  | { kind: "itemQuantity"; propId: string; delta: number }
  /** Damage (positive) or heal (negative) the character through its health bars. */
  | { kind: "health"; amount: number; damageType: string }
  /** Apply a buff (or buff remover) property to the character itself. */
  | { kind: "applyProp"; propId: string; title: string }
  /** ...or it's on already, so it isn't put on once more. */
  | { kind: "alreadyOn"; propId: string }
  /** Reset properties tied to a custom event (actionType "event"). */
  | { kind: "event"; eventName: string }
  /** Start concentrating on a spell. */
  | { kind: "concentration"; name: string; propId: string };

export interface ChoiceOption {
  id: string;
  label: string;
  description?: string;
}

/** Interactive input needed while applying an action. */
export interface InputProvider {
  advantage(suggested: Advantage, label: string): Promise<Advantage>;
  choose(options: ChoiceOption[], title: string, quantity: [number, number]): Promise<string[]>;
}

export interface SpellCastOptions {
  slotId?: string;
  ritual?: boolean;
  withoutSlot?: boolean;
}

export interface ExecutorOptions {
  char: CharacterData;
  view: PropView;
  roller: DiceRoller;
  input: InputProvider;
  characterName: string;
  /** Called whenever a 3D dice roll is used, so the card can be marked. */
  onPhysical?: () => void;
  /** Effects used a moment ago that DiceCloud hasn't sent back yet, which count as active. */
  effectPending?: EffectPending;
  /** What's on the character (Bless, Poisoned): it counts for d20 rolls and damage. */
  situation?: Situation;
  /** Who its attacks are aimed at, and what that does to them. */
  target?: AttackTarget;
}

export interface AttackTarget {
  name: string;
  hints: readonly TargetHint[];
}

/** A d20 roll: what's added, and what counts for it. */
export interface D20Roll {
  label: string;
  bonus: number;
  kind: D20Kind;
  /** "dexterity"; "death" for a death save. */
  ability?: string;
  /** "stealth"; "initiative" for an initiative roll. */
  skill?: string;
  /** An attack: what kind. */
  attack?: readonly AttackKind[];
  /** Advantage the sheet gives it. */
  own?: Advantage;
  /** The player's choice, which wins. */
  chosen?: Advantage;
}

/** "findFamiliarComponent" → "Find Familiar Component", for naming an item asked for by tag. */
export function tagWords(tag: unknown): string {
  if (typeof tag !== "string" || !tag.trim()) return "";
  return tag
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Thrown when using an action would change nothing (its effect is already
 * active). Nothing is spent and no roll card is made; the reason is shown.
 */
export class NothingToDo extends Error {
  name = "NothingToDo";
}

type Targets = { self: boolean };
const NO_TARGET: Targets = { self: false };
const SELF: Targets = { self: true };

const ABILITY_NAMES: Record<string, string> = {
  strength: "Strength",
  dexterity: "Dexterity",
  constitution: "Constitution",
  intelligence: "Intelligence",
  wisdom: "Wisdom",
  charisma: "Charisma",
};

export class ActionExecutor {
  entries: RollEntry[] = [];
  changes: StateChange[] = [];
  action = new ActionScope();
  scope: CharacterScope;
  private taskCount = 0;
  /** Triggers that are firing now, so one can't set itself off again. */
  private firing = new Set<string>();
  physical = false;
  /** Set when an action couldn't be used (no uses left, missing resources). */
  blocked = false;
  /** What the player can add to a roll after it (Guidance, Hex's damage). */
  offers: Offer[] = [];
  /** Effects that were good for one roll, and were used for this one. */
  used: { id: string; title: string }[] = [];
  /** It was an attack, which ends some effects (Invisibility). */
  attacked = false;
  /** The level a spell was cast at. */
  castLevel?: number;

  constructor(private opts: ExecutorOptions) {
    this.scope = new CharacterScope(opts.char, opts.view, this.action);
  }

  get char() {
    return this.opts.char;
  }

  private view(prop: DCProp): DCProp {
    return this.opts.view(prop);
  }

  private ctx(doubleRolls = false) {
    return new EvalContext({ dice: new RandomDice(), doubleRolls });
  }

  private push(entry: RollEntry, prop?: DCProp) {
    if (prop?.silent) return;
    this.entries.push(entry);
  }

  // -------------------------------------------------------------------------
  // Dice
  // -------------------------------------------------------------------------

  /** Roll a compiled tree, using 3D dice when available. */
  async rollTree(
    compiled: ParseNode,
    scope: CharacterScope,
    opts: { doubleRolls?: boolean; label: string },
  ): Promise<{ rolled: ParseNode; reduced: ParseNode; errors: string[] }> {
    const recorder = new RecordingDice(new RandomDice());
    let ctx = new EvalContext({ dice: recorder, doubleRolls: opts.doubleRolls });
    let rolled = resolve("roll", compiled, scope, ctx);
    if (!this.opts.roller.isLocal && recorder.requests.length) {
      try {
        const groups = await this.opts.roller.rollBatch(
          recorder.requests.map((r) => ({ number: r.number, diceSize: r.diceSize })),
          { label: opts.label, characterName: this.opts.characterName },
        );
        const pool = new PoolDice(groups);
        ctx = new EvalContext({ dice: pool, doubleRolls: opts.doubleRolls });
        rolled = resolve("roll", compiled, scope, ctx);
        this.physical = true;
        this.opts.onPhysical?.();
      } catch (err) {
        console.warn("3D dice roll failed, using local dice", err);
      }
    }
    const reduced = resolve("reduce", rolled, scope, ctx);
    return { rolled, reduced, errors: ctx.errors };
  }

  /**
   * Roll a d20 with everything that counts for it: its bonus, the sheet's own
   * advantage, what the fight does to it (Bless, Poisoned), and the player's
   * choice of advantage, which wins. Push its entry, then `explainD20`.
   */
  async rollD20(roll: D20Roll) {
    const own = roll.own ?? 0;
    const mods = d20Mods(this.opts.situation, { ...roll, scores: abilityScores(this.char) });
    const target = roll.kind === "attack" ? this.opts.target : undefined;
    const theirs = hintsFor(target?.hints, roll.attack, target?.name);
    for (const h of theirs.counts) (h.adv > 0 ? mods.gives : mods.takes).push(h.title);
    this.offers.push(...mods.offers);
    this.used.push(...mods.uses);
    const advantage = roll.chosen || (await this.opts.input.advantage(combineAdvantage(own, mods), roll.label));
    const count = advantage === 0 ? 1 : 2;
    const requests = [{ number: count, diceSize: 20 }, ...mods.dice.map((d) => ({ number: 1, diceSize: d.size }))];
    let dice: DiceSource = new RandomDice();
    if (!this.opts.roller.isLocal) {
      try {
        const groups = await this.opts.roller.rollBatch(requests, { label: roll.label, characterName: this.opts.characterName });
        dice = new PoolDice(groups);
        this.physical = true;
        this.opts.onPhysical?.();
      } catch (err) {
        console.warn("3D dice roll failed, using local dice", err);
      }
    }
    const values = dice.roll(count, 20);
    const extras = mods.dice.map((d) => ({ ...d, value: dice.roll(1, d.size)[0] }));
    const flat = mods.bonus.map((b) => b.value);
    const r = d20Result(values, advantage, roll.bonus, extras, flat, mods.least?.value);
    const over = mods.uses.length ? `${[...new Set(mods.uses.map((u) => u.title))].join(", ")}: used up.` : undefined;
    const perhaps = theirs.maybe.length ? `Against ${target!.name}: ${theirs.maybe.join(", ")}.` : undefined;
    const note = [describeMods(mods, own, advantage, r.natural), perhaps, over].filter(Boolean).join(" ") || undefined;
    return { ...r, advantage, note, fails: failNote(mods, roll.kind) };
  }

  /** Roll a few dice at once, with 3D dice when they're used: values for each request. */
  private async rollPlain(requests: { number: number; diceSize: number }[], label: string): Promise<number[][]> {
    if (!requests.length) return [];
    let dice: DiceSource = new RandomDice();
    if (!this.opts.roller.isLocal) {
      try {
        dice = new PoolDice(await this.opts.roller.rollBatch(requests, { label, characterName: this.opts.characterName }));
        this.physical = true;
        this.opts.onPhysical?.();
      } catch (err) {
        console.warn("3D dice roll failed, using local dice", err);
      }
    }
    return requests.map((r) => dice.roll(r.number, r.diceSize));
  }

  /**
   * What's on the character adds to the damage of an attack that hit: Rage's
   * bonus goes in with the weapon's own damage, Divine Favor's radiant is a
   * line of its own. `from`: where the attack's entries start.
   */
  async addToDamage(title: string, kinds: readonly AttackKind[], from: number, crit: boolean) {
    const mods = damageMods(this.opts.situation, kinds, abilityScores(this.char));
    if (!mods.extra.length && !mods.half.length && !mods.offers.length) return;
    const dealt = this.entries.slice(from).filter((e) => e.kind === "damage" && !e.appliedToSelf);
    const main = dealt.find((e) => typeof e.total === "number");
    this.used.push(...mods.uses);
    this.offers.push(...mods.offers.map((o) => ({ ...o, damage: o.damage || String(main?.damageType ?? ""), dice: crit ? doubled(o.dice) : o.dice })));
    const terms = mods.extra.map((x) => ({ ...x, d: /^(-?)(\d+)d(\d+)$/.exec(x.dice ?? "") }));
    const requests = terms.filter((x) => x.d).map((x) => ({ number: Number(x.d![2]) * (crit ? 2 : 1), diceSize: Number(x.d![3]) }));
    const rolled = await this.rollPlain(requests, `${title}: more damage`);
    let at = 0;
    for (const x of terms) {
      const request = x.d ? requests[at] : undefined;
      const values = x.d ? rolled[at++] : [];
      const sign = x.d?.[1] === "-" ? -1 : 1;
      const amount = sign * values.reduce((a, b) => a + b, 0) + (x.bonus ?? 0);
      const dice = request ? `${request.number}d${request.diceSize} [${values.join(", ")}]` : "";
      const bonus = x.bonus ? (dice ? signed(x.bonus, true) : String(Math.abs(x.bonus))) : "";
      const text = [dice, bonus].filter(Boolean).join(" ");
      if (main && (!x.type || x.type === main.damageType)) {
        const minus = request ? sign < 0 : (x.bonus ?? 0) < 0;
        main.breakdown = `${main.breakdown ?? main.total} ${minus ? "−" : "+"} ${text} (${x.title})`;
        const total = (main.total as number) + amount;
        // Reduce takes damage off, but a hit still does something
        main.total = amount < 0 && (main.total as number) > 0 ? Math.max(1, total) : total;
      } else if (amount > 0) {
        const entry: RollEntry = { kind: "damage", label: x.title, breakdown: dice ? text : undefined, total: amount, damageType: x.type, crit: crit && !!dice };
        const last = this.entries.lastIndexOf(dealt[dealt.length - 1]);
        if (last >= 0) {
          this.entries.splice(last + 1, 0, entry);
          dealt.push(entry);
        } else this.entries.push(entry);
      }
    }
    if (mods.half.length) {
      for (const e of dealt) if (typeof e.total === "number") e.total = Math.floor(e.total / 2);
      if (dealt.length) this.entries.push({ kind: "info", text: `${mods.half.join(" and ")}: half damage, which is counted.`, why: true });
    }
  }

  /** After a d20 roll's entry: what the fight did to it. */
  explainD20(r: { note?: string; fails?: string }) {
    if (r.fails) this.entries.push({ kind: "error", text: r.fails });
    if (r.note) this.entries.push({ kind: "info", text: r.note, why: true });
  }

  // -------------------------------------------------------------------------
  // Task dispatch
  // -------------------------------------------------------------------------

  async applyTask(prop: DCProp | undefined, targets: Targets): Promise<void> {
    if (!prop) return;
    this.taskCount += 1;
    if (this.taskCount > 100) throw new Error("Only 100 properties can be applied at once");
    prop = this.view(prop);
    if (prop.deactivatedByToggle) return;

    for (const id of prop.triggerIds?.before ?? []) {
      await this.applyTask(this.char.byId.get(id), targets);
    }
    this.action.set(`#${prop.type}`, { _propId: prop._id });

    switch (prop.type) {
      case "action":
      case "spell":
        return this.applyAction(prop, targets);
      case "adjustment":
        return this.applyAdjustment(prop, targets);
      case "branch":
        return this.applyBranch(prop, targets);
      case "buff":
        return this.applyBuff(prop, targets);
      case "buffRemover":
        return this.applyBuffRemover(prop, targets);
      case "damage":
        return this.applyDamage(prop, targets);
      case "folder":
      case "propertySlot":
        return this.afterTasks(prop, targets);
      case "note":
        return this.applyNote(prop, targets);
      case "roll":
        return this.applyRoll(prop, targets);
      case "savingThrow":
        return this.applySavingThrow(prop, targets);
      case "toggle":
        return this.applyToggle(prop, targets);
      case "trigger":
        return this.applyTrigger(prop, targets);
      default:
        // Passive properties (effects, attributes, items...) do nothing when applied
        return;
    }
  }

  private async afterTriggers(prop: DCProp, targets: Targets) {
    for (const id of prop.triggerIds?.after ?? []) {
      await this.applyTask(this.char.byId.get(id), targets);
    }
  }

  private async afterChildrenTriggers(prop: DCProp, targets: Targets) {
    for (const id of prop.triggerIds?.afterChildren ?? []) {
      await this.applyTask(this.char.byId.get(id), targets);
    }
  }

  private async applyChildren(prop: DCProp, targets: Targets) {
    for (const child of childrenOf(this.char, prop._id)) {
      await this.applyTask(child, targets);
    }
  }

  private async afterTasks(prop: DCProp, targets: Targets, skipChildren = false) {
    await this.afterTriggers(prop, targets);
    if (!skipChildren) await this.applyChildren(prop, targets);
    await this.afterChildrenTriggers(prop, targets);
  }

  // -------------------------------------------------------------------------
  // Actions and spells
  // -------------------------------------------------------------------------

  /** Entry point: use an action (or a spell, after castSpell picked a slot). */
  async useAction(prop: DCProp) {
    // Checked before anything is spent: a second click on Rage mustn't take a second use
    const useless = uselessBecause(this.char, this.opts.view, this.view(prop), this.opts.effectPending);
    if (useless) throw new NothingToDo(`${propTitle(prop)} wasn't used: ${useless}.`);
    if (prop.type === "action") {
      if (prop.actionType === "reaction") this.warnIfCannot("react", "take reactions");
      else if (["action", "bonus", "attack"].includes(prop.actionType)) this.warnIfCannot("act", "take actions");
    }
    await this.applyTask(prop, NO_TARGET);
  }

  /** It's still rolled: the table decides. But something on the character says it can't. */
  private warnIfCannot(what: "act" | "react" | "cast" | "speak" | "concentrate", words: string) {
    const why = cannot(this.opts.situation, what);
    if (why.length) this.entries.push({ kind: "warning", label: why.join(", "), text: `can't ${words}.` });
    return why.length > 0;
  }

  /** Entry point: cast a spell with a slot, as a ritual or without a slot. */
  async castSpell(spell: DCProp, opts: SpellCastOptions) {
    spell = this.view(spell);
    if (!this.warnIfCannot("act", "take actions") && !this.warnIfCannot("cast", "cast spells") && spell.verbal) this.warnIfCannot("speak", "speak, and this spell needs words");
    let slotLevel: number = spell.level || 0;
    let message: string;
    if (opts.withoutSlot || slotLevel === 0) {
      message = slotLevel === 0 ? "Cantrip" : `Casting at level ${slotLevel} without a spell slot`;
    } else if (opts.ritual) {
      message = `Ritual casting at level ${slotLevel}`;
    } else {
      const slot = opts.slotId ? this.char.byId.get(opts.slotId) : undefined;
      if (!slot || slot.type !== "attribute" || slot.attributeType !== "spellSlot") {
        this.push({ kind: "error", label: "Error casting spell", text: "This spell needs a spell slot to cast" });
        return;
      }
      const effectiveSlot = this.view(slot);
      if ((Number(effectiveSlot.value) || 0) <= 0) {
        this.push({ kind: "error", label: "Error casting spell", text: `No ${propTitle(slot)} left` });
        return;
      }
      this.changes.push({ kind: "attribute", propId: slot._id, operation: "increment", value: 1, title: propTitle(slot) });
      slotLevel = Number(slot.spellSlotLevel?.value) || slotLevel;
      message = `Cast with a level ${slotLevel} spell slot`;
    }
    this.push({ kind: "info", text: message });
    this.castLevel = slotLevel;
    this.action.push("~slotLevel", { value: slotLevel });
    this.action.push("slotLevel", { value: slotLevel });
    this.blocked = false;
    await this.applyTask(spell, NO_TARGET);
    if (spell.concentration && !this.blocked) {
      this.changes.push({ kind: "concentration", name: propTitle(spell), propId: spell._id });
      this.push({ kind: "info", text: `Concentrating on ${propTitle(spell)}` });
    }
  }

  private async applyAction(prop: DCProp, targets: Targets) {
    targets = prop.target === "self" ? SELF : targets;

    if (prop.type === "spell" && !this.action.has("slotLevel")) {
      this.action.push("~slotLevel", { value: prop.level });
      this.action.push("slotLevel", { value: prop.level });
    }

    const summary = this.inlineText(prop.summary, prop);
    if (summary) this.push({ kind: "note", text: summary }, prop);

    if (prop.usesLeft !== undefined && prop.uses && Number(prop.usesLeft) <= 0) {
      this.push({ kind: "error", label: "No uses left", text: `${propTitle(prop)} does not have enough uses left` });
      this.blocked = true;
      return;
    }
    const shortfall = this.resourceShortfall(prop);
    if (shortfall) {
      this.push({ kind: "error", label: "Not enough resources", text: shortfall });
      this.blocked = true;
      return;
    }
    // A missing component or ammunition doesn't stop it: the log says what's missing
    const missing = this.missingItems(prop);
    if (missing) {
      this.push({ kind: "warning", label: prop.type === "spell" ? "Missing component" : "Missing items", text: missing }, prop);
    }

    await this.spendResources(prop, targets);

    const attack = prop.attackRoll;
    let hit: { from: number; kinds: AttackKind[]; crit: boolean } | undefined;
    if (attack && (attack.calculation || attack.parseNode || attack.valueNode)) {
      const kinds = attackKinds(this.char, prop);
      this.attacked = true;
      const r = targets.self ? await this.applyAttackToSelf(prop, attack, kinds) : await this.applyAttackWithoutTarget(prop, attack, kinds);
      if (!r.criticalMiss) hit = { from: this.entries.length, kinds, crit: r.criticalHit };
    }
    await this.afterTriggers(prop, targets);
    await this.applyChildren(prop, targets);
    if (hit && !prop.silent) await this.addToDamage(propTitle(prop), hit.kinds, hit.from, hit.crit);
    if (prop.actionType === "event" && prop.variableName) {
      this.changes.push({ kind: "event", eventName: prop.variableName });
      this.push({ kind: "info", text: `Reset: ${prop.name || prop.variableName}` });
    }
    await this.afterChildrenTriggers(prop, targets);
  }

  /**
   * Describes missing attributes (slots, Ki, a pool), which stop the action,
   * or returns undefined if it can be used. Missing items don't stop it: see
   * missingItems.
   */
  resourceShortfall(prop: DCProp): string | undefined {
    const problems: string[] = [];
    for (const att of prop.resources?.attributesConsumed ?? []) {
      if (!att.variableName) continue;
      const stat: any = this.scope.get(att.variableName);
      const quantity = numberFromCalc(att.quantity, this.scope.withProp(prop), this.ctx()) ?? 0;
      if (quantity <= 0) continue;
      const available = typeof stat === "object" && stat ? Number(stat.value) : Number(stat);
      if (!Number.isFinite(available) || available < quantity) {
        const name = (stat && typeof stat === "object" && (stat.name || stat.variableName)) || att.statName || att.variableName;
        problems.push(`needs ${quantity} ${name}, has ${Number.isFinite(available) ? available : 0}`);
      }
    }
    return problems.length ? `This ${prop.type === "spell" ? "spell" : "action"} ${problems.join("; ")}` : undefined;
  }

  /**
   * Items it uses up that the character doesn't have, such as Find Familiar's
   * component or arrows: "No Find Familiar Component in the inventory". It's
   * still used (nothing is taken from those items). Empty if all are there.
   */
  missingItemList(prop: DCProp): string[] {
    const problems: string[] = [];
    for (const itemConsumed of prop.resources?.itemsConsumed ?? []) {
      const quantity = numberFromCalc(itemConsumed.quantity, this.scope.withProp(prop), this.ctx()) ?? 0;
      if (quantity <= 0) continue;
      if (!itemConsumed.itemId) {
        // No item picked in DiceCloud: any item with the right tag will do.
        const candidates = this.ammoCandidates(itemConsumed);
        const name = tagWords(itemConsumed.tag) || "ammunition";
        const most = candidates.length ? Math.max(...candidates.map((c) => Number(c.quantity) || 0)) : 0;
        if (!candidates.length) problems.push(`No ${name} in the inventory`);
        else if (most < quantity) problems.push(`Needs ${quantity} ${name}, has ${most}`);
        continue;
      }
      const item = this.char.byId.get(itemConsumed.itemId);
      const available = item ? Number(this.view(item).quantity) || 0 : 0;
      if (available < quantity) {
        problems.push(`Needs ${quantity} ${item ? propTitle(item) : itemConsumed.itemName || "items"}, has ${available}`);
      }
    }
    return problems;
  }

  /** What the log says about missing items (see missingItemList), or undefined if none are. */
  missingItems(prop: DCProp): string | undefined {
    const problems = this.missingItemList(prop);
    if (!problems.length) return undefined;
    const none = problems.length === 1 ? `${problems[0]}, so none was used up.` : `${problems.join(". ")}. None of these was used up.`;
    // A spell's material says what the component is ("10 gp worth of charcoal...")
    const material = prop.type === "spell" && typeof prop.material === "string" && prop.material.trim() ? ` It needs ${prop.material.trim().replace(/\.$/, "")}.` : "";
    return `${none}${material}`;
  }

  /**
   * What using this action spends, worked out with the sheet's current values
   * (e.g. Lay on Hands spends whatever its Amount is set to).
   */
  resourceCosts(prop: DCProp): { label: string; quantity: number; available?: number; propId?: string; reset?: string }[] {
    const costs: { label: string; quantity: number; available?: number; propId?: string; reset?: string }[] = [];
    for (const att of prop.resources?.attributesConsumed ?? []) {
      if (!att.variableName) continue;
      const stat: any = this.scope.get(att.variableName);
      const quantity = numberFromCalc(att.quantity, this.scope.withProp(prop), this.ctx()) ?? 0;
      if (!quantity) continue;
      const isAttr = stat && typeof stat === "object";
      const available = isAttr ? Number(stat.value) : Number(stat);
      costs.push({
        label: (isAttr && (stat.name || stat.variableName)) || att.statName || att.variableName,
        quantity,
        available: Number.isFinite(available) ? available : undefined,
        propId: isAttr && typeof stat._id === "string" ? stat._id : undefined,
        reset: isAttr && typeof stat.reset === "string" ? stat.reset : undefined,
      });
    }
    return costs;
  }

  private async spendResources(prop: DCProp, targets: Targets) {
    if (prop.uses && prop.usesLeft !== undefined && Number(prop.usesLeft) > 0) {
      this.changes.push({ kind: "uses", propId: prop._id, delta: 1 });
      this.push({ kind: "resource", label: "Uses left", total: Number(prop.usesLeft) - 1 }, prop);
    }
    for (const att of prop.resources?.attributesConsumed ?? []) {
      if (!att.variableName) continue;
      const stat: any = this.scope.get(att.variableName);
      const quantity = numberFromCalc(att.quantity, this.scope.withProp(prop), this.ctx()) ?? 0;
      if (!quantity) continue;
      if (stat && typeof stat === "object" && stat._id && stat.type === "attribute") {
        this.changes.push({
          kind: "attribute",
          propId: stat._id,
          operation: "increment",
          value: quantity,
          title: propTitle(stat),
        });
        const left = Number(stat.value) - quantity;
        this.push({
          kind: "resource",
          label: propTitle(stat),
          text: `${quantity > 0 ? "−" : "+"}${Math.abs(quantity)}${Number.isFinite(left) ? ` (${left} left)` : ""}`,
        }, prop);
      }
    }
    for (const itemConsumed of prop.resources?.itemsConsumed ?? []) {
      const quantity = numberFromCalc(itemConsumed.quantity, this.scope.withProp(prop), this.ctx()) ?? 0;
      if (!quantity) continue;
      const item = itemConsumed.itemId
        ? this.char.byId.get(itemConsumed.itemId)
        : await this.pickAmmo(itemConsumed, quantity, prop);
      if (!item) continue;
      const effective = this.view(item);
      // Not enough of it: used without it (the log already says so)
      if (quantity > 0 && (Number(effective.quantity) || 0) < quantity) continue;
      this.changes.push({ kind: "itemQuantity", propId: item._id, delta: -quantity });
      this.push({
        kind: "resource",
        label: propTitle(item),
        text: `−${quantity} (${Math.max(0, (Number(effective.quantity) || 0) - quantity)} left)`,
      }, prop);
      // Ammunition can carry its own properties (e.g. extra damage)
      const isAncestor = this.isAncestor(item, prop);
      this.action.set("#ammo", { _propId: item._id });
      this.action.push("~ammoConsumed", { value: quantity });
      await this.afterTriggersOfAmmo(item, targets, isAncestor);
      this.action.pop("~ammoConsumed");
    }
  }

  /** Items carrying the tag an unpicked `itemsConsumed` entry asks for. */
  private ammoCandidates(itemConsumed: { tag?: string }): DCProp[] {
    const tag = itemConsumed?.tag;
    if (!tag) return [];
    return this.char.props
      .filter((p) => p.type === "item" && !p.removed && !p.inactive && Array.isArray(p.tags) && p.tags.includes(tag))
      .map((p) => this.view(p));
  }

  /** Use the only matching item, or ask which one when there are several. */
  private async pickAmmo(itemConsumed: { tag?: string }, quantity: number, prop: DCProp): Promise<DCProp | undefined> {
    const usable = this.ammoCandidates(itemConsumed).filter((c) => (Number(c.quantity) || 0) >= quantity);
    if (usable.length <= 1) return usable[0];
    const chosen = await this.opts.input.choose(
      usable.map((c) => ({ id: c._id, label: `${propTitle(c)} (${Number(c.quantity) || 0})` })),
      `Which ${tagWords(itemConsumed.tag) || "ammunition"} for ${propTitle(prop)}?`,
      [1, 1],
    );
    return usable.find((c) => c._id === chosen[0]) ?? usable[0];
  }

  private async afterTriggersOfAmmo(item: DCProp, targets: Targets, skipChildren: boolean) {
    for (const id of item.ammoTriggerIds?.before ?? []) await this.applyTask(this.char.byId.get(id), targets);
    for (const id of item.ammoTriggerIds?.after ?? []) await this.applyTask(this.char.byId.get(id), targets);
    if (!skipChildren) await this.applyChildren(item, targets);
    for (const id of item.ammoTriggerIds?.afterChildren ?? []) await this.applyTask(this.char.byId.get(id), targets);
  }

  private isAncestor(maybeAncestor: DCProp, prop: DCProp): boolean {
    let current: DCProp | undefined = prop;
    let guard = 0;
    while (current?.parentId && guard++ < 200) {
      if (current.parentId === maybeAncestor._id) return true;
      current = this.char.byId.get(current.parentId);
    }
    return false;
  }

  private attackBonus(prop: DCProp, attack: CalcField): number {
    const scope = this.scope.withProp(prop);
    return numberFromCalc(attack, scope, this.ctx()) ?? 0;
  }

  private critTargets() {
    const read = (name: string) => {
      const v: any = this.scope.get(name);
      const n = typeof v === "object" && v ? Number(v.value) : Number(v);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    return {
      hit: read("~criticalHitTarget") ?? read("criticalHitTarget") ?? 20,
      miss: read("~criticalMissTarget") ?? read("criticalMissTarget") ?? 1,
    };
  }

  private async rollAttack(prop: DCProp, attack: CalcField, kinds: AttackKind[]) {
    for (const key of ["~attackHit", "~attackMiss", "~criticalHit", "~criticalMiss", "~attackRoll"]) {
      this.action.push(key, {});
    }
    const bonus = this.attackBonus(prop, attack);
    const own: Advantage = attack.advantage && !attack.disadvantage ? 1 : !attack.advantage && attack.disadvantage ? -1 : 0;
    const r = await this.rollD20({ label: `${propTitle(prop)}: attack`, bonus, kind: "attack", own, attack: kinds });
    this.action.set("~attackDiceRoll", { value: r.natural });
    this.action.set("~attackRoll", { value: r.total });
    const crit = this.critTargets();
    const criticalHit = r.natural >= crit.hit;
    const criticalMiss = !criticalHit && r.natural <= crit.miss;
    if (criticalHit) this.action.set("~criticalHit", { value: true });
    if (criticalMiss) this.action.set("~criticalMiss", { value: true });
    return { ...r, criticalHit, criticalMiss, bonus };
  }

  private async applyAttackWithoutTarget(prop: DCProp, attack: CalcField, kinds: AttackKind[]) {
    const r = await this.rollAttack(prop, attack, kinds);
    if (!r.criticalMiss) this.action.set("~attackHit", { value: true });
    if (!r.criticalHit) this.action.set("~attackMiss", { value: true });
    this.push({
      kind: "attack",
      label: r.criticalHit ? "Critical Hit!" : r.criticalMiss ? "Critical Miss!" : "To Hit",
      breakdown: r.breakdown,
      total: r.total,
      crit: r.criticalHit,
      fumble: r.criticalMiss,
      advantage: r.advantage,
      natural: r.natural,
    }, prop);
    if (!prop.silent) this.explainD20(r);
    return r;
  }

  private async applyAttackToSelf(prop: DCProp, attack: CalcField, kinds: AttackKind[]) {
    const r = await this.rollAttack(prop, attack, kinds);
    const armor: any = this.scope.get("armor");
    const ac = typeof armor === "object" && armor ? Number(armor.value) : Number(armor);
    let label = r.criticalHit ? "Critical Hit!" : r.criticalMiss ? "Critical Miss!" : "To Hit";
    if (Number.isFinite(ac)) {
      const hit = !r.criticalMiss && (r.criticalHit || r.total >= ac);
      this.action.set(hit ? "~attackHit" : "~attackMiss", { value: true });
      if (!r.criticalHit && !r.criticalMiss) label = hit ? "Hit!" : "Miss!";
    } else {
      if (!r.criticalMiss) this.action.set("~attackHit", { value: true });
      if (!r.criticalHit) this.action.set("~attackMiss", { value: true });
    }
    this.push({
      kind: "attack",
      label,
      breakdown: r.breakdown,
      total: r.total,
      crit: r.criticalHit,
      fumble: r.criticalMiss,
      advantage: r.advantage,
      natural: r.natural,
    }, prop);
    if (!prop.silent) this.explainD20(r);
    return r;
  }

  // -------------------------------------------------------------------------
  // Child properties
  // -------------------------------------------------------------------------

  private async applyDamage(prop: DCProp, targets: Targets) {
    const damageTargets = prop.target === "self" ? SELF : targets;
    const amount: CalcField | undefined = prop.amount;
    if (!amount || (!amount.valueNode && !amount.parseNode && !amount.calculation && amount.value === undefined)) {
      return this.afterTasks(prop, damageTargets);
    }
    const isHealing = prop.damageType === "healing";
    const critValue: any = this.scope.get("~criticalHit");
    const criticalHit = !!(critValue && typeof critValue === "object" ? critValue.value : critValue) && !isHealing;

    const scope = this.scope.withProp(prop);
    const compiled = compiledCalc(amount, scope, this.ctx()) ?? constant(0);
    const { rolled, reduced, errors } = await this.rollTree(compiled, scope, {
      doubleRolls: criticalHit,
      label: `${this.titleForDamage(prop)}`,
    });
    for (const message of errors) this.push({ kind: "error", text: message }, prop);

    let damageType: string = prop.damageType || "";
    if (damageType === "extra") {
      const last: any = this.scope.get("~lastDamageType");
      if (last && typeof last.value === "string") damageType = last.value;
    }
    if (!isHealing && damageType) this.action.set("~lastDamageType", { value: damageType });

    let damage: number | undefined;
    if (isFiniteNode(reduced)) damage = Math.floor(reduced.value);

    const entry: RollEntry = {
      kind: isHealing ? "healing" : "damage",
      label: isHealing ? "Healing" : criticalHit ? "Critical damage" : "Damage",
      breakdown: rolled.parseType !== "constant" ? toString(rolled) : undefined,
      total: damage ?? (toPrimitiveOrString(reduced) as string | undefined) ?? "",
      damageType: isHealing ? undefined : damageType,
      crit: criticalHit,
    };

    let damageOnSave: number | undefined;
    if (prop.save && damage !== undefined) {
      const dc = numberFromCalc(prop.save.dc, scope, this.ctx());
      entry.dc = dc;
      entry.stat = this.saveName(prop.save.stat);
      const fn: CalcField | undefined = prop.save.damageFunction;
      if (fn && (fn.calculation || fn.parseNode)) {
        if (fn.calculation === "0" || fn.value === 0) {
          damageOnSave = 0;
          entry.saveNote = "no damage on a successful save";
        } else {
          const saveCompiled = recalculate(fn, scope, "compile", this.ctx());
          if (saveCompiled) {
            this.action.push("~damage", { value: damage });
            const saveRoll = await this.rollTree(saveCompiled, scope, { label: "Damage on save" });
            this.action.pop("~damage");
            if (isFiniteNode(saveRoll.reduced)) damageOnSave = Math.floor(saveRoll.reduced.value);
          }
          entry.saveNote = damageOnSave !== undefined ? `${damageOnSave} on a successful save` : undefined;
        }
      } else {
        damageOnSave = Math.floor(damage / 2);
        entry.saveNote = `half (${damageOnSave}) on a successful save`;
      }
    }

    if (damageTargets.self && damage !== undefined) {
      let toApply = damage;
      if (prop.save) {
        const saved = await this.selfSave(prop.save.stat, entry.dc ?? 0, prop);
        if (saved && damageOnSave !== undefined) toApply = damageOnSave;
      }
      toApply = this.applyMultipliers(toApply, damageType, isHealing);
      // What's on the character counts too: Stoneskin, or a chill touch that keeps wounds open
      const barred = isHealing ? cannot(this.opts.situation, "heal") : [];
      const taken = isHealing ? undefined : damageTaken(toApply, damageType, this.opts.situation, {}, true);
      if (taken) toApply = taken.amount;
      if (barred.length) toApply = 0;
      if (toApply) this.changes.push({ kind: "health", amount: isHealing ? -toApply : toApply, damageType: isHealing ? "healing" : damageType });
      entry.text = barred.length ? `Can't regain hit points: ${barred.join(", ")}` : isHealing ? `Healed ${toApply} HP` : `Took ${toApply} damage${taken?.because ? ` (${taken.because})` : ""}`;
      entry.appliedToSelf = true;
    }

    this.push(entry, prop);
    return this.afterTasks(prop, damageTargets);
  }

  private titleForDamage(prop: DCProp): string {
    if (prop.damageType === "healing") return "Healing";
    return prop.damageType ? `${prop.damageType} damage` : "Damage";
  }

  private applyMultipliers(amount: number, damageType: string, isHealing: boolean): number {
    if (isHealing || !damageType) return amount;
    const multiplier: any = this.char.variables[damageType];
    if (!multiplier || typeof multiplier !== "object") return amount;
    if (multiplier.immunity) return 0;
    if (multiplier.resistance) amount = Math.floor(amount / 2);
    if (multiplier.vulnerability) amount = Math.floor(amount * 2);
    return amount;
  }

  /** Roll a saving throw for the character itself. Returns true on success. */
  private async selfSave(stat: string | undefined, dc: number, prop: DCProp): Promise<boolean> {
    const save: any = stat ? this.scope.get(stat) : undefined;
    if (!save || typeof save !== "object") {
      this.push({ kind: "error", text: `No saving throw found: ${stat ?? ""}` }, prop);
      return false;
    }
    const bonus = Number(save.value) || 0;
    const own = (save.advantage === 1 ? 1 : save.advantage === -1 ? -1 : 0) as Advantage;
    const r = await this.rollD20({ label: `${this.saveName(stat)} save`, bonus, kind: "save", own, ability: abilityOf(save) });
    const success = r.total >= dc && !r.fails;
    this.action.push("~saveDiceRoll", { value: r.natural });
    this.action.push("~saveRoll", { value: r.total });
    this.action.push("~saveSucceeded", { value: success });
    this.action.push("~saveFailed", { value: !success });
    this.push({
      kind: "save",
      label: success ? "Successful save" : "Failed save",
      breakdown: r.breakdown,
      total: r.total,
      advantage: r.advantage,
      natural: r.natural,
      success,
      dc,
    }, prop);
    if (!prop.silent) this.explainD20(r);
    return success;
  }

  private async applySavingThrow(prop: DCProp, targets: Targets) {
    const saveTargets = prop.target === "self" ? SELF : targets;
    const scope = this.scope.withProp(prop);
    const dc = numberFromCalc(prop.dc, scope, this.ctx());
    if (dc === undefined) {
      this.push({ kind: "error", text: "Saving throw requires a DC" }, prop);
      return this.afterTasks(prop, saveTargets);
    }
    this.push({
      kind: "dc",
      label: prop.name || `${this.saveName(prop.stat)} save`,
      dc,
      stat: this.saveName(prop.stat),
    }, prop);
    if (!saveTargets.self) {
      this.action.push("~saveFailed", { value: true });
      this.action.push("~saveSucceeded", { value: true });
      return this.afterTasks(prop, saveTargets);
    }
    await this.selfSave(prop.stat, dc, prop);
    return this.afterTasks(prop, saveTargets);
  }

  private async applyRoll(prop: DCProp, targets: Targets) {
    const roll: CalcField | undefined = prop.roll;
    if (!roll || (!roll.calculation && !roll.parseNode)) return this.afterTasks(prop, targets);
    const scope = this.scope.withProp(prop);
    const compiled = recalculate(roll, scope, "compile", this.ctx()) ?? constant(0);
    const { rolled, reduced, errors } = await this.rollTree(compiled, scope, { label: propTitle(prop) });
    for (const message of errors) this.push({ kind: "error", text: message }, prop);
    if (isFiniteNode(reduced)) {
      if (prop.variableName) this.action.set(prop.variableName, { value: reduced.value });
      this.push({
        kind: "roll",
        label: prop.name || "Roll",
        breakdown: rolled.parseType !== "constant" ? toString(rolled) : undefined,
        total: reduced.value,
      }, prop);
    }
    return this.afterTasks(prop, targets);
  }

  private async applyBranch(prop: DCProp, targets: Targets) {
    const scope = this.scope.withProp(prop);
    const truthy = (name: string) => {
      const v: any = this.scope.get(name);
      return !!(v && typeof v === "object" ? v.value : v);
    };
    const children = childrenOf(this.char, prop._id);
    switch (prop.branchType) {
      case "if": {
        if (!prop.condition) {
          this.push({ kind: "error", text: "If branch does not have a condition set" }, prop);
          return this.afterTasks(prop, targets, true);
        }
        return this.afterTasks(prop, targets, !truthyCalc(prop.condition, scope, this.ctx()));
      }
      case "index": {
        if (!children.length) return this.afterTasks(prop, targets, true);
        let index = numberFromCalc(prop.condition, scope, this.ctx());
        if (index === undefined) {
          this.push({ kind: "error", text: "Index branch did not resolve to a number" }, prop);
          return this.afterTasks(prop, targets, true);
        }
        index = Math.min(Math.max(1, Math.floor(index)), children.length);
        await this.afterTriggers(prop, targets);
        await this.applyTask(children[index - 1], targets);
        return this.afterChildrenTriggers(prop, targets);
      }
      case "hit":
        if (truthy("~attackHit")) {
          if (!targets.self && !this.isOnlyOutcome("~attackMiss")) this.push({ kind: "branch", label: "On hit" }, prop);
          return this.afterTasks(prop, targets);
        }
        return this.afterTasks(prop, targets, true);
      case "miss":
        if (truthy("~attackMiss")) {
          if (!targets.self) this.push({ kind: "branch", label: "On miss" }, prop);
          return this.afterTasks(prop, targets);
        }
        return this.afterTasks(prop, targets, true);
      case "failedSave":
        if (truthy("~saveFailed")) {
          if (!targets.self) this.push({ kind: "branch", label: "On failed save" }, prop);
          return this.afterTasks(prop, targets);
        }
        return this.afterTasks(prop, targets, true);
      case "successfulSave":
        if (truthy("~saveSucceeded")) {
          if (!targets.self) this.push({ kind: "branch", label: "On successful save" }, prop);
          return this.afterTasks(prop, targets);
        }
        return this.afterTasks(prop, targets, true);
      case "random": {
        if (!children.length) return this.afterTasks(prop, targets, true);
        const index = new RandomDice().roll(1, children.length)[0];
        await this.afterTriggers(prop, targets);
        await this.applyTask(children[index - 1], targets);
        return this.afterChildrenTriggers(prop, targets);
      }
      case "choice": {
        if (!children.length) return this.afterTasks(prop, targets, true);
        const options = children.map((c) => ({
          id: c._id,
          label: propTitle(c),
          description: c.summary?.value || c.description?.value,
        }));
        const chosen = await this.opts.input.choose(options, prop.text || prop.name || "Choose an option", [1, 1]);
        const chosenChildren = children.filter((c) => chosen.includes(c._id));
        if (!chosenChildren.length) return this.afterTasks(prop, targets, true);
        await this.afterTriggers(prop, targets);
        for (const child of chosenChildren) await this.applyTask(child, targets);
        return this.afterChildrenTriggers(prop, targets);
      }
      case "eachTarget":
      default:
        return this.afterTasks(prop, targets);
    }
  }

  /** True when only one outcome applies (so headers like "On hit" are noise). */
  private isOnlyOutcome(otherKey: string): boolean {
    const v: any = this.scope.get(otherKey);
    return !(v && typeof v === "object" ? v.value : v);
  }

  private async applyAdjustment(prop: DCProp, targets: Targets) {
    const adjTargets = prop.target === "self" ? SELF : targets;
    const scope = this.scope.withProp(prop);
    if (!prop.amount) {
      this.push({ kind: "error", text: "Attribute damage does not have an amount set" }, prop);
      return;
    }
    const node = recalculate(prop.amount, scope, "compile", this.ctx()) ?? constant(0);
    const { rolled, reduced } = await this.rollTree(node, scope, { label: propTitle(prop) });
    const value = isFiniteNode(reduced) ? reduced.value : NaN;
    if (!Number.isFinite(value)) {
      this.push({ kind: "error", text: "Attribute damage does not have a finite amount set" }, prop);
      return;
    }
    const statName = this.statName(prop.stat);
    const describe =
      prop.operation === "set"
        ? `${statName} set to ${value}`
        : `${value >= 0 ? "−" : "+"}${Math.abs(value)} ${statName}`;
    if (adjTargets.self && prop.stat) {
      const stat: any = this.scope.get(prop.stat);
      if (stat && typeof stat === "object" && stat._id && stat.type === "attribute") {
        this.changes.push({
          kind: "attribute",
          propId: stat._id,
          operation: prop.operation === "set" ? "set" : "increment",
          value,
          title: propTitle(prop),
        });
      } else {
        this.push({ kind: "error", text: `Could not adjust ${prop.stat}, the character does not have it` }, prop);
      }
    }
    this.push({
      kind: "resource",
      label: prop.name || (adjTargets.self ? "Self" : "Target"),
      breakdown: rolled.parseType !== "constant" ? toString(rolled) : undefined,
      text: adjTargets.self ? describe : `Target: ${describe}`,
    }, prop);
    return this.afterTasks(prop, adjTargets);
  }

  private async applyBuff(prop: DCProp, targets: Targets) {
    const buffTargets = prop.target === "self" ? SELF : targets;
    const description = this.inlineText(prop.description, prop);
    if (buffTargets.self) {
      // DiceCloud would add a second copy (Rage twice gives its bonus twice)
      if (activeCopies(this.char, prop).length || this.opts.effectPending?.(prop._id)) {
        this.push({ kind: "info", label: `${propTitle(prop)} is already active`, text: "It wasn't added again." });
        this.changes.push({ kind: "alreadyOn", propId: prop._id });
        return;
      }
      this.changes.push({ kind: "applyProp", propId: prop._id, title: propTitle(prop) });
    }
    this.push({
      kind: "info",
      label: `${buffTargets.self ? "Gains" : "Applies"}: ${propTitle(prop)}`,
      text: description,
    }, prop);
    return this.afterTasks(prop, buffTargets, true);
  }

  private async applyBuffRemover(prop: DCProp, targets: Targets) {
    // "Remove parent buff" always acts on the buff it sits in, on this
    // character, whatever its target says (DiceCloud ignores it there too)
    const removerTargets = prop.targetParentBuff || prop.target === "self" ? SELF : targets;
    if (removerTargets.self) this.changes.push({ kind: "applyProp", propId: prop._id, title: propTitle(prop) });
    this.push({ kind: "info", label: propTitle(prop) }, prop);
    return this.afterTasks(prop, removerTargets, true);
  }

  private async applyNote(prop: DCProp, targets: Targets) {
    const summary = this.inlineText(prop.summary, prop);
    const description = this.inlineText(prop.description, prop);
    if (prop.name || summary || description) {
      this.push({
        kind: "note",
        label: prop.name,
        text: [summary, description].filter(Boolean).join("\n\n"),
      }, prop);
    }
    return this.afterTasks(prop, targets);
  }

  private async applyToggle(prop: DCProp, targets: Targets) {
    if (!prop.condition) return this.afterTasks(prop, targets, true);
    const on = truthyCalc(prop.condition, this.scope.withProp(prop), this.ctx());
    return this.afterTasks(prop, targets, !on);
  }

  private async applyTrigger(prop: DCProp, targets: Targets) {
    // As DiceCloud does: inactive triggers and triggers whose condition is
    // false don't fire, and a trigger can't set itself off again
    if (prop.inactive || this.firing.has(prop._id)) return;
    if (prop.condition?.calculation && !truthyCalc(prop.condition, this.scope.withProp(prop), this.ctx())) return;
    this.firing.add(prop._id);
    try {
      const description = this.inlineText(prop.description, prop);
      // DiceCloud logs the trigger's name; only worth a line here when it says something
      if (description) this.push({ kind: "note", label: propTitle(prop), text: description }, prop);
      await this.afterTasks(prop, targets);
    } finally {
      this.firing.delete(prop._id);
    }
  }

  /**
   * Fire the triggers for a sheet event (rolling a check) whose tags match the
   * property, e.g. Guidance ending itself after an ability check.
   */
  async fireEventTriggers(event: "check", timing: "before" | "after", prop: DCProp) {
    for (const trigger of eventTriggers(this.char.props, event, timing)) {
      if (!triggerMatchTags(trigger, prop)) continue;
      await this.applyTask(trigger, SELF);
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** Human name for a variable like "dexteritySave" or "dexterity". */
  statName(variableName: string | undefined): string {
    if (!variableName) return "";
    const v: any = this.scope.get(variableName);
    if (v && typeof v === "object" && v.name) return v.name;
    return humanizeVariable(variableName);
  }

  /** "Dexterity" for "dexteritySave" or a skill named "Dexterity Save". */
  saveName(variableName: string | undefined): string {
    return this.statName(variableName).replace(/\s*sav(e|ing throw)$/i, "");
  }

  /** Markdown text of an inline calculation field, recalculated if the action changes it. */
  inlineText(field: InlineCalcField | undefined, prop: DCProp): string {
    if (!field) return "";
    const calcs = field.inlineCalculations;
    const scope = this.scope.withProp(prop);
    if (field.text && calcs?.length && calcs.some((c) => needsActionScope(c, scope))) {
      let i = 0;
      return field.text.replace(/\{([^{}]*)\}/g, (substring) => {
        const calc = calcs[i++];
        if (!calc) return substring;
        const node = recalculate(calc, scope, "reduce", this.ctx());
        const value = toPrimitiveOrString(node);
        return value === undefined ? substring : String(value);
      });
    }
    return field.value ?? field.text ?? "";
  }
}

export function humanizeVariable(variableName: string): string {
  const base = variableName.replace(/^[~#]/, "");
  if (ABILITY_NAMES[base]) return ABILITY_NAMES[base];
  const spaced = base
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** The ability behind a save, check or ability score ("dexterity" for a Dexterity save). */
export function abilityOf(prop: { ability?: unknown; variableName?: unknown } | undefined): string | undefined {
  const name = prop?.ability || prop?.variableName;
  if (typeof name !== "string") return undefined;
  const base = name.replace(/Save$/, "");
  if (ABILITY_NAMES[base]) return base;
  return base === "death" ? "death" : undefined;
}

/** Twice the dice, for a critical hit: "1d6 + 3" → "2d6 + 3". */
export function doubled(dice: string | undefined): string | undefined {
  return dice?.replace(/(\d+)d(\d+)/g, (_m, n: string, size: string) => `${Number(n) * 2}d${size}`);
}

/** "sleightOfHand" → "sleight of hand": a skill as effects name it. */
export function skillWords(variableName: string | undefined): string | undefined {
  return variableName
    ?.replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim()
    .toLowerCase();
}

/** What's added to a d20 besides its modifier: a die (Bless's d4, Bane's taken off). */
export interface RolledExtra {
  name?: string;
  size: number;
  sign: 1 | -1;
  value: number;
}

/**
 * Pick the kept d20 and format it like DiceCloud: "1d20 [ 14, ~~3~~ ] + 7",
 * and then what else is added: "+ 1d4 [3]".
 */
export function d20Result(values: number[], advantage: Advantage, modifier: number, extras: RolledExtra[] = [], flat: number[] = [], least = 0) {
  let natural: number;
  let breakdown: string;
  const mod = signed(modifier, true);
  const shown = (n: number) => (n < least ? `${n} → ${least}` : String(n));
  if (advantage !== 0 && values.length >= 2) {
    const [a, b] = values;
    const keepFirst = advantage === 1 ? a >= b : a <= b;
    natural = keepFirst ? a : b;
    breakdown = keepFirst ? `1d20 [ ${shown(a)}, ~~${b}~~ ] ${mod}` : `1d20 [ ~~${a}~~, ${shown(b)} ] ${mod}`;
  } else {
    natural = values[0];
    breakdown = `1d20 [${shown(natural)}] ${mod}`;
  }
  // The dice show what they show: a natural 1 stays one, whatever it counts as
  let total = Math.max(natural, least) + modifier;
  for (const e of extras) {
    breakdown += ` ${e.sign < 0 ? "−" : "+"} 1d${e.size} [${e.value}]`;
    total += e.sign * e.value;
  }
  for (const n of flat) {
    breakdown += ` ${signed(n, true)}`;
    total += n;
  }
  return { natural, total, breakdown, values };
}
